import AVFoundation
import BackgroundTasks
import ExpoModulesCore
import UIKit
import WebKit

/// Lets a clipping job the user started go on while FicShelf is off screen (src/native/keepGoing.ts).
///
/// 1. iOS 26 and later: a BGContinuedProcessingTask, asked for while the app is in front. iOS shows its progress and a
///    way to stop it, and may end it at any time.
/// 2. Without one: a silent sound that mixes with other apps' audio, under the app's "audio" background mode.
/// 3. In both cases the job's web page is kept awake: iOS puts web content to sleep on its own.
///
/// Whatever ends it, `onEnded` tells the app, which pauses the job; it goes on when the app is opened again.
public final class KeepGoingModule: Module {
  private var job: AnyObject?
  private var awake = PageWaker()
  private var quiet = QuietSound()
  private var extra: UIBackgroundTaskIdentifier = .invalid
  private var held = false

  public func definition() -> ModuleDefinition {
    Name("KeepGoing")
    Events("onEnded")

    /// Asks iOS for a continued task: "" when it was accepted, else why not. Only while the app is in front.
    AsyncFunction("begin") { (title: String, subtitle: String) -> String in
      guard #available(iOS 26.0, *) else { return "needs iOS 26" }
      if let current = self.job as? ContinuedJob, !current.over { return "" }
      let next = ContinuedJob()
      let refused = next.start(title: title, subtitle: subtitle) { [weak self] in self?.lost("ended") }
      self.job = refused.isEmpty ? next : nil
      return refused
    }.runOnQueue(.main)

    /// Steps done so far (any unit that only grows) and a line for the user.
    AsyncFunction("progress") { (steps: Int, subtitle: String) in
      if #available(iOS 26.0, *) { (self.job as? ContinuedJob)?.report(steps: steps, subtitle: subtitle) }
    }.runOnQueue(.main)

    /// The work is over (or waits for the user).
    AsyncFunction("end") { (done: Bool) in
      if #available(iOS 26.0, *) { (self.job as? ContinuedJob)?.finish(done) }
      self.job = nil
      self.letGo()
    }.runOnQueue(.main)

    /// The app left the screen: what keeps it running ("continued", "quiet", "short": about half a minute).
    AsyncFunction("hold") { (host: String, allowQuiet: Bool) -> String in
      self.held = true
      if self.extra == .invalid {
        self.extra = UIApplication.shared.beginBackgroundTask(withName: "clip") { [weak self] in
          guard let self else { return }
          let left = self.extra
          self.extra = .invalid
          if !self.lasting { self.lost("time") }
          UIApplication.shared.endBackgroundTask(left)
        }
      }
      self.awake.start(host: host)
      if self.continued { return "continued" }
      if allowQuiet && self.quiet.start({ [weak self] in self?.lost("sound") }) { return "quiet" }
      return self.extra == .invalid ? "" : "short"
    }.runOnQueue(.main)

    /// The app is back in front.
    AsyncFunction("release") {
      self.letGo()
    }.runOnQueue(.main)
  }

  private var continued: Bool {
    if #available(iOS 26.0, *) { return (job as? ContinuedJob)?.running == true }
    return false
  }

  private var lasting: Bool { continued || quiet.playing }

  /// One of the ways ended: the app is told only when none is left.
  private func lost(_ why: String) {
    DispatchQueue.main.async {
      guard self.held, !self.lasting else { return }
      // A continued task that ends in the background: the sound may still carry the job to its next saved chapter.
      if why == "ended", self.extra != .invalid { return self.sendEvent("onEnded", ["why": why]) }
      self.awake.stop()
      self.sendEvent("onEnded", ["why": why])
    }
  }

  private func letGo() {
    held = false
    awake.stop()
    quiet.stop()
    if extra != .invalid {
      UIApplication.shared.endBackgroundTask(extra)
      extra = .invalid
    }
  }
}

/// One BGContinuedProcessingTask. Everything on the main queue.
@available(iOS 26.0, *)
private final class ContinuedJob {
  private var task: BGContinuedProcessingTask?
  private var steps: Int64 = 0
  private var line = ""
  private var title = ""
  private var beat: Timer?
  private var onEnd: (() -> Void)?
  private(set) var over = false
  var running: Bool { task != nil && !over }

  func start(title: String, subtitle: String, onEnd: @escaping () -> Void) -> String {
    guard let bundle = Bundle.main.bundleIdentifier else { return "no bundle id" }
    // Info.plist allows "<bundle id>.clip.*" (plugins/withClipBackground.js); an identifier may be registered only once.
    let id = "\(bundle).clip.\(UUID().uuidString)"
    self.title = title
    self.line = subtitle
    self.onEnd = onEnd
    let registered = BGTaskScheduler.shared.register(forTaskWithIdentifier: id, using: .main) { [weak self] task in
      guard let self, let task = task as? BGContinuedProcessingTask, !self.over else {
        task.setTaskCompleted(success: false)
        return
      }
      self.run(task)
    }
    guard registered else { return "not registered" }
    let request = BGContinuedProcessingTaskRequest(identifier: id, title: title, subtitle: subtitle)
    request.strategy = .queue
    do {
      try BGTaskScheduler.shared.submit(request)
      return ""
    } catch {
      over = true
      return "\((error as NSError).domain) \((error as NSError).code)"
    }
  }

  private func run(_ task: BGContinuedProcessingTask) {
    self.task = task
    task.expirationHandler = { [weak self] in
      DispatchQueue.main.async {
        guard let self, !self.over else { return }
        self.finish(false)
        self.onEnd?()
      }
    }
    show()
    // iOS ends tasks that seem stuck: waiting between two chapters, as a reader would, is work too.
    beat = Timer.scheduledTimer(withTimeInterval: 4, repeats: true) { [weak self] _ in
      self?.task?.progress.completedUnitCount += 1
      self?.stretch()
    }
  }

  func report(steps: Int, subtitle: String) {
    line = subtitle
    self.steps = max(self.steps, Int64(steps) * 100)
    show()
  }

  private func show() {
    guard let task, !over else { return }
    task.progress.completedUnitCount = max(task.progress.completedUnitCount, steps)
    stretch()
    task.updateTitle(title, subtitle: line)
  }

  /// How long a story is isn't known: the bar always has some way to go.
  private func stretch() {
    guard let progress = task?.progress else { return }
    progress.totalUnitCount = progress.completedUnitCount + max(500, progress.completedUnitCount / 4)
  }

  func finish(_ done: Bool) {
    guard !over else { return }
    over = true
    beat?.invalidate()
    if done, let progress = task?.progress { progress.totalUnitCount = max(1, progress.completedUnitCount) }
    task?.setTaskCompleted(success: done)
    task = nil
  }
}

/// A silent sound in a session that mixes with whatever else plays. The audiobook's own session is put back after.
private final class QuietSound {
  private var player: AVAudioPlayer?
  private var before: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?
  private var watcher: NSObjectProtocol?
  var playing: Bool { player?.isPlaying == true }

  func start(_ onLost: @escaping () -> Void) -> Bool {
    if playing { return true }
    let session = AVAudioSession.sharedInstance()
    do {
      if before == nil { before = (session.category, session.mode, session.categoryOptions) }
      try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
      try session.setActive(true)
      let sound = try AVAudioPlayer(data: QuietSound.silence())
      sound.numberOfLoops = -1
      guard sound.play() else {
        stop()
        return false
      }
      player = sound
      // A phone call stops it: back on after, else the job is told.
      watcher = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
        guard let self, let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt else { return }
        if AVAudioSession.InterruptionType(rawValue: raw) == .ended {
          try? session.setActive(true)
          if self.player?.play() != true { onLost() }
        }
      }
      return true
    } catch {
      stop()
      return false
    }
  }

  func stop() {
    if let watcher { NotificationCenter.default.removeObserver(watcher) }
    watcher = nil
    player?.stop()
    player = nil
    guard let before else { return }
    self.before = nil
    let session = AVAudioSession.sharedInstance()
    try? session.setActive(false, options: [.notifyOthersOnDeactivation])
    try? session.setCategory(before.0, mode: before.1, options: before.2)
  }

  /// Ten seconds of 8 kHz, 8 bit mono silence as a WAV file.
  private static func silence() -> Data {
    let rate: UInt32 = 8000
    let count = rate * 10
    var wav = Data()
    func put(_ text: String) { wav.append(text.data(using: .ascii)!) }
    func put32(_ value: UInt32) { withUnsafeBytes(of: value.littleEndian) { wav.append(contentsOf: $0) } }
    func put16(_ value: UInt16) { withUnsafeBytes(of: value.littleEndian) { wav.append(contentsOf: $0) } }
    put("RIFF"); put32(36 + count); put("WAVEfmt "); put32(16); put16(1); put16(1)
    put32(rate); put32(rate); put16(1); put16(8)
    put("data"); put32(count)
    wav.append(Data(repeating: 128, count: Int(count)))
    return wav
  }
}

/// Keeps the job's page running: WebKit holds a page awake while a script it was asked to run hasn't answered.
private final class PageWaker {
  private var host = ""
  private var round = 0

  func start(host: String) {
    self.host = host.lowercased()
    round += 1
    beat(round)
  }

  func stop() {
    round += 1
  }

  private func beat(_ mine: Int) {
    guard mine == round else { return }
    guard let page = find() else {
      // Between two pages, or its process is being started again.
      DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.beat(mine) }
      return
    }
    if #available(iOS 17.0, *) { page.configuration.preferences.inactiveSchedulingPolicy = .none }
    // In a world of its own: the site's scripts see nothing of it.
    page.callAsyncJavaScript("await new Promise(function (r) { setTimeout(r, 5000); }); return 1;", arguments: [:], in: nil, in: .defaultClient) { [weak self] _ in
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { self?.beat(mine) }
    }
  }

  private func find() -> WKWebView? {
    let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap { $0.windows }
    var queue: [UIView] = windows
    while !queue.isEmpty {
      let view = queue.removeFirst()
      if let page = view as? WKWebView, page.url?.host?.lowercased() == host { return page }
      queue.append(contentsOf: view.subviews)
    }
    return nil
  }
}
