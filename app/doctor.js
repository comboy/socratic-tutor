// What this machine needs to run the tutor, checked before `bin/learn` starts and by `bin/learn
// doctor`. The point is a clear "here's what's missing and how to get it", instead of a stack trace
// or an agent that dies silently in the terminal. When something's missing, the way out that
// always works is to hand it to a coding agent: docs/setup.md is written for that.
'use strict';
const { spawnSync } = require('child_process');
const path = require('path');
const S = require('./store');

const run = (cmd, args, timeout = 15000) => spawnSync(cmd, args, { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] });
const missing = r => r.error && r.error.code === 'ENOENT';

// One agent CLI: on PATH, logged in, and (codex, agy) its sandbox able to start.
function agentChecks(A, role) {
  const out = [], cmd = A.cmd(), who = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', agy: 'Antigravity CLI' }[A.name] || `agent (${cmd})`;
  const label = `${who} (${role === 'job' ? 'background jobs' : 'tutor'})`;
  const v = run(cmd, ['--version']);
  const found = !missing(v);
  out.push({ name: label, ok: found, detail: found ? ((v.stdout || '').trim().split('\n')[0] || cmd) : `\`${cmd}\` not found on PATH`,
    fix: { claude: 'install Claude Code (https://claude.com/claude-code), or set "agent" in data/config.json to another CLI agent',
      codex: 'install Codex (`npm install -g @openai/codex`), or change "tutorAgent" / "agent" in data/config.json',
      gemini: 'install Gemini CLI (`npm install -g @google/gemini-cli`), or change "tutorAgent" / "agent" in data/config.json',
      agy: 'install the Antigravity CLI (https://antigravity.google), or change "tutorAgent" / "agent" in data/config.json' }[A.name] || `install ${cmd}, or change "agent" in data/config.json` });
  if (!found) return out;
  if (A.name === 'claude' && !process.env.ANTHROPIC_API_KEY) {
    const a = run(cmd, ['auth', 'status']);
    let st = null; try { st = JSON.parse(a.stdout); } catch {}
    // an older Claude Code without `auth status`: can't tell, don't block on it
    if (st && typeof st.loggedIn === 'boolean') out.push({ name: 'Claude Code login', ok: st.loggedIn, detail: st.loggedIn ? `logged in (${st.authMethod || 'ok'})` : 'not logged in',
      fix: 'run `claude` once and log in (or `claude auth login`)' });
  }
  if (A.name === 'codex') {
    const st = run(cmd, ['login', 'status']), said = `${st.stdout || ''}${st.stderr || ''}`.trim().split('\n').pop();
    if (!st.error) out.push({ name: 'Codex login', ok: st.status === 0, detail: said || (st.status === 0 ? 'logged in' : 'not logged in'), fix: 'run `codex login` in a terminal' });
    // the sandbox it would run commands in: when it can't start, every command the tutor runs fails
    const why = A.sandboxProblem?.(role);
    if (why) out.push({ name: 'Codex sandbox', ok: false, detail: `can't start on this machine: ${why}`,
      fix: `set "${role === 'job' ? 'jobPermissionMode' : 'tutorPermissionMode'}": { "codex": "full" } in data/config.json (Codex then runs every command it decides on, with no sandbox and no approvals; Claude keeps its own mode), or let its sandbox run (on Ubuntu 24.04 unprivileged user namespaces are restricted by AppArmor: kernel.apparmor_restrict_unprivileged_userns)` });
  }
  if (A.name === 'gemini') {
    const home = require('os').homedir(), fs = require('fs');
    let settings = ''; try { settings = fs.readFileSync(path.join(home, '.gemini', 'settings.json'), 'utf8'); } catch {}
    const ok = !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.GOOGLE_GENAI_USE_VERTEXAI || process.env.GOOGLE_GENAI_USE_GCA || /selectedType/.test(settings) || fs.existsSync(path.join(home, '.gemini', 'oauth_creds.json')));
    out.push({ name: 'Gemini CLI login', ok, detail: ok ? 'an auth method is set' : 'no auth method set', fix: 'run `gemini` once in a terminal and log in (or set GEMINI_API_KEY)' });
  }
  if (A.name === 'agy') {
    // (what it prints names the account's address: left out, a doctor's output gets pasted around)
    const st = run(cmd, ['login', '--status']);
    if (!st.error) out.push({ name: 'Antigravity login', ok: st.status === 0, detail: st.status === 0 ? 'signed in' : 'not signed in', fix: 'run `agy login` in a terminal (on a server without a browser: `agy login --no-browser`)' });
    // without the sandbox, auto mode asks about every command, in a terminal nobody watches
    const why = A.sandboxProblem(role);
    if (why) out.push({ name: 'Antigravity auto mode', ok: false, detail: `not available on this machine, so it would stop to ask at every command: ${why}`,
      fix: `set "${role === 'job' ? 'jobPermissionMode' : 'tutorPermissionMode'}": { "agy": "full" } in data/config.json (it then runs every command it decides on, with no sandbox and no questions; the other agents keep their own mode), or let its sandbox run (an AppArmor profile granting userns to agy, or sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0)` });
  }
  return out;
}

// -> [{ name, ok, detail, fix?, optional? }]
async function checks({ tests = false, agentName = null } = {}) {
  const out = [];
  const major = Number(process.versions.node.split('.')[0]);
  out.push({ name: 'Node 22+', ok: major >= 22, detail: `node ${process.versions.node}`, fix: 'install Node 22 or newer (https://nodejs.org, or `brew install node`)' });

  const git = run('git', ['--version']);
  out.push({ name: 'git', ok: !git.error && git.status === 0, detail: (git.stdout || '').trim() || 'not found',
    fix: 'install git (macOS: `xcode-select --install`); your learning data is versioned with it' });

  // the agents, the tutor's and the jobs' (one line each when they differ): skipped for the fake tutor (tests, demo)
  if (!process.env.LEARN_CLAUDE) {
    const Ag = require('./agent'), seen = new Set();
    for (const role of ['tutor', 'job']) {
      let A;
      // (the jobs' agent, when it is another one, only warns at a start: a logged-out Claude needed
      // only by the background jobs kept a Codex tutor from starting, #241; the job runner records
      // its failure for the learner's "Waiting on you" page)
      const job = role === 'job' ? { jobs: true } : {};
      try { A = Ag.agent(role, role === 'tutor' ? agentName : null); } catch (e) { out.push({ name: `agent config (${role})`, ok: false, detail: e.message, fix: `fix "${role === 'job' ? 'jobAgent' : 'tutorAgent'}" / "agent" in data/config.json, or --agent (docs/formats.md, "config.json")`, ...job }); continue; }
      if (seen.has(A.name)) continue;
      seen.add(A.name);
      out.push(...agentChecks(A, role).map(c => ({ ...c, ...job })));
    }
  }

  if (tests) {
    let chrome = null;
    try { chrome = (await import(path.join(S.CODE, 'test', 'lib', 'chrome.mjs'))).chromePath(); } catch {}
    out.push({ name: 'Chrome (tests only)', ok: !!chrome, optional: true, detail: chrome || 'not found', fix: 'install Chrome or Chromium, or set CHROME=/path/to/it' });
  }
  return out;
}

const HANDOFF = `Fix the ✗ lines and run bin/learn again, or let an agent sort it out: open Claude Code
(or any coding agent) in ${S.CODE} and say "read docs/setup.md and get this running".`;

function report(list) {
  return list.map(c => `  ${c.ok ? '✓' : c.optional ? '·' : c.jobs ? '!' : '✗'} ${c.name}: ${c.detail}${c.ok ? '' : `\n      → ${c.fix}`}`).join('\n');
}
const JOBS = 'The tutor runs; the background jobs (bin/learn away) need the ! lines fixed.';

// Before starting: prints and returns false when something the tutor needs is missing. What only
// the background jobs need is said, and the tutor starts.
async function ready({ agentName = null } = {}) {
  const list = await checks({ agentName });
  const warn = list.filter(c => !c.ok && c.jobs);
  if (list.every(c => c.ok || c.optional || c.jobs)) {
    if (warn.length) console.error(`learn: the background jobs' agent isn't ready.\n\n${report(warn)}\n\n${JOBS}\n`);
    return true;
  }
  console.error(`learn: not ready to start yet.\n\n${report(list)}\n\n${HANDOFF}`);
  return false;
}

async function cli() {
  const list = await checks({ tests: true });
  // the version: informational (an old or unknown one doesn't stop anything)
  try { const U = require('./update'); list.push({ name: 'version', ok: true, detail: U.line(await U.info()) }); } catch {}
  console.log(report(list));
  const bad = list.filter(c => !c.ok && !c.optional && !c.jobs), jobs = list.some(c => !c.ok && c.jobs);
  console.log(bad.length ? `\n${HANDOFF}` : jobs ? `\n${JOBS}` : `\nAll set${list.some(c => !c.ok) ? ' (the · line only matters for `bin/learn test`)' : ''}. Run bin/learn.`);
  if (bad.length || jobs) process.exitCode = 1;
}

module.exports = { checks, agentChecks, ready, cli };
