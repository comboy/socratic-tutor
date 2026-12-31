// Which CLI agent is the tutor (interactive, in the terminal) and runs background jobs (headless).
//
// Default: Claude Code. Others, in <data>/config.json:
//
//   { "agent": "claude" }        (default) the tutor and the jobs
//   { "tutorAgent": "codex" }    the tutor only; the jobs stay on "agent"
//   { "jobAgent": "…" }          the jobs only
//   "codex", "gemini" and "agy" are built in (below); { "cmd": "x", "interactive": ["{prompt}"],
//   "headless": ["exec", "{prompt}"] } runs any other CLI.
// `bin/learn --agent codex [--model m]` picks the tutor's agent for one run, without editing JSON,
// and the learner picks one per course in the app (app/tutors.js, which decides who teaches).
//
// Why the tutor has a setting of its own: the learner tries other models as tutors while the
// maintenance run and its builders, which look after the whole system, stay on Claude (#225).
// When the agent does not report its context size, handoffs happen by
// message count (config "handoffMessages", default 80) instead of by tokens. Everything the tutor
// needs is in AGENTS.md and docs/, so any agent that can run shell commands can tutor.
// LEARN_CLAUDE overrides the command (tests use test/fake-tutor.mjs, which speaks Claude's flags);
// LEARN_CODEX, LEARN_GEMINI and LEARN_AGY the others'.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('./store');
const Md = require('./models');

// Permissions. The tutor runs in a terminal nobody watches (the learner is in the browser) and jobs
// run headless, so a permission prompt would stall either one. Both run in Claude Code's "auto"
// mode by default: it allows ordinary work (any tool, e.g. building a visualization) and blocks
// risky actions, without asking. Config: "tutorPermissionMode" / "jobPermissionMode" pick another
// mode, "tutorTools" / "jobTools" add an --allowedTools list, "tutorPermissions": "ask" leaves
// the tutor to Claude Code's own settings. A mode can be given per agent, as an object:
// "tutorPermissionMode": { "codex": "full" } runs a Codex tutor without its sandbox while a Claude
// tutor keeps "auto" (#238: each CLI has its own modes, and a machine where Codex's sandbox can't
// start shouldn't take Claude's guard away with it).
function perms(mode, tools) {
  return [...(mode ? ['--permission-mode', mode] : []), ...(tools?.length ? ['--allowedTools', ...tools] : [])];
}

// The model. config "tutorModel" / "jobModel" set one side, whatever agent runs it; "model" sets
// both sides that run the main agent ("agent", default Claude). A side on another CLI (tutorAgent,
// or `--agent`) doesn't get "model": "opus" means nothing to codex, which then runs its own default.
// An alias ("opus", "sonnet") follows the newest of its family, a full id pins one. Unset: the
// agent's default at the time, which changed under the learner once (they meant everything to run
// on Opus and found a smaller model had run for a day, 2026-12-02). The model a session actually
// used is read from its transcript (contextTokens; Claude only) and shown on the System page next
// to the one asked for, with a warning when they differ.
// A: the agent that side runs (default: the configured one for the role). A command line of one's
// own ({ "cmd": … }) has no place for a model: null.
function modelFor(role, A = null) {
  const c = S.config(), side = role === 'job' ? c.jobModel : c.tutorModel;
  let main = 'claude'; try { main = resolve(c.agent).name; } catch {}
  if (!A) try { A = agent(role); } catch {}
  if (A?.custom) return null;
  const m = side || ((A?.name || main) === main ? c.model : null);
  return typeof m === 'string' && m.trim() ? m.trim() : null;
}
// How hard the model thinks, for a CLI that takes a level (effortArgs below): config "tutorEffort" /
// "jobEffort", and "effort" for the sides that run the main agent, as with the model. null: the
// CLI's own setting. (agy has the level in the model's name; Gemini CLI has none.)
function effortFor(role, A = null) {
  const c = S.config(), side = role === 'job' ? c.jobEffort : c.tutorEffort;
  let main = 'claude'; try { main = resolve(c.agent).name; } catch {}
  if (!A) try { A = agent(role); } catch {}
  if (!A?.effortArgs) return null;
  const e = side || (A.name === main ? c.effort : null);
  return Md.validEffort(e) ? e : null;
}
// The level as it can be passed to that model (null: the agent's own default): one that came from config.json or
// an earlier choice may be one the model lacks, and Codex's API refuses that at every turn. Kept when the levels aren't known.
function fitEffort(A, model, e) {
  if (!A?.effortArgs || !e) return null;
  let has = null; try { const id = model || A.modelOf({}); has = id ? A.levels(id) : null; } catch {}
  return has && !has.includes(e) ? null : e;
}
// does a reported model id ("claude-opus-5-5") answer to the one asked for ("opus", "claude-opus-5-5", "opus[1m]")?
function modelMatches(asked, got) {
  if (!asked || !got) return true;
  const a = asked.toLowerCase().replace(/\[.*\]$/, ''), g = got.toLowerCase().replace(/\[.*\]$/, '');
  if (a === 'default') return true;
  return g === a || g.startsWith(a + '-') || g.split('-').includes(a) || g.includes(a);
}
const modelArgs = m => (m ? ['--model', m] : []);

const claude = {
  name: 'claude',
  cmd: () => process.env.LEARN_CLAUDE || 'claude',
  sessions: true,
  // kind: fresh | resume | handoff. Without MCP servers: the tutor never uses them, and their tool
  // lists cost context in every session (config "agentMcp": true keeps them).
  effortArgs: e => (e ? ['--effort', e] : []),
  interactive({ kind, id, resumeId, prompt, model, effort }) {
    const lean = S.config().agentMcp ? [] : ['--strict-mcp-config'];
    const sess = kind === 'resume' ? (resumeId ? ['--resume', resumeId] : ['--continue']) : ['--session-id', id];
    const c = S.config();
    const p = c.tutorPermissions === 'ask' ? [] : perms(modeOf('tutor', 'claude'), c.tutorTools);
    // "--" ends the options: --allowedTools takes any number of values and would swallow the prompt.
    return [...sess, ...modelArgs(model), ...this.effortArgs(effort), ...lean, ...p, '--', prompt];
  },
  // id: a session id of our choosing, so the run's transcript (the model it used, its tokens) can be found
  // Output as a stream of JSON events (progress() below turns them into the run's progress log);
  // the final message is the `result` event's text, the same text plain output would print.
  headless({ prompt, id, model, effort }) {
    const c = S.config();
    return ['-p', prompt, '--output-format', 'stream-json', '--verbose', ...(id ? ['--session-id', id] : []), ...modelArgs(model), ...this.effortArgs(effort), ...perms(modeOf('job', 'claude'), c.jobTools),
      ...(c.agentMcp ? [] : ['--strict-mcp-config'])];
  },
  progress: opts => streamReader(opts),
  // CLAUDECODE / CLAUDE_CODE_ENTRYPOINT: set inside a Claude Code session. Inherited (bin/learn run
  // from an agent's shell, as docs/setup.md suggests), they make the tutor's `claude` refuse to
  // start as a "nested session"; the tutor is a session of its own, in its own terminal or headless.
  env: () => ({ ENABLE_CLAUDEAI_MCP_SERVERS: S.config().agentMcp ? undefined : 'false', CLAUDECODE: undefined, CLAUDE_CODE_ENTRYPOINT: undefined }),
  contextTokens,
  lastActivity,
  answering,
  // models(): the ones offered in the app (app/tutors.js), as the CLI itself names them, not from
  // memory: ids come and go. [{ id, label, efforts: the levels it takes (absent: none),
  // of, effort: one level of the model `of` (agy, which has them as models of their own) }], and
  // Claude's with more (app/models.js, which says where that list comes from).
  models: () => Md.claudeModels(claudeHome(), () => (String(require('child_process').spawnSync(claude.cmd(), ['--version'], { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'] }).stdout || '').match(/^\d+(\.\d+)+/) || [])[0] || null),
  levels: id => Md.entry(Md.claudeModels(claudeHome()), id)?.efforts || null,
  efforts: Md.EFFORTS,   // (of a model it can't tell the levels of)
  // the model a session runs: the one its transcript reports, else the one it was started with
  modelOf: sess => contextTokens(sess?.id)?.model || sess?.model || null,
};

// ---------- other CLIs ----------
// Neither accepts a session id from the launcher or provides progress lines for a job. What they need
// to tutor: run shell commands without anyone approving them (the terminal is unwatched), reach
// the local server (bin/learn talks to it over 127.0.0.1) and write the data home, which may lie
// outside the code checkout they run in.
const dataDirs = () => [S.ROOT, ...(S.LEARNER_OUTSIDE ? [S.LEARNER] : [])].map(d => S.realish(d)).filter(d => !S.inside(d, S.realish(S.CODE)));
// the permission mode a side asks for of an agent (config "tutorPermissionMode" / "jobPermissionMode":
// one mode for whatever agent runs that side, or { "<agent>": mode } per agent, the rest on "auto")
const modeOf = (role, name) => {
  const c = S.config(), m = role === 'job' ? c.jobPermissionMode : c.tutorPermissionMode;
  return String((m && typeof m === 'object' ? m[name] : m) || 'auto');
};
const FULL = /^(full|bypass|bypassPermissions|yolo|danger-full-access)$/i;
// a CLI's own list of models: the lines of its output that look like one
const listed = (cmd, args, re) => (require('child_process').spawnSync(cmd, args, { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'ignore'] }).stdout || '')
  .split('\n').map(l => l.trim().match(re)).filter(Boolean).map(m => ({ id: m[1], label: m[2] }));
const readText = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

// Codex (OpenAI's CLI; flags as of codex-cli 0.171). Permissions: by default its workspace-write
// sandbox with network on (for the local server) and --approve-for-me, which sends what the
// sandbox would stop to Codex's automatic reviewer instead of a person: the nearest thing to
// Claude Code's auto mode. "full" (tutorPermissionMode / jobPermissionMode, best per agent:
// { "codex": "full" }) runs it without a sandbox or approvals, for machines where the sandbox can't
// start: on Ubuntu 24.04 its bwrap fails ("setting up uid map: Permission denied"), so every
// command fails; `bin/learn doctor` tries the sandbox and says so (2026-12-10).
function codexPerms(role) {
  return FULL.test(modeOf(role, 'codex')) ? ['--dangerously-bypass-approvals-and-sandbox']
    : ['--approve-for-me', '-c', 'sandbox_workspace_write.network_access=true'];   // (--approve-for-me sets the sandbox: with -s it is refused)
}
const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
// The commands Codex runs may not get the environment codex itself was started with: codex-cli
// 0.171 can hand them to a shared app-server process started earlier, elsewhere, with its own
// environment (seen 2026-12-11: the tutor's `bin/learn wait` ran without LEARN_HOME, LEARN_PORT
// and LEARN_SESSION, so it listened on another data home and the learner's message sat unanswered).
// So the LEARN_* variables (the ones the launcher or job runner adds: env) are also set through
// Codex's own shell_environment_policy, which applies wherever the command runs. Also seen then:
// that first session, its TUI killed, went on running (and answering) inside the shared process;
// the sessions started with these overrides ran their commands as the TUI's children and ended
// with it, handoffs included. Why they differed is not known: watch for two tutors answering.
function codexEnv(env = {}) {
  const v = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => /^LEARN_/.test(k))), LEARN_HOME: S.ROOT, LEARN_PORT: String(S.PORT), ...env };
  return Object.entries(v).filter(([k, x]) => /^LEARN_[A-Z_]+$/.test(k) && x != null).flatMap(([k, x]) => ['-c', `shell_environment_policy.set.${k}=${JSON.stringify(String(x))}`]);
}
// An idle Codex tutor is not free (#252). Codex has no "run in the background and tell me when it
// ends": it starts `bin/learn wait` as a terminal and polls it, and every poll is a model turn that
// sends its whole context again. In the 2026-12-11 test sessions (~/.codex/sessions, codex-cli
// 0.171, code mode) a poll was write_stdin with yield_time_ms 60000 inside an exec cell that
// yields at ~30 s, then a `wait` on the cell: two turns a minute while the learner is away, each
// 27-32K input tokens there (50-70K in a real lesson), so 3-8M tokens an idle hour, mostly cached,
// against the learner's ChatGPT allowance. The same sessions show a poll ending as soon as `wait`
// does (a write_stdin asked for 60 s returned after 3, when the message came; a cell `wait` asked
// for 20 s, after 14.5), so a long poll costs nothing in speed. Its ceiling is
// background_terminal_max_timeout (300000 ms by default; a real config key: a string there is
// refused); an hour here, and the prompt (waitHint, app/launcher.js) asks for polls that long, so
// an idle hour is a few turns instead of ~120. Seen on the first real lesson (2026-12-14, codex-cli
// 0.177, #257): all 15 polls asked for an hour in the cell and in write_stdin and returned only when
// `wait` ended (a message), after up to 570 s, past the old 300 s ceiling; no poll came back empty,
// so the idle stretches cost no turns. An hour-long idle stretch hasn't been seen yet.
const CODEX_POLL_MS = 3600000;
const codexList = () => JSON.parse(readText(path.join(codexHome(), 'models_cache.json')) || '{}').models || [];
const codex = {
  name: 'codex',
  cmd: () => process.env.LEARN_CODEX || 'codex',
  sessions: false,
  // (no flag of its own for it, codex-cli 0.177; an unknown level is refused by the API at every turn: only what its list has)
  effortArgs: e => (e ? ['-c', `model_reasoning_effort=${JSON.stringify(e)}`] : []),
  interactive: ({ prompt, model, effort, env }) => [...modelArgs(model), ...codex.effortArgs(effort), ...codexPerms('tutor'), ...codexEnv(env), '-c', `background_terminal_max_timeout=${CODEX_POLL_MS}`, ...dataDirs().flatMap(d => ['--add-dir', d]), prompt],
  waitHint: `Codex: start \`bin/learn wait\` with exec_command (do your bookkeeping meanwhile if any is left), then poll it with write_stdin (chars "") and yield_time_ms ${CODEX_POLL_MS}, an hour, the longest this run allows; in an exec cell, give the cell the same (\`// @exec: {"yield_time_ms": ${CODEX_POLL_MS}}\`), and the same to any \`wait\` tool call on that cell. A poll returns the moment \`bin/learn wait\` ends, so the learner waits no longer; but every poll sends your whole context again against their quota: polls of a minute cost millions of tokens per idle hour.`,
  // `exec` prints its last message on stdout (the report) and its progress on stderr (the log)
  headless: ({ prompt, model, effort, env }) => ['exec', '--skip-git-repo-check', '--color', 'never', ...modelArgs(model), ...codex.effortArgs(effort), ...codexPerms('job'), ...codexEnv(env), ...dataDirs().flatMap(d => ['--add-dir', d]), prompt],
  env: () => ({ CLAUDECODE: undefined, CLAUDE_CODE_ENTRYPOINT: undefined }),
  bindThread: bindCodexThread,
  contextTokens: codexContext,
  // the list it keeps for its own model menu, in its order
  models: () => codexList()
    .filter(m => m.visibility === 'list').sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99)).map(m => ({ id: m.slug, label: m.display_name || m.slug,
      efforts: codex.levels(m.slug) || [] })),
  // (of any it lists, the hidden ones too)
  levels: id => { const l = codexList().find(m => m.slug === id)?.supported_reasoning_levels; return Array.isArray(l) ? l.map(x => x?.effort).filter(Md.validEffort) : null; },
  // asked for, else the default in its config.toml (a top-level `model = "…"`)
  modelOf: sess => sess?.model || (readText(path.join(codexHome(), 'config.toml')).split(/^\[/m)[0].match(/^\s*model\s*=\s*"([^"]+)"/m) || [])[1] || null,
  // the sandbox a tutor would get, tried on `true` (doctor): null when it works or isn't used, else why not
  sandboxProblem(role = 'tutor') {
    if (FULL.test(modeOf(role, 'codex'))) return null;
    const r = require('child_process').spawnSync(this.cmd(), ['sandbox', '-c', 'sandbox_mode="workspace-write"', '-c', 'sandbox_workspace_write.network_access=true', 'true'], { encoding: 'utf8', timeout: 20000, cwd: S.CODE });
    if (r.error || r.status === 0) return null;   // (not found: the check above says so; a codex without `sandbox`: can't tell)
    const why = `${r.stderr || ''}${r.stdout || ''}`.trim().split('\n').pop();
    return /unrecognized|unexpected argument|Usage:/i.test(why) ? null : why || `exit ${r.status}`;
  },
};

// Gemini CLI (flags as of 0.73). It has no guarded unattended mode: "default" and "auto_edit" stop
// at every shell command for a person, so the tutor runs in "yolo" (every action allowed; set
// tutorPermissionMode to another --approval-mode to change it). --skip-trust: an untrusted folder
// would otherwise stop at a question in a terminal nobody watches.
const geminiMode = role => { const m = modeOf(role, 'gemini'); return /^(default|auto_edit|plan|yolo)$/.test(m) ? m : 'yolo'; };
const gemini = {
  name: 'gemini',
  cmd: () => process.env.LEARN_GEMINI || 'gemini',
  sessions: false,
  interactive: ({ prompt, model }) => [...modelArgs(model), '--approval-mode', geminiMode('tutor'), '--skip-trust', ...dataDirs().flatMap(d => ['--include-directories', d]), '-i', prompt],
  headless: ({ prompt, model }) => [...modelArgs(model), '--approval-mode', geminiMode('job'), '--skip-trust', ...dataDirs().flatMap(d => ['--include-directories', d]), '-p', prompt],
  env: () => ({ CLAUDECODE: undefined, CLAUDE_CODE_ENTRYPOINT: undefined }),
  contextTokens: () => null,
  models: () => listed(gemini.cmd(), ['--list-models'], /^(\S+) \((.+)\)$/),
  modelOf: sess => { if (sess?.model) return sess.model; try { const m = JSON.parse(readText(path.join(os.homedir(), '.gemini', 'settings.json')) || '{}').model; return (typeof m === 'string' ? m : m?.name) || null; } catch { return null; } },
};

// Antigravity CLI (`agy`, Google's; flags as of 1.6.3, all of this seen in real runs on Linux,
// 2026-12-24, unless it says otherwise).
// - Permissions: --mode auto runs commands in its terminal sandbox and has a second agent review
//   what would leave it, asking a person about the rest. Where the sandbox can't start (Ubuntu
//   24.04's AppArmor rule on user namespaces, as with Codex) it says so and falls back to asking
//   about every command: the tutor's first `bin/learn wait` then sits at a prompt nobody sees.
//   sandboxProblem() tells the doctor. How auto does with a working sandbox is not known.
//   "full" (tutorPermissionMode: { "agy": "full" }) runs without the sandbox or questions.
// - The folder it runs in must be one the person has said they trust (asked once, at the first
//   `agy` there): a question in the terminal too.
// - --no-server: the session is this process and not a shared `agy server` that may have been
//   started elsewhere with another environment (what bit Codex, codexEnv above). Its commands are
//   its children with our LEARN_*, and SIGTERM on it ends a background `bin/learn wait` too.
// - A background command wakes the model when it ends, with its output. Output over ~10 KB comes
//   with its middle cut out and the path of the whole: the first tutor tried read the two ends of
//   `resume` and taught from those, so the hint says to read the file.
// - Its ANTIGRAVITY_* variables name the conversation a command belongs to: not passed on to a
//   tutor started from inside another agy session.
const AGY_ENV = ['CONVERSATION_ID', 'ROOT_CONVERSATION_ID', 'TRAJECTORY_ID', 'LS_ADDRESS', 'CSRF_TOKEN', 'PROJECT_ID', 'AGENT', 'AGENTAPI_EXE', 'SOURCE_METADATA'];
const agyDir = () => path.join(os.homedir(), '.gemini', 'antigravity-cli');
const agyPerms = role => (FULL.test(modeOf(role, 'agy')) ? ['--dangerously-skip-permissions'] : ['--mode', 'auto']);
// Why agy's auto mode can't have its sandbox here, or null. The same rule agy reads (its warning
// names it); an AppArmor profile that lets agy through is looked for by name, so it isn't refused.
function usernsProblem(sysctl = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns', profiles = '/etc/apparmor.d') {
  if (readText(sysctl).trim() !== '1') return null;
  try { if (fs.readdirSync(profiles).some(f => /agy|antigravity/i.test(f))) return null; } catch {}
  return 'AppArmor restricts unprivileged user namespaces (kernel.apparmor_restrict_unprivileged_userns = 1)';
}
const agy = {
  name: 'agy',
  cmd: () => process.env.LEARN_AGY || 'agy',
  sessions: false,
  interactive: ({ prompt, model }) => ['--no-server', ...modelArgs(model), ...agyPerms('tutor'), ...dataDirs().flatMap(d => ['--add-dir', d]), '-i', prompt],
  headless: ({ prompt, model }) => ['--no-server', ...modelArgs(model), ...agyPerms('job'), ...dataDirs().flatMap(d => ['--add-dir', d]), '-p', prompt],
  waitHint: 'Antigravity: a command\'s output over ~10 KB reaches you with its middle cut out and the path of a file with all of it. `bin/learn resume` is always that long: read that file to its end before you reply (and the rest of any guide a read cut short). Start `bin/learn wait` with run_command and WaitMsBeforeAsync 500, so it goes to the background; then end your turn with no further tool call. You are woken with its output when it ends. Do not poll it (manage_task, command_status, schedule): every poll sends your whole context again.',
  sandboxProblem: (role = 'tutor') => (FULL.test(modeOf(role, 'agy')) ? null : usernsProblem()),
  env: () => ({ CLAUDECODE: undefined, CLAUDE_CODE_ENTRYPOINT: undefined, ...Object.fromEntries(AGY_ENV.map(k => ['ANTIGRAVITY_' + k, undefined])) }),
  bindThread: bindAgyThread,
  contextTokens: agyContext,
  // "gemini-4-neon-high	Gemini Neon (High)": a model per level; the app shows them as one with its levels
  models: () => listed(agy.cmd(), ['models'], /^(\S+)\t(.+)$/).map(m => {
    const e = (m.id.match(/-(none|minimal|low|medium|high|xhigh|max)$/) || [])[1], of = e && (m.label.match(/^(.+) \([^()]+\)$/) || [])[1];
    return of ? { ...m, of, effort: e } : m;
  }),
  lastActivity: id => { try { return fs.statSync(agyTranscript(id)).mtimeMs; } catch { return null; } },
  answering: agyAnswering,
  modelOf: sess => { const m = agyContext(sess?.id)?.model || sess?.model; if (m) return m; try { return JSON.parse(readText(path.join(agyDir(), 'settings.json')) || '{}').model || null; } catch { return null; } },
};

function generic(spec) {
  const fill = (arr, prompt) => (arr || ['{prompt}']).map(a => a.replace('{prompt}', prompt));
  return {
    name: spec.name || spec.cmd,
    custom: true,
    cmd: () => spec.cmd,
    sessions: false,
    interactive: ({ prompt }) => fill(spec.interactive, prompt),
    headless: ({ prompt }) => fill(spec.headless || spec.interactive, prompt),
    env: () => spec.env || {},
    contextTokens: () => null,
    modelOf: sess => sess?.model || null,
  };
}

// ---------- a headless run's progress, from Claude Code's stream-json output ----------
// The learner asked to see that a background run is doing something, and what (2026-12-03): with
// plain output nothing arrives until the end, so an hour of work looked the same as a hung run.
// Each event becomes at most one short line, { role, text }: role is the run's own name for the
// main session and the description of the agent for its subagents' events (they carry
// parent_tool_use_id). Only descriptions, tool names and file names go into a line, never a
// command, a file's contents or a tool's output: those can hold tokens, and the log is for a
// glance. Unknown events are skipped, so a newer Claude Code that adds some costs nothing.
// feed(chunk) -> lines; end() -> lines; result() -> the final message (null if none came);
// a line of stdout that isn't JSON (a wrapper's) is kept as a line of its own.
function streamReader({ role = 'job', cwd = process.cwd() } = {}) {
  let rest = '', result = null, lastText = '', plain = '';
  const agents = new Map(), ended = new Set(), bg = new Set(), shells = new Map();   // Agent tool_use id -> description; agents whose end was logged; started in the background; Bash tool_use id -> { role, what }
  const clip = (s, n = 300) => { s = String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const file = p => { if (!p) return ''; const r = path.relative(cwd, String(p)); return r && !r.startsWith('..') && !path.isAbsolute(r) ? r : String(p).replace(os.homedir(), '~'); };
  const roleOf = parent => (parent ? agents.get(parent) || 'agent' : role);
  const host = u => { try { return new URL(u).host; } catch { return ''; } };
  function tool(b) {
    const i = b.input || {}, n = b.name || 'tool';
    switch (n) {
      case 'Bash': return i.description ? clip(i.description) : 'runs a command';
      case 'Read': return `Read ${file(i.file_path)}`;
      case 'Edit': case 'MultiEdit': return `Edit ${file(i.file_path)}`;
      case 'Write': return `Write ${file(i.file_path)}`;
      case 'NotebookEdit': return `Edit ${file(i.notebook_path)}`;
      case 'Grep': return `Search for "${clip(i.pattern, 40)}"${i.path ? ` in ${file(i.path)}` : ''}`;
      case 'Glob': return `Find files ${clip(i.pattern, 60)}`;
      case 'WebFetch': return `Fetch a page from ${host(i.url) || 'the web'}`;
      case 'WebSearch': return `Search the web: ${clip(i.query, 80)}`;
      case 'TodoWrite': { const t = (i.todos || []).find(x => x.status === 'in_progress'); return t ? `Now: ${clip(t.activeForm || t.content)}` : null; }
      case 'Skill': return `Skill ${clip(i.skill || i.command, 40)}`;
      case 'Monitor': return i.description ? `Waits: ${clip(i.description)}` : 'Waits for something';
      case 'SubagentHandback': return 'Reports back';
      case 'ToolSearch': return null;
      default: return /^mcp__/.test(n) ? `Uses ${n.split('__').slice(1).join(' ')}` : `Uses ${n}`;
    }
  }
  function agentEnd(id, status) {
    if (!id || !agents.has(id) || ended.has(id)) return [];
    ended.add(id);
    return [{ role, text: `agent ${status === 'completed' || status === 'done' ? 'done' : status}: ${agents.get(id)}` }];
  }
  function event(d) {
    const out = [], who = roleOf(d.parent_tool_use_id);
    if (d.type === 'system') {
      if (d.subtype === 'init' && !d.parent_tool_use_id) out.push({ role, text: `started${d.model ? ` (model ${d.model})` : ''}` });
      // (a shell command that runs on is a task too, and its description can be the command itself, which
      // must not reach the log: only an agent's is taken, and a command's end by the words it was given)
      else if (d.subtype === 'task_started' && d.tool_use_id && !agents.has(d.tool_use_id) && !shells.has(d.tool_use_id) && /agent/.test(d.task_type || '')) {
        agents.set(d.tool_use_id, clip(d.description || 'agent', 90)); if (d.is_backgrounded) bg.add(d.tool_use_id);
        out.push({ role: who, text: `agent started${d.is_backgrounded ? ' in the background' : ''}: ${agents.get(d.tool_use_id)}` });
      } else if (d.subtype === 'task_started' && shells.has(d.tool_use_id)) {
        const s = shells.get(d.tool_use_id); s.task = true; if (d.is_backgrounded) s.bg = true;   // (sent there by itself, when it took long)
      } else if (d.subtype === 'task_notification' && shells.has(d.tool_use_id)) {
        const s = shells.get(d.tool_use_id); shells.delete(d.tool_use_id);
        if (s.bg) out.push({ role: s.role, text: `background command ${/^(completed|done)$/.test(d.status || 'done') ? 'done' : d.status}: ${s.what}` });
      } else if (d.subtype === 'task_notification') out.push(...agentEnd(d.tool_use_id, d.status || 'done'));
      else if (/retry/i.test(d.subtype || '')) out.push({ role: who, text: `the API did not answer, retrying${d.attempt ? ` (attempt ${d.attempt})` : ''}` });
    } else if (d.type === 'rate_limit_event') {
      const r = d.rate_limit_info || {};
      if (r.status && r.status !== 'allowed' && r.status !== 'allowed_warning') out.push({ role, text: `rate limited${r.resetsAt ? ` until ${new Date(r.resetsAt * 1000).toTimeString().slice(0, 5)}` : ''}` });
    } else if (d.type === 'assistant') {
      for (const b of d.message?.content || []) {
        if (b.type === 'text') { const t = clip(String(b.text || '').split('\n').find(l => l.trim()) || ''); if (t) out.push({ role: who, text: t }); if (!d.parent_tool_use_id && b.text?.trim()) lastText = b.text.trim(); }
        else if (b.type === 'tool_use' && (b.name === 'Agent' || b.name === 'Task')) {
          if (!agents.has(b.id)) { agents.set(b.id, clip(b.input?.description || b.input?.subagent_type || 'agent', 90)); if (b.input?.run_in_background) bg.add(b.id); out.push({ role: who, text: `agent started${b.input?.run_in_background ? ' in the background' : ''}: ${agents.get(b.id)}` }); }
        } else if (b.type === 'tool_use') { if (b.name === 'Bash') shells.set(b.id, { role: who, what: tool(b), bg: !!b.input?.run_in_background }); const t = tool(b); if (t) out.push({ role: who, text: t }); }
      }
    } else if (d.type === 'user') {
      // (a command that ended at once: nothing more comes of it)
      for (const b of Array.isArray(d.message?.content) ? d.message.content : []) { const s = b.type === 'tool_result' && shells.get(b.tool_use_id); if (s && !s.bg && !s.task) shells.delete(b.tool_use_id); }
      for (const b of Array.isArray(d.message?.content) ? d.message.content : []) if (b.type === 'tool_result' && agents.has(b.tool_use_id) && !bg.has(b.tool_use_id)) out.push(...agentEnd(b.tool_use_id, b.is_error ? 'failed' : 'done'));
    } else if (d.type === 'result' && !d.parent_tool_use_id) {
      if (typeof d.result === 'string') result = d.result;
      const s = d.duration_ms ? Math.round(d.duration_ms / 1000) : null, took = s == null ? '' : s < 120 ? ` after ${s} s` : ` after ${Math.round(s / 60)} min`;
      out.push({ role, text: d.is_error || /^error/.test(d.subtype || '') ? `ended with an error${d.subtype && d.subtype !== 'success' ? ` (${d.subtype})` : ''}: ${clip(d.result || (d.errors || []).join('; '), 120)}` : `finished${took}${d.num_turns ? `, ${d.num_turns} turns` : ''}` });
    }
    return out;
  }
  function lines(text) {
    const out = [];
    for (const l of text.split('\n')) {
      if (!l.trim()) continue;
      let d = null; if (l.startsWith('{')) try { d = JSON.parse(l); } catch {}
      if (d && typeof d === 'object' && d.type) { try { out.push(...event(d)); } catch {} }
      // (a line that starts like an event and doesn't parse: one cut off mid-write, possibly the whole report so far)
      else if (l.startsWith('{')) out.push({ role: null, text: '(an incomplete event)' });
      else { plain += l + '\n'; out.push({ role: null, text: clip(l, 300) }); }
    }
    return out;
  }
  return {
    feed(chunk) { const parts = (rest + chunk).split('\n'); rest = parts.pop(); return lines(parts.join('\n')); },
    end() { const r = rest; rest = ''; return lines(r); },
    // the final message: the result event's text; without one (the run was cut off), the main session's last words or what came as plain text
    result() { return result ?? (lastText || plain || null); },
  };
}

const PRESETS = { claude, codex, gemini, agy };
function resolve(a) {
  if (!a) return claude;
  if (typeof a === 'string' && PRESETS[a.trim().toLowerCase()]) return PRESETS[a.trim().toLowerCase()];
  if (a && typeof a === 'object' && a.cmd) return PRESETS[a.cmd] && !a.interactive ? PRESETS[a.cmd] : generic(a);
  throw new Error(`unknown agent ${JSON.stringify(a)} (use ${Object.keys(PRESETS).map(n => `"${n}"`).join(', ')} or {"cmd": …, "interactive": […], "headless": […]})`);
}
// role: 'tutor' | 'job'. override: a name or spec that wins over config.json (`bin/learn --agent`).
function agent(role = 'tutor', override = null) {
  const c = S.config(), a = override || (role === 'job' ? c.jobAgent : c.tutorAgent) || c.agent;
  try { return resolve(a); } catch (e) { throw new Error(`${override ? '--agent' : 'config.json'}: ${e.message}`); }
}
// The agent a tutor session runs, by the name its launcher wrote in state/session.json: it may have
// been started with `--agent`, or config.json changed since. Unknown name: the configured tutor's.
function sessionAgent(sess) {
  const n = sess?.agent, c = S.config();
  if (!n) return agent('tutor');
  for (const a of [c.tutorAgent, c.agent, c.jobAgent]) { try { if (a && resolve(a).name === n) return resolve(a); } catch {} }
  return PRESETS[n] || agent('tutor');
}
// Who writes a tutor entry: { agent, model } of the session posting it (LEARN_SESSION, which the
// launcher gives the tutor), or null for a post from anywhere else (a job, a hand). Kept on the
// journal entry: with several models tutoring, which one wrote a message is part of the record
// (the learner, #225), and the model can change under a session (an alias moving on).
function author(sessionId = process.env.LEARN_SESSION) {
  if (!sessionId) return null;
  let sess = null; try { sess = JSON.parse(fs.readFileSync(path.join(S.STATE, 'session.json'), 'utf8')); } catch {}
  if (!sess || sess.id !== sessionId) return null;
  const A = sessionAgent(sess);
  let model = null; try { model = A.modelOf ? A.modelOf(sess) : sess.model || null; } catch {}
  return { agent: A.name, ...(model ? { model } : {}), ...(sess.effort ? { effort: sess.effort } : {}),
    // for who teaches the course next (app/tutors.js lastUsed): the model it was started with ('': the agent's
    // own default), which is what starts the same one again, unless that was only config.json's; and whether it
    // only stands in for the course's own tutor, which could not start
    ...(sess.why && sess.why !== 'config' ? { asked: sess.model || '' } : {}), ...(sess.instead ? { standIn: true } : {}) };
}
function agentEnv(extra = {}, A = agent()) {
  const env = { ...process.env, ...A.env(), ...extra };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];   // undefined: not passed on
  return env;
}

// Codex assigns its own thread id. Only the tutor's listener knows both ids. Choosing
// the newest file would count a background job or subagent as the tutor (#271).
// Codex puts CODEX_THREAD_ID in every command's environment (seen 2026-12-15, codex-cli 0.177:
// a subagent's command printed its own thread id, the one in its rollout's name), and its
// rollouts are ~/.codex/sessions/<local start date>/rollout-<local time>-<thread id>.jsonl.
const codexBinding = path.join(S.STATE, 'codex-thread.json');
function bindCodexThread(session) {
  const thread = process.env.CODEX_THREAD_ID;
  if (!session.id || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(thread)) return;
  // Rollouts are filed by local start date. Include adjacent days for midnight
  // launches and timezone differences. A lesson can keep running for days.
  for (const offset of [0, -1, 1]) {
    const day = new Date(Date.parse(session.startedAt) + offset * 86400000).toISOString().slice(0, 10).replaceAll('-', '/');
    let files;
    try { files = fs.readdirSync(path.join(codexHome(), 'sessions', day)); } catch { continue; }
    const file = files.find(f => f.startsWith('rollout-') && f.endsWith('-' + thread + '.jsonl'));
    if (!file) continue;
    // a subagent the tutor started inherits LEARN_SESSION but has its own thread (its session_meta
    // names a parent_thread_id): its `wait`, if it ran one, must not take the tutor's meter
    if (/"parent_thread_id"/.test(head(path.join(codexHome(), 'sessions', day, file), 4096))) return;
    S.writeJSON(codexBinding, { id: session.id, day, file });
    return;
  }
}
function head(f, n) {
  let fd;
  try { fd = fs.openSync(f, 'r'); const b = Buffer.alloc(n); return b.toString('utf8', 0, fs.readSync(fd, b, 0, n, 0)); } catch { return ''; } finally { if (fd != null) fs.closeSync(fd); }
}
function codexContext(id) {
  let link;
  try { link = JSON.parse(fs.readFileSync(codexBinding, 'utf8')); } catch { return null; }
  if (!id || link?.id !== id || !/^\d{4}\/\d\d\/\d\d$/.test(link.day) || !/^rollout-[0-9T-]+-[a-f0-9-]+\.jsonl$/.test(link.file)) return null;
  const file = path.join(codexHome(), 'sessions', link.day, link.file);
  return lastUsage(file, '"token_count"', d => {
    if (d.type !== 'event_msg' || d.payload?.type !== 'token_count') return;
    // last_token_usage is the last model call: its input_tokens already include the cached ones
    // (OpenAI counts cached_input_tokens inside input_tokens), so total_tokens = input + output
    // is the context. total_token_usage sums every call, idle polls too: in the 2026-12-14
    // lesson (codex-cli 0.177) it ended at 3.27M while the context was 66K of a 258K window.
    const info = d.payload.info, tokens = info?.last_token_usage?.total_tokens;
    if (!Number.isSafeInteger(tokens) || tokens <= 0) return;
    return { tokens, model: null, window: info.model_context_window };
  });
}

// Antigravity names the conversation in every command's environment (ANTIGRAVITY_CONVERSATION_ID;
// a subagent's own, with the tutor's as ANTIGRAVITY_ROOT_CONVERSATION_ID), and keeps a transcript
// per conversation under its data dir. As with Codex, the tutor's `wait` links the two ids.
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const agyBinding = path.join(S.STATE, 'agy-thread.json');   // (state/session.json's id -> the conversation)
function bindAgyThread(session) {
  const e = process.env, conversation = e.ANTIGRAVITY_CONVERSATION_ID, root = e.ANTIGRAVITY_ROOT_CONVERSATION_ID;
  if (!session.id || !UUID.test(conversation) || (root && root !== conversation)) return;
  S.writeJSON(agyBinding, { id: session.id, conversation, dir: e.ANTIGRAVITY_APP_DATA_DIR || agyDir() });
}
function agyTranscript(id) {
  let link; try { link = JSON.parse(fs.readFileSync(agyBinding, 'utf8')); } catch { return null; }
  if (!id || link?.id !== id || !UUID.test(link.conversation) || typeof link.dir !== 'string') return null;
  return path.join(link.dir, 'brain', link.conversation, '.system_generated', 'logs', 'transcript.jsonl');
}
function agyContext(id) {
  return lastUsage(agyTranscript(id), '"input_tokens"', d => {
    if (d.type !== 'PLANNER_RESPONSE' || !Number.isSafeInteger(d.input_tokens)) return;
    // input_tokens leaves out the cached ones, unlike OpenAI's: one session's turns went 39677 + 0,
    // 8092 + 39675, 2467 + 45718, 3814 + 47835 (input + cache_read), so the context is the sum
    const tokens = d.input_tokens + (d.cache_read_tokens || 0) + (d.output_tokens || 0);
    return tokens > 0 ? { tokens, model: d.model || null } : undefined;
  });
}
// its last line: a turn of the model that called no tool is the end of its answer; anything else
// (a tool's result, a message, the notice that woke it, a call under way) is work in hand
function agyAnswering(id) { return lastLine(agyTranscript(id), d => !(d.type === 'PLANNER_RESPONSE' && !d.tool_calls?.length)); }

// ---------- context size from the Claude Code transcript ----------
// (~/.claude/projects/*/<session id>.jsonl): the last assistant turn's input + cache + output tokens.
const transcriptCache = new Map();
function claudeHome() { return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'); }
function findTranscript(id) {
  if (!id) return null;
  const hit = transcriptCache.get(id);
  if (hit && fs.existsSync(hit)) return hit;
  const projects = path.join(claudeHome(), 'projects');
  let dirs = [];
  try { dirs = fs.readdirSync(projects); } catch { return null; }
  for (const d of dirs) {
    const f = path.join(projects, d, id + '.jsonl');
    if (fs.existsSync(f)) { transcriptCache.set(id, f); return f; }
  }
  return null;
}
// -> { tokens, model } or null when unknown (no transcript yet, or not a real claude)
function contextTokens(id) {
  return lastUsage(findTranscript(id), '"usage"', d => {
    if (d.type !== 'assistant' || d.isSidechain || !d.message?.usage) return;
    const u = d.message.usage;
    const tokens = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.output_tokens || 0);
    return { tokens, model: d.message.model || null };
  });
}
// Read a bounded tail, tolerating a partial line while the agent is writing.
function lastUsage(f, marker, extract) {
  if (!f) return null;
  let fd;
  try {
    fd = fs.openSync(f, 'r');
    const size = fs.fstatSync(fd).size, n = Math.min(size, 512 * 1024);
    const buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, size - n);
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes(marker)) continue;
      let d; try { d = JSON.parse(lines[i]); } catch { continue; }
      const usage = d && extract(d);
      if (usage) return usage;
    }
  } catch {} finally { if (fd != null) fs.closeSync(fd); }
  return null;
}

// When the session last wrote to its transcript, or one of its subagents to theirs (ms; null when
// there's no transcript). A working agent writes every tool call and result; one whose turn has
// ended, or that sits at a prompt, writes nothing. A single command that runs for minutes in the
// foreground looks the same as idle, so whoever reads this should allow for that.
function lastActivity(id) {
  const f = findTranscript(id);
  if (!f) return null;
  let t = 0;
  try { t = fs.statSync(f).mtimeMs; } catch { return null; }
  const sub = path.join(f.replace(/\.jsonl$/, ''), 'subagents');
  try { for (const n of fs.readdirSync(sub)) if (n.endsWith('.jsonl')) { try { t = Math.max(t, fs.statSync(path.join(sub, n)).mtimeMs); } catch {} } } catch {}
  return t;
}

// Is the model answering something right now? The transcript's last line says, when it can be
// read: a user line (a tool's result, a message, a background task's notice) is what the model is
// answering, so it is at work however long it has been silent (a long term page is written as one
// block, 20-60 s with no line). -> true / false, or null when unknown (no transcript, another CLI)
function answering(id) {
  return lastLine(findTranscript(id), d => (d.type === 'user' ? true : d.type === 'assistant' ? false : null));
}
// what `read` makes of the transcript's last line it has an answer for (not null)
function lastLine(f, read) {
  if (!f) return null;
  try {
    const fd = fs.openSync(f, 'r'), size = fs.fstatSync(fd).size, n = Math.min(size, 256e3), buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, size - n); fs.closeSync(fd);
    const lines = buf.toString('utf8').split('\n').filter(l => l.trim());
    for (let i = lines.length - 1; i >= 0; i--) {
      let d; try { d = JSON.parse(lines[i]); } catch { continue; }
      const r = read(d); if (r != null) return r;
    }
  } catch {}
  return null;
}

// What a session has used so far, summed over its transcript (and its subagents' transcripts):
// { turns, input, cacheWrite, cacheRead, output, subagents: { n, turns, input, … } }, or null when
// there's no transcript. One API call is written as several lines (one per content block) carrying
// the same usage, so calls are counted once, by message id. Every call re-reads the whole context
// (mostly from the cache), so cacheRead is by far the largest number and grows with the square of
// the session's length; output is what the model actually wrote. Read incrementally and cached:
// the System page asks every few seconds, a transcript grows to many MB. A first read of a long
// session with subagents takes a second or more, and the server answers the learner's messages on
// the same thread: so each call reads for at most `budgetMs` and says `partial` until it has
// caught up (the next call carries on where this one stopped).
const usageCache = new Map();   // file -> { off, rest, dec, ids, sum }
const zero = () => ({ turns: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0 });
function scanUsage(file, until = Infinity) {
  let size; try { size = fs.statSync(file).size; } catch { return null; }
  let c = usageCache.get(file);
  if (!c || size < c.off) c = { off: 0, rest: '', dec: new (require('string_decoder').StringDecoder)('utf8'), ids: new Map(), sum: zero() };
  if (size > c.off) {
    let fd;
    try {
      fd = fs.openSync(file, 'r');
      const buf = Buffer.alloc(Math.min(4 << 20, size - c.off));
      while (c.off < size && Date.now() < until) {
        const n = fs.readSync(fd, buf, 0, Math.min(buf.length, size - c.off), c.off);
        if (!n) break;
        c.off += n;
        const lines = (c.rest + c.dec.write(buf.subarray(0, n))).split('\n');
        c.rest = lines.pop();
        for (const line of lines) {
          if (!line.includes('"usage"')) continue;
          let d; try { d = JSON.parse(line); } catch { continue; }
          const u = d.type === 'assistant' && d.message?.usage;
          if (!u) continue;
          const now = { input: u.input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, output: u.output_tokens || 0 };
          const id = d.message.id || d.uuid || `${c.off}:${c.ids.size}`, was = c.ids.get(id);
          if (!was) c.sum.turns++;
          for (const k of Object.keys(now)) c.sum[k] += now[k] - (was ? was[k] : 0);
          c.ids.set(id, now);
        }
      }
    } catch {} finally { if (fd != null) fs.closeSync(fd); }
  }
  usageCache.delete(file); usageCache.set(file, c);
  if (usageCache.size > 60) usageCache.delete(usageCache.keys().next().value);
  return { ...c.sum, partial: c.off < size };
}
function usage(id, budgetMs = 120) {
  const f = findTranscript(id), until = Date.now() + budgetMs;
  const main = f && scanUsage(f, until);
  if (!main) return null;
  const sub = { n: 0, ...zero() };
  const dir = path.join(f.replace(/\.jsonl$/, ''), 'subagents');
  try {
    for (const n of fs.readdirSync(dir)) {
      if (!n.endsWith('.jsonl')) continue;
      const u = scanUsage(path.join(dir, n), until);
      if (!u) continue;
      sub.n++;
      if (u.partial) main.partial = true;
      for (const k of Object.keys(zero())) sub[k] += u[k];
    }
  } catch {}
  return { ...main, subagents: sub };
}
claude.usage = usage;

module.exports = { answering, agent, agentEnv, sessionAgent, author, contextTokens, lastActivity, modelFor, effortFor, fitEffort, modelMatches, usernsProblem, PRESETS };
