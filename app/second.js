// `bin/learn second-opinion <brief.md | -> [file…] [--agent x] [--model m]`: another model reads
// some files and says what it thinks; its answer is printed.
//
// Why: the learner's idea (#294, 2026-12-26). Models have different blind spots, so a review by one
// that didn't do the work can see what its author can't; and they were reluctant to have several
// models commit to the app, which could end in styles working against each other. So the second
// model only reads and answers: one agent stays responsible for what is changed.
//
// It gets copies of the files named, in an empty folder of its own, and no way to change anything
// (Codex may still run commands that only read, anywhere on the disk; agy and Claude can't run any), whatever permission mode config.json gives that agent as a tutor: letting it run
// commands was the person's decision for lessons, not for this. The files go to that model's
// company: name only what may go there.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const Ag = require('./agent');
const T = require('./tutors');

const modelArgs = m => (m ? ['--model', m] : []);
// How each CLI runs once without being able to act (seen 2026-12-26: agy 1.6.3 denies a command by
// itself when nobody can be asked, and its answer is then empty; codex-cli 0.177; Claude Code 2.1.358).
// Gemini CLI is left out: its only unattended mode approves everything.
const READ_ONLY = {
  agy: (p, m) => ['--no-server', ...modelArgs(m), '-p', p],
  codex: (p, m) => ['exec', '--skip-git-repo-check', '--ephemeral', '--color', 'never', '-s', 'read-only', ...modelArgs(m), p],
  claude: (p, m) => ['-p', p, ...modelArgs(m), '--tools', 'Read', '--strict-mcp-config'],
};
const LIMIT_MS = 20 * 60e3;

// the agent to ask when none is named: a ready one that doesn't run the jobs
function other() {
  const own = Ag.agent('job').name;
  return Object.keys(READ_ONLY).filter(n => n !== own).find(n => !T.problem(T.preset(n))) || null;
}

function ask({ agent = null, model = null, brief, files = [] }) {
  const name = agent || other();
  if (!name) throw new Error('no other agent is ready on this machine (bin/learn doctor); have an agent of your own that didn\'t do the work review it');
  if (!Object.hasOwn(READ_ONLY, name)) throw new Error(`--agent ${name}: one of ${Object.keys(READ_ONLY).join(', ')} (the others can't run without being allowed everything)`);
  if (model && !T.validModel(model)) throw new Error(`--model ${model}: not a model name`);
  if (!brief.trim()) throw new Error('the brief is empty: say what to look at and what for');
  const names = files.map(f => path.basename(f));
  const twice = names.find((n, i) => names.indexOf(n) !== i);
  if (twice) throw new Error(`two files are called ${twice}: give one another name`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-second-'));
  const clean = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} };
  let child;
  try {
    files.forEach((f, i) => fs.copyFileSync(f, path.join(dir, names[i])));
    const prompt = `${brief.trim()}\n\n---\nYou are asked for a second opinion. ${names.length ? `The files are in the current directory: ${names.join(', ')}. Read them with your file-reading tool, in full.` : ''} You can't run commands or change files here, and trying to ends your run: read, think, and answer in text. Say what you are sure of and what you only suspect.`;
    const A = T.preset(name), env = Ag.agentEnv({}, A);
    for (const k of Object.keys(env)) if (k.startsWith('LEARN_')) delete env[k];   // (nothing that leads to the live app)
    child = spawn(A.cmd(), READ_ONLY[name](prompt, model), { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) { clean(); throw e; }
  return new Promise((res, rej) => {
    let out = '', err = '', late = false;
    // stopped from outside (a tool's time limit): take the other model down too, and its copies
    for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(sig, () => { child.kill('SIGKILL'); clean(); process.exit(1); });
    const timer = setTimeout(() => { late = true; child.kill('SIGKILL'); }, LIMIT_MS);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => { clearTimeout(timer); clean(); rej(e); });
    child.on('close', code => {
      clearTimeout(timer); clean();
      if (late) return rej(new Error(`${name} did not finish in ${LIMIT_MS / 60e3} minutes`));
      if (code || !out.trim()) return rej(new Error(`${name} gave no answer (exit ${code}): ${(err || out).trim().slice(-600)}`));
      res({ name, text: out.trim() });
    });
  });
}

module.exports = { ask, other, READ_ONLY };
