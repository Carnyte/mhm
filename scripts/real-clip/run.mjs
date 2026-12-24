// The real clipping test (docs/clipping/p-clip4.md G-1), on the user's Mac: the real app, in a simulator of its own,
// clips real chapters at reading pace, and every one is compared with what the page showed.
//
//   node scripts/real-clip/run.mjs <first chapter's https link> [more links]
//     --fresh 3 --later 2 --away 3 --visible 2   chapters per step (10 a site; see app/RealClip.tsx)
//     --prebuild  makes the copy's ios/ anew first: needed when native code or plugins changed since ios/ was made
//     --show      also prints the first words of what's missing or added (story text: only on your own screen)
//     --outline   also prints how the page is built, without its words
//     --keep      keeps the copy and the simulator for another run (run again without it to clean up)
//
// Works on a copy next to the repo (<repo>-cliptest); the repo, the phone and other simulators aren't touched. At the
// end the copy, the simulator and all story text are deleted. One site at a time, no more than 30 chapters each.

import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const NAME = 'FicShelf clip test';
const MARK = '.real-clip-copy';

/** Puts the test's hand into a copy of the app (patch.json). Each spot must be there exactly once. */
function patch(copy) {
  for (const { file, from, to } of JSON.parse(readFileSync(join(copy, 'scripts/real-clip/patch.json'), 'utf8'))) {
    const p = join(copy, file);
    const s = readFileSync(p, 'utf8');
    if (s.split(from).length !== 2) throw new Error(`${file}: expected one “${from}”. Update scripts/real-clip/patch.json.`);
    writeFileSync(p, s.replace(from, () => to));
  }
}

const say = (s) => console.log(`${new Date().toTimeString().slice(0, 8)} ${s}`);
const run = (cmd, args, o = {}) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28, ...o });
const simctl = (...args) => run('xcrun', ['simctl', ...args]);
/** Opens an app in the simulator; one that has just started, or slept with the Mac, may need a second try. */
async function open(udid, id) {
  for (let n = 1; ; n++) {
    try {
      return simctl('launch', udid, id);
    } catch (e) {
      if (n === 5) throw e;
      say('  the simulator didn’t open the app; again in 10 s');
      await sleep(10_000);
    }
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function options(argv) {
  const o = { urls: [], fresh: 3, later: 2, away: 3, visible: 2, show: false, outline: false, keep: false, prebuild: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (['--fresh', '--later', '--away', '--visible'].includes(a)) {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 0) throw new Error(`${a} needs a number.`);
      o[a.slice(2)] = n;
    } else if (['--show', '--outline', '--keep', '--prebuild'].includes(a)) o[a.slice(2)] = true;
    else if (/^https:\/\//.test(a)) o.urls.push(a);
    else throw new Error(`Not understood: ${a}`);
  }
  if (!o.urls.length) throw new Error('Give a chapter’s https link.');
  if (o.fresh < 1 || o.fresh + o.later + o.away + o.visible > 30) throw new Error('Between 1 and 30 chapters a site.');
  return o;
}

/** The test's simulator: the one kept from last time, or a new one (newest iOS, newest iPhone). */
function simulator() {
  const mine = Object.values(JSON.parse(simctl('list', '-j', 'devices')).devices).flat().find((d) => d.name === NAME);
  if (mine) return mine.udid;
  const runtimes = JSON.parse(simctl('list', '-j', 'runtimes')).runtimes.filter((r) => r.isAvailable && /iOS/.test(r.name));
  const rt = runtimes.sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }))[0];
  if (!rt) throw new Error('No iOS simulator is installed (Xcode → Settings → Components).');
  const phones = rt.supportedDeviceTypes.filter((t) => t.productFamily === 'iPhone').sort((a, b) => b.name.localeCompare(a.name, 'en', { numeric: true }));
  return simctl('create', NAME, phones[0].identifier, rt.identifier).trim();
}

async function main() {
  // For checking the patched app without a Mac: node run.mjs --patch <a copy of the repo>
  if (process.argv[2] === '--patch') {
    if (existsSync(join(process.argv[3], '.git'))) throw new Error('That’s a repository, not a copy.');
    return patch(process.argv[3]);
  }
  const o = options(process.argv.slice(2));
  const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  if (process.platform !== 'darwin') throw new Error('This needs a Mac with Xcode.');
  if (!existsSync(join(repo, 'ios', 'FicShelf.xcworkspace'))) throw new Error('No ios/ here yet: run npx expo prebuild -p ios first.');
  const copy = `${repo}-cliptest`;
  if (existsSync(copy) && !existsSync(join(copy, MARK))) throw new Error(`${copy} exists and isn’t from this test. Move it away first.`);
  const work = mkdtempSync(join(tmpdir(), 'ficshelf-clip-'));
  let udid;
  const clean = () => {
    rmSync(work, { recursive: true, force: true });
    if (o.keep) return say('Kept the copy and the simulator. They hold story text: run again without --keep to delete them.');
    if (udid) {
      try {
        simctl('shutdown', udid);
      } catch {}
      simctl('delete', udid);
    }
    if (existsSync(join(copy, MARK))) rmSync(copy, { recursive: true, force: true });
    say('Deleted the copy, the simulator and all story text.');
  };
  // Ctrl+C cleans up too.
  process.on('SIGINT', () => (clean(), process.exit(130)));
  spawn('caffeinate', ['-i', '-s', '-m', '-w', String(process.pid)], { stdio: 'ignore' });
  let bad = false;
  try {
    const app = join(copy, 'build-clip', 'Build', 'Products', 'Release-iphonesimulator', 'FicShelf.app');
    if (existsSync(copy)) rmSync(copy, { recursive: true, force: true });
    say('Copying the app…');
    mkdirSync(copy);
    writeFileSync(join(copy, MARK), '');
    run('cp', ['-Rc', `${repo}/.`, copy]);
    patch(copy);
    if (o.prebuild) {
      say('Making its ios/ anew…');
      run('npx', ['expo', 'prebuild', '-p', 'ios'], { cwd: copy, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', CI: '1', EXPO_NO_GIT_STATUS: '1' } });
    }
    writeFileSync(join(copy, 'ios', '.xcode.env.local'), `export NODE_BINARY=${JSON.stringify(process.execPath)}\n`);
    say('Building it for the simulator (a while)…');
    const log = join(work, 'build.log');
    try {
      const out = run('xcodebuild', ['-workspace', 'FicShelf.xcworkspace', '-scheme', 'FicShelf', '-configuration', 'Release', '-sdk', 'iphonesimulator', '-destination', 'generic/platform=iOS Simulator', '-derivedDataPath', join(copy, 'build-clip'), 'ARCHS=arm64', 'build'], { cwd: join(copy, 'ios'), stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' } });
      writeFileSync(log, out);
    } catch (e) {
      const lines = `${e.stdout ?? ''}\n${e.stderr ?? ''}`.split('\n');
      throw new Error(`The build failed:\n${lines.filter((l) => /error:|FAILED/.test(l)).slice(0, 20).join('\n') || lines.slice(-30).join('\n')}`);
    }
    if (!existsSync(join(app, 'main.jsbundle'))) throw new Error('The build has no main.jsbundle.');
    const id = run('plutil', ['-extract', 'CFBundleIdentifier', 'raw', join(app, 'Info.plist')]).trim();

    udid = simulator();
    say('Starting the simulator…');
    simctl('bootstatus', udid, '-b');
    for (const [i, url] of o.urls.entries()) {
      // Each site starts with an empty app.
      try {
        simctl('uninstall', udid, id);
      } catch {}
      simctl('install', udid, app);
      const docs = join(simctl('get_app_container', udid, id, 'data').trim(), 'Documents');
      mkdirSync(docs, { recursive: true });
      writeFileSync(join(docs, 'realclip.json'), JSON.stringify({ url, fresh: o.fresh, later: o.later, away: o.away, visible: o.visible }));
      say(`Clipping ${url}`);
      await open(udid, id);
      const file = join(docs, 'realclip', 'result.json');
      const until = Date.now() + (o.fresh + o.later + o.away + o.visible) * 80_000 + 300_000;
      let had = -1;
      // The step off screen: another app in front when it asks, this one again when it's done or nothing more comes.
      let out = 0;
      while (Date.now() < until) {
        await sleep(3000);
        let r;
        try {
          r = JSON.parse(readFileSync(file, 'utf8'));
        } catch {
          continue;
        }
        let away = {};
        try {
          away = JSON.parse(readFileSync(join(docs, 'realclip', 'away.json'), 'utf8'));
        } catch {}
        if (away.ask === 'leave' && !out) {
          out = Date.now();
          say('  another app in front');
          await open(udid, 'com.apple.Preferences');
        }
        if (out > 0 && (away.ask === 'back' || Date.now() - out > 60_000 + o.away * 60_000)) {
          out = -1;
          say('  FicShelf in front again');
          await open(udid, id);
        }
        if (r.chapters.length !== had) say(`  ${(had = r.chapters.length)} chapters checked in`);
        if (r.state === 'done') break;
      }
      simctl('terminate', udid, id);
      if (!existsSync(file)) {
        bad = true;
        say('The app wrote nothing: it didn’t start, or stopped at once.');
        continue;
      }
      const dir = join(work, String(i + 1));
      cpSync(join(docs, 'realclip'), dir, { recursive: true });
      try {
        run('npx', ['tsx', 'scripts/real-clip/report.ts', dir, ...(o.show ? ['--show'] : []), ...(o.outline ? ['--outline'] : [])], { cwd: repo, stdio: 'inherit' });
      } catch {
        bad = true;
      }
    }
  } finally {
    clean();
  }
  process.exitCode = bad ? 1 : 0;
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
