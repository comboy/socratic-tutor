// Acceptance tests: Launcher & protocol
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { BASE, BIN, CODE, ENV, HOME, PORT, SPARE, api, assert, fakeLog, freePort, journal, learn, realFeedback, serveOwn, sessions, sleep, test, until } from '../lib/harness.mjs';

export default async function () {
  await test('launcher starts the server and an idle (fake) tutor: no topic, posts nothing, listens', async () => {
    await until(() => api('/api/ping').catch(() => null), 'server');
    const st = await until(async () => { const s = await api('/api/status'); return s.phase === 'listening' && s; }, 'listening');
    assert(st.launcher, 'launcher not detected');
    const s = sessions();
    assert(s.length === 1 && s[0].args.includes('--session-id'), 'claude started with --session-id: ' + JSON.stringify(s[0]?.args?.slice(0, 2)));
    const pm = s[0].args.indexOf('--permission-mode');
    assert(pm >= 0 && s[0].args[pm + 1] === 'auto', 'tutor runs in auto mode (no permission prompts)');
    assert(s[0].args.at(-2) === '--', 'prompt comes after "--" so no variadic option can swallow it');
    assert(/post nothing until the learner writes/.test(s[0].args.at(-1)), 'idle prompt');
    await sleep(800);
    assert(!journal().some(e => e.role === 'tutor' && e.ts > new Date(Date.now() - 60e3).toISOString()), 'the idle tutor posted something');
    assert(JSON.parse(fs.readFileSync(path.join(HOME, 'state/session.json'), 'utf8')).topic === null, 'session has no topic yet');
  });
  await test('running bin/learn again is harmless: it reports the running instance', async () => {
    const out = learn('start', '--no-open');
    assert(/already running/.test(out), out);
    assert(sessions().length === 1, 'a second tutor was started');
  });
  await test('topics API lists fixture topics', async () => {
    const t = await api('/api/topics');
    assert(t.map(x => x.slug).join() === 'cells,demo', JSON.stringify(t));
  });
  await test('bin/learn recent / show / grep work against LEARN_HOME', async () => {
    const r = learn('recent', '5', '--topic', 'demo');
    assert(/\[tutor/.test(r), r);
    assert(/2026-01-05\.1 /.test(learn('show', '2026-01-05.1')), 'show');
    assert(learn('grep', 'softmax', '--topic', 'demo').split('\n').length > 2, 'grep');
    // -i is accepted (case-insensitive is the default), never searched for; unknown flags are refused
    const grep = (...a) => spawnSync(process.execPath, [BIN, 'grep', ...a], { env: ENV, encoding: 'utf8' });
    assert(grep('-i', 'SOFTMAX', '--topic', 'demo').stdout === grep('softmax', '--topic', 'demo').stdout, 'grep -i');
    assert(!grep('--case', 'SOFTMAX', '--topic', 'demo').stdout.trim(), 'grep --case is case-sensitive');
    const bad = grep('-w', 'softmax');
    assert(bad.status === 1 && /unknown option -w/.test(bad.stderr) && !bad.stdout, 'unknown flag: ' + bad.stderr + bad.stdout);
    assert(/one pattern, got 2/.test(grep('soft', 'max').stderr), 'two patterns');
  });
  await test('bin/learn check passes on the fixture topics', async () => {
    const out = learn('check');
    assert(/demo: ok/.test(out) && /cells: ok/.test(out), out);
  });
  await test('bin/learn hook reminds only the tutor session', async () => {
    const id = JSON.parse(fs.readFileSync(path.join(HOME, 'state/session.json'), 'utf8')).id;
    const yes = execFileSync(process.execPath, [BIN, 'hook'], { env: ENV, stdio: 'pipe', input: JSON.stringify({ session_id: id, source: 'compact' }), encoding: 'utf8' });
    const no = execFileSync(process.execPath, [BIN, 'hook'], { env: ENV, stdio: 'pipe', input: JSON.stringify({ session_id: 'other', source: 'compact' }), encoding: 'utf8' });
    assert(/compacted/.test(yes) && no === '', 'hook output wrong');
  });

  await test('the server only answers this machine: a foreign Host, a cross-origin POST and a non-JSON POST are refused; the app\'s own requests work', async () => {
    const req = (method, p, headers, body) => new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers }, res => { let b = ''; res.on('data', c => b += c); res.on('end', () => resolve({ status: res.statusCode, body: b })); });
      r.on('error', reject); if (body) r.write(body); r.end();
    });
    const fb = () => { try { return fs.readFileSync(path.join(HOME, 'feedback.md'), 'utf8'); } catch { return ''; } };
    const before = fb(), host = `localhost:${PORT}`, body = JSON.stringify({ text: 'from another site' });
    assert((await req('GET', '/api/topics', { host: 'rebound.example:' + PORT })).status === 403, 'foreign Host read');
    assert((await req('POST', '/api/feedback', { host, origin: 'https://evil.example', 'content-type': 'application/json' }, body)).status === 403, 'cross-origin POST');
    assert((await req('POST', '/api/feedback', { host, 'content-type': 'text/plain' }, body)).status === 403, 'text/plain POST');
    assert((await req('POST', '/api/feedback', { host }, body)).status === 403, 'POST body without a type');
    assert(fb() === before, 'feedback.md changed');
    assert((await req('GET', '/api/topics', { host: `127.0.0.1:${PORT}` })).status === 200, 'own GET');
    assert((await req('POST', '/api/ping', { host, origin: `http://localhost:${PORT}`, 'content-type': 'application/json' }, '{}')).status !== 403, 'own POST');
  });
  // bin/learn --host: other machines need the access token. Binding a real network address here
  // would ask the learner's firewall, so LEARN_TEST_REMOTE makes every request count as remote.
  await test('reachable from other machines (--host): no token 401, ?token sets a cookie, a cross-origin POST is refused, the CLI uses the token', async () => {
    const rhome = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-remote-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(rhome, 'topics'), { recursive: true });
    const rport = SPARE[150], renv = { ...ENV, LEARN_HOME: rhome, LEARN_PORT: rport, LEARN_TEST_REMOTE: '1' };
    const srv = serveOwn(renv);
    const req = (method, p, headers = {}, body) => new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: rport, path: p, method, headers: { host: `tutor.lan:${rport}`, ...headers } }, res => { let b = ''; res.on('data', c => b += c); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: b })); });
      r.on('error', reject); if (body) r.write(body); r.end();
    });
    try {
      await srv.up(() => req('GET', '/api/ping').then(r => r.status === 401).catch(() => false), 'remote server');
      const tokenFile = path.join(rhome, '.access-token');
      const tok = fs.readFileSync(tokenFile, 'utf8').trim();
      assert(tok.length >= 32, 'token: ' + tok);
      assert((fs.statSync(tokenFile).mode & 0o077) === 0, 'token file readable by others');
      assert(/^\.access-token$/m.test(fs.readFileSync(path.join(rhome, '.gitignore'), 'utf8')), 'token not gitignored');
      const no = await req('GET', '/');
      assert(no.status === 401 && /bin\/learn status/.test(no.body) && !no.body.includes(tok), 'no token: ' + no.status + ' ' + no.body);
      assert((await req('GET', '/api/topics')).status === 401, 'API without token');
      assert((await req('GET', '/?token=wrong' + tok.slice(5))).status === 401, 'wrong token in the link');
      assert((await req('GET', '/api/topics', { cookie: `learn-${rport}=nope` })).status === 401, 'wrong cookie');
      assert((await req('GET', '/api/topics', { authorization: 'Bearer nope' })).status === 401, 'wrong bearer');
      const visit = await req('GET', `/?token=${tok}&x=1`);
      const sc = String(visit.headers['set-cookie'] || '');
      assert(visit.status === 302 && visit.headers.location === '/?x=1', 'redirect strips the token: ' + visit.status + ' ' + visit.headers.location);
      assert(/HttpOnly/.test(sc) && /SameSite=Lax/.test(sc) && sc.startsWith(`learn-${rport}=`), 'cookie: ' + sc);
      const cookie = sc.split(';')[0];
      const ok = await req('GET', '/api/topics', { cookie });
      assert(ok.status === 200 && JSON.parse(ok.body).length === 2, 'with the cookie: ' + ok.status);
      assert((await req('GET', '/', { cookie })).status === 200, 'page with the cookie');
      // a page visit renews the cookie (400 days from the last visit; an older Strict cookie becomes Lax); an API call doesn't
      assert(String((await req('GET', '/', { cookie, accept: 'text/html,*/*' })).headers['set-cookie'] || '') === sc, 'page visit should renew the cookie');
      assert(!ok.headers['set-cookie'], 'API answer sets a cookie');
      const fb = () => { try { return fs.readFileSync(path.join(rhome, 'feedback.md'), 'utf8'); } catch { return ''; } };
      const body = JSON.stringify({ text: 'remote feedback' }), json = { cookie, 'content-type': 'application/json' };
      assert((await req('POST', '/api/feedback', json, body)).status === 403, 'cookie POST without Origin');
      assert((await req('POST', '/api/feedback', { ...json, origin: 'http://evil.example' }, body)).status === 403, 'cookie POST from another origin');
      assert((await req('POST', '/api/feedback', { cookie, origin: `http://tutor.lan:${rport}`, 'content-type': 'text/plain' }, body)).status === 403, 'text/plain POST');
      assert((await req('POST', '/api/feedback', { 'content-type': 'application/json', origin: `http://tutor.lan:${rport}` }, body)).status === 401, 'POST without token');
      assert(!fb().includes('remote feedback'), 'a refused POST got through');
      assert((await req('POST', '/api/feedback', { ...json, origin: `http://tutor.lan:${rport}` }, body)).status === 200, 'same-origin POST with the cookie');
      assert(fb().includes('remote feedback'), 'feedback not saved');
      // a file attached from another machine: the same rules, and the same for reading it back
      const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
      const png = { 'content-type': 'image/png', origin: `http://tutor.lan:${rport}` };
      assert((await req('POST', '/api/upload?topic=demo&name=a.png', png, PNG1)).status === 401, 'upload without token');
      assert((await req('POST', '/api/upload?topic=demo&name=a.png', { cookie, 'content-type': 'image/png' }, PNG1)).status === 403, 'cookie upload without Origin');
      const upd = await req('POST', '/api/upload?topic=demo&name=a.png', { ...png, cookie }, PNG1);
      const upName = JSON.parse(upd.body).name;
      assert(upd.status === 200 && fs.existsSync(path.join(rhome, 'topics/demo/uploads', upName)), 'same-origin upload with the cookie: ' + upd.status + ' ' + upd.body);
      assert((await req('GET', `/uploads/demo/${upName}`)).status === 401 && (await req('GET', `/uploads/demo/${upName}`, { cookie })).status === 200, 'reading it back');
      // the CLI isn't on loopback either (here: counts as remote): it sends the token, and status prints the link
      const st = execFileSync(process.execPath, [BIN, 'status'], { env: renv, encoding: 'utf8' });
      assert(/server: up/.test(st) && st.includes(`?token=${tok}`) && /SSH tunnel|ssh -L/.test(st), 'status: ' + st);
      // a browser without the cookie waits on a page with a code; the person lets it in from the terminal (bin/learn allow)
      const cli = (args, env = renv) => spawnSync(process.execPath, [BIN, ...args], { env, encoding: 'utf8' });
      assert(/No browser is waiting/.test(cli(['allow']).stdout), 'nobody waiting');
      const html = { accept: 'text/html,*/*', 'user-agent': 'Mozilla/5.0 (Macintosh) Firefox/130.0' };
      const w1 = await req('GET', '/', html);
      const ask = String(w1.headers['set-cookie'] || '').split(';')[0], code = (w1.body.match(/class="code">([A-Z]{4})</) || [])[1];
      assert(w1.status === 401 && /bin\/learn allow/.test(w1.body) && code && /-ask=/.test(ask) && /http-equiv="refresh"/.test(w1.body) && /name="token"/.test(w1.body) && !w1.body.includes(tok), 'waiting page: ' + w1.status + ' ' + w1.body.slice(0, 300));
      assert((await req('GET', '/', { ...html, cookie: ask })).body.includes(code), 'the same browser keeps its code');
      const other = await req('GET', '/', { ...html, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0' });
      const code2 = (other.body.match(/class="code">([A-Z]{4})</) || [])[1], ask2 = String(other.headers['set-cookie'] || '').split(';')[0];
      const list = cli(['allow', '--list']).stdout;
      assert(list.includes(`${code}  Firefox on Mac`) && list.indexOf(code2) < list.indexOf(code) && /Chrome on Windows/.test(list), 'list, newest first: ' + list);
      assert(execFileSync(process.execPath, [BIN, 'status'], { env: renv, encoding: 'utf8' }).includes('2 browsers waiting to be let in'), 'status says who waits');
      // not from a browser that is already in, and not without a terminal (an agent's shell has none)
      assert((await req('POST', '/api/access/allow', { ...json, origin: `http://tutor.lan:${rport}` }, '{}')).status !== 200 && (await req('GET', '/api/access/waiting', { cookie })).status !== 200, 'a browser with the cookie can let another in');
      const noTty = cli(['allow']);
      assert(noTty.status === 1 && /Not let in/.test(noTty.stderr) && noTty.stderr.includes(code), 'allow without a terminal: ' + noTty.stdout + noTty.stderr);
      assert((await req('GET', '/', { ...html, cookie: ask })).status === 401, 'still waiting');
      // the person, at a terminal: a named one, then "the last request wins"
      const one = cli(['allow', code], { ...renv, LEARN_ALLOW_TEST: '1' });
      assert(one.status === 0 && one.stdout.includes(`let in: ${code}  Firefox on Mac`) && /still waiting[\s\S]*Chrome on Windows/.test(one.stdout), 'allow <code>: ' + one.stdout + one.stderr);
      const inNow = await req('GET', '/?x=2', { ...html, cookie: ask });
      const got = [].concat(inNow.headers['set-cookie'] || []);
      assert(inNow.status === 302 && inNow.headers.location === '/?x=2' && got.some(c => c === sc) && got.some(c => /-ask=;/.test(c)), 'let in on its next refresh: ' + inNow.status + ' ' + JSON.stringify(got));
      assert((await req('GET', '/', { ...html, cookie: ask })).status === 401, 'an approval is used once');
      assert((await req('GET', '/', { ...html, cookie: ask2 })).status === 401, 'the other browser was not let in');
      assert(cli(['allow', 'ZZZZ'], { ...renv, LEARN_ALLOW_TEST: '1' }).status === 1, 'unknown code');
      // two waiting and no code: nobody is let in (whoever asked last could be anyone who reaches the port); one waiting: no code needed
      const two = cli(['allow'], { ...renv, LEARN_ALLOW_TEST: '1' });
      assert(two.status === 1 && /Which one is yours/.test(two.stderr) && two.stderr.includes(code2), 'several waiting, no code: ' + two.stdout + two.stderr);
      assert((await req('POST', '/api/access/allow', { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, '{}')).body.includes('"allowed":null'), 'the server refuses it too');
      assert((await req('GET', '//evil.example/x', { ...html, cookie: ask2 })).status === 401, 'waiting at an odd address');
      assert(cli(['allow', code2], { ...renv, LEARN_ALLOW_TEST: '1' }).status === 0, 'allow by code');
      const odd = await req('GET', '//evil.example/x', { ...html, cookie: ask2 });
      assert(odd.status === 302 && odd.headers.location === '/x', 'the redirect stays on this server: ' + odd.headers.location);
      await sleep(21000);   // the first asker's page is long gone: one browser waiting again
      await req('GET', '/', { ...html, cookie: ask });
      const last = cli(['allow'], { ...renv, LEARN_ALLOW_TEST: '1' });
      assert(last.status === 0 && /let in: [A-Z]{4}  Firefox on Mac/.test(last.stdout), 'one waiting: no code needed: ' + last.stdout + last.stderr);
      assert((await req('GET', '/?token=nope', html)).status === 401, 'wrong pasted token');
      const bad = spawnSync(process.execPath, [BIN, 'status', '--host', 'not-an-ip'], { env: renv, encoding: 'utf8' });
      assert(bad.status === 1 && /--host needs an IP/.test(bad.stderr), '--host validation: ' + bad.stderr);
    } finally { srv.kill(); fs.rmSync(rhome, { recursive: true, force: true }); }
  });
  await test('feedback endpoint appends to feedback.md (data home) and never reaches the tutor', async () => {
    const real = realFeedback();
    const jl = journal().length;
    const r = await api('/api/feedback', { text: 'API feedback line\nsecond line', topic: 'demo', view: 'learn' });
    assert(r.ok && r.file === 'feedback.md', JSON.stringify(r));
    const f = fs.readFileSync(path.join(HOME, 'feedback.md'), 'utf8');
    assert(/^- \[ \] \d{4}-\d{2}-\d{2} \(learner, demo · learn\): API feedback line\n {6}second line$/m.test(f), f);
    assert(journal().length === jl, 'feedback was journaled');
    assert(!fs.readdirSync(path.join(HOME, 'state/inbox')).filter(x => x.endsWith('.json')).length, 'feedback was queued');
    await api('/api/feedback', { text: '   ' }).then(() => assert(false, 'empty accepted'), e => assert(/empty/.test(e.message), e.message));
    await sleep(600);
    assert(!JSON.stringify(fakeLog()).includes('API feedback'), 'the tutor saw it');
    assert(realFeedback() === real, 'wrote to the real data/feedback.md');
  });

  await test('a decision for the learner: ask-learner [--item n] puts it on their page, not in the lesson; the snapshot marks the item as waiting; --done closes it; resume says one line', async () => {
    assert(/no open decisions/.test(learn('ask-learner')), 'empty at first');
    const item = Number(learn('feedback', 'Synthetic remark: a bigger font in the map (decision test)').match(/as #(\d+)/)[1]);
    assert(/^- \[ \] [^\n]*bigger font in the map/.test(fs.readFileSync(path.join(HOME, 'feedback.md'), 'utf8').split('\n')[item - 1]), 'the number is the line it starts on');
    const ask = 'Gear icon or speech bubble for the System page? I recommend the bubble.';
    const added = execFileSync(process.execPath, [BIN, 'ask-learner', ask, '--item', String(item)], { env: { ...ENV, LEARN_JOB: 'builder' }, encoding: 'utf8' });
    assert(new RegExp(`"Waiting on you" page[^\\n]*\\(decision 1, about feedback #${item}\\)`).test(added), added);
    assert(/already open as decision 1/.test(learn('ask-learner', ask)), 'not added twice');
    learn('ask-learner', 'A second one?');
    assert(new RegExp(`^1\\. \\(builder, [^\\n]*about feedback #${item}\\) Gear icon[^\\n]*\\n2\\. \\(\\w+, [^\\n]*\\) A second one\\?`).test(learn('ask-learner')), learn('ask-learner'));
    // an item that is not there: refused, nothing written
    const bad = spawnSync(process.execPath, [BIN, 'ask-learner', 'About nothing?', '--item', '1'], { env: ENV, encoding: 'utf8' });
    assert(bad.status !== 0 && /no feedback item starts on line 1/.test(bad.stderr) && !/About nothing/.test(fs.readFileSync(path.join(HOME, 'questions.md'), 'utf8')), bad.stderr);
    // the tutor is told in one line, and not asked to ask
    const r = learn('resume', 'demo');
    assert(/\(\d+ decision\(s\) or fix\(es\) wait for the learner on the app's "Waiting on you" page[^\n]*not yours to ask\)/.test(r) && !/Questions for the learner|post --meta[^\n]*ask-learner/.test(r), 'resume: ' + r.slice(-1200));
    // the next run sees the decision, and the item as waiting on it
    const snap = learn('away', '--snapshot');
    assert(new RegExp(`## Decisions: open[^\\n]*\\n- 1\\. open since [\\d-]+ \\(builder\\) \\(about feedback #${item}\\): Gear icon`).test(snap) && new RegExp(`- #${item} \\[WAITING ON THE LEARNER: decision 1; don't redo it\\] `).test(snap), snap.slice(snap.indexOf('## Decisions'), snap.indexOf('## Decisions') + 1200));
    assert(/closed: Gear icon/.test(learn('ask-learner', '--done', '1', 'decided another way')), 'done');
    const file = fs.readFileSync(path.join(HOME, 'questions.md'), 'utf8');
    assert(/^- \[x\] \d{4}-\d\d-\d\d \(builder, #\d+\): Gear icon.* → \d{4}-\d\d-\d\d: decided another way$/m.test(file), file);
    // numbers stay put: the second is still 2 after the first was closed
    assert(/^2\. /.test(learn('ask-learner')) && /closed: A second one/.test(learn('ask-learner', '--done', '2', 'withdrawn')), 'numbers shifted: ' + learn('ask-learner'));
    assert(!/Waiting on you/.test(learn('resume', 'demo')), 'nothing open: no line');
    learn('feedback', 'done', String(item), 'test over');
  });
  await test('feedback by number: the list shows the line each item starts on; done <n> ticks it in place and closes a decision about it; --help and a lone option are not filed', async () => {
    const f = () => { try { return fs.readFileSync(path.join(HOME, 'feedback.md'), 'utf8'); } catch { return ''; } };
    const before = f();
    assert(/^usage: feedback "remark"/.test(learn('feedback', '--help')) && /^usage: feedback/.test(learn('feedback', '-h')) && f() === before, '--help printed the usage and filed nothing');
    const bad = spawnSync(process.execPath, [BIN, 'feedback', '--frobnicate'], { env: ENV, encoding: 'utf8' });
    assert(bad.status !== 0 && /looks like an option/.test(bad.stderr) && f() === before, 'a lone option is refused: ' + bad.stderr);
    assert(learn('ask-learner', '--help').startsWith('usage: ask-learner') && !/--help/.test(fs.existsSync(path.join(HOME, 'questions.md')) ? fs.readFileSync(path.join(HOME, 'questions.md'), 'utf8') : ''), 'ask-learner --help');
    const a = Number(learn('feedback', 'Synthetic: first line\nsecond line of the same item').match(/#(\d+)/)[1]);
    const b = Number(learn('feedback', 'Synthetic: another item').match(/#(\d+)/)[1]);
    assert(b === a + 2, `a two-line item takes two lines: ${a}, ${b}`);
    const list = learn('feedback');
    assert(new RegExp(`^#${a} \\d{4}-\\d\\d-\\d\\d \\([^)]*\\): Synthetic: first line second line of the same item$`, 'm').test(list) && new RegExp(`^#${b} `, 'm').test(list), list);
    assert(/second line of the same item/.test(learn('feedback', 'show', String(a))), 'show');
    execFileSync(process.execPath, [BIN, 'ask-learner', 'Another item: worth doing? I recommend yes.', '--item', String(b)], { env: ENV });
    assert(new RegExp(`^#${b} [^\\n]*\\n    \\[waiting on the learner: decision \\d+ on their page\\]`, 'm').test(learn('feedback')), 'the list says it waits: ' + learn('feedback'));
    const lines = f().split('\n').length;
    assert(/^ticked #\d+: Synthetic: first line/.test(learn('feedback', 'done', String(a), 'built it (abc1234)')), 'done');
    const L = f().split('\n');
    assert(L.length === lines && /^- \[x\] .*Synthetic: first line$/.test(L[a - 1]) && /second line of the same item → done: built it \(abc1234\)$/.test(L[a]), 'ticked in place, the note on its last line:\n' + L.slice(a - 1, a + 1).join('\n'));
    assert(spawnSync(process.execPath, [BIN, 'feedback', 'done', String(a), 'again'], { env: ENV, encoding: 'utf8' }).status !== 0, 'done twice');
    assert(spawnSync(process.execPath, [BIN, 'feedback', 'done', String(a + 1), 'x'], { env: ENV, encoding: 'utf8' }).status !== 0, 'a continuation line is no item');
    const d2 = learn('feedback', 'done', String(b), 'done anyway (def5678)');
    assert(/closed decision \d+ about it \(no longer needed\)/.test(d2) && !/Another item: worth doing/.test(learn('ask-learner')), 'the decision about it is closed: ' + d2);
    assert(new RegExp(`^#${b} \\[done\\]`, 'm').test(learn('feedback', '--all')) && !new RegExp(`^#${b} `, 'm').test(learn('feedback')), 'only open ones without --all');
  });
  await test('needs-you: an agent records what only the learner can fix, once; --done closes it as resolved; the maintenance run sees it; a failed job is recorded by the runner and closed by its next good run', async () => {
    const as = (job, ...a) => execFileSync(process.execPath, [BIN, 'needs-you', ...a], { env: { ...ENV, LEARN_JOB: job }, encoding: 'utf8' });
    assert(/nothing open/.test(learn('needs-you')), 'empty at first');
    const added = as('builder', 'The code is not being pushed: `git push` asks for a login. In a terminal: `gh auth login`.');
    assert(/shown to the learner on their "Waiting on you" page, behind the away button \(item 1\)/.test(added), added);
    assert(/already open as item 1/.test(as('wiki', 'The code is not being pushed: `git push` asks for a login. In a terminal: `gh auth login`.')), 'the same text is not added twice');
    assert(/^1\. open since \d{4}-\d\d-\d\d \(builder\): The code is not being pushed/.test(learn('needs-you')), learn('needs-you'));
    assert(/needs the learner: 1 open/.test(learn('status')), 'status counts it');
    assert(/## Waiting on the learner[^\n]*\n- 1\. open since [^\n]*not being pushed/.test(learn('away', '--snapshot')), 'the planner sees it');
    assert((await api('/api/needs')).open[0].by === 'builder', 'the app gets it');
    assert(/closed as resolved/.test(as('builder', '--done', '1', 'pushed fine today')), 'done');
    const file = () => fs.readFileSync(path.join(HOME, 'needs-you.md'), 'utf8');
    assert(/^- \[x\] .*gh auth login`\. → \d{4}-\d\d-\d\d resolved \(builder\): pushed fine today$/m.test(file()), file());
    assert(/nothing open/.test(learn('needs-you')) && /^1\. resolved .*pushed fine today, was \(builder\)/.test(learn('needs-you', '--all')), learn('needs-you', '--all'));
    assert(/- 1\. resolved \d{4}-\d\d-\d\d \(builder\): pushed fine today, was: The code/.test(learn('away', '--snapshot')), 'closed lately: still told to the agents');
    // the runner: a job that ended with an error can't say so itself
    const outcome = (name, exit) => execFileSync(process.execPath, ['-e', `require(${JSON.stringify(path.join(CODE, 'app/jobs.js'))}).noteOutcome(${JSON.stringify(name)}, ${exit})`], { env: ENV, encoding: 'utf8' });
    outcome('wiki', 1); outcome('wiki', 1); outcome('builder', 0);
    const o = (await api('/api/needs')).open;
    assert(o.length === 1 && o[0].by === 'runner' && /“wiki” failed, so/.test(o[0].text), 'one item for the failing job: ' + JSON.stringify(o));
    outcome('wiki', 0);
    const n = await api('/api/needs');
    assert(!n.open.length && n.closed[0].closed.how === 'resolved' && n.closed[0].closed.by === 'runner', JSON.stringify(n));
    // dismissed by the learner: the same failure is not raised again; a repeated click is not an error
    outcome('wiki', 1);
    const w = (await api('/api/needs')).open[0];
    await api('/api/needs/close', { n: w.n, how: 'dismissed' }); await api('/api/needs/close', { n: w.n, how: 'dismissed' });
    outcome('wiki', 1);
    assert(!(await api('/api/needs')).open.length, 'raised again after a dismissal');
    // a text that quotes a closing, parentheses and arrows: kept whole, and closed where it ends
    const odd = 'Odd (one): a → b, as in "x → 2026-01-01 dismissed (a)"';
    const k = Number(as('janitor', odd).match(/item (\d+)/)[1]);
    assert((await api('/api/needs')).open[0].text === odd && /already open/.test(as('janitor', odd)), 'the text round-trips');
    as('janitor', '--done', String(k), 'gone');
    const c = (await api('/api/needs')).closed[0];
    assert(c.text === odd && c.closed.how === 'resolved' && c.closed.by === 'janitor' && c.closed.note === 'gone', JSON.stringify(c));
  });
  await test('live updates keep coming when a file is replaced again and again (atomic writes: a Linux watch loses the file after the first)', async () => {
    const ctl = new AbortController(), seen = [];
    const res = await fetch(BASE + '/api/events', { signal: ctl.signal });
    (async () => { const dec = new TextDecoder(); try { for await (const chunk of res.body) for (const m of dec.decode(chunk).matchAll(/^data: (.*)$/gm)) seen.push(JSON.parse(m[1])); } catch {} })();
    const f = path.join(HOME, 'topics/demo/notes.json'), body = fs.readFileSync(f, 'utf8');
    const count = () => seen.filter(e => e.type === 'topic' && e.topic === 'demo' && e.part === 'notes.json').length;
    try {
      for (let i = 1; i <= 3; i++) {
        fs.writeFileSync(f + '.x.tmp', body + ' '.repeat(i)); fs.renameSync(f + '.x.tmp', f);
        await until(() => count() >= i, `update ${i} of notes.json reached the browser (got ${count()})`, 6000);
        await sleep(300);
      }
    } finally { ctl.abort(); fs.writeFileSync(f, body); }
  });
  await test('every command a file of app/cli/ has is one bin/learn runs, and the other way round', async () => {
    const { createRequire } = await import('node:module'), req = createRequire(import.meta.url), dir = path.join(CODE, 'app', 'cli');
    const table = fs.readFileSync(BIN, 'utf8').match(/Object\.entries\(\{\n([\s\S]*?)\n\}\)\)/)[1];
    const listed = Object.fromEntries([...table.matchAll(/^ +([\w-]+): +'([^']+)',$/gm)].map(m => [m[1], m[2].split(' ').sort().join(' ')]));
    const has = Object.fromEntries(fs.readdirSync(dir).filter(f => f.endsWith('.js')).map(f => [f.slice(0, -3), Object.keys(req(path.join(dir, f)).commands || {}).sort().join(' ')]).filter(x => x[1]));
    assert(Object.keys(has).length > 5 && JSON.stringify(Object.entries(has).sort()) === JSON.stringify(Object.entries(listed).sort()), `app/cli has ${JSON.stringify(has)}\nbin/learn lists ${JSON.stringify(listed)}`);
  });
  await test('demo: the sample topic on a port and a data folder of its own; stopped, the server and the folder go', async () => {
    const port = await freePort(), c = spawn(process.execPath, [BIN, 'demo', '--no-open', '--port', String(port)], { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
    let o = ''; c.stdout.on('data', d => o += d); c.stderr.on('data', d => o += d);
    const done = new Promise(res => c.on('exit', res));
    try {
      const topics = await until(async () => { try { return JSON.stringify(await (await fetch(`http://127.0.0.1:${port}/api/topics`)).json()); } catch { return null; } }, 'the demo answers', 60000);
      const home = (o.match(/demo data: (\S+)/) || [])[1];
      assert(/"demo"/.test(topics) && home && home !== HOME && fs.existsSync(path.join(home, 'topics/demo/topic.json')), topics.slice(0, 300) + o);
      c.kill('SIGTERM');
      assert(await Promise.race([done.then(() => true), sleep(20000)]), 'the demo did not stop: ' + o);
      assert(!fs.existsSync(path.join(home, 'topics')), 'its data folder is left: ' + home);
      await until(() => fetch(`http://127.0.0.1:${port}/api/ping`).then(() => false, () => true), 'its server is gone', 20000);
    } finally { try { c.kill('SIGTERM'); } catch {} }
  });
  await test('second-opinion: the other model gets the brief and copies of the files, and its answer is printed; no brief is a usage line', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-second-test-'));
    try {
      const other = path.join(d, 'other.mjs'), brief = path.join(d, 'brief.md'), file = path.join(d, 'code.txt');
      fs.writeFileSync(other, `#!/usr/bin/env node\nimport fs from 'node:fs';\nconsole.log('asked: ' + process.argv.join(' ').includes('Is it sound?') + '; read: ' + fs.readFileSync('code.txt', 'utf8'));\n`, { mode: 0o755 });
      fs.writeFileSync(brief, 'Is it sound?'); fs.writeFileSync(file, 'the file itself');
      const run = (...a) => spawnSync(process.execPath, [BIN, 'second-opinion', ...a], { env: { ...ENV, LEARN_CLAUDE: other }, encoding: 'utf8', timeout: 60000 });
      const r = run(brief, file, '--agent', 'claude');
      assert(r.status === 0 && /asked: true; read: the file itself/.test(r.stdout), `${r.status} ${r.stdout}${r.stderr}`);
      const u = run();
      assert(u.status === 1 && !u.stdout && /^learn: usage: bin\/learn second-opinion/.test(u.stderr), `${u.status} ${u.stdout}${u.stderr}`);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
}
