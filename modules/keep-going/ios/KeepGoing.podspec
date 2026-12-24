Pod::Spec.new do |s|
  s.name           = 'KeepGoing'
  s.version        = '1.0.0'
  s.summary        = 'Lets a clipping job the user started go on while FicShelf is off screen'
  s.description    = 'BGContinuedProcessingTask (iOS 26), with a silent, mixing audio session as the fallback, and web views kept awake meanwhile'
  s.license        = 'MIT'
  s.author         = 'FicShelf'
  s.homepage       = 'https://ficshelf.invalid'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files   = '**/*.swift'
  s.frameworks     = 'BackgroundTasks', 'WebKit', 'AVFoundation'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_COMPILATION_MODE' => 'wholemodule' }
end
