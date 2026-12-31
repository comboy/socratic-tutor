// Minimal headless Chrome driver over the DevTools protocol. No dependencies (Node 22+ WebSocket).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CANDIDATES = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].filter(Boolean);
// a Chromium that Playwright downloaded (a server often has no other browser), newest first
function playwrightChrome() {
  const dir = path.join(os.homedir(), '.cache', 'ms-playwright');
  try {
    for (const d of fs.readdirSync(dir).filter(n => /^chromium-\d+$/.test(n)).sort().reverse())
      for (const sub of fs.readdirSync(path.join(dir, d))) { const p = path.join(dir, d, sub, 'chrome'); if (fs.existsSync(p)) return p; }
  } catch {}
  return null;
}
export const chromePath = () => CANDIDATES.find(p => fs.existsSync(p)) || playwrightChrome();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const SEND_TIMEOUT = 60000;

// Chromes left behind by a test run that was killed outright (an agent's command timeout sends
// SIGKILL, which no handler sees): orphans (parent gone) with one of our throwaway profiles.
// Left alone, a headless page keeps rendering and burns CPU for days.
export function reapOrphans() {
  if (process.platform === 'win32') return 0;
  let n = 0;
  try {
    const ps = spawnSync('ps', ['-axwwo', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 1 << 26 }).stdout || '';
    const mark = `--user-data-dir=${path.join(os.tmpdir(), 'learn-chrome-')}`;
    for (const line of ps.split('\n')) {
      const m = line.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/);
      if (!m || m[2] !== '1' || !m[3].includes(mark)) continue;
      // (one left behind may be spinning, deaf to SIGTERM; its children are in its group)
      try { process.kill(-Number(m[1]), 'SIGKILL'); n++; } catch { try { process.kill(Number(m[1]), 'SIGKILL'); n++; } catch {} }
      const dir = m[3].split(mark)[1]?.split(' ')[0];
      if (dir && /^[\w]+$/.test(dir)) fs.rmSync(path.join(os.tmpdir(), 'learn-chrome-' + dir), { recursive: true, force: true });
    }
  } catch {}
  return n;
}

// Chrome runs in a process group of its own (detached), so that all it started is stopped with it and
// nothing else ever is: a group is ours by its number for as long as anyone is left in it, where a child's
// pid noted down could have gone to another process by the time it is killed. (POSIX: Linux and macOS.)
const GROUPS = process.platform !== 'win32', live = new Set();
const killGroup = pid => { try { process.kill(GROUPS ? -pid : pid, 'SIGKILL'); } catch {} };
// Out of our group, Chrome no longer hears the terminal's Ctrl+C: it goes when we go.
process.on('exit', () => { for (const p of live) killGroup(p.pid); });
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
// (only where nobody else answers the signal: the test runner ends its own way, and exits)
const onSignal = sig => { if (process.listenerCount(sig) > 1) return; for (const p of live) killGroup(p.pid); live.clear(); process.removeListener(sig, onSignal); process.kill(process.pid, sig); };
function track(proc) {
  if (!proc.pid) return;   // (it could not be run at all)
  if (!live.size) for (const s of SIGNALS) process.on(s, onSignal);
  live.add(proc);
  // the moment it is gone, however it went (crashed, killed, closed), so is what it left behind
  proc.on('exit', () => { killGroup(proc.pid); live.delete(proc); if (!live.size) for (const s of SIGNALS) process.removeListener(s, onSignal); });
}
// Asked to end first (SIGTERM); one that spins or is stuck doesn't listen (#303: 100% CPU for
// minutes), so after a second it is killed.
async function stopChrome(proc) {
  const gone = () => !proc.pid || proc.exitCode != null || proc.signalCode != null;
  if (!gone()) proc.kill();
  for (let i = 0; i < 20 && !gone(); i++) await sleep(50);
  if (!gone()) killGroup(proc.pid);
  for (let i = 0; i < 40 && !gone(); i++) await sleep(50);
}
const dropProfile = dir => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch {} };

// hosts: names the browser resolves to this machine (MAP name 127.0.0.1): a page served from here
// under a name that is not localhost is not a secure context, as the app is when reached from
// another machine over plain http (no Web Locks, among others)
// signal: an AbortSignal that gives up on a start that hangs; what was started is stopped
export async function launch({ headed = false, width = 1400, height = 900, outDir, hosts = [], signal = null } = {}) {
  const bin = chromePath();
  if (!bin) throw new Error('Chrome not found (set CHROME=/path/to/chrome)');
  if (typeof WebSocket === 'undefined') throw new Error('needs Node 22+ (global WebSocket)');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-chrome-'));
  // The DevTools port: Chrome picks a free one (port 0) and writes it to DevToolsActivePort in the
  // profile. A random port of our own (9300-9800, until 2026-12-04) could be one another Chrome
  // already held, with several test runs and checks at once on one machine: the new Chrome then
  // ran without DevTools, and we drove (and later closed) the other one, whose owner saw its
  // Chrome "go away".
  const portFile = path.join(profile, 'DevToolsActivePort');
  let port = 0;
  // Where the kernel refuses Chrome its sandbox (Ubuntu 23.10+ with AppArmor, containers), Chrome
  // exits at once. The pages here are our own, served from this machine, so the second try runs
  // without the sandbox, and says so.
  let proc, targets, ws;
  // whatever goes wrong from here on, or the caller giving up: nothing of this start stays behind
  const clean = async () => { try { ws?.close(); } catch {} if (proc) await stopChrome(proc); dropProfile(profile); };
  const hung = () => new Error('Chrome did not start (it hung, and was stopped)');
  const given = new Promise((_, rej) => { if (signal?.aborted) rej(hung()); else signal?.addEventListener('abort', () => rej(hung()), { once: true }); });
  given.catch(() => {});
  const orGivenUp = p => { p.catch(() => {}); return Promise.race([p, given]); };
  try {
  for (const extra of [[], ['--no-sandbox']]) {
    let gone = false;
    fs.rmSync(portFile, { force: true });
    // (--enable-unsafe-swiftshader: WebGL drawn in software, for the 3D body; without a GPU, headless Chrome has none)
    proc = spawn(bin, [...(headed ? [] : ['--headless=new']), ...extra, '--disable-gpu', '--enable-unsafe-swiftshader', '--hide-scrollbars', '--no-first-run',
      '--no-default-browser-check', ...(hosts.length ? [`--host-resolver-rules=${hosts.map(n => `MAP ${n} 127.0.0.1`).join(', ')}`] : []), '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', detached: GROUPS });
    track(proc);
    proc.on('error', () => { gone = true; });
    proc.on('exit', () => { gone = true; });
    // (up to 30 s: on a machine running several test runs at once, 10 s was not always enough)
    for (const t0 = Date.now(); Date.now() - t0 < 30000 && !targets && !gone && !signal?.aborted;) {
      try { port = port || Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]) || 0; } catch {}
      if (port) try { const all = await orGivenUp(fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(5000) }).then(r => r.json())); if (all.some(t => t.type === 'page')) targets = all; } catch {}
      if (!targets) await sleep(100);
    }
    if (targets) { if (extra.length) console.log('(Chrome could not use its sandbox on this machine: running it with --no-sandbox, for these local test pages only)'); break; }
    // (one that is still there after that long has hung, which has nothing to do with the sandbox)
    if (!gone || signal?.aborted) throw hung();
    port = 0;
  }
  if (!targets) throw new Error('Chrome did not start');
  ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await orGivenUp(new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', () => rej(new Error('Chrome did not take a connection'))); setTimeout(() => rej(new Error('Chrome did not take a connection in 30 s')), 30000).unref(); }));
  } catch (e) { await clean(); throw e; }

  let id = 0;
  const pending = new Map();
  const errors = [];
  // Chrome can die under us (killed, crashed, out of memory). A command waiting for its answer
  // would then wait for ever, and with it whoever called us (a check once sat for 3.4 hours):
  // every pending and later command fails with the reason instead, and so does one that gets no
  // answer in a minute.
  let dead = null;
  const died = why => { if (dead) return; dead = why; for (const [, p] of pending) p({ error: { message: why } }); pending.clear(); };
  ws.addEventListener('close', () => died('headless Chrome went away (its connection closed)'));
  proc.on('exit', () => died('headless Chrome exited'));
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('console.error: ' + m.params.args.map(a => a.value ?? a.description).join(' '));
  });
  const send = (method, params = {}) => new Promise((res, rej) => {
    if (dead) return rej(new Error(`${method}: ${dead}`));
    const i = ++id;
    const timer = setTimeout(() => { if (pending.delete(i)) rej(new Error(`${method}: no answer from headless Chrome in ${SEND_TIMEOUT / 1000} s`)); }, SEND_TIMEOUT);
    pending.set(i, m => { clearTimeout(timer); m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result); });
    try { ws.send(JSON.stringify({ id: i, method, params })); } catch (e) { pending.delete(i); clearTimeout(timer); rej(new Error(`${method}: ${e.message}`)); }
  });

  // What of the page's code ran (`bin/learn test --coverage`, coverage.mjs): counts are asked for before
  // the document goes (a new one, or the browser closed), since the old one's scripts go with it.
  const covDir = process.env.TEST_COVERAGE;
  if (covDir) { await send('Profiler.enable'); await send('Profiler.startPreciseCoverage', { callCount: true, detailed: false }); }
  const keepCoverage = async () => {
    if (!covDir || dead) return;
    try {
      const { result } = await Promise.race([send('Profiler.takePreciseCoverage'), sleep(5000).then(() => { throw new Error('the page is stuck'); })]);
      const ours = result.filter(r => /^http:\/\/[^/]+\/(js|viz|components)\//.test(r.url) && !r.url.includes('/vendor/'));
      if (ours.length) fs.writeFileSync(path.join(covDir, `page-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`), JSON.stringify({ result: ours }));
    } catch {}
  };

  let closing = null;
  const page = {
    errors,
    async size(w, h) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      if (this.isPhone) { this.isPhone = false; await send('Emulation.setTouchEmulationEnabled', { enabled: false }); }
    },
    // a phone: its width, the viewport meta tag honoured, a touch screen (pointer: coarse, hover: none);
    // size() goes back to the desktop window. (sw, sh: a screen bigger than the window, as when
    // the on-screen keyboard shrinks the window: index.html's interactive-widget)
    async phone(w = 390, h = 844, sw = w, sh = h) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true, screenWidth: sw, screenHeight: sh });
      await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      this.isPhone = true;
    },
    // a tap where the element is (touch events, as a finger sends them)
    async tap(sel, wait = 300) {
      const p = await page.center(sel);
      if (!p) throw new Error('not found: ' + sel);
      const pt = [{ x: p[0], y: p[1] }];
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt });
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(wait);
    },
    async dark(on) { await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] }); },
    // the page as the printer gets it (on: print media), and back; the colour scheme goes with it, since one call sets both
    async print(on, dark = true) { await send('Emulation.setEmulatedMedia', { media: on ? 'print' : '', features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); },
    // what the print dialog would produce: the PDF, and how many sheets it has
    async pdf() {
      const buf = Buffer.from((await send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true })).data, 'base64');
      return { buf, pages: (buf.toString('latin1').match(/\/Type\s*\/Page(?![a-zA-Z])/g) || []).length };
    },
    // A load of a new document returns before that document is on screen, and the old one goes on
    // answering meanwhile. So a load waits until the document has changed (performance.timeOrigin
    // is each document's own), then settles. Without it, nav('about:blank', 100) followed by a nav
    // to the app could find the old page still there on a busy machine: the second nav was then only
    // a change of hash in the old page, which kept its old topic list (it stayed on its topic), or
    // about:blank committed after it and replaced the page the test was waiting on (#166's test,
    // feedback #10/#12). (A change of hash alone has no loaderId: nothing to wait for.)
    async nav(url, settle = 1200) {
      const cur = await page.eval('location.href').catch(() => '');
      const was = await page.eval('performance.timeOrigin').catch(() => null);
      await keepCoverage();
      const r = cur === url ? await send('Page.reload', { ignoreCache: true })   // same URL + hash would not reload
        : await send('Page.navigate', { url });
      if (cur === url || r?.loaderId) {
        for (const t0 = Date.now(); Date.now() - t0 < 30000; await sleep(50)) {
          const now = await page.eval('performance.timeOrigin').catch(() => was);
          if (now !== was) break;
        }
      }
      await sleep(settle);
    },
    async eval(expr) {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return r.result.value;
    },
    async waitFor(expr, { timeout = 10000, every = 150 } = {}) {
      const t0 = Date.now();
      for (;;) {
        const v = await page.eval(expr).catch(() => null);
        if (v) return v;
        if (Date.now() - t0 > timeout) throw new Error(`timed out waiting for: ${expr}`);
        await sleep(every);
      }
    },
    async center(sel) {
      return page.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null;
        e.scrollIntoView({ block: 'nearest' }); const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
    },
    async mouse(type, x, y, extra = {}) { await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', ...extra }); },
    async hover(sel, wait = 500) {
      const p = await page.center(sel);
      if (!p) throw new Error('not found: ' + sel);
      await page.mouse('mouseMoved', p[0], p[1]); await sleep(wait);
      // The page may still have been settling (a drawing rendered late above, a scroll to a new reply):
      // if the element moved from under the pointer meanwhile, nothing was hovered. Follow it.
      for (let i = 0; i < 2; i++) {
        const q = await page.center(sel);
        if (!q || (Math.abs(q[0] - p[0]) < 2 && Math.abs(q[1] - p[1]) < 2)) break;
        await page.mouse('mouseMoved', q[0], q[1]); await sleep(wait);
        p[0] = q[0]; p[1] = q[1];
      }
    },
    async click(sel, wait = 300) {
      const p = await page.center(sel);
      if (!p) throw new Error('not found: ' + sel);
      await page.mouse('mouseMoved', p[0], p[1]);
      await page.mouse('mousePressed', p[0], p[1], { clickCount: 1 });
      await page.mouse('mouseReleased', p[0], p[1], { clickCount: 1 });
      await sleep(wait);
    },
    async drag(x0, y0, x1, y1) {
      await page.mouse('mouseMoved', x0, y0); await page.mouse('mousePressed', x0, y0, { clickCount: 1 });
      for (let i = 1; i <= 8; i++) { await page.mouse('mouseMoved', x0 + (x1 - x0) * i / 8, y0 + (y1 - y0) * i / 8, { buttons: 1 }); await sleep(25); }
      await page.mouse('mouseReleased', x1, y1, { clickCount: 1 }); await sleep(200);
    },
    async type(text) { await send('Input.insertText', { text }); },
    // ctrl + alt together is what Windows sends for AltGr
    async key(key, { meta = false, ctrl = false, alt = false } = {}) {
      const code = key === 'Enter' ? 'Enter' : key;
      const base = { key, code, modifiers: (meta ? 4 : 0) | (ctrl ? 2 : 0) | (alt ? 1 : 0), windowsVirtualKeyCode: key === 'Enter' ? 13 : key === ' ' ? 32 : 0 };
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    },
    async shot(name) {
      if (!outDir) return;
      const r = await send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, name + '.png'), Buffer.from(r.data, 'base64'));
    },
    // a PNG of the page (the viewport), or of one rectangle of it ({ x, y, width, height, scale })
    async png(clip = null) {
      const r = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { scale: 1, ...clip }, captureBeyondViewport: true } : {}) });
      return Buffer.from(r.data, 'base64');
    },
    // more tabs of the same browser (not driven; closed with closeTabs)
    async openTabs(url, n) {
      const ids = [];
      for (let i = 0; i < n; i++) ids.push((await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json()).id);
      return ids;
    },
    // every tab of the browser: [{ id, url, title }]
    async tabs() { return (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter(t => t.type === 'page').map(({ id, url, title }) => ({ id, url, title })); },
    // the driven tab becomes the one in view again (opening tabs hides it, as in a real browser)
    async front() { await send('Page.bringToFront'); },
    // requests whose URL matches one of these patterns ('*' a wildcard) fail as if the network had
    // refused them, until called again (with none: nothing blocked)
    async block(patterns = []) { await send('Network.enable'); await send('Network.setBlockedURLs', { urls: patterns }); },
    async closeTabs(ids) { for (const t of ids) await fetch(`http://127.0.0.1:${port}/json/close/${t}`).catch(() => {}); },
    // Who still answers, within ms: 'page' (the page's own thread runs a trivial command), 'stuck' (the
    // page's thread does not answer but the browser does: something in the page loops), 'crashed' (the
    // page's process is gone, the browser says so) or 'gone' (Chrome itself answers nothing).
    async answers(ms = 3000) {
      if (dead) return 'gone';
      let timer;
      const v = await Promise.race([send('Runtime.evaluate', { expression: '1', returnByValue: true }).then(() => 'page', () => 'error'), new Promise(r => { timer = setTimeout(() => r('late'), ms); })]);
      clearTimeout(timer);
      if (v === 'page' || dead) return dead ? 'gone' : 'page';
      const browser = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(ms) }).then(r => r.ok, () => false);
      return !browser ? 'gone' : v === 'error' ? 'crashed' : 'stuck';
    },
    get dead() { return dead; },
    pid: proc.pid,
    close() { if (!covDir) died('the page was closed'); return (closing ||= (covDir && !dead ? keepCoverage() : Promise.resolve()).then(() => { died('the page was closed'); return clean(); })); },
  };
  try { await orGivenUp((async () => { await send('Runtime.enable'); await send('Page.enable'); await page.size(width, height); })()); }
  catch (e) { await page.close(); throw e; }
  return page;
}
