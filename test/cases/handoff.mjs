// Acceptance tests: Handoff
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { BASE, BIN, CODE, ENV, HOME, SPARE, api, assert, fakeLog, freePort, journal, learn, page, serveOwn, sessions, setConfig, sleep, test, tutorOnDemo, until } from '../lib/harness.mjs';

export default async function () {
  await test('"Fresh tutor": the old tutor is replaced once it is between replies, without a turn of its own; the new one is told and `resume` shows what came after the notes; entries carry the agent and model', async () => {
    // a lesson exchange after the hand-over notes were last written
    const pre = await api('/api/send', { topic: 'demo', kind: 'ask', text: 'one more before the fresh tutor' });
    await until(() => journal().some(e => e.role === 'tutor' && e.kind === 'message' && e.replyTo === pre.id), 'the reply before');
    // (that reply can take the fake tutor past the test's context threshold, 30k a turn against 150k,
    // and an automatic handoff follows it: let it finish, or it is the session this test counts)
    await sleep(4000);
    await until(async () => (await api('/api/status')).phase === 'listening', 'listening before the fresh tutor', 30000);
    const prog = path.join(HOME, 'topics/demo/progress.md'), hourAgo = new Date(Date.now() - 3600e3);
    fs.utimesSync(prog, hourAgo, hourAgo);
    const before = sessions().length, n0 = journal().length;
    await page.nav(`${BASE}/#/demo/learn`, 1200);
    await page.click('#status', 300);
    await page.eval(`[...document.querySelectorAll('.tutor-pop button')].find(b => b.textContent.includes('Fresh tutor')).click()`);
    const seen = new Set();
    await until(async () => { const s = await api('/api/status'); seen.add(s.phase); return sessions().length === before + 1 && s.phase === 'listening'; }, 'new session listening', 20000);
    assert(seen.has('handoff'), 'never showed handoff phase: ' + [...seen]);
    const s = sessions().at(-1);
    assert(s.handoff && s.args.includes('--session-id'), 'second session is a handoff with a new id');
    // (#208) nothing was asked of the old tutor: no "fresh tutor" action in the thread, nothing it posted
    const since = journal().slice(n0);
    assert(!since.some(e => e.role === 'user' && e.kind === 'action') && !since.some(e => e.role === 'tutor'), 'the old tutor was asked for notes: ' + JSON.stringify(since));
    assert(/ended at once/.test(s.args.at(-1)) && /bring "Resume here" in progress.md up to date/.test(s.args.at(-1)), 'the new tutor is told: ' + s.args.at(-1));
    const div = since.find(e => e.kind === 'session' && e.handoff);
    assert(div && div.agent === 'claude', 'handoff marker in journal, with its agent: ' + JSON.stringify(div));
    // the hand-over notes are older than the lesson since: resume says so and shows more of it
    const r = learn('resume', 'demo');
    assert(/⚠ Last written [^\n]*; \d+ lesson entr(y|ies) came after it, the last \d+ under "Last … journal entries" below/.test(r), 'resume: ' + r.slice(r.indexOf('## Resume here'), r.indexOf('## Resume here') + 1500));
    // a reply carries the agent and model that wrote it (app/agent.js author), shown on the time's tooltip
    const sent = await api('/api/send', { topic: 'demo', kind: 'ask', text: 'who writes this?' });
    const reply = await until(() => journal().find(e => e.role === 'tutor' && e.kind === 'message' && e.replyTo === sent.id), 'the reply');
    assert(reply.agent === 'claude' && reply.model === 'fake-tutor', 'the reply\'s author: ' + JSON.stringify([reply.agent, reply.model]));
    await page.waitFor(`[...document.querySelectorAll('.thread article')].some(a => /Written by fake-tutor/.test(a.querySelector('.msg-head time')?.title || ''))`, { timeout: 5000 });
    await page.waitFor(`document.querySelector('.thread .divider.handoff')`);
    await page.click('#status', 200);
  });
  // A "Fresh tutor" waits up to three minutes for the old tutor to be between replies; "Restart now"
  // was disabled meanwhile and a force request ignored until the wait ended (#241)
  await test('"Fresh tutor" waiting on a busy tutor: "Restart now" stays usable, and a restart asked meanwhile ends the wait at once', async () => {
    await tutorOnDemo();
    const id = JSON.parse(fs.readFileSync(path.join(HOME, 'state/session.json'), 'utf8')).id;
    const find = d => { if (!fs.existsSync(d)) return null; for (const n of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, n.name); if (n.isDirectory()) { const f = find(p); if (f) return f; } else if (n.name === id + '.jsonl') return p; } return null; };
    // (a session just started, as after the test before, has written no transcript yet: one exchange makes it)
    if (!find(path.join(HOME, 'claude'))) {
      const m = await api('/api/send', { topic: 'demo', kind: 'ask', text: 'one exchange so the new tutor has a transcript' });
      await until(() => journal().some(e => e.role === 'tutor' && e.kind === 'message' && e.replyTo === m.id), 'its reply', 20000);
    }
    const tr = await until(() => find(path.join(HOME, 'claude')), 'the fake tutor\'s transcript', 10000);
    // the old tutor at work: a subagent's transcript written to every 300 ms (app/agent.js lastActivity)
    const sub = path.join(tr.replace(/\.jsonl$/, ''), 'subagents'), busy = path.join(sub, 'zz-busy.jsonl');
    fs.mkdirSync(sub, { recursive: true });
    const tick = setInterval(() => { try { fs.appendFileSync(busy, '{}\n'); } catch {} }, 300);
    try {
      const before = sessions().length;
      await page.nav(`${BASE}/#/demo/learn`, 900);
      assert((await api('/api/handoff', { topic: 'demo' })).mode === 'fresh', 'a fresh tutor asked for');
      await sleep(2500);
      const st = await api('/api/status');
      assert(sessions().length === before && st.phase === 'handoff' && st.waitingIdle === true, 'waiting for the busy tutor: ' + JSON.stringify([sessions().length - before, st.phase, st.waitingIdle]));
      await page.click('#status', 300);
      const btn = await page.eval(`(() => { const b = document.getElementById('restartNow'), f = [...document.querySelectorAll('.tutor-pop .pop-f .btn')].find(b => /Fresh tutor/.test(b.textContent)); return { now: b && !b.disabled, fresh: f && f.disabled }; })()`);
      assert(btn.now && btn.fresh, 'the popover while it waits: ' + JSON.stringify(btn));
      await page.eval(`window.confirm = () => true; document.getElementById('restartNow').click()`);
      const t0 = Date.now();
      await until(() => sessions().length === before + 1, 'the restart, without the rest of the wait', 8000);
      assert(Date.now() - t0 < 8000, 'took ' + (Date.now() - t0));
      await until(async () => (await api('/api/status')).phase === 'listening', 'the new session listening', 20000);
      await page.click('#status', 200);
    } finally { clearInterval(tick); fs.rmSync(sub, { recursive: true, force: true }); }
  });
  await test('agents: the tutor on another CLI (tutorAgent, --agent) while the jobs stay on "agent"; codex, gemini and agy built in, with flags that run unattended; "model" only for the main agent; the author of a post', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-agents-'));
    fs.mkdirSync(path.join(home, 'state'), { recursive: true });
    const q = (config, code, env = {}) => { fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify(config)); return JSON.parse(execFileSync(process.execPath, ['-e', `const A = require('./app/agent'), L = require('./app/launcher'); console.log(JSON.stringify((() => { ${code} })()))`], { env: { ...ENV, LEARN_HOME: home, ...env }, cwd: CODE, encoding: 'utf8' })); };
    try {
      const d = q({ model: 'opus' }, `return [A.agent('tutor').name, A.agent('job').name, A.modelFor('tutor'), A.modelFor('job')]`);
      assert(JSON.stringify(d) === JSON.stringify(['claude', 'claude', 'opus', 'opus']), 'default: ' + JSON.stringify(d));
      // the learner's case (#225): another tutor, the jobs on Claude with "model"; "opus" isn't passed to codex
      const c = q({ model: 'opus', tutorAgent: 'codex' }, `const T = A.agent('tutor'); return { t: T.name, j: A.agent('job').name, tm: A.modelFor('tutor'), jm: A.modelFor('job'), i: T.interactive({ prompt: 'P', model: 'gpt-x' }), h: T.headless({ prompt: 'P' }),
        fg: /in the foreground/.test(L.prompts('fresh', null, 'u', null, { A: T })), fgc: /in the foreground/.test(L.prompts('fresh', null, 'u', null, { A: A.agent('job') })) }`);
      assert(c.t === 'codex' && c.j === 'claude' && c.tm === null && c.jm === 'opus', 'tutorAgent: ' + JSON.stringify(c));
      assert(c.i.at(-1) === 'P' && c.i.includes('--approve-for-me') && !c.i.includes('-s') && c.i[c.i.indexOf('--model') + 1] === 'gpt-x' && c.i.includes('sandbox_workspace_write.network_access=true'), 'codex interactive: ' + JSON.stringify(c.i));
      assert(c.h[0] === 'exec' && c.h.includes('--skip-git-repo-check') && c.h.at(-1) === 'P', 'codex headless: ' + JSON.stringify(c.h));
      // an idle Codex tutor polls bin/learn wait, each poll a model turn with its whole context: polls an hour long, and the prompt says so (#252)
      assert(c.i.includes('background_terminal_max_timeout=3600000') && c.i[c.i.indexOf('background_terminal_max_timeout=3600000') - 1] === '-c', 'codex long polls: ' + JSON.stringify(c.i));
      const cp = q({ tutorAgent: 'codex' }, `return ['fresh', 'handoff', 'resume'].map(k => L.prompts(k, 'demo', 'http://x', 0, { A: A.agent('tutor') }))`);
      assert(cp.every(p => /write_stdin \(chars ""\) and yield_time_ms 3600000/.test(p)), 'codex prompts ask for long polls: ' + JSON.stringify(cp));
      const cl = q({}, `return L.prompts('fresh', null, 'http://x', 0, { A: A.agent('tutor') })`);
      assert(!/write_stdin/.test(cl), 'a Claude tutor is not told about Codex polls: ' + cl);
      assert(c.fg && !c.fgc, 'an agent other than Claude is told it may run wait in the foreground, Claude is not');
      const f = q({ tutorAgent: 'codex', tutorModel: 'gpt-y', tutorPermissionMode: 'full' }, `return [A.agent('tutor').interactive({ prompt: 'P', model: A.modelFor('tutor') }), A.modelFor('tutor')]`);
      assert(f[0].includes('--dangerously-bypass-approvals-and-sandbox') && !f[0].includes('--approve-for-me') && f[1] === 'gpt-y', 'codex without its sandbox, tutorModel: ' + JSON.stringify(f));
      // per agent (#238): Codex without its sandbox, a Claude tutor still in auto mode
      const pa = q({ tutorPermissionMode: { codex: 'full' } }, `return [A.agent('tutor', 'codex').interactive({ prompt: 'P' }), A.agent('tutor').interactive({ kind: 'fresh', id: 'x', prompt: 'P' }), A.agent('tutor', 'gemini').interactive({ prompt: 'P' }), A.agent('tutor', 'codex').sandboxProblem()]`);
      assert(pa[0].includes('--dangerously-bypass-approvals-and-sandbox') && pa[1].join(' ').includes('--permission-mode auto') && pa[2].join(' ').includes('--approval-mode yolo') && pa[3] === null, 'per-agent permission mode: ' + JSON.stringify(pa));
      // its commands get the LEARN_* variables through its own policy too: a shared app-server may run them without ours (2026-12-11)
      const ce = q({ tutorAgent: 'codex' }, `return A.agent('tutor').interactive({ prompt: 'P', env: { LEARN_SESSION: 'S9' } })`);
      assert(ce.includes('shell_environment_policy.set.LEARN_SESSION="S9"') && ce.includes(`shell_environment_policy.set.LEARN_HOME=${JSON.stringify(home)}`) && ce.some(a => /^shell_environment_policy\.set\.LEARN_PORT="\d+"$/.test(a)) && ce.at(-1) === 'P', 'codex env: ' + JSON.stringify(ce));
      const g = q({ jobAgent: 'gemini' }, `return [A.agent('tutor').name, A.agent('job').interactive({ prompt: 'P' }), A.agent('job').headless({ prompt: 'P' })]`);
      assert(g[0] === 'claude' && g[1].join(' ').includes('--approval-mode yolo --skip-trust') && g[1].at(-2) === '-i' && g[2].at(-2) === '-p', 'gemini: ' + JSON.stringify(g));
      // Antigravity CLI (#289): its own process rather than a shared server; "full" only when asked for
      const y = q({ model: 'opus', tutorAgent: 'agy' }, `process.env.ANTIGRAVITY_CONVERSATION_ID = 'outer'; const T = A.agent('tutor'), D = A.agent('tutor', { cmd: 'agy' });
        return { n: T.name + D.name, tm: A.modelFor('tutor'), i: T.interactive({ prompt: 'P', model: 'gem-x' }), h: T.headless({ prompt: 'P' }), nested: A.agentEnv({}, T).ANTIGRAVITY_CONVERSATION_ID || null, p: L.prompts('handoff', 'demo', 'u', 0, { A: T }) }`);
      assert(y.n === 'agyagy' && y.tm === null && y.nested === null && y.i[0] === '--no-server' && y.i[y.i.indexOf('--model') + 1] === 'gem-x' && y.i.join(' ').includes('--mode auto') && y.i.slice(-2).join(' ') === '-i P' && y.h.slice(-2).join(' ') === '-p P', 'agy: ' + JSON.stringify(y));
      assert(!y.i.join(' ').includes('--dangerously') && /WaitMsBeforeAsync 500/.test(y.p) && /read that file to its end/.test(y.p), 'agy prompt: ' + y.p);
      const yf = q({ tutorPermissionMode: { agy: 'full' } }, `return [A.agent('tutor', 'agy').interactive({ prompt: 'P' }), A.agent('job', 'agy').headless({ prompt: 'P' }), A.agent('tutor', 'agy').sandboxProblem()]`);
      assert(yf[0].includes('--dangerously-skip-permissions') && !yf[0].includes('--mode') && yf[1].join(' ').includes('--mode auto') && yf[2] === null, 'agy full, for the tutor only: ' + JSON.stringify(yf));
      // auto mode needs user namespaces: the kernel's rule, unless a profile lets agy through
      const etc = path.join(home, 'apparmor.d'), rule = path.join(home, 'userns'); fs.mkdirSync(etc);
      const userns = v => { fs.writeFileSync(rule, v + '\n'); return q({}, `return A.usernsProblem(${JSON.stringify(rule)}, ${JSON.stringify(etc)})`); };
      assert(userns(0) === null && /user namespaces/.test(userns(1)), 'agy sandbox check');
      fs.writeFileSync(path.join(etc, 'agy'), ''); assert(userns(1) === null, 'an AppArmor profile for agy');
      // what follows `bin/learn --` goes before the prompt and the flag that introduces it
      const ex = q({}, `const X = ['--model', 'm'], f = (n, o = {}) => L.withExtra(A.agent('tutor', n).interactive({ kind: 'fresh', id: 'x', prompt: 'P', ...o }), X, 'P').slice(-4).join(' ');
        return [f('claude'), f('codex'), f('gemini'), f('agy'), f({ cmd: 'mine', interactive: ['go', '{prompt}'] }), f({ cmd: 'mine', interactive: ['--ask={prompt}'] }), L.withExtra(['-i', 'P'], [], 'P').join(' ')]`);
      assert(ex[0] === '--model m -- P' && ex[1].endsWith('--model m P') && ex[2] === '--model m -i P' && ex[3] === '--model m -i P' && ex[4] === 'go --model m P' && ex[5] === '--model m --ask=P' && ex[6] === '-i P', 'extra args: ' + JSON.stringify(ex));
      const x = q({ model: 'opus', agent: { cmd: 'mine', interactive: ['go', '{prompt}'] } }, `let bad = null; try { A.agent('tutor', 'nope'); } catch (e) { bad = e.message; } return [A.agent('tutor').name, A.modelFor('tutor'), A.agent('tutor', 'codex').name, bad]`);
      assert(x[0] === 'mine' && x[1] === null && x[2] === 'codex' && /^--agent: unknown agent "nope"/.test(x[3]), 'custom agent, --agent: ' + JSON.stringify(x));
      // Codex assigns its own thread id. Only the matching listener links it to this session.
      const thread = '01234567-89ab-7abc-8000-0123456789ab', dir = path.join(home, 'sessions/2026/01/02');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(home, 'state/session.json'), JSON.stringify({ id: 'S1', agent: 'codex', startedAt: '2026-01-01T22:42:00Z' }));
      const file = path.join(dir, 'rollout-2026-01-02T00-42-02-' + thread + '.jsonl');
      const count = total_tokens => JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: {
        model_context_window: 100000, total_token_usage: { total_tokens: 500000 }, last_token_usage: { total_tokens, cached_input_tokens: 1234 }
      } } }) + '\n';
      fs.writeFileSync(file, count(8000) + count(4312) + '{"type":"event_msg","payload":{"type":"token_count","info":null}}\n{"type":"token_count"');
      fs.writeFileSync(file.replace(thread, thread.slice(0, -1) + 'c'), count(77777));
      const meter = (id, cap = 150000) => q({}, `
        process.env.CODEX_HOME = process.env.LEARN_HOME;
        process.env.CODEX_THREAD_ID = '${thread}';
        const T = require('./app/session');
        T.registerListener('${id}')();
        delete process.env.CODEX_THREAD_ID;
        return [T.contextTokens('S1'), A.PRESETS.codex.contextTokens('S2')]`, { LEARN_HANDOFF_TOKENS: String(cap) });
      assert(!meter('S2')[0], 'another session must not bind a thread');
      // a subagent of the tutor (same LEARN_SESSION, its own thread) running wait doesn't take the meter
      const sub = '01234567-89ab-7abc-8000-0123456789ff', subFile = path.join(dir, 'rollout-2026-01-02T00-50-00-' + sub + '.jsonl');
      fs.writeFileSync(subFile, JSON.stringify({ type: 'session_meta', payload: { id: sub, source: { subagent: { thread_spawn: { parent_thread_id: thread } } } } }) + '\n' + count(99999));
      const bySub = q({}, `process.env.CODEX_HOME = process.env.LEARN_HOME; process.env.CODEX_THREAD_ID = '${sub}'; const T = require('./app/session'); T.registerListener('S1')(); return T.contextTokens('S1')`);
      assert(!bySub, 'a subagent does not bind its thread: ' + JSON.stringify(bySub));
      fs.unlinkSync(subFile);
      const [ctx, stale] = meter('S1');
      assert(ctx?.tokens === 4312 && ctx.limit === 80000 && !stale, 'last Codex context, own session, room to hand over: ' + JSON.stringify(ctx));
      fs.appendFileSync(file, '\n' + count(8012));
      assert(meter('S1', 50000)[0].limit === 50000 && meter('S1')[0].tokens === 8012, 'smaller configured handoff threshold and fresh counts');
      fs.unlinkSync(file);
      assert(!meter('S1')[0], 'missing Codex transcript falls back to counting messages');
      // agy: the conversation is in its commands' environment, a subagent's names the tutor's as its root
      const conv = '11234567-89ab-4abc-8000-0123456789ab', kid = conv.replace(/b$/, 'c'), logs = path.join(home, 'brain', conv, '.system_generated/logs');
      fs.mkdirSync(logs, { recursive: true });
      fs.writeFileSync(path.join(home, 'state/session.json'), JSON.stringify({ id: 'S1', agent: 'agy', model: 'gem-asked', startedAt: '2026-01-01T22:42:00Z' }));
      const turn = (input_tokens, cache_read_tokens, o = {}) => JSON.stringify({ type: 'PLANNER_RESPONSE', status: 'DONE', model: 'gem-ran', input_tokens, cache_read_tokens, output_tokens: 10, ...o }) + '\n', result = '{"type":"GENERIC","status":"DONE","content":"x"}\n';
      const agy = (id, own, root, lines) => { fs.writeFileSync(path.join(logs, 'transcript.jsonl'), lines); return q({}, `
        Object.assign(process.env, { ANTIGRAVITY_APP_DATA_DIR: process.env.LEARN_HOME, ANTIGRAVITY_CONVERSATION_ID: '${own}', ANTIGRAVITY_ROOT_CONVERSATION_ID: '${root}' });
        const T = require('./app/session'); T.registerListener('${id}')();
        return [T.contextTokens('S1'), T.lastActivity('S1'), T.answering('S1'), A.author('S1')?.model]`); };
      assert(agy('S2', conv, conv, turn(500, 0))[0] === null && agy('S1', kid, conv, turn(500, 0))[0] === null, 'agy: another session or a subagent does not bind');
      const y1 = agy('S1', conv, conv, turn(39000, 0) + turn(8000, 39000) + result);
      // (its input_tokens leave out the cached ones)
      assert(y1[0]?.tokens === 47010 && y1[0].model === 'gem-ran' && y1[1] > 0 && y1[2] === true && y1[3] === 'gem-ran', 'agy context, at work on a result: ' + JSON.stringify(y1));
      const still = agy('S1', kid, conv, turn(8000, 39000));
      assert(still[0]?.tokens === 47010 && still[2] === false && agy('S1', conv, conv, turn(1, 0, { tool_calls: [{ name: 'run_command' }] }))[2] === true, 'agy: a subagent does not take the meter; answered; a tool call under way: ' + JSON.stringify(still));
      // the author: the session that posts (LEARN_SESSION), with the agent it was started with
      fs.writeFileSync(path.join(home, 'state', 'session.json'), JSON.stringify({ id: 'S1', agent: 'codex', model: 'gpt-z' }));
      const a = q({}, `return [A.author('S1'), A.author('S2'), A.sessionAgent({ agent: 'codex' }).name]`);
      assert(JSON.stringify(a) === JSON.stringify([{ agent: 'codex', model: 'gpt-z' }, null, 'codex']), 'author: ' + JSON.stringify(a));
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
    // --agent on the command line: a wrong one stops before anything starts
    const bad = spawnSync(process.execPath, [BIN, '--agent', 'nope', '--no-open'], { env: ENV, encoding: 'utf8' });
    assert(bad.status !== 0 && /unknown agent "nope"/.test(bad.stderr), 'bin/learn --agent nope: ' + bad.stderr);
  });
  // Who teaches a course (#292, app/tutors.js): the order, and what a browser may ask for
  await test('who teaches a course: its choice, then --agent, then config.json, then who taught it last, then the one running; with no choice and one agent nothing changes; a launcher from before is left alone', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-pick-'));
    const J = (slug, ...es) => { const d = path.join(home, 'topics', slug, 'journal'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(home, 'topics', slug, 'topic.json'), JSON.stringify({ title: slug, skills: [] }));
      fs.writeFileSync(path.join(d, '2026-01-05.jsonl'), es.map((e, i) => JSON.stringify({ id: `2026-01-05.${i + 1}`, ts: `2026-01-05T10:0${i}:00.000Z`, topic: slug, text: 'x', ...e }) + '\n').join('')); };
    const said = (agent, model) => ({ role: 'tutor', kind: 'message', ...(agent ? { agent, model } : {}) });
    J('old', said()); J('gem', said('claude', 'claude-opus-5-5'), { role: 'user', kind: 'ask' }, said('agy', 'gem-high'), { role: 'system', kind: 'session', agent: 'codex' });
    J('mine', said('agy', 'gem-high')); J('new');
    fs.writeFileSync(path.join(home, 'topics/mine/tutor.json'), JSON.stringify({ agent: 'codex', model: 'gpt-x' }));
    const q = (config, code) => { fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify(config)); return JSON.parse(execFileSync(process.execPath, ['-e', `const Tu = require('./app/tutors'); const k = (t, o) => { const p = Tu.pick(t, o); return p.key + ' ' + p.why; }; console.log(JSON.stringify((() => { ${code} })()))`], { env: { ...ENV, LEARN_HOME: home }, cwd: CODE, encoding: 'utf8' })); };
    const same = (a, b, what) => assert(JSON.stringify(a) === JSON.stringify(b), what + ': ' + JSON.stringify(a));
    try {
      same(q({ model: 'opus' }, `return ['old', 'gem', 'mine', 'new', null].map(t => k(t))`), ['claude|opus config', 'agy|gem-high last', 'codex|gpt-x choice', 'claude|opus config', 'claude|opus config'], 'no flags');
      same(q({ model: 'opus' }, `return ['gem', 'mine', 'new'].map(t => k(t, { flags: { agent: 'gemini', model: 'g' }, running: { agent: 'agy', model: 'z' } }))`), ['gemini|g flag', 'codex|gpt-x choice', 'gemini|g flag'], 'a choice wins over --agent');
      same(q({ model: 'opus', tutorAgent: 'gemini' }, `return ['gem', 'mine'].map(t => k(t))`), ['gemini| config', 'codex|gpt-x choice'], 'an agent named in config.json wins over who taught last');
      same(q({}, `return k('new', { running: { agent: 'agy', model: 'z' } })`), 'agy|z running', 'a new course stays with the one running');
      same(q({ model: 'opus' }, `const s = (o) => ({ agent: 'claude', model: 'opus', pick: 'claude|opus', why: 'config', ...o }), m = (o, t) => Tu.mismatch(s(o), t)?.key || null;
        return [m({}, 'old'), m({}, 'gem'), m({}, 'mine'), m({}, 'new'), m({ pick: undefined }, 'gem'), m({ instead: { key: 'agy|gem-high' } }, 'gem'), m({ pick: 'claude|sonnet', model: 'sonnet' }, 'old')]`),
        [null, 'agy|gem-high', 'codex|gpt-x', null, null, null, null], 'when `wait` hands a first message on');
      // what a session leaves in the journal is enough to start the same one again: the model asked for, not the one it says it ran;
      // a stand-in's messages, and those from outside a tutor's session, don't make the course theirs
      J('asked', { ...said('claude', 'claude-opus-5-5'), asked: 'opus' }); J('plain', { ...said('codex', 'gpt-of-today'), asked: '' });
      J('stood', said('agy', 'gem-high'), { ...said('claude', 'x'), standIn: true }, said());
      same(q({ model: 'sonnet' }, `return [...['asked', 'plain', 'stood'].map(t => k(t)), k('new', { running: { agent: 'claude', model: 'opus', why: 'config' } })]`), ['claude|opus last', 'codex| last', 'agy|gem-high last', 'claude|sonnet config'], 'who taught last');
      // a file edited by hand, or by anything else: only a preset's name and something that can only be a model
      const bad = q({}, `const fs = require('fs'), f = Tu.choicePath('mine'), w = o => { fs.writeFileSync(f, JSON.stringify(o)); return Tu.readChoice('mine'); };
        return [w({ agent: { cmd: 'sh' } }), w({ agent: 'constructor' }), w({ agent: 'codex', model: '--dangerously-bypass' })?.model, ['-x', 'a b', 'a\\nb', '', 'x'.repeat(99), 'opus[1m]', 'a/b:c'].map(Tu.validModel)]`);
      same(bad, [null, null, null, [false, false, false, false, false, true, true]], 'what tutor.json may say');
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
  // The versions (app/models.js): what Claude Code's own list gives, what stands in for it, and what is news
  await test('models by version: Claude Code\'s list (not what this CLI is too old for), without it the known ones and those seen in sessions; a newer version and an alias that moved are news once', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-models-')), cat = path.join(home, 'claude/cache/model-catalog'), at = f => path.join(home, f);
    fs.mkdirSync(cat, { recursive: true }); fs.mkdirSync(at('state'));
    const q = code => JSON.parse(execFileSync(process.execPath, ['-e', `const M = require('./app/models'), Tu = require('./app/tutors'), A = require('./app/agent'), H = ${JSON.stringify(at('claude'))}; console.log(JSON.stringify((() => { ${code} })() ?? null))`], { env: { ...ENV, LEARN_HOME: home, CLAUDE_CONFIG_DIR: at('claude') }, cwd: CODE, encoding: 'utf8' }));
    const same = (a, b, what) => assert(JSON.stringify(a) === JSON.stringify(b), what + ': ' + JSON.stringify(a));
    try {
      same(q(`return ['claude-opus-5-6', 'gpt-6.2-sol', 'gemini-4-neon-high', 'claude-haiku-4-5-20251001', 'opus'].map(M.parse)`), [{ family: 'claude opus', version: [5, 6] }, { family: 'gpt sol', version: [6, 2] }, { family: 'gemini neon high', version: [4] }, { family: 'claude haiku', version: [4, 5] }, null], 'versions');
      same(q(`return [M.newer('claude-opus-5-10', 'claude-opus-5-9'), M.newer('claude-opus-6', 'claude-opus-5-9'), M.newer('gpt-6.3-astra', 'gpt-6.2-sol'), M.newer('claude-opus-5', 'claude-opus-5-0')]`), [true, true, false, false], 'newer');
      // no list: the known ones, and a version seen in a session here; a broken file is no list either
      fs.writeFileSync(path.join(cat, 'a-cc.json'), '{"catalog":');
      fs.writeFileSync(at('state/sessions.json'), JSON.stringify({ list: [{ id: 'a', agent: 'claude', model: 'claude-opus-1-2', startedAt: '2026-01-01' }, { id: 'b', agent: 'claude', model: 'claude-opus-99', startedAt: '2026-01-02' }] }));
      fs.writeFileSync(at('state/tutors.json'), JSON.stringify({ at: Date.now(), agents: [{ name: 'claude', label: 'Claude Code', ready: true, models: q(`return M.claudeModels(H)`) }] }));
      const o = q(`return [Tu.stale(), Tu.offered()[0]]`);
      const ids = o[1].models.map(m => m.id);
      assert(o[0] === true && ids.includes('claude-opus-1-2') && ids.includes('claude-opus-99') && o[1].models.find(m => m.id === 'opus').now === 'claude-opus-99' && o[1].job.ready === false, 'a cache from before, no list: ' + JSON.stringify(o));
      // the list, with one this CLI is too old for and one that is off
      const m = (id, x = {}) => ({ id, name: id.toUpperCase(), section: 'main', runtime: { effort_levels: ['low', '--bad', 'max'] }, ...x });
      fs.writeFileSync(path.join(cat, 'a-cc.json'), JSON.stringify({ fetchedAt: 5, catalog: { config: { models: [m('claude-opus-9-3', { min_claude_code_version: '3.0.0' }), m('claude-opus-9-2', { min_claude_code_version: '2.1.9' }), m('claude-opus-9-1', { section: 'overflow' }), m('claude-opus-9', { disabled: true })] } } }));
      fs.writeFileSync(path.join(cat, 'a-cc.badges.json'), JSON.stringify({ fetchedAt: 9, catalog: { config: { models: [{ id: 'wrong' }] } } }));
      same(q(`return M.claudeModels(H, () => '2.1.10')`), [{ id: 'claude-opus-9-2', label: 'CLAUDE-OPUS-9-2', efforts: ['low', 'max'] }, { id: 'claude-opus-9-1', label: 'CLAUDE-OPUS-9-1', efforts: ['low', 'max'], old: true }, { id: 'opus', label: 'Opus', alias: true, now: 'claude-opus-9-2', efforts: ['low', 'max'] }], 'its list');
      const news = (model, ran, seen) => q(`const n = M.news('claude', '${model}', M.claudeModels(H), ${JSON.stringify(ran)}, ${JSON.stringify(seen || {})}); return n && [n.kind, n.from, n.to, n.back]`);
      same([news('claude-opus-9-1', []), news('claude-opus-9-3', []), news('claude-opus-9-1', [], { 'claude|claude-opus-9-1': 'claude-opus-9-3' }), news('claude-opus-9-1', [], { 'claude|claude-opus-9-1': 'claude-opus-9-2' })],
        [['newer', 'claude-opus-9-1', 'claude-opus-9-3', true], null, null, ['newer', 'claude-opus-9-1', 'claude-opus-9-3', true]], 'a pinned version');
      same([news('opus', []), news('opus', ['claude-opus-9-1', 'claude-opus-9-3']), news('opus', ['claude-opus-9-1'], { 'claude|opus': 'claude-opus-9-3' }), news('opus', [], { 'claude|opus': 'claude-opus-9-2' })],
        [null, ['moved', 'claude-opus-9-1', 'claude-opus-9-3', true], null, ['moved', 'claude-opus-9-2', 'claude-opus-9-3', true]], 'an alias');
      // the level, on each side and each way to start
      fs.writeFileSync(at('config.json'), JSON.stringify({ model: 'opus', effort: 'low', jobAgent: 'codex', jobEffort: 'high' }));
      same(q(`const C = A.agent('job'), T = A.agent('tutor'), has = (l, s) => l.join(' ').includes(s); return [A.effortFor('tutor'), A.effortFor('job'), A.effortFor('tutor', A.PRESETS.agy),
        has(T.interactive({ kind: 'fresh', id: 'i', prompt: 'P', model: 'opus', effort: 'low' }), '--model opus --effort low'), has(T.headless({ prompt: 'P', effort: 'max' }), '--effort max'), has(T.headless({ prompt: 'P' }), '--effort'),
        has(C.interactive({ prompt: 'P', effort: 'high' }), '-c model_reasoning_effort="high"'), has(C.headless({ prompt: 'P', effort: 'high' }), '-c model_reasoning_effort="high"'), has(C.headless({ prompt: 'P' }), 'reasoning')]`),
        ['low', 'high', null, true, true, false, true, true, false], 'the effort');
      // a level of config.json's reaches only a model that takes it, whichever way the model was picked
      fs.writeFileSync(at('models_cache.json'), JSON.stringify({ models: [{ slug: 'gpt-a', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'max' }] }, { slug: 'gpt-b', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }] }] }));
      fs.mkdirSync(at('topics/one'), { recursive: true }); fs.writeFileSync(at('topics/one/topic.json'), '{"title":"one","skills":[]}'); fs.writeFileSync(at('topics/one/tutor.json'), JSON.stringify({ agent: 'codex', model: 'gpt-b' }));
      const qc = (config, code) => { fs.writeFileSync(at('config.json'), JSON.stringify(config)); return q(`process.env.CODEX_HOME = ${JSON.stringify(home)}; ${code}`); };
      same(qc({ agent: 'codex', effort: 'max' }, `const C = A.PRESETS.codex; return [Tu.pick('one').key, Tu.pick(null, { flags: { agent: 'codex', model: 'gpt-a' } }).key, Tu.pick(null, { flags: { agent: 'codex', model: 'gpt-b' } }).key, A.fitEffort(C, 'gpt-b', 'max'), A.fitEffort(C, 'gpt-a', 'max'), A.fitEffort(C, 'not-listed', 'max')]`),
        ['codex|gpt-b', 'codex|gpt-a|max', 'codex|gpt-b', null, 'max', 'max'], 'an inherited level');
      // an id written by hand is on offer as it is, with its model's levels, and what follows it keeps its [1m]
      const byHand = qc({ jobModel: 'claude-opus-9-1[1m]', jobEffort: 'max' }, `require('fs').writeFileSync(${JSON.stringify(at('state/tutors.json'))}, JSON.stringify({ v: 2, at: Date.now(), agents: [{ name: 'claude', label: 'C', ready: true, job: { ready: true }, models: M.claudeModels(H) }] }));
        const o = Tu.offered(), j = Tu.jobs(o), n = Tu.news(o, 'claude', j.runs.model); return [j.model, j.effort, o[0].models.find(m => m.id === j.model)?.efforts, n.to, n.use]`);
      same(byHand, ['claude-opus-9-1[1m]', 'max', ['low', 'max'], 'claude-opus-99', 'claude-opus-99[1m]'], 'with [1m]');
      same(qc({ agent: { cmd: 'mine', name: 'claude' }, jobAgent: 'claude' }, `Tu.writeJobs({ agent: 'claude', model: null, effort: null }); return A.agent('job').custom || false`), false, 'a command of one\'s own called claude does not get the jobs');
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
  // The whole way, with its own launcher: stand-ins for claude, agy and codex (gemini not there)
  await test('choosing the tutor in the app: it takes over between replies and wins over --agent; a message to another tutor\'s course reaches that one unread by the first; one that cannot start leaves the lesson with a tutor and says why', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-switch-')), bin = path.join(home, 'bin');
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(home, 'topics'), { recursive: true });
    fs.mkdirSync(path.join(home, 'state'), { recursive: true }); fs.mkdirSync(bin); fs.mkdirSync(path.join(home, 'codex'));
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ model: 'opus', redeliverSeconds: 100000, tutorPermissionMode: { agy: 'full', codex: 'full' } }));
    const FAKE = path.join(CODE, 'test', 'fake-tutor.mjs');
    const cli = (name, cases) => { const f = path.join(bin, name); fs.writeFileSync(f, `#!/bin/sh\ncase "$1" in\n${cases}\n*) exec "${process.execPath}" "${FAKE}" "$@";;\nesac\n`); fs.chmodSync(f, 0o755); return f; };
    // agy: signed in, lists its models; asked for gem-bad it dies at once, for gem-mute it sits at a question
    const agy = cli('agy', `--version) echo 8.8; exit;;\nlogin) exit 0;;\nmodels) printf 'Fetching...\\ngem-high\\tGem (High)\\ngem-bad\\tGem (Bad)\\ngem-mute\\tGem (Mute)\\n-evil\\tEvil\\n'; exit;;\n--no-server) case "$3" in gem-bad) exit 3;; gem-mute) exec sleep 600;; esac; exec "${process.execPath}" "${FAKE}" "$@";;`);
    const codex = cli('codex', `--version) echo 'codex-cli 9.9'; exit;;\nlogin) echo 'Not logged in'; exit 1;;\nsandbox) exit 0;;`);
    const port = await freePort(), base = `http://localhost:${port}`;
    const env = { ...ENV, LEARN_HOME: home, LEARN_PORT: port, CLAUDE_CONFIG_DIR: path.join(home, 'claude'), LEARN_AGY: agy, LEARN_CODEX: codex, CODEX_HOME: path.join(home, 'codex'), LEARN_SWITCH_MS: '4000', HOME: home };
    delete env.LEARN_GEMINI;
    // the list Claude Code keeps for its own menu
    const levels = l => ({ runtime: { effort_levels: l } });
    fs.mkdirSync(path.join(home, 'claude/cache/model-catalog'), { recursive: true });
    const catalog = (...more) => fs.writeFileSync(path.join(home, 'claude/cache/model-catalog/x-cc.json'), JSON.stringify({ fetchedAt: 1, catalog: { config: { models: [...more, { id: 'claude-opus-9-2', name: 'Opus 9.2', section: 'main', ...levels(['low', 'high']) }, { id: 'claude-sonnet-9', name: 'Sonnet 9', section: 'main', ...levels(['low', 'high']) },
      { id: 'claude-opus-9-1', name: 'Opus 9.1', section: 'overflow' }, { id: 'claude-opus-8', name: 'Opus 8', section: 'deprecated', disabled: true }] } } }));
    catalog();
    const call = async (p, body) => { const r = await fetch(base + p, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
    const refused = body => call('/api/tutor', body).then(() => 'accepted', e => e.message);
    const sess = () => { try { return JSON.parse(fs.readFileSync(path.join(home, 'state/session.json'), 'utf8')); } catch { return {}; } };
    const J = slug => { const d = path.join(home, 'topics', slug, 'journal'); return fs.existsSync(d) ? fs.readdirSync(d).sort().flatMap(f => fs.readFileSync(path.join(d, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))) : []; };
    const starts = () => fs.readFileSync(path.join(home, 'state/fake-claude.log'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(l => l.args);
    const ready = (what, f = () => true) => until(async () => (await call('/api/status')).phase === 'listening' && f(), what, 60000);
    const ask = async (topic, text) => { const m = await call('/api/send', { topic, kind: 'ask', text }); return until(() => J(topic).find(e => e.role === 'tutor' && e.replyTo === m.id), `the reply to "${text}"`, 60000); };
    const log = fs.openSync(path.join(home, 'launcher.log'), 'a');
    // (started the way the learner had it: the agent on the command line)
    let L = spawn(process.execPath, [BIN, 'start', 'demo', '--no-open', '--agent', 'claude', '--model', 'sonnet'], { env, stdio: ['ignore', log, log] });
    const gone = () => { L.kill('SIGTERM'); return until(() => L.exitCode != null || L.signalCode != null, 'its launcher gone', 20000); };
    try {
      await until(() => call('/api/ping').catch(() => null), 'its server', 60000);
      await ready('the first tutor');
      assert(sess().agent === 'claude' && sess().model === 'sonnet' && sess().pick === 'claude|sonnet', 'as the command line says: ' + JSON.stringify(sess()));
      const seen = await until(async () => { const r = await call('/api/tutors?topic=demo'); return r.agents.length && !r.checking && r; }, 'which agents are ready', 60000);
      const by = Object.fromEntries(seen.agents.map(a => [a.name, a]));
      assert(!by.gemini && by.claude.ready && by.agy.ready && !by.codex.ready && by.codex.why === 'Not logged in' && /codex login/.test(by.codex.fix), 'ready or not, with the reason: ' + JSON.stringify(seen.agents));
      assert(by.agy.models.map(m => m.id).join() === 'gem-high,gem-bad,gem-mute' && !JSON.stringify(seen).includes(home), 'its models, none that would read as an option, no path of this machine: ' + JSON.stringify(by.agy));
      // only what is offered
      for (const [body, re] of [[{ agent: 'codex' }, /not ready/], [{ agent: 'gemini' }, /unknown agent/], [{ agent: { cmd: 'sh' } }, /unknown agent/], [{ agent: 'agy', model: '--dangerously-skip-permissions' }, /unknown model/], [{ agent: 'agy', model: 'other' }, /unknown model/], [{ agent: 'claude', model: 'opus', effort: 'ultra' }, /unknown effort/], [{ agent: 'claude', model: 'claude-opus-9-1', effort: 'high' }, /unknown effort/], [{ agent: 'agy', model: 'gem-high', effort: 'high' }, /unknown effort/]])
        assert(re.test(await refused({ topic: 'demo', ...body })), 'refused: ' + JSON.stringify(body));
      assert(!fs.existsSync(path.join(home, 'topics/demo/tutor.json')), 'a refused choice was written');
      await ask('demo', 'hello');

      // ---- in the popover, for the course being taught
      await page.nav(`${base}/#/demo/learn`, 1200);
      await page.click('#status', 300);
      await page.waitFor(`document.querySelector('#tutorAgent option[value="agy"]')`, { timeout: 10000 });
      assert(await page.eval(`document.getElementById('tutorAgent').value === 'claude' && document.getElementById('tutorModel').value === 'sonnet' && document.getElementById('tutorUse').hidden && /Codex/.test(document.querySelector('.who-not').textContent)`), 'the menu at first');
      const turn = (id, v) => page.eval(`(() => { const s = document.getElementById('${id}'); s.value = ${JSON.stringify(v)}; s.dispatchEvent(new Event('change')); return s.value; })()`);
      const menu = id => page.eval(`[...(document.getElementById('${id}')?.options || [])].map(o => o.value)`);
      // Claude's versions by name, from the list Claude Code keeps, apart from the names that move by themselves
      const M = await page.eval(`[...document.querySelectorAll('#tutorModel optgroup')].map(g => [g.label.split(':')[0], [...g.children].map(o => o.textContent)])`);
      assert(JSON.stringify(M) === JSON.stringify([['Versions', ['Opus 9.2', 'Sonnet 9']], ['Always the newest', ['Newest Opus (now 9.2)', 'Newest Sonnet (now 9)']], ['Older versions', ['Opus 9.1']]]), 'versions: ' + JSON.stringify(M));
      assert((await menu('tutorEffort')).join() === ',low,high', 'the levels of its model: ' + await menu('tutorEffort'));
      await page.shot('tutor-models');
      // the levels go with the model, and an agent comes back as it was left
      await turn('tutorModel', 'claude-opus-9-1'); assert((await menu('tutorEffort')).length === 0, 'a model without levels has no menu for them');
      await turn('tutorModel', 'claude-opus-9-2'); await turn('tutorEffort', 'high');
      await turn('tutorAgent', 'agy'); await turn('tutorAgent', 'claude');
      assert(await page.eval(`document.getElementById('tutorModel').value + document.getElementById('tutorEffort').value`) === 'claude-opus-9-2high', 'back as it was left');
      // what is in force stays there to go back to, signed out or no longer listed as it may be; a level the model lacks is not its default
      const back = await page.eval(`(async () => {
        const { modelPick } = await import('/js/modelpick.js'), out = [], d = { model: 'm1', effort: 'max', efforts: ['low', 'max'] };
        const ags = [{ name: 'gone', label: 'Gone', ready: false, models: [], default: null }, { name: 'here', label: 'Here', ready: true, default: d, models: [{ id: 'm1', label: 'M1', efforts: ['low', 'max'] }, { id: 'm2', label: 'M2', efforts: ['low'] }] }];
        for (const now of [{ agent: 'gone', model: 'x', effort: 'high' }, { agent: 'here', model: 'old', effort: 'high' }]) {
          let v = null; const P = modelPick({ id: 'zz', side: 'tutor', agents: ags, now, value: now, onchange: x => { v = x; } }); document.body.append(P.el);
          const turn = (k, x) => { const s = document.getElementById('zz' + k); s.value = x; s.dispatchEvent(new Event('change')); };
          turn('Agent', 'here'); turn('Model', 'm2'); out.push(document.getElementById('zzEffort').options[0].textContent);
          if (now.agent === 'gone') turn('Agent', 'gone'); else { turn('Model', 'old'); turn('Effort', 'high'); }
          out.push([v.agent, v.model, v.effort].join()); P.el.remove();
        }
        return out; })()`);
      assert(JSON.stringify(back) === JSON.stringify(['Its default', 'gone,x,high', 'Its default', 'here,old,high']), 'back to what is in force: ' + JSON.stringify(back));
      // closed without saving: forgotten
      await page.click('#status', 200); await page.click('#status', 300); await page.waitFor(`document.getElementById('tutorAgent')`, { timeout: 5000 });
      await turn('tutorAgent', 'agy'); await turn('tutorAgent', 'claude');
      assert(await page.eval(`document.getElementById('tutorModel').value === 'sonnet' && document.getElementById('tutorUse').hidden`), 'what was not saved is gone, what is in force is there');
      await turn('tutorAgent', 'agy');
      // (its models that are one model at several levels show as one)
      await turn('tutorModel', 'of:Gem');
      assert(await page.eval(`document.getElementById('tutorEffort').value`) === 'gem-high', 'a level of agy is a model of its own');
      await page.eval(`document.querySelector('.who-not').open = true`);
      await sleep(300);
      await page.shot('tutor-choice');
      assert(starts().length === 1, 'a turn of the menu switches nothing');
      await page.click('#tutorUse', 300);
      await ready('agy listening', () => sess().agent === 'agy');
      assert(sess().model === 'gem-high' && sess().why === 'choice' && sess().topic === 'demo', 'the choice wins over --agent: ' + JSON.stringify(sess()));
      assert(JSON.parse(fs.readFileSync(path.join(home, 'topics/demo/tutor.json'), 'utf8')).model === 'gem-high', 'kept with the course');
      const r1 = await ask('demo', 'who is it now?');
      assert(r1.agent === 'agy', 'the reply is by the new one: ' + JSON.stringify([r1.agent, r1.model]));

      // ---- a course without a choice: the switch comes with the message, not with a look at it
      const n = starts().length;
      assert((await call('/api/tutors?topic=cells')).pick.isRunning === false && starts().length === n, 'looking at another course');
      const r2 = await ask('cells', 'and here?');
      assert(r2.agent === 'claude' && starts().length === n + 1 && sess().topic === 'cells', 'the other course\'s own tutor: ' + JSON.stringify([r2.agent, starts().length - n]));

      // ---- chosen from another course: nothing now
      const later = await call('/api/tutor', { topic: 'demo', agent: 'claude', model: 'opus', effort: 'high' });
      await sleep(1500);
      assert(later.mode === 'later' && starts().length === n + 1, 'no restart for a course that is not being taught: ' + later.mode);

      // ---- one that dies at its start, and one that never says a word
      for (const [model, why] of [['gem-bad', /exit 3/], ['gem-mute', /never got to the lesson/]]) {
        const c = await call('/api/tutor', { topic: 'cells', agent: 'agy', model });
        assert(c.mode === 'switching', model + ': ' + c.mode);
        await ready(model + ': someone teaches again', () => sess().instead?.key === 'agy|' + model);
        assert(sess().agent === 'claude' && why.test(sess().instead.why), model + ': ' + JSON.stringify(sess()));
        assert(J('cells').some(e => e.kind === 'session' && e.text === `Antigravity (${model}) could not start, Claude Code (sonnet) teaches meanwhile`), 'said in the thread: ' + JSON.stringify(J('cells').filter(e => e.kind === 'session').map(e => e.text)));
        const k = starts().length;
        assert((await ask('cells', 'still there? ' + model)).agent === 'claude' && starts().length === k, 'and answers, with no further attempt');
      }
      await page.nav(`${base}/#/cells/learn`, 1200);
      // (still open from the other course: it follows)
      const said = await page.waitFor(`document.querySelector('#whoInstead')?.textContent`, { timeout: 10000 });
      assert(/Gem|Antigravity/.test(said) && /never got to the lesson/.test(said) && /Claude Code \(sonnet\) teaches meanwhile/.test(said), 'the popover says it: ' + said);
      await page.shot('tutor-instead');

      // ---- a tutor with no course yet gets a message of another tutor's course: back in the queue, unread
      const s0 = sess(); fs.writeFileSync(path.join(home, 'state/session.json'), JSON.stringify({ ...s0, topic: null, instead: undefined }));
      const r3 = await ask('demo', 'first words to an idle tutor');
      assert(r3.agent === 'claude' && sess().model === 'opus' && sess().effort === 'high' && r3.effort === 'high' && sess().id !== s0.id, 'the chosen one answered: ' + JSON.stringify(sess()));
      assert(/--model opus --effort high/.test(starts().at(-1).args.join(' ')), 'the level reaches the agent: ' + starts().at(-1).args);
      // (its reply is in the thread a moment before the tutor notes that it replied)
      const replied = () => fs.readFileSync(path.join(home, 'state/fake-claude.log'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(l => l.event === 'replied' && l.id === r3.replyTo);
      const got = await until(() => replied().length && replied(), 'the reply noted by the tutor');
      assert(got.length === 1 && got[0].session === sess().id, 'answered once, by the new session: ' + JSON.stringify(got));

      // ---- a newer version: a dot, a line with the button, nothing by itself; "Not now" is for that version
      const before = starts().length;
      await ready('between replies'); assert((await call('/api/tutor', { topic: 'demo', agent: 'claude', model: 'claude-opus-9-2', effort: 'low' })).mode === 'switching', 'only another version: a switch');
      await ready('9.2 teaches', () => sess().model === 'claude-opus-9-2' && sess().effort === 'low');
      assert((await call('/api/tutors?topic=demo')).news === null, 'the newest: no news');
      catalog({ id: 'claude-opus-9-10', name: 'Opus 9.10', section: 'main', ...levels(['low', 'high']) });
      await call('/api/tutors/check', { topic: 'demo' });
      const N = await until(async () => { const r = await call('/api/tutors?topic=demo'); return !r.checking && r.news; }, 'news', 30000);
      assert(N.kind === 'newer' && N.from === 'claude-opus-9-2' && N.to === 'claude-opus-9-10', JSON.stringify(N));
      await page.nav('about:blank', 100); await page.nav(`${base}/#/demo/learn`, 1200);
      await page.waitFor(`document.getElementById('modelMark')`, { timeout: 10000 });
      await page.shot('tutor-news-dot');
      if (!await page.eval(`!!document.querySelector('.tutor-pop')`)) await page.click('#status', 300);
      await page.waitFor(`document.getElementById('tutorNewsUse')`, { timeout: 10000 });
      await page.shot('tutor-news');
      await page.click('#tutorNewsSeen', 300);
      // (the maintenance agents run "opus", which moved with it: said too, until that is answered)
      await until(() => page.eval(`!document.getElementById('tutorNews') && !!document.getElementById('modelMark') && /Opus 9.10/.test(document.getElementById('whoJobs')?.textContent)`), 'said no more of the tutor');
      // answered, closed before the reply comes, opened again: the section is there
      await page.eval(`(() => { const f = window.fetch; window.fetch = async (u, o) => { const r = await f(u, o); if (String(u).includes('/api/tutors/seen')) { await new Promise(x => setTimeout(x, 900)); window.fetch = f; window.__late = true; } return r; }; document.getElementById('whoJobsSeen').click(); document.getElementById('status').click(); })()`);
      await page.waitFor(`window.__late`, { timeout: 8000 }); await sleep(300);
      await page.click('#status', 300);
      await until(() => page.eval(`!!document.getElementById('tutorAgent') && !document.getElementById('tutorWho').hidden`), 'the menus after a late reply', 8000);
      await until(() => page.eval(`!document.getElementById('whoJobs') && !document.getElementById('modelMark')`), 'nor of the maintenance');
      assert(starts().length === before + 1 && sess().model === 'claude-opus-9-2', 'nothing changed by itself');
      catalog({ id: 'claude-opus-9-11', name: 'Opus 9.11', section: 'main', ...levels(['low', 'high']) });
      // (a look is not repeated within 5 s)
      await until(async () => { await call('/api/tutors/check', { topic: 'demo' }); return (await call('/api/tutors?topic=demo')).news?.to === 'claude-opus-9-11'; }, 'the next one is news again', 30000);

      // ---- the maintenance agents: three keys of config.json, the rest and the tutor's side as they were
      const cfg = () => JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')), cfg0 = cfg(), key0 = sess().pick;
      await page.nav(`${base}/#/demo/system/settings`, 1000);
      if (await page.eval(`!!document.querySelector('.tutor-pop')`)) await page.click('#status', 200);
      await page.waitFor(`document.getElementById('jobsModel')`, { timeout: 10000 });
      assert(await page.eval(`document.getElementById('jobsAgent').value === 'claude' && document.getElementById('jobsModel').value === '' && document.getElementById('jobsSave').hidden && ![...document.getElementById('jobsAgent').options].some(o => o.value === 'codex')`), 'as config.json has it');
      await turn('jobsModel', 'claude-opus-9-1'); await turn('jobsModel', 'claude-sonnet-9'); await turn('jobsEffort', 'low');
      await page.eval(`document.getElementById('setJobs').scrollIntoView({ block: 'center' })`); await sleep(200);
      await page.shot('settings-jobs-model');
      await page.size(390, 700); await page.eval(`document.getElementById('jobsPick').scrollIntoView({ block: 'center' })`); await sleep(300);
      await page.shot('settings-jobs-model-phone');
      const box = await page.eval(`(() => { const a = document.querySelector('.set-models'), k = a.lastElementChild.getBoundingClientRect(), r = a.getBoundingClientRect(); return { slack: r.bottom - k.bottom, right: r.right, w: innerWidth }; })()`);
      assert(Math.abs(box.slack) < 2 && box.right <= box.w, 'on a phone: as high as what is in it, and inside: ' + JSON.stringify(box));
      await page.size(1400, 900); await sleep(200);
      await page.click('#jobsSave', 300);
      await until(() => cfg().jobModel, 'saved');
      assert(JSON.stringify(cfg()) === JSON.stringify({ ...cfg0, jobAgent: 'claude', jobModel: 'claude-sonnet-9', jobEffort: 'low' }), 'config.json: ' + JSON.stringify(cfg()));
      await page.waitFor(`/next run/.test(document.getElementById('jobsNote')?.textContent)`, { timeout: 5000 });
      const jobRefused = body => call('/api/tutors/jobs', body).then(() => 'accepted', e => e.message);
      for (const [body, re] of [[{ agent: { cmd: 'sh' } }, /unknown agent/], [{ agent: 'codex' }, /not ready/], [{ agent: 'claude', model: '--x' }, /unknown model/], [{ agent: 'claude', effort: 'full' }, /unknown effort/]]) assert(re.test(await jobRefused(body)), 'refused: ' + JSON.stringify(body));
      // nobody looked yet, or the look failed: said, with a way to look again
      await page.eval(`(() => { const f = window.fetch; window.fetch = async (u, o) => { if (!/\\/api\\/tutors$/.test(String(u))) return f(u, o); const j = await (await f(u, o)).json(); window.fetch = f; return new Response(JSON.stringify({ ...j, agents: [], checking: false, failed: true, jobs: { agent: 'claude', label: 'Claude Code', custom: false } }), { headers: { 'content-type': 'application/json' } }); }; import('/js/system.js').then(m => m.onTutors()); })()`);
      await page.waitFor(`document.getElementById('jobsWait') && !document.getElementById('jobsAgent') && !document.getElementById('jobsCheck').disabled`, { timeout: 5000 });
      await sleep(5100); await page.click('#jobsCheck', 300);
      await page.waitFor(`document.getElementById('jobsModel')?.value === 'claude-sonnet-9'`, { timeout: 15000 });
      await call('/api/tutors/jobs', { agent: 'claude', model: null, effort: null, jobPermissionMode: 'full' });
      assert(JSON.stringify(cfg()) === JSON.stringify(cfg0) && sess().pick === key0, 'back to the default: the keys are gone');

      // ---- a launcher from before the levels: only the model counts, and the page says what to do
      const s9 = sess(), n9 = starts().length, { effort: _e, ...s8 } = s9; fs.writeFileSync(path.join(home, 'state/session.json'), JSON.stringify({ ...s8, pick: 'claude|claude-opus-9-2' }));
      const old9 = await call('/api/tutor', { topic: 'demo', agent: 'claude', model: 'claude-opus-9-2', effort: 'high' });
      assert(old9.mode === 'same' && old9.pick.isRunning && old9.running.noEffort, 'no restart it could do nothing with: ' + JSON.stringify([old9.mode, old9.pick]));
      await sleep(1200); assert(starts().length === n9, 'nothing restarted');
      fs.writeFileSync(path.join(home, 'state/session.json'), JSON.stringify(s9));

      // ---- a launcher from before this: the page says so, the choice is kept
      const s1 = sess(); fs.writeFileSync(path.join(home, 'state/session.json'), JSON.stringify({ ...s1, pick: undefined }));
      const k = starts().length;
      assert((await call('/api/tutor', { topic: 'demo', agent: 'agy', model: 'gem-high' })).mode === 'saved', 'an old launcher');
      await page.nav(`${base}/#/demo/learn`, 1200);
      if (!await page.eval(`!!document.querySelector('.tutor-pop')`)) await page.click('#status', 300);
      assert(/quit it in its terminal and start it again/.test(await page.waitFor(`document.querySelector('#whoOld')?.textContent`, { timeout: 10000 })), 'the page says what to do');
      await page.shot('tutor-old-launcher');
      await sleep(1500);
      assert(starts().length === k, 'and nothing restarts');
      // the System page leads to the same menu
      await page.nav(`${base}/#/demo/system/status`, 1200);
      if (await page.eval(`!!document.querySelector('.tutor-pop')`)) await page.click('#status', 200);
      await page.waitFor(`document.getElementById('sysTutor')`, { timeout: 10000 });
      // (the page redraws itself every few seconds: on a busy machine a click can fall on a button just replaced)
      await until(async () => { if (await page.eval(`!!document.querySelector('.tutor-pop')`)) return true; await page.eval(`document.getElementById('sysTutor')?.click()`); return false; }, 'the menu opened from the System page', 20000);
      await page.waitFor(`document.getElementById('tutorAgent')`, { timeout: 20000 });
      await page.shot('tutor-system');

      // ---- the next plain `bin/learn`, no choice: at once the one who taught the course they were last in
      await page.nav('about:blank', 200);
      await gone();
      fs.rmSync(path.join(home, 'topics/demo/tutor.json'));
      const day = fs.readdirSync(path.join(home, 'topics/demo/journal')).sort().at(-1);
      fs.appendFileSync(path.join(home, 'topics/demo/journal', day), JSON.stringify({ id: day.slice(0, 10) + '.900', ts: new Date().toISOString(), role: 'tutor', kind: 'message', topic: 'demo', text: 'by the other one', agent: 'agy', model: 'gem-high' }) + '\n');
      L = spawn(process.execPath, [BIN, 'start', '--no-open'], { env, stdio: ['ignore', log, log] });
      await until(() => starts().length > k, 'a tutor again', 60000);
      await ready('it listens');
      assert(sess().agent === 'agy' && sess().model === 'gem-high' && sess().why === 'last' && sess().topic === null, 'who starts: ' + JSON.stringify(sess()));
      assert((await ask('demo', 'back again')).agent === 'agy' && starts().length === k + 1, 'and answers without a switch');
    } catch (e) {
      throw new Error(e.message + '\nlauncher: ' + fs.readFileSync(path.join(home, 'launcher.log'), 'utf8').slice(-1200));
    } finally {
      await gone().catch(() => L.kill('SIGKILL'));
      await page.nav(`${BASE}/#/demo/learn`, 900);
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
  // The ways a switch went wrong in review (2026-12-26), one after the other on one launcher
  await test('a tutor that is slow with its first reply is left to it; one that fails late, or is signed out, has a stand-in that does not become the course\'s tutor; a choice taken back holds', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-switch2-')), at = f => path.join(home, f), FAKE = path.join(CODE, 'test', 'fake-tutor.mjs');
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), at('topics'), { recursive: true });
    for (const d of ['state', 'bin']) fs.mkdirSync(at(d));
    fs.writeFileSync(at('config.json'), JSON.stringify({ redeliverSeconds: 100000, tutorPermissionMode: { agy: 'full' } }));
    // gem-late: gives up after two seconds (settled by then), until it is "fixed": then only its first reply takes long
    fs.writeFileSync(at('bin/agy'), `#!/bin/sh\ncase "$1" in\n--version) [ -f "${home}/slow" ] && sleep 3; echo 8.8; exit;;\nlogin) [ ! -f "${home}/signed-out" ]; exit;;\nmodels) printf 'gem-high\\tHigh\\ngem-late\\tLate\\n'; exit;;\nesac
[ "$3" = gem-late ] && { [ -f "${home}/fixed" ] || { sleep 2; exit 1; }; export FAKE_FIRST_REPLY_MS=6000; }\nexec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
    const port = await freePort(), env = { ...ENV, LEARN_HOME: home, LEARN_PORT: port, CLAUDE_CONFIG_DIR: at('claude'), LEARN_AGY: at('bin/agy'), HOME: home, LEARN_SWITCH_MS: '4000', LEARN_AGENT_SETTLED_MS: '1000', LEARN_FRESH_QUIET_MS: '2500' };
    const call = async (p, body) => { const r = await fetch(`http://localhost:${port}${p}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
    const sess = () => { try { return JSON.parse(fs.readFileSync(at('state/session.json'), 'utf8')); } catch { return {}; } };
    const J = slug => { const d = at(`topics/${slug}/journal`); return fs.existsSync(d) ? fs.readdirSync(d).sort().flatMap(f => fs.readFileSync(path.join(d, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))) : []; };
    const starts = () => fs.readFileSync(at('state/fake-claude.log'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(l => l.args).length;
    const ready = (what, f = () => true) => until(async () => (await call('/api/status').catch(() => ({}))).phase === 'listening' && f(), what, 60000);
    const ask = async (topic, text) => { const m = await call('/api/send', { topic, kind: 'ask', text }); return until(() => J(topic).find(e => e.role === 'tutor' && e.replyTo === m.id), `the reply to "${text}"`, 60000); };
    const choose = (topic, agent, model) => call('/api/tutor', { topic, agent, model });
    // demo was last taught by agy, which is signed out now
    const said = role => ({ ts: new Date().toISOString(), role, kind: role === 'user' ? 'ask' : 'message', text: 'before', ...(role === 'tutor' ? { agent: 'agy', model: 'gem-high' } : {}) });
    execFileSync(process.execPath, ['-e', `require('./app/store').appendJournal('demo', ${JSON.stringify([said('user'), said('tutor')])})`], { env, cwd: CODE });
    fs.writeFileSync(at('signed-out'), '');
    const log = fs.openSync(at('launcher.log'), 'a');
    const L = spawn(process.execPath, [BIN, 'start', 'demo', '--no-open'], { env, stdio: ['ignore', log, log] });
    try {
      await ready('a stand-in');
      assert(sess().agent === 'claude' && sess().instead?.key === 'agy|gem-high' && sess().topic === null, 'claude stands in: ' + JSON.stringify(sess()));
      // a notice of the phone, left in the queue, does not bind a tutor that has no course to that course
      execFileSync(process.execPath, ['-e', `require('./app/store').enqueue(require('./app/session').phoneOpenEntry('cells'))`], { env, cwd: CODE });
      await until(() => !fs.readdirSync(at('state/inbox')).length, 'the notice gone');
      assert(sess().topic === null && !J('cells').some(e => e.kind === 'session'), 'the notice took up a course: ' + JSON.stringify(sess()));
      assert((await ask('demo', 'hello')).standIn === true, 'said on its messages');
      const t = await call('/api/tutors?topic=demo');
      assert(t.pick.agent === 'agy' && t.pick.why === 'last' && t.instead && !t.pick.later, 'the course is still agy\'s: ' + JSON.stringify([t.pick, t.instead]));
      fs.rmSync(at('signed-out'));
      // fails after it "settled", without a word
      await ready('between replies');
      await call('/api/tutors/check', { topic: 'demo' });
      await until(async () => { const r = await call('/api/tutors?topic=demo'); return !r.checking && r.agents.find(a => a.name === 'agy')?.ready; }, 'agy ready', 30000);
      await choose('demo', 'agy', 'gem-late');
      await ready('a stand-in again', () => sess().instead?.key === 'agy|gem-late');
      assert(L.exitCode == null && /before it got to the lesson \(exit 1\)/.test(sess().instead.why), 'the launcher goes on: ' + JSON.stringify(sess()));
      // chosen for another course once it is fixed: tried again. Its message is there already (its `wait` is over at once) and its reply takes longer than LEARN_SWITCH_MS
      fs.writeFileSync(at('fixed'), '');
      assert((await choose('cells', 'agy', 'gem-late')).mode === 'later', 'for the other course');
      const n = starts(), slow = await ask('cells', 'take your time');
      assert(slow.agent === 'agy' && starts() === n + 1 && !sess().instead, 'left to finish: ' + JSON.stringify([slow.agent, starts() - n, sess()]));
      // chosen and taken back while the other is being looked at: the old one is stopped, the new one not there yet
      await choose('cells', 'claude', null);
      await ready('claude in cells', () => sess().agent === 'claude' && sess().topic === 'cells');
      fs.writeFileSync(at('slow'), '');
      const old = sess().claudePid, alive = p => { try { process.kill(p, 0); return true; } catch { return false; } };
      await choose('cells', 'agy', 'gem-high');
      await until(() => !alive(old) && !fs.existsSync(at('state/handoff.json')), 'the old one stopped', 30000);
      assert((await choose('cells', 'claude', null)).mode === 'switching', 'taken back in between');
      fs.rmSync(at('slow'));
      await ready('claude again', () => sess().claudePid !== old && sess().agent === 'claude');
      assert((await ask('cells', 'who is it?')).agent === 'claude', 'as chosen last');
      // taken back before the switch: the same session goes on
      await ready('between replies again');
      const id = sess().id;
      assert((await choose('cells', 'agy', 'gem-high')).mode === 'switching' && (await choose('cells', 'claude', null)).mode === 'same', 'chosen and taken back');
      await sleep(4000);
      assert(sess().id === id && !fs.existsSync(at('state/handoff.json')) && (await ask('cells', 'still you?')).agent === 'claude' && sess().id === id, 'no restart for it: ' + JSON.stringify(sess()));
      // (and it is still being watched: a fresh tutor works)
      await ready('listening'); await call('/api/handoff', { topic: 'cells' });
      await ready('a fresh one', () => sess().id !== id);
    } catch (e) {
      throw new Error(e.message + '\nlauncher: ' + fs.readFileSync(at('launcher.log'), 'utf8').slice(-1200));
    } finally {
      L.kill('SIGTERM'); await until(() => L.exitCode != null || L.signalCode != null, 'its launcher gone', 20000).catch(() => L.kill('SIGKILL'));
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
  // A Codex tutor with Claude logged out (needed only by the jobs) was kept from starting (#241)
  await test('setup checks: what only the background jobs\' agent lacks is a warning at a start (the tutor starts), and ! in bin/learn doctor; what the tutor\'s agent lacks still stops it', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-doctor-')), bin = path.join(home, 'bin');
    fs.mkdirSync(path.join(home, 'state'), { recursive: true }); fs.mkdirSync(bin);
    const fake = (name, body) => { fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(bin, name), 0o755); };
    fake('claude', 'case "$1" in --version) echo "9.9 (Claude Code)";; auth) echo \'{"loggedIn": false}\';; esac');
    fake('codex', 'case "$1" in --version) echo "codex-cli 9.9";; login) echo "Logged in using ChatGPT";; esac; exit 0');
    fake('agy', 'case "$1" in --version) echo "8.8";; login) echo "Not signed in as someone@example.com"; exit 1;; esac');
    const env = { ...ENV, LEARN_HOME: home, PATH: `${bin}:${process.env.PATH}` };
    delete env.LEARN_CLAUDE; delete env.ANTHROPIC_API_KEY; delete env.LEARN_CODEX; delete env.LEARN_AGY;
    const ready = config => { fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify(config)); return spawnSync(process.execPath, ['-e', `require('./app/doctor').ready().then(ok => console.log('READY ' + ok))`], { env, cwd: CODE, encoding: 'utf8', timeout: 60000 }); };
    try {
      const r = ready({ tutorAgent: 'codex' });
      assert(/READY true/.test(r.stdout) && /the background jobs' agent isn't ready/.test(r.stderr) && /! Claude Code login: not logged in/.test(r.stderr) && !/✓ Codex/.test(r.stderr), 'codex tutor, claude logged out: ' + r.stdout + r.stderr);
      const doc = spawnSync(process.execPath, [BIN, 'doctor'], { env, encoding: 'utf8', timeout: 60000 });
      assert(doc.status === 1 && /✓ Codex \(tutor\)/.test(doc.stdout) && /! Claude Code login: not logged in/.test(doc.stdout) && /The tutor runs; the background jobs/.test(doc.stdout), 'doctor: ' + doc.stdout + doc.stderr);
      const ra = ready({ tutorAgent: 'agy', tutorPermissionMode: { agy: 'full' } });
      assert(/READY false/.test(ra.stdout) && /✗ Antigravity login: not signed in/.test(ra.stderr) && !/example\.com|auto mode/.test(ra.stderr), 'agy signed out: ' + ra.stdout + ra.stderr);
      const r2 = ready({});   // the tutor on Claude itself: still stops
      assert(/READY false/.test(r2.stdout) && /not ready to start yet/.test(r2.stderr) && /✗ Claude Code login: not logged in/.test(r2.stderr), 'claude tutor logged out: ' + r2.stdout + r2.stderr);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
  await test('status light: green, then yellow from 70% of the handoff threshold, red from 90%, with the reason in words; stalled messages and a quiet agent without a meter count too', async () => {
    // the rule itself (app/sysstats.js)
    const H = JSON.parse(execFileSync(process.execPath, ['-e', `const Y = require('./app/sysstats'); const c = t => ({ tokens: t, limit: 400000 });
      const lv = o => { const h = Y.tutorHealth(o); return h.level + ':' + h.reasons.map(r => r.short).join('+'); };
      console.log(JSON.stringify([lv({ context: c(279000) }), lv({ context: c(280000) }), lv({ context: c(359000) }), lv({ context: c(360000) }), lv({ context: c(420000) }),
        lv({ context: c(100000), stalled: ['demo/x'] }), lv({ context: c(300000), watchdogFired: 2 }), lv({ turns: 55, handoffMessages: 80 }), lv({ turns: 56, handoffMessages: 80 }), lv({ turns: 72, handoffMessages: 80 }),
        lv({ context: c(200000), waits: { recent: 200, usual: 60, n: 5 } }), lv({ context: c(100000), waits: { recent: 200, usual: 60, n: 5 } }), lv({ context: c(200000), waits: { recent: 100, usual: 30, n: 5 } }),
        Y.tutorHealth({ context: c(310000) }).reasons[0].text]))`], { env: ENV, cwd: CODE, encoding: 'utf8' }));
    assert(JSON.stringify(H.slice(0, -1)) === JSON.stringify(['ok:', 'warn:context 70%', 'warn:context 90%', 'now:context 90%', 'now:context 105%', 'now:no reply', 'now:not answering+context 75%',
      'ok:', 'warn:56/80 messages', 'now:72/80 messages', 'warn:slow replies', 'ok:', 'ok:']), 'tutorHealth: ' + JSON.stringify(H));
    assert(/^Context 310k of 400k \(78%\)/.test(H.at(-1)), H.at(-1));
    // in the UI: the fresh session is small, so the light is green and the pill says nothing more
    await page.nav(`${BASE}/#/demo/learn`, 1000);
    const st0 = await until(async () => { const x = await api('/api/status'); return x.phase === 'listening' && x.health && x; }, 'a listening tutor with a light');
    assert(st0.health.level === 'ok' && !st0.health.reasons.length && !(st0.context?.tokens > 60000), 'a fresh session is not green (the size of the session it replaced?): ' + JSON.stringify([st0.health, st0.context]));
    await page.waitFor(`document.querySelector('#status').dataset.light === 'ok' && !document.querySelector('#status .light-tag')`, { timeout: 5000 });
    // each fake turn adds 30k of 150k: yellow comes first, then red, before the automatic handoff
    const before = sessions().length, seen = [];
    let had = st0.context?.tokens || 0;
    for (let i = 0; i < 6 && sessions().length === before && seen.at(-1)?.level !== 'now'; i++) {
      await api('/api/send', { topic: 'demo', kind: 'ask', text: 'light filler ' + i });
      await until(() => fakeLog().some(l => l.event === 'replied' && journal().find(e => e.id === l.id)?.text === 'light filler ' + i), 'reply ' + i);
      // (the context is read every few seconds: wait for this reply's size)
      const st = await until(async () => { const x = await api('/api/status'); return x.phase === 'listening' && x.context?.tokens > had && x; }, 'the context after reply ' + i);
      had = st.context.tokens;
      const f = st.context.tokens / st.context.limit;
      assert(st.health.level === (f >= 0.9 ? 'now' : f >= 0.7 ? 'warn' : 'ok'), `level ${st.health.level} at ${Math.round(f * 100)}%`);
      if (st.health.level !== 'ok' && st.health.level !== seen.at(-1)?.level) {
        seen.push({ level: st.health.level, f });
        await page.waitFor(`document.querySelector('#status').classList.contains('light-${st.health.level}')`, { timeout: 5000 });
        const pill = await page.eval(`(() => { const e = document.querySelector('#status'); return { text: e.innerText.replace(/\\s+/g, ' '), title: e.title, tag: getComputedStyle(e.querySelector('.light-tag .long')).display !== 'none' }; })()`);
        assert(pill.tag && pill.text.includes(st.health.level === 'warn' ? 'fresh tutor soon' : 'restart now'), 'the pill says it in words: ' + JSON.stringify(pill));
        assert(/Context \d+k of 150k/.test(pill.title), 'the reason is in the tooltip: ' + pill.title);
        await page.click('#status', 300);
        const p = await page.waitFor(`document.querySelector('#popLight')?.innerText`, { timeout: 3000 });
        assert(/Context \d+k of 150k/.test(p) && (st.health.level === 'warn' ? /sensible/ : /Restart the tutor now/i).test(p), 'popover: ' + p);
        assert(await page.eval(`[...document.querySelectorAll('.tutor-pop .pop-f .btn')].find(b => /Fresh tutor/.test(b.textContent)).classList.contains('btn-primary')`), 'Fresh tutor is not the main button');
        await page.shot('status-light-' + st.health.level);
        await page.click('#status', 200);
      }
    }
    assert(seen.map(x => x.level).join() === 'warn,now', 'yellow, then red: ' + JSON.stringify(seen));
    assert(sessions().length === before, 'the light replaced the tutor: it only informs');
  });
  await test('automatic handoff when the context passes the threshold (after replying)', async () => {
    const before = sessions().length;
    // each fake turn adds 30k tokens; the new session starts at 20k, threshold 150k
    for (let i = 0; i < 6 && sessions().length === before; i++) {
      await api('/api/send', { topic: 'demo', kind: 'ask', text: 'filler ' + i });
      await until(() => fakeLog().some(l => l.event === 'replied' && journal().find(e => e.id === l.id)?.text === 'filler ' + i) || sessions().length > before, 'reply ' + i);
    }
    await until(async () => sessions().length === before + 1 && (await api('/api/status')).phase === 'listening', 'auto handoff', 20000);
    // (a filler sent while the tutors changed over is answered by the new one: "listening" can be read before it took it)
    const last = journal().filter(e => e.role === 'user').at(-1);
    await until(() => journal().some(e => e.role === 'tutor' && e.kind === 'message' && e.replyTo === last.id), 'every filler answered, before the handoff or by the new tutor');
  });
  await test('"Restart now" on a stuck tutor requeues the unanswered message', async () => {
    const before = sessions().length;
    const sent = await api('/api/send', { topic: 'demo', kind: 'ask', text: 'STALL-ONCE please' });
    await until(() => fakeLog().some(l => l.event === 'stalling' && l.id === sent.id), 'tutor stalls');
    assert((await api('/api/status')).phase === 'thinking', 'thinking while stuck');
    await api('/api/handoff', { topic: 'demo', force: true });
    await until(() => fakeLog().some(l => l.event === 'replied' && l.id === sent.id), 'new tutor answers the requeued message', 20000);
    assert(sessions().length === before + 1, 'exactly one new session');
    const replies = journal().filter(e => e.role === 'tutor' && e.kind === 'message' && e.replyTo === sent.id);
    assert(replies.length === 1, 'replies: ' + replies.length);
  });
  await test('a retried send (same client id) is saved once: the server returns the entry it already has', async () => {
    const n0 = journal().length;
    const body = { topic: 'demo', kind: 'ask', text: 'retry me FAKE-NOREPLY', cid: 'test-cid-1' };
    const a = await api('/api/send', body), b = await api('/api/send', body);
    assert(a.id === b.id, `two ids: ${a.id} ${b.id}`);
    assert(journal().filter(e => e.text === body.text).length === 1 && journal().length >= n0 + 1, 'posted twice');
    await until(() => fakeLog().some(l => l.event === 'noreply' && l.id === a.id), 'picked up');
  });
  await test('"thinking" ends when the tutor goes back to listening without a reply (it never sticks)', async () => {
    const sent = await api('/api/send', { topic: 'demo', kind: 'action', text: 'FAKE-NOREPLY switch threads' });
    await until(() => fakeLog().some(l => l.event === 'noreply' && l.id === sent.id), 'picked up');
    await until(async () => (await api('/api/status')).phase === 'listening', 'listening again', 6000);
  });
  await test('a message claimed by a wait that died before showing it is delivered again by the next wait', async () => {
    const inbox = path.join(HOME, 'state/inbox'), id = 'lost-' + Date.now();
    fs.writeFileSync(path.join(inbox, `1-${id}.json.999999`), JSON.stringify({ id, topic: 'demo', role: 'user', kind: 'ask', text: 'claimed, then the wait died', ts: new Date().toISOString() }));
    await api('/api/send', { topic: 'demo', kind: 'action', text: 'FAKE-NOREPLY nudge: the tutor re-arms wait' });
    await until(() => fakeLog().some(l => l.event === 'replied' && l.id === id), 'the lost message reaches the tutor', 10000);
    assert(!fs.readdirSync(inbox).some(f => f.includes(id)), 'claim file left behind: ' + fs.readdirSync(inbox));
  });
  await test('a message the tutor was given and left unanswered (its wait printed into the void, or it went back to listening) is delivered again by the running wait, once, and answered once', async () => {
    setConfig({ redeliverSeconds: 1 });
    try {
      const sent = await api('/api/send', { topic: 'demo', kind: 'ask', text: 'FAKE-NOREPLY lost on the way' });
      await until(() => fakeLog().some(l => l.event === 'noreply' && l.id === sent.id), 'delivered the first time');
      const again = await until(() => fakeLog().find(l => l.event === 'replied' && l.id === sent.id), 'delivered again and answered, with nothing sent meanwhile', 20000);
      assert(/DELIVERED AGAIN/.test(again.head), 'not marked as delivered again: ' + again.head);
      await sleep(2500);
      assert(journal().filter(e => e.role === 'tutor' && e.kind === 'message' && e.replyTo === sent.id).length === 1, 'answered more than once');
      assert(!(await api('/api/status')).stalled.length, 'an answered message is listed as stalled');
      // one the tutor leaves alone even the second time: delivered twice, no more, and the thread says so
      await page.nav(`${BASE}/#/demo/learn`, 900);
      const never = await api('/api/send', { topic: 'demo', kind: 'ask', text: 'FAKE-NEVER answered' });
      await until(() => fakeLog().filter(l => l.event === 'noreply' && l.id === never.id).length === 2, 'delivered twice', 20000);
      await until(async () => (await api('/api/status')).stalled.includes(`demo/${never.id}`), 'status lists it as stalled', 15000);
      await page.waitFor(`/No reply yet/.test(document.querySelector('.typing.stalled')?.textContent || '') && !!document.querySelector('.typing.stalled .btn')`, { timeout: 8000 });
      await page.shot('stalled-message');
      await sleep(3000);
      assert(fakeLog().filter(l => l.event === 'noreply' && l.id === never.id).length === 2, 'delivered a third time');
    } finally { setConfig(); }
    // the next reply in the thread ends it
    const next = await api('/api/send', { topic: 'demo', kind: 'ask', text: 'and on we go' });
    await until(() => fakeLog().some(l => l.event === 'replied' && l.id === next.id), 'next message answered');
    await page.waitFor(`!document.querySelector('.typing.stalled')`, { timeout: 8000 });
  });
  await test('watchdog: a tutor that took a message, went quiet and listens no more is replaced by itself, and the fresh one answers', async () => {
    const before = sessions().length;
    const sent = await api('/api/send', { topic: 'demo', kind: 'ask', text: 'STALL-ONCE and nobody presses a button' });
    await until(() => fakeLog().some(l => l.event === 'stalling' && l.id === sent.id), 'tutor stalls');
    setConfig({ watchdogSeconds: 2 });
    try {
      await until(() => fakeLog().some(l => l.event === 'replied' && l.id === sent.id), 'a fresh tutor answers without anyone asking', 30000);
    } finally { setConfig(); }
    assert(sessions().length === before + 1, 'sessions started: ' + (sessions().length - before));
    assert(journal().filter(e => e.role === 'tutor' && e.kind === 'message' && e.replyTo === sent.id).length === 1, 'answered once');
    assert(/watchdog: .*replacing the tutor/.test(fs.readFileSync(path.join(HOME, 'state/server.log'), 'utf8')), 'server.log says why');
    await until(async () => (await api('/api/status')).phase === 'listening', 'listening again', 20000);
  });
  await test('a command never ends in silence: a server that dies mid-answer is an error for post, and wait prints its message first; a wait that cannot print puts the message back', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-cut-'));
    fs.cpSync(path.join(HOME, 'topics'), path.join(copy, 'topics'), { recursive: true });
    const port = Number(SPARE[334]);
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: String(port) };
    delete cenv.LEARN_SESSION;
    const enqueue = m => execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); S.ensureDir(S.INBOX); S.enqueue(JSON.parse(process.argv[1]))`, JSON.stringify(m)], { env: cenv });
    const runCli = (a, { input, stdout = 'pipe' } = {}) => new Promise(res => {
      const c = spawn(process.execPath, [BIN, ...a], { env: cenv, stdio: ['pipe', stdout, 'pipe'] });
      let o = '', e = ''; c.stdout?.on('data', d => o += d); c.stderr.on('data', d => e += d);
      c.stdin.end(input || '');
      const t = setTimeout(() => c.kill('SIGKILL'), 20000);
      c.on('exit', status => { clearTimeout(t); res({ status, stdout: o, stderr: e }); });
    });
    // a server that answers the ping and then dies in the middle of every other answer
    const srv = net.createServer(sock => {
      sock.on('error', () => {});
      sock.on('data', d => {
        if (/^GET \/api\/ping/.test(String(d))) { const b = JSON.stringify({ ok: true, home: fs.realpathSync(copy) }); return sock.write(`HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: ${b.length}\r\n\r\n${b}`); }
        sock.write('HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 400\r\n\r\n[{"id"'); setTimeout(() => sock.destroy(), 30);
      });
    });
    await new Promise(r => srv.listen(port, '127.0.0.1', r));
    const inbox = () => fs.readdirSync(path.join(copy, 'state/inbox'));
    try {
      const p = await runCli(['post', '--topic', 'demo', '--force'], { input: 'cut off mid-answer' });
      assert(p.status === 1 && /closed the connection/.test(p.stderr), `post ended with ${p.status}: ${p.stdout}${p.stderr}`);
      enqueue({ id: 'cut-1', topic: 'demo', role: 'user', kind: 'ask', text: 'printed before the server is told', ts: new Date().toISOString() });
      const w = await runCli(['wait']);
      assert(w.status === 0 && w.stdout.includes('printed before the server is told') && /re-run `bin\/learn wait`/.test(w.stdout), `wait: ${w.status} ${w.stdout}${w.stderr}`);
      assert(!inbox().length, 'left in the inbox: ' + inbox());
    } finally { srv.close(); }
    // stdout that refuses every write (Linux has a device for that): exit 1, and the message is queued again
    if (fs.existsSync('/dev/full')) {
      enqueue({ id: 'cut-2', topic: 'demo', role: 'user', kind: 'ask', text: 'cannot be printed', ts: new Date().toISOString() });
      const full = fs.openSync('/dev/full', 'w');
      const w = await runCli(['wait'], { stdout: full });
      fs.closeSync(full);
      assert(w.status === 1 && /wait failed: .*back in the queue/.test(w.stderr), `wait on a full device: ${w.status} ${w.stderr}`);
      assert(inbox().length === 1 && /-cut-2\.json$/.test(inbox()[0]), 'not back in the inbox: ' + inbox());
      const w2 = await runCli(['wait']);
      assert(w2.status === 0 && w2.stdout.includes('cannot be printed'), 'the next wait did not deliver it: ' + w2.stdout + w2.stderr);
    }
    fs.rmSync(copy, { recursive: true, force: true });
  });
  await test('a wait nobody can read takes no message: its output file deleted while it waits (an agent harness reads that file by name) or /dev/null is an error, the message stays queued; stopped by a signal it says so; server restarts under a long wait change nothing; wait.log has the trail', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-deaf-'));
    fs.cpSync(path.join(HOME, 'topics'), path.join(copy, 'topics'), { recursive: true });
    const port = SPARE[336], cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: port };
    delete cenv.LEARN_SESSION;
    const enqueue = m => execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); S.ensureDir(S.INBOX); S.enqueue(JSON.parse(process.argv[1]))`, JSON.stringify(m)], { env: cenv });
    const msg = (id, text) => ({ id, topic: 'demo', role: 'user', kind: 'ask', text, ts: new Date().toISOString() });
    const inbox = () => fs.readdirSync(path.join(copy, 'state/inbox'));
    // a wait as a harness runs it in the background: no stdin, stdout a pipe or a file of the caller's
    const waits = [];
    const startWait = (stdout = 'pipe') => {
      const c = spawn(process.execPath, [BIN, 'wait'], { env: cenv, stdio: ['ignore', stdout, 'pipe'] });
      waits.push(c);
      let o = '', e = ''; c.stdout?.on('data', d => o += d); c.stderr.on('data', d => e += d);
      const t = setTimeout(() => c.kill('SIGKILL'), 30000);
      const done = new Promise(res => c.on('exit', status => { clearTimeout(t); res({ status, get stdout() { return o; }, get stderr() { return e; } }); }));
      return { c, done, listening: () => until(() => fs.existsSync(path.join(copy, 'state/listeners', String(c.pid))), 'wait is listening') };
    };
    const soon = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error('timed out: ' + what); })]);
    let srv = null, srvOut = '';
    const serve = async () => {
      srv = serveOwn(cenv);
      srv.stdout.on('data', d => srvOut += d); srv.stderr.on('data', d => srvOut += d);
      await srv.up(() => fetch(`http://localhost:${port}/api/ping`).then(r => r.ok).catch(() => false), 'server');
    };
    const stopServer = async () => { const s = srv; srv = null; s.kill(); await new Promise(r => s.once('exit', r)); };
    try {
      // ---- one wait, the server restarted under it, then gone when the message comes: printed all the same
      await serve();
      let w = startWait();
      await w.listening();
      await stopServer(); await serve(); await sleep(1200);
      await stopServer();
      enqueue(msg('deaf-1', 'came while the server was down'));
      let r = await soon(w.done, 10000, 'wait with the server down');
      assert(r.status === 0 && r.stdout.includes('came while the server was down') && /re-run `bin\/learn wait`/.test(r.stdout), `wait, server down: ${r.status} ${r.stdout}${r.stderr}`);
      // ---- and one that sees a restart and then gets its message through the new server
      await serve();
      w = startWait();
      await w.listening();
      await stopServer(); await serve();
      const sent = await (await fetch(`http://localhost:${port}/api/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic: 'demo', kind: 'ask', text: 'sent after the restart' }) })).json();
      r = await soon(w.done, 10000, 'wait after a restart');
      assert(r.status === 0 && r.stdout.includes('sent after the restart') && r.stdout.includes(`id=${sent.id}`), `wait, after a restart: ${r.status} ${r.stdout}${r.stderr}`);
      await until(() => srvOut.includes(`picked up by the tutor: demo/${sent.id}`), 'the server is told');
      await stopServer();
      assert(!inbox().length, 'left in the inbox: ' + inbox());

      // ---- stdout is a file (what Claude Code gives a background command), deleted while it waits:
      // every write would succeed and nobody could read it. It stops, loudly, and takes nothing.
      const file = path.join(copy, 'task.output');
      const fd = fs.openSync(file, 'a');
      w = startWait(fd);
      fs.closeSync(fd);
      await w.listening();
      await sleep(300);
      fs.unlinkSync(file);
      enqueue(msg('deaf-2', 'must not go into a deleted file'));
      r = await soon(w.done, 10000, 'wait whose output file was deleted');
      assert(r.status === 1 && /output file was deleted/.test(r.stderr) && /wait` again/.test(r.stderr), `wait into a deleted file: ${r.status} ${r.stdout}${r.stderr}`);
      assert(inbox().length === 1 && /-deaf-2\.json$/.test(inbox()[0]), 'the message is not waiting in the inbox: ' + inbox());
      // a file that never had a name is the caller's business (it reads it through its own handle)
      const anon = path.join(copy, 'anon.output'), afd = fs.openSync(anon, 'a+');
      fs.unlinkSync(anon);
      r = await soon(startWait(afd).done, 10000, 'wait into a nameless file');
      const abuf = Buffer.alloc(8192), got = abuf.toString('utf8', 0, fs.readSync(afd, abuf, 0, abuf.length, 0)); fs.closeSync(afd);
      assert(r.status === 0 && got.includes('must not go into a deleted file'), `wait into a nameless file: ${r.status} ${got}${r.stderr}`);

      // ---- /dev/null
      enqueue(msg('deaf-3', 'not for /dev/null'));
      const nul = fs.openSync('/dev/null', 'w');
      r = await soon(startWait(nul).done, 10000, 'wait > /dev/null');
      fs.closeSync(nul);
      assert(r.status === 1 && /\/dev\/null/.test(r.stderr), `wait > /dev/null: ${r.status} ${r.stderr}`);
      assert(inbox().length === 1 && /-deaf-3\.json$/.test(inbox()[0]), 'the message is not waiting in the inbox: ' + inbox());
      r = await soon(startWait().done, 10000, 'the next wait');
      assert(r.status === 0 && r.stdout.includes('not for /dev/null'), `the next wait: ${r.status} ${r.stdout}${r.stderr}`);

      // ---- stopped from outside: not 0, and it says why
      w = startWait();
      await w.listening();
      await sleep(300);
      w.c.kill('SIGTERM');
      r = await soon(w.done, 10000, 'wait after SIGTERM');
      assert(r.status === 130 && /stopped by SIGTERM/.test(r.stderr) && !r.stdout, `wait after SIGTERM: ${r.status} ${r.stdout}${r.stderr}`);

      const trail = fs.readFileSync(path.join(copy, 'state/wait.log'), 'utf8');
      for (const re of [/listening stdout=(pipe|socket)\n/, /listening stdout=file:.*task\.output/, /stopped: its output file was deleted/, /printed demo\/deaf-1 \d+b stdout=(pipe|socket)/, /ended code=0 printed=\d+b/, /ended code=1 printed=0b/, /ended code=130 printed=0b/])
        assert(re.test(trail), `wait.log lacks ${re}:\n${trail}`);
    } finally {
      for (const c of waits) try { c.kill('SIGKILL'); } catch {}
      try { srv?.kill(); } catch {}
      fs.rmSync(copy, { recursive: true, force: true });
    }
  });
  await test('a wait that listens while the code changes hands on to a fresh wait on the new code (same stdout, one extra process however many changes); what it prints is the new code\'s', async () => {
    // a copy of the code, so changing it touches nothing else that runs
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-newcode-')), code = path.join(root, 'code'), home = path.join(root, 'home');
    for (const d of ['bin', 'app', 'web', 'components']) fs.cpSync(path.join(CODE, d), path.join(code, d), { recursive: true });
    fs.cpSync(path.join(HOME, 'topics'), path.join(home, 'topics'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: home, LEARN_PORT: SPARE[344] };
    delete cenv.LEARN_SESSION;
    const bin = path.join(code, 'bin', 'learn'), listeners = () => { try { return fs.readdirSync(path.join(home, 'state/listeners')); } catch { return []; } };
    const trail = () => { try { return fs.readFileSync(path.join(home, 'state/wait.log'), 'utf8'); } catch { return ''; } };
    const loop = path.join(code, 'app/cli/wait.js'), mark = tag => fs.writeFileSync(loop, fs.readFileSync(loop, 'utf8').replace(/\(reply(?: \[[a-z ]+\])?: bin\/learn post/, `(reply [${tag}]: bin/learn post`));
    const c = spawn(process.execPath, [bin, 'wait'], { env: cenv, stdio: ['ignore', 'pipe', 'pipe'] });
    let o = '', e = ''; c.stdout.on('data', d => o += d); c.stderr.on('data', d => e += d);
    const done = new Promise(res => c.on('exit', status => res(status)));
    try {
      await until(() => listeners().includes(String(c.pid)), 'wait is listening');
      mark('newer code');
      await until(() => (trail().match(/a fresh wait takes over/g) || []).length === 1 && listeners().length === 1 && !listeners().includes(String(c.pid)), 'the first hand-on', 20000);
      mark('newest code');
      await until(() => (trail().match(/a fresh wait takes over/g) || []).length === 2 && listeners().length === 1, 'the second hand-on', 20000).catch(err => { throw new Error(err.message + '\n' + trail() + o + e + listeners()); });
      const procs = execFileSync('ps', ['-eo', 'args'], { encoding: 'utf8' }).split('\n').filter(l => l.includes(bin) && / wait$/.test(l.trim()));
      assert(procs.length === 2, 'one wait listening and the first one waiting on it, no chain: ' + procs.join(' | '));
      execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); S.ensureDir(S.INBOX); S.enqueue(JSON.parse(process.argv[1]))`,
        JSON.stringify({ id: 'newcode-1', topic: 'demo', role: 'user', kind: 'ask', text: 'arrived after two code changes', ts: new Date().toISOString() })], { env: cenv });
      const status = await Promise.race([done, sleep(15000).then(() => 'timeout')]);
      assert(status === 0 && o.includes('arrived after two code changes') && o.includes('(reply [newest code]: bin/learn post') && !e, `wait: ${status} ${o}${e}`);
      assert(/ended code=0: handed on to a wait on the newer code/.test(trail()) && /ended code=75: handed on/.test(trail()), 'wait.log: ' + trail());
      assert(!listeners().length, 'a listener left: ' + listeners());
    } finally { for (const p of [c.pid, ...listeners()]) try { process.kill(Number(p), 'SIGKILL'); } catch {} fs.rmSync(root, { recursive: true, force: true }); }
  });
  await test('a running tutor learns from its next wait what other agents finished meanwhile: a visual made ready, a job report; once, and not what resume already showed', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-news-'));
    fs.cpSync(path.join(HOME, 'topics'), path.join(copy, 'topics'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[338], LEARN_SESSION: 'news-session' };
    const enqueue = (id, text) => execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); S.ensureDir(S.INBOX); S.enqueue(JSON.parse(process.argv[1]))`,
      JSON.stringify({ id, topic: 'cells', role: 'user', kind: 'ask', text, ts: new Date().toISOString() })], { env: cenv });
    const wait = () => spawnSync(process.execPath, [BIN, 'wait'], { env: cenv, encoding: 'utf8', timeout: 20000 });
    const visual = path.join(copy, 'topics/cells/visuals/ball-crosses.js'), old = new Date(Date.now() - 3600e3);
    try {
      fs.mkdirSync(path.join(copy, 'state'), { recursive: true }); fs.mkdirSync(path.join(copy, 'reports'), { recursive: true });
      fs.writeFileSync(path.join(copy, 'state/session.json'), JSON.stringify({ id: 'news-session', topic: 'cells', kind: 'fresh', startedAt: new Date(Date.now() - 600e3).toISOString(), launcherPid: 0 }));
      fs.utimesSync(visual, old, old);
      fs.writeFileSync(path.join(copy, 'reports/2026-01-01-0000-builder.md'), '# An old report\n'); fs.utimesSync(path.join(copy, 'reports/2026-01-01-0000-builder.md'), old, old);
      enqueue('news-1', 'nothing new yet');
      let r = wait();
      assert(r.status === 0 && /nothing new yet/.test(r.stdout) && !/NEW SINCE/.test(r.stdout), 'news without anything new: ' + r.stdout + r.stderr);
      // a visual is made ready and two reports land while the session runs
      fs.utimesSync(visual, new Date(), new Date());
      fs.writeFileSync(path.join(copy, 'reports/2026-01-02-0000-reviewer.md'), '# Reviewed the notes\n\nbody\n');
      fs.writeFileSync(path.join(copy, 'reports/2026-01-02-0001-plan.md'), '# A plan\n');
      enqueue('news-2', 'now there is news');
      r = wait();
      assert(/now there is news/.test(r.stdout) && /── NEW SINCE YOU LAST LOOKED ──/.test(r.stdout) && /- visual ball-crosses \[1\.1\] is ready[^\n]*A ball crosses a wall[^\n]*visuals show ball-crosses/.test(r.stdout)
        && /- report of the reviewer job: [^\n]*2026-01-02-0000-reviewer\.md: Reviewed the notes/.test(r.stdout) && !/An old report|A plan/.test(r.stdout), 'the news: ' + r.stdout + r.stderr);
      assert(r.stdout.indexOf('now there is news') < r.stdout.indexOf('NEW SINCE'), 'the message comes first');
      enqueue('news-3', 'told once');
      r = wait();
      assert(/told once/.test(r.stdout) && !/NEW SINCE/.test(r.stdout), 'told twice: ' + r.stdout);
      // resume shows the visuals as they are: nothing to announce after it
      await sleep(20); fs.utimesSync(visual, new Date(), new Date());
      spawnSync(process.execPath, [BIN, 'resume', 'cells'], { env: cenv, encoding: 'utf8' });
      enqueue('news-4', 'after resume');
      r = wait();
      assert(/after resume/.test(r.stdout) && !/NEW SINCE/.test(r.stdout), 'announced what resume showed: ' + r.stdout);
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('a send retried after the server restarted in between is still saved once (the entry carries the client id)', async () => {
    const body = { topic: 'cells', kind: 'ask', text: 'retried across a restart', cid: 'test-cid-restart' };
    const first = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-cid-'));
    fs.cpSync(path.join(HOME, 'topics'), path.join(first, 'topics'), { recursive: true });
    const port = SPARE[335], cenv = { ...ENV, LEARN_HOME: first, LEARN_PORT: port };
    const post = async () => (await fetch(`http://localhost:${port}/api/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
    const up = () => srv.up(() => fetch(`http://localhost:${port}/api/ping`).then(r => r.ok).catch(() => false), 'server');
    let srv = serveOwn(cenv);
    try {
      await up();
      const a = await post();
      srv.kill(); await new Promise(r => srv.once('exit', r));
      srv = serveOwn(cenv);
      await up();
      const b = await post();
      assert(a.id && a.id === b.id, `two entries: ${a.id} ${b.id}`);
    } finally { srv.kill(); fs.rmSync(first, { recursive: true, force: true }); }
  });
  await test('ping names the data home, status lists the queue by topic/id and the open browser tabs', async () => {
    const p = await api('/api/ping');
    assert(p.home === fs.realpathSync(HOME), JSON.stringify(p));
    const st = await api('/api/status');
    assert(Array.isArray(st.inbox) && typeof st.clients === 'number' && st.clients >= 1, JSON.stringify(st));
  });
  await test('awaitingReply: a reply in the same thread or one naming the message answers it; a reply in the other thread, or app talk about something else, does not', async () => {
    const { awaitingReply } = await import('../../web/js/journal.js');
    const u = (id, ts, track, kind = 'answer') => ({ id, ts, role: 'user', kind, track });
    const t = (id, ts, extra) => ({ id, ts, role: 'tutor', kind: 'message', ...extra });
    // the evening that showed the bug: last message in B, answered by a --meta reply (no thread)
    const J = [u('1', '01', 'b'), t('2', '02', { meta: true, replyTo: '1' })];
    assert(!awaitingReply(J, 'b') && !awaitingReply(J), 'meta reply naming it answers it');
    assert(awaitingReply([u('1', '01', 'b'), t('2', '02', { track: 'a' })], 'b')?.id === '1', 'reply in A does not answer B');
    assert(!awaitingReply([u('1', '01', 'b'), t('2', '02', { track: 'b' })], 'b'), 'reply in B answers B');
    assert(awaitingReply([u('1', '01'), t('2', '02', { meta: true, replyTo: '0' })])?.id === '1', 'unrelated app talk is no reply');
    assert(!awaitingReply([u('1', '01'), t('2', '02', {})]), 'one thread: any later message answers');
    // an answer to a's question typed in b: graded and replied to in a, in one post
    const g = (ts, target) => ({ id: 'g', ts, role: 'tutor', kind: 'grade', target, track: 'a' });
    assert(!awaitingReply([u('1', '01', 'b'), g('02', '1'), t('2', '02', { track: 'a', replyTo: '0' })], 'b'), 'graded and answered in A answers B');
    assert(awaitingReply([u('1', '01', 'b'), g('01', '1'), t('2', '02', { track: 'a' })], 'b')?.id === '1', 'graded by the app from the key: a later message in A is no reply');
  });
  await test('many tabs open (each bin/learn start used to open one): one event stream for all of them, sends go through, live updates reach every tab', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 900);
    const tabs = await page.openTabs(`${BASE}/#/demo/learn`, 8);
    try {
      await sleep(2500);
      // reload the driven tab: it gives up the stream, another tab takes it, this one follows
      await page.nav(`${BASE}/#/demo/learn`, 2500);
      const st = await api('/api/status');
      assert(st.clients === 1, 'event streams open: ' + st.clients);
      await page.click('#answerBox'); await page.type('sent with nine tabs open FAKE-NOREPLY');
      const t0 = Date.now();
      await page.key('Enter', { meta: true });
      await page.waitFor(`document.querySelector('#answerBox').value === '' && [...document.querySelectorAll('.thread .msg')].some(m => m.innerText.includes('sent with nine tabs open'))`, { timeout: 8000 });
      assert(Date.now() - t0 < 3000, 'slow send: ' + (Date.now() - t0) + 'ms');
      // a follower still gets live updates: a reply posted from the CLI shows up here
      execFileSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--force'], { env: ENV, stdio: 'pipe', input: 'Relayed to every tab', encoding: 'utf8' });
      await page.waitFor(`[...document.querySelectorAll('.thread .msg')].some(m => m.innerText.includes('Relayed to every tab'))`, { timeout: 5000 });
    } finally { await page.closeTabs(tabs); }
  });
  // 2026-12-03: the app reached from another machine over plain http is no secure context, so it
  // has no Web Locks to elect one tab for the stream: every tab held its own, and with 6 open a
  // send and the away popup waited for ever. learn.test resolves to this machine, as such a name would.
  await test('from another machine over plain http (no Web Locks): only the tab in view holds an event stream, a send with 8 more tabs open goes through, a tab shown again catches up, a request with no answer ends in a message', async () => {
    const rhome = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-remote-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(rhome, 'topics'), { recursive: true });
    const rport = SPARE[152], RB = `http://learn.test:${rport}`, renv = { ...ENV, LEARN_HOME: rhome, LEARN_PORT: rport, LEARN_TEST_REMOTE: '1' };
    const srv = serveOwn(renv);
    const shows = text => `[...document.querySelectorAll('.thread .msg')].some(m => m.innerText.includes(${JSON.stringify(text)}))`;
    let tabs = [];
    try {
      await srv.up(() => fetch(`http://localhost:${rport}/api/ping`).then(r => r.status === 401).catch(() => false), 'remote server');
      const tok = fs.readFileSync(path.join(rhome, '.access-token'), 'utf8').trim();
      const streams = async () => (await (await fetch(`http://localhost:${rport}/api/status`, { headers: { authorization: 'Bearer ' + tok } })).json()).clients;
      await page.nav(`${RB}/?token=${tok}#/demo/learn`, 600);
      await page.waitFor(`/· learn$/.test(document.title) && !!document.querySelector('.thread .msg')`);
      assert(await page.eval('!isSecureContext && !navigator.locks'), 'learn.test is a secure context here: the test would not test the case');
      tabs = await page.openTabs(RB + '/#/demo/learn', 8);
      await sleep(1500);
      await page.front();
      await until(async () => (await streams()) === 1, 'only the tab in view keeps a stream', 15000);
      await page.click('#answerBox'); await page.type('sent over plain http with nine tabs open FAKE-NOREPLY');
      const t0 = Date.now();
      await page.key('Enter', { meta: true });
      await page.waitFor(`document.querySelector('#answerBox').value === '' && ${shows('sent over plain http with nine tabs open')}`, { timeout: 8000 });
      assert(Date.now() - t0 < 3000, 'slow send: ' + (Date.now() - t0) + 'ms');
      const post = text => execFileSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--force'], { env: renv, stdio: 'pipe', input: text, encoding: 'utf8' });
      post('Live in the tab in view');
      await page.waitFor(shows('Live in the tab in view'), { timeout: 5000 });
      // hidden long enough to give up its stream, a reply meanwhile: shown again, the tab has it
      const more = await page.openTabs(RB + '/#/demo/learn', 1);
      tabs.push(...more);
      await sleep(7000);
      assert(await page.eval('document.hidden'), 'the driven tab is still in view');
      post('Missed while hidden');
      await sleep(500);
      assert(!(await page.eval(shows('Missed while hidden'))), 'a hidden tab kept its stream');
      await page.front();
      await page.waitFor(shows('Missed while hidden'), { timeout: 5000 });
      // a request that gets no answer (no free connection) ends, with a message saying what to do
      const msg = await page.eval(`(async () => {
        const { getJSON } = await import('/js/app.js');
        const real = window.fetch;
        window.fetch = (u, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
        try { await getJSON('/api/jobs', 300); return 'answered'; } catch (e) { return e.message; } finally { window.fetch = real; }
      })()`);
      assert(/didn.t answer.*Too many tabs/.test(msg), 'no-answer message: ' + msg);
    } finally { await page.closeTabs(tabs); srv.kill(); fs.rmSync(rhome, { recursive: true, force: true }); await page.nav('about:blank', 100); }
  });
  await test('a send that fails keeps the text, says why next to the box, and works when retried', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 900);
    await page.click('#answerBox'); await page.type('kept through a failure');
    await page.eval(`window.__fetch = window.fetch; window.fetch = (u, o) => String(u).includes('/api/send') ? Promise.resolve(new Response(JSON.stringify({ error: 'simulated refusal' }), { status: 400 })) : window.__fetch(u, o)`);
    await page.key('Enter', { meta: true });
    await page.waitFor(`/simulated refusal/.test(document.querySelector('.send-error')?.textContent || '')`, { timeout: 4000 });
    assert(await page.eval(`document.querySelector('#answerBox').value === 'kept through a failure' && JSON.parse(localStorage['learn:draft:answer:demo']) === 'kept through a failure'`), 'text lost after a failed send');
    assert(!journal().some(e => e.text === 'kept through a failure'), 'saved although refused');
    await page.eval(`window.fetch = window.__fetch`);
    await page.key('Enter', { meta: true });
    await page.waitFor(`document.querySelector('#answerBox').value === '' && !document.querySelector('.send-error')`, { timeout: 5000 });
    await until(() => journal().some(e => e.text === 'kept through a failure'), 'sent on retry');
  });
  await test('throwaway servers (#267, #269): a restart keeps the pid; a server stops when its data home is deleted, or when its temp home has had no use and no owner; the snapshot lists other copies still running', async () => {
    const mk = () => { const h = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-stray-')); fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(h, 'topics'), { recursive: true }); return h; };
    const exited = srv => new Promise(r => srv.exitCode != null || srv.signalCode ? r() : srv.once('exit', r));
    const soon = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error('timed out: ' + what); })]);
    const homes = [], srvs = [];
    try {
      // a restart (code changed, an update, POST /api/restart) is the same process: its starter's pid stops it
      const h1 = mk(), p1 = SPARE[350]; homes.push(h1);
      const s1 = serveOwn({ ...ENV, LEARN_HOME: h1, LEARN_PORT: p1 }); srvs.push(s1);
      let out1 = ''; s1.stdout.on('data', d => out1 += d);
      const ping = p => fetch(`http://localhost:${p}/api/ping`).then(r => r.ok).catch(() => false);
      await s1.up(() => ping(p1));
      await fetch(`http://localhost:${p1}/api/restart`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"reason":"test"}' });
      await until(() => (out1.match(/learn: http:\/\/localhost:\d+ \(pid (\d+)/g) || []).length >= 2, 'the restarted server says it listens: ' + out1, 30000);
      const pids = [...out1.matchAll(/\(pid (\d+)/g)].map(m => Number(m[1]));
      assert(pids.length >= 2 && pids.every(p => p === s1.pid) && s1.exitCode == null, `restarted under the same pid ${s1.pid}: ${pids}`);
      await s1.up(() => ping(p1), 'server after the restart');
      s1.kill(); await exited(s1);
      assert(!(await ping(p1)), 'stopping the pid it was started as stops the server');
      // but not in place while it has a child (the away runner it started): the new image would never
      // reap it, a zombie that looks alive for days. T.childPids tells the server it has one.
      const kids = JSON.parse(execFileSync(process.execPath, ['-e', `const T = require('./app/session'), c = require('child_process').spawn('sleep', ['5'], { stdio: 'ignore' }); const k = T.childPids(); c.kill(); console.log(JSON.stringify([c.pid, k]))`], { cwd: CODE, env: ENV, encoding: 'utf8' }));
      assert(kids[1] && kids[1].includes(kids[0]), 'its child seen: ' + JSON.stringify(kids));
      assert(JSON.stringify(JSON.parse(execFileSync(process.execPath, ['-e', `console.log(JSON.stringify(require('./app/session').childPids()))`], { cwd: CODE, env: ENV, encoding: 'utf8' }))) === '[]', 'none when it has none');
      // its data home deleted: it stops (checked twice, here every 300 ms)
      const h2 = mk(), p2 = SPARE[351]; homes.push(h2);
      const s2 = serveOwn({ ...ENV, LEARN_HOME: h2, LEARN_PORT: p2, LEARN_GONE_CHECK_MS: '300' }); srvs.push(s2);
      await s2.up(() => ping(p2));
      // the snapshot's list of other copies still running (age 0 here; an hour in the snapshot)
      const listed = JSON.parse(execFileSync(process.execPath, ['-e', `console.log(JSON.stringify(require('./app/jobs').strayServers(0, 1e6)))`], { cwd: CODE, env: ENV, encoding: 'utf8' }));
      assert(listed.some(l => l.includes(`pid ${s2.pid} (both there`) && l.includes(`port ${p2}`) && l.includes(h2)), 'listed: ' + listed.join('\n'));
      assert(!listed.some(l => l.includes(`data ${HOME}`) && !/stray/.test(l)), 'the server of this data home is not listed: ' + listed.join('\n'));
      // (deleted and at once made again, as the server's own state writes do within a second)
      fs.rmSync(h2, { recursive: true, force: true }); fs.mkdirSync(path.join(h2, 'state'), { recursive: true });
      await soon(exited(s2), 10000, 'the server whose data home was deleted stops');
      // a temp home, nobody it belongs to (no LEARN_PARENT_PID, no launcher), no request: it stops
      const h3 = mk(); homes.push(h3);
      const env3 = { ...ENV, LEARN_HOME: h3, LEARN_PORT: p2, LEARN_GONE_CHECK_MS: '300', LEARN_IDLE_STOP_MS: '1500' }; delete env3.LEARN_PARENT_PID;
      const s3 = serveOwn(env3); srvs.push(s3);
      await s3.up(() => ping(p2));
      await soon(exited(s3), 15000, 'an unused throwaway server with no owner stops');
    } finally {
      for (const s of srvs) try { s.kill(); } catch {}
      for (const h of homes) fs.rmSync(h, { recursive: true, force: true });
    }
  });

  await test('no stray listeners: exactly one wait process for the current session', async () => {
    const cur = JSON.parse(fs.readFileSync(path.join(HOME, 'state/session.json'), 'utf8')).id;
    const liveNow = () => fs.readdirSync(path.join(HOME, 'state/listeners')).filter(f => { try { process.kill(Number(f), 0); return true; } catch { return false; } });
    await until(() => liveNow().length > 0, 'listener re-armed');
    await sleep(1500);   // give any stray listener time to show up
    const live = liveNow();
    assert(live.length === 1, 'listeners: ' + live.length);
    assert(fs.readFileSync(path.join(HOME, 'state/listeners', live[0]), 'utf8') === cur, 'listener belongs to current session');
  });
  // (here, after the restarts and the messages given again that it counts)
  await test('System page, Status: the tutor session and its light, tokens from the transcript, delivery (all picked up, none twice), reply times, days, sessions, jobs, server; what is not measured says so; settings switch the theme', async () => {
    // the numbers (GET /api/system) against what this run did
    const sent = fs.readFileSync(path.join(HOME, 'state/server.log'), 'utf8').split('\n').filter(l => / send \S+ \S+ \w+.*: queued/.test(l)).length;
    const y = await api('/api/system?topic=demo');
    assert(y.delivery.today.sent === sent && sent > 0 && y.delivery.week.sent === sent, `sent ${y.delivery.today.sent}, the log has ${sent}`);
    assert(y.delivery.today.picked <= sent && y.delivery.today.picked >= sent * 0.7 && y.delivery.today.pickMedianMs >= 0, 'picked: ' + JSON.stringify(y.delivery.today));
    assert(y.delivery.today.again >= 1, 'the messages this run delivered a second time are counted: ' + JSON.stringify(y.delivery.today));
    assert(y.delivery.today.watchdog >= 1, 'the watchdog restarts of this run are counted: ' + JSON.stringify(y.delivery.today));
    assert(y.tutor.session && y.tutor.limits.handoffTokens === 150000 && y.tutor.limits.warnAt === 0.7 && y.tutor.limits.nowAt === 0.9 && y.tutor.health, 'tutor: ' + JSON.stringify(y.tutor));
    const today = y.days.find(d => d.d === new Date().toLocaleDateString('sv'));
    assert(today && today.sent >= 5 && today.replies >= 5 && today.handoffs >= 1 && today.waitN >= 3, 'today: ' + JSON.stringify(y.days));
    assert(y.latency.topic === 'demo' && y.latency.today.n >= 3 && y.latency.today.median >= 0, 'latency: ' + JSON.stringify(y.latency));
    assert(y.sessions.list.length >= 2 && y.sessions.list.filter(r => r.current).length === 1 && y.sessions.list.some(r => r.tokens > 100000 && !r.current), 'sessions with the context they ended at: ' + JSON.stringify(y.sessions));
    assert(Array.isArray(y.jobs.history) && y.jobs.history.every(x => 'model' in x && 'output' in x), 'jobs: ' + JSON.stringify(y.jobs.history[0]));
    assert(/^[0-9a-f]{7,}$/.test(y.server.head.hash) && y.server.pid > 0 && y.server.uptimeS >= 0 && y.server.clients >= 1, 'server: ' + JSON.stringify(y.server));
    // tokens: summed over the transcript, each API call once
    const sid = JSON.parse(fs.readFileSync(path.join(HOME, 'state/session.json'), 'utf8')).id;
    const tfile = path.join(HOME, 'claude/projects/fake', sid + '.jsonl');
    const lines = fs.existsSync(tfile) ? fs.readFileSync(tfile, 'utf8').split('\n').filter(Boolean).length : 0;
    assert(lines ? y.tutor.session.usage.turns === lines && y.tutor.session.usage.output === 100 * lines : y.tutor.session.usage === null, 'usage: ' + JSON.stringify(y.tutor.session.usage) + ' lines ' + lines);
    const dup = execFileSync(process.execPath, ['-e', `const fs = require('fs'), os = require('os'), path = require('path');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-usage-')); process.env.CLAUDE_CONFIG_DIR = dir;
      fs.mkdirSync(path.join(dir, 'projects/p/s1/subagents'), { recursive: true });
      const line = (id, out) => JSON.stringify({ type: 'assistant', message: { id, usage: { input_tokens: 1, cache_read_input_tokens: 1000, cache_creation_input_tokens: 10, output_tokens: out } } }) + '\\n';
      fs.writeFileSync(path.join(dir, 'projects/p/s1.jsonl'), line('a', 5) + line('a', 50) + '{"type":"user"}\\n' + line('b', 7) + 'not json "usage"\\n');
      fs.writeFileSync(path.join(dir, 'projects/p/s1/subagents/x.jsonl'), line('c', 3));
      const A = require('./app/agent').agent(); const u = A.usage('s1');
      fs.appendFileSync(path.join(dir, 'projects/p/s1.jsonl'), line('d', 1));
      console.log(JSON.stringify([u, A.usage('s1').output, A.usage('nope')])); fs.rmSync(dir, { recursive: true });`], { env: ENV, cwd: CODE, encoding: 'utf8' });
    assert(dup.trim() === JSON.stringify([{ turns: 2, input: 2, cacheWrite: 20, cacheRead: 2000, output: 57, partial: false, subagents: { n: 1, turns: 1, input: 1, cacheWrite: 10, cacheRead: 1000, output: 3 } }, 58, null]), 'usage: ' + dup);
    // the page
    await page.nav(`${BASE}/#/demo/system/status`, 1200);
    const t = await page.waitFor(`document.querySelector('#sysDelivery') && document.querySelector('.sys-page').innerText`, { timeout: 5000 });
    for (const want of [/TUTOR/i, /Context/, /Tokens, this session/, /DELIVERY/i, new RegExp(`Today: ${sent} messages sent`), /Handed over a second time/, /REPLY TIMES/i, /RECENT DAYS/i, /TUTOR SESSIONS/i, /BACKGROUND JOBS/i, /SERVER/i, y.server.startHead.hash])
      assert(new RegExp(want).test(t), `the page lacks ${want}: ` + t.slice(0, 300));
    assert(await page.eval(`document.querySelector('#sysLight').dataset.level === ${JSON.stringify((await api('/api/status')).health.level)}`), 'the light on the page');
    assert(await page.eval(`document.documentElement.scrollWidth <= innerWidth + 1`), 'horizontal overflow');
    await page.shot('system-status');
    // background jobs: runs are listed with how long they took; the model and tokens of a run without a transcript (the fake) are "not measured"
    if (y.jobs.history.length) assert(await page.eval(`[...document.querySelectorAll('.sys-panel')].find(p => /Background jobs/i.test(p.querySelector('.sys-h').textContent)).querySelectorAll('.not-measured').length`) === 2 * y.jobs.history.length, 'job model and tokens not marked');
    // the model: the one the session reports, and a warning when config.json asked for another (the launcher writes what it asked for in session.json)
    const sfile = path.join(HOME, 'state/session.json'), sbefore = fs.readFileSync(sfile, 'utf8');
    try {
      fs.writeFileSync(sfile, JSON.stringify({ ...JSON.parse(sbefore), model: 'opus' }));
      const ym = await api('/api/system?topic=demo');
      assert(ym.tutor.session.asked === 'opus' && ym.tutor.session.modelDiffers === (!!ym.tutor.context?.model), 'asked: ' + JSON.stringify(ym.tutor.session));
      if (ym.tutor.context?.model) {
        await page.nav(`${BASE}/#/demo/system/status`, 1200);
        await page.waitFor(`document.querySelector('#sysModel.sys-bad')?.textContent === 'fake-tutor' && /“opus” was asked for: this session runs another model/.test(document.querySelector('#sysModel').parentNode.textContent)`, { timeout: 5000 });
      }
    } finally { fs.writeFileSync(sfile, sbefore); }
    const mm = execFileSync(process.execPath, ['-e', `const A = require('./app/agent'); const S = require('./app/store');
      console.log(JSON.stringify([[['opus', 'claude-opus-5-5'], ['claude-opus-5-5', 'claude-opus-5-5'], ['opus[1m]', 'claude-opus-5-5'], ['sonnet', 'claude-opus-5-5'], ['claude-opus-5-5', 'claude-fable-5-2']].map(([a, g]) => A.modelMatches(a, g)),
        A.agent().interactive({ kind: 'fresh', id: 'x', model: 'opus', prompt: 'P' }).slice(0, 4), A.agent().interactive({ kind: 'fresh', id: 'x', prompt: 'P' }).includes('--model')]))`], { env: ENV, cwd: CODE, encoding: 'utf8' });
    assert(mm.trim() === JSON.stringify([[true, true, true, false, false], ['--session-id', 'x', '--model', 'opus'], false]), 'model args and matching: ' + mm);
    // it follows what happens: a message sent now is counted without a reload
    await api('/api/send', { topic: 'demo', kind: 'ask', text: 'counted on the system page' });
    await page.waitFor(`/Today: ${sent + 1} messages sent/.test(document.querySelector('#sysDelivery').innerText)`, { timeout: 20000 });
    // a link from before the page was called System, and the tab the button remembers
    await page.nav(`${BASE}/#/demo/tell/app`, 900);
    await page.waitFor(`document.querySelector('#feedbackBox') && document.querySelector('#tellTab-app.on') && document.querySelector('#systemBtn.on')`, { timeout: 3000 });
    // settings: the theme, as buttons
    await page.nav(`${BASE}/#/demo/system/settings`, 900);
    await page.eval(`document.querySelector('#setTheme button[data-v="dark"]').click()`);
    await page.waitFor(`document.documentElement.dataset.theme === 'dark' && document.querySelector('#setTheme button.on').dataset.v === 'dark' && localStorage['learn:theme'] === '"dark"'`, { timeout: 2000 });
    await page.nav(`${BASE}/#/demo/system/status`, 1200);
    await page.waitFor(`document.querySelector('#sysDelivery')`, { timeout: 5000 });
    await page.shot('system-status-dark');
    await page.size(1100, 800);
    await sleep(300);
    assert(await page.eval(`document.documentElement.scrollWidth <= innerWidth + 1`), 'horizontal overflow at 1100px');
    await page.shot('system-status-narrow');
    await page.size(1400, 900);
    await page.nav(`${BASE}/#/demo/system/settings`, 900);
    await page.eval(`document.querySelector('#setTheme button[data-v="auto"]').click()`);
    await page.waitFor(`!document.documentElement.dataset.theme && localStorage['learn:theme'] === '"auto"'`, { timeout: 2000 });
    await page.eval(`localStorage['learn:tellTab'] = '"instructions"'`);
    await page.nav(`${BASE}/#/demo/learn`, 900);
  });
}
