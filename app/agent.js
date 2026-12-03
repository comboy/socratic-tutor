// Which CLI agent is the tutor (interactive, in the terminal) and runs background jobs (headless).
//
// Default: Claude Code. Another agent can be configured in <data>/config.json:
//
//   { "agent": "claude" }                                   (default)
//   { "agent": { "cmd": "codex", "interactive": ["{prompt}"], "headless": ["exec", "{prompt}"] } }
//
// A generic agent has no session ids and no context meter, so handoffs happen by message count
// (config "handoffMessages", default 80) instead of by tokens. Everything the tutor needs is in
// AGENTS.md and docs/, so any agent that can run shell commands can tutor.
// LEARN_CLAUDE overrides the command (tests use test/fake-tutor.mjs, which speaks Claude's flags).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('./store');

// Permissions. The tutor runs in a terminal nobody watches (the learner is in the browser) and jobs
// run headless, so a permission prompt would stall either one. Both run in Claude Code's "auto"
// mode by default: it allows ordinary work (any tool, e.g. building a visualization) and blocks
// risky actions, without asking. Config: "tutorPermissionMode" / "jobPermissionMode" pick another
// mode, "tutorTools" / "jobTools" add an --allowedTools list, "tutorPermissions": "ask" leaves
// the tutor to Claude Code's own settings.
function perms(mode, tools) {
  return [...(mode ? ['--permission-mode', mode] : []), ...(tools?.length ? ['--allowedTools', ...tools] : [])];
}

// The model. config "model" applies to the tutor and the jobs, "tutorModel" / "jobModel" to one
// side. An alias ("opus", "sonnet") follows the newest of its family, a full id pins one. Unset:
// whatever Claude Code's default is at the time, which changed under the learner once (they meant
// everything to run on Opus and found a smaller model had run for a day, 2026-12-02). The model a
// session actually used is read from its transcript (contextTokens) and shown on the System page
// next to the one asked for, with a warning when they differ.
function modelFor(role) {
  const c = S.config(), m = (role === 'job' ? c.jobModel : c.tutorModel) || c.model;
  return typeof m === 'string' && m.trim() ? m.trim() : null;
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
  interactive({ kind, id, resumeId, prompt, model }) {
    const lean = S.config().agentMcp ? [] : ['--strict-mcp-config'];
    const sess = kind === 'resume' ? (resumeId ? ['--resume', resumeId] : ['--continue']) : ['--session-id', id];
    const c = S.config();
    const p = c.tutorPermissions === 'ask' ? [] : perms(c.tutorPermissionMode || 'auto', c.tutorTools);
    // "--" ends the options: --allowedTools takes any number of values and would swallow the prompt.
    return [...sess, ...modelArgs(model), ...lean, ...p, '--', prompt];
  },
  // id: a session id of our choosing, so the run's transcript (the model it used, its tokens) can be found
  // Output as a stream of JSON events (progress() below turns them into the run's progress log);
  // the final message is the `result` event's text, the same text plain output would print.
  headless({ prompt, id, model }) {
    const c = S.config();
    return ['-p', prompt, '--output-format', 'stream-json', '--verbose', ...(id ? ['--session-id', id] : []), ...modelArgs(model), ...perms(c.jobPermissionMode || 'auto', c.jobTools),
      ...(c.agentMcp ? [] : ['--strict-mcp-config'])];
  },
  progress: opts => streamReader(opts),
  // CLAUDECODE / CLAUDE_CODE_ENTRYPOINT: set inside a Claude Code session. Inherited (bin/learn run
  // from an agent's shell, as docs/setup.md suggests), they make the tutor's `claude` refuse to
  // start as a "nested session"; the tutor is a session of its own, in its own terminal or headless.
  env: () => ({ ENABLE_CLAUDEAI_MCP_SERVERS: S.config().agentMcp ? undefined : 'false', CLAUDECODE: undefined, CLAUDE_CODE_ENTRYPOINT: undefined }),
  contextTokens,
  lastActivity,
};

function generic(spec) {
  const fill = (arr, prompt) => (arr || ['{prompt}']).map(a => a.replace('{prompt}', prompt));
  return {
    name: spec.name || spec.cmd,
    cmd: () => spec.cmd,
    sessions: false,
    interactive: ({ prompt }) => fill(spec.interactive, prompt),
    headless: ({ prompt }) => fill(spec.headless || spec.interactive, prompt),
    env: () => spec.env || {},
    contextTokens: () => null,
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
  const agents = new Map(), ended = new Set(), bg = new Set();   // Agent tool_use id -> description; agents whose end was logged; started in the background
  const clip = (s, n = 160) => { s = String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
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
      else if (d.subtype === 'task_started' && d.tool_use_id && !agents.has(d.tool_use_id)) {
        agents.set(d.tool_use_id, clip(d.description || 'agent', 50)); if (d.is_backgrounded) bg.add(d.tool_use_id);
        out.push({ role: who, text: `agent started${d.is_backgrounded ? ' in the background' : ''}: ${agents.get(d.tool_use_id)}` });
      } else if (d.subtype === 'task_notification') out.push(...agentEnd(d.tool_use_id, d.status || 'done'));
      else if (/retry/i.test(d.subtype || '')) out.push({ role: who, text: `the API did not answer, retrying${d.attempt ? ` (attempt ${d.attempt})` : ''}` });
    } else if (d.type === 'rate_limit_event') {
      const r = d.rate_limit_info || {};
      if (r.status && r.status !== 'allowed' && r.status !== 'allowed_warning') out.push({ role, text: `rate limited${r.resetsAt ? ` until ${new Date(r.resetsAt * 1000).toTimeString().slice(0, 5)}` : ''}` });
    } else if (d.type === 'assistant') {
      for (const b of d.message?.content || []) {
        if (b.type === 'text') { const t = clip(String(b.text || '').split('\n').find(l => l.trim()) || ''); if (t) out.push({ role: who, text: t }); if (!d.parent_tool_use_id && b.text?.trim()) lastText = b.text.trim(); }
        else if (b.type === 'tool_use' && (b.name === 'Agent' || b.name === 'Task')) {
          if (!agents.has(b.id)) { agents.set(b.id, clip(b.input?.description || b.input?.subagent_type || 'agent', 50)); if (b.input?.run_in_background) bg.add(b.id); out.push({ role: who, text: `agent started${b.input?.run_in_background ? ' in the background' : ''}: ${agents.get(b.id)}` }); }
        } else if (b.type === 'tool_use') { const t = tool(b); if (t) out.push({ role: who, text: t }); }
      }
    } else if (d.type === 'user') {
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

function agent() {
  const a = S.config().agent;
  if (!a || a === 'claude') return claude;
  if (typeof a === 'object' && a.cmd) return a.cmd === 'claude' && !a.interactive ? claude : generic(a);
  throw new Error(`config.json: unknown agent ${JSON.stringify(a)} (use "claude" or {"cmd": …, "interactive": […], "headless": […]})`);
}
function agentEnv(extra = {}) {
  const env = { ...process.env, ...agent().env(), ...extra };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];   // undefined: not passed on
  return env;
}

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
  const f = findTranscript(id);
  if (!f) return null;
  let fd;
  try {
    fd = fs.openSync(f, 'r');
    const size = fs.fstatSync(fd).size, n = Math.min(size, 512 * 1024);
    const buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, size - n);
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('"usage"')) continue;
      let d; try { d = JSON.parse(lines[i]); } catch { continue; }
      if (d.type !== 'assistant' || d.isSidechain || !d.message?.usage) continue;
      const u = d.message.usage;
      const tokens = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.output_tokens || 0);
      return { tokens, model: d.message.model || null };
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

module.exports = { agent, agentEnv, contextTokens, lastActivity, modelFor, modelMatches };
