// Acceptance tests: Glossary & feedback: what post and resume say
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BASE, BIN, CODE, ENV, HOME, SPARE, assert, learn, page, post, test } from '../lib/harness.mjs';

export default async function () {
  await test('asked before: post says when a question box is close to one the learner answered (correctly) hours or days ago; not for one they got wrong, nor a new one', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-asked-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[348], LEARN_SESSION: '' };
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8', timeout: 30000 });
    try {
      const tr = /--track a or --track b/.test(run(['post', '--topic', 'demo'], 'probe').stderr) ? ['--track', 'a'] : [];
      const post = (text, ...a) => { const r = run(['post', '--topic', 'demo', ...tr, ...a], text); assert(r.status === 0, r.stderr); return r.stdout; };
      // the fixture's 2026-01-08.8, answered and graded correct: "What goes wrong if the learning rate is far too large? And far too small?"
      let out = post('Back to training.\n\n:::question\nWhat goes wrong when the learning rate is much too large, and when it is much too small?\n:::', '--expect', 'diverges / crawls');
      const id = (out.match(/posted message (\S+)/) || [])[1];
      assert(new RegExp(`^asked before: the learner already answered this question: 2026-01-08\\.8 \\(2026-01-08, right in \\S+\\): "What goes wrong.*post --corrects ${id.replace('.', '\\.')}`, 'm').test(out), out);
      // 2026-01-06.5 was answered wrong: coming back to it is spaced review, not a repeat
      out = post('Back to attention.\n\n:::question\nWhy would q and k come from two different matrices, rather than scoring x_bank · x_river directly?\n:::', '--expect', 'asymmetry');
      assert(!/^asked before:/m.test(out), 'a question they got wrong: ' + out);
      out = post('Something new.\n\n:::question\nWhat would happen to the output if every attention weight were equal?\n:::', '--expect', 'an average');
      assert(!/^asked before:/m.test(out), 'a new question: ' + out);
      // "I don't know" with no --key (not graded yet), by the app's button or the question's own option: nothing shown, no repeat
      const day = path.join(copy, 'topics', 'demo', 'journal', '2026-01-08.jsonl');
      fs.appendFileSync(day, [
        { id: '2026-01-08.90', ts: '2026-01-08T12:00:00.000Z', role: 'tutor', kind: 'message', question: true, skills: ['6.2'], topic: 'demo', text: ':::question\nWhy does momentum help gradient descent through a long narrow ravine?\n- [ ] it damps the zigzag across the ravine and builds speed along it\n- [ ] it makes each step cheaper\n:::' },
        { id: '2026-01-08.91', ts: '2026-01-08T12:01:00.000Z', role: 'user', kind: 'answer', replyTo: '2026-01-08.90', idk: true, text: 'I don’t know', topic: 'demo' },
        { id: '2026-01-08.92', ts: '2026-01-08T12:02:00.000Z', role: 'tutor', kind: 'message', question: true, skills: ['6.2'], topic: 'demo', text: ':::question\nWhy does weight decay keep the weights of a network small during long training?\n- [ ] each step pulls every weight a little toward zero\n- [ ] the gradient gets smaller\n- [ ] I don\'t know\n:::' },
        { id: '2026-01-08.93', ts: '2026-01-08T12:03:00.000Z', role: 'user', kind: 'answer', replyTo: '2026-01-08.92', choice: ['c'], text: 'c) I don\'t know', topic: 'demo' },
      ].map(e => JSON.stringify(e) + '\n').join(''));
      out = post('Back to optimizers.\n\n:::question\nWhy does momentum help gradient descent through a long, narrow ravine?\n:::', '--expect', 'damps the zigzag, builds speed along the ravine');
      assert(!/^asked before:/m.test(out), 'a question they said they don\'t know (the app\'s button): ' + out);
      out = post('Back to regularization.\n\n:::question\nWhy does weight decay keep the weights of a network small during long training?\n:::', '--expect', 'each step pulls every weight toward zero');
      assert(!/^asked before:/m.test(out), 'a question they said they don\'t know (its own option): ' + out);
      // a review prepared ahead (--queue) and a choice with its key are read too (#228: a queued batch
      // of tapped choices re-asked ideas answered right days before, and the check had left them out)
      assert(run(['track', 'demo', 'open', 'Lesson', 'Reviews']).status === 0);
      const q = (text, ...a) => { const r = run(['post', '--topic', 'demo', '--queue', ...a], text); assert(r.status === 0, r.stderr); return r.stdout; };
      out = q(':::question\nWhat happens when the learning rate is far too large?\n- [ ] training is slow but it gets there\n- [ ] each step overshoots the minimum, so the loss bounces or blows up\n- [ ] the weights stop changing\n:::', '--key', 'b', '--skill', '6.2');
      const qid = (out.match(/posted message (\S+)/) || [])[1];
      assert(new RegExp(`^asked before: .*2026-01-08\\.8 \\(2026-01-08, right in .*question withdraw ${qid.replace('.', '\\.')}`, 'm').test(out), 'a queued choice question on an idea answered right: ' + out);
      // the same skill, another idea: not a repeat
      out = q(':::question\nWhy does training usually shuffle the data into a new order at every pass?\n- [ ] so that no run of similar examples pulls the weights one way for many steps\n- [ ] to make each pass faster\n- [ ] so the loss is computed on fewer examples\n:::', '--key', 'a', '--skill', '6.2');
      assert(!/^asked before:/m.test(out), 'a new idea on the same skill: ' + out);
      // the old answer inside a rubric written twice as long, the scene partly the same (#254: a
      // transplanted heart asked again with a rubric twice as long scored 0.30 and 0.20 and passed)
      // (on a day of its own, so it isn't the learner's last message, which a post answers)
      fs.writeFileSync(path.join(copy, 'topics', 'demo', 'journal', '2026-01-07.jsonl'), [
        { id: '2026-01-07.4', ts: '2026-01-07T12:10:00.000Z', role: 'tutor', kind: 'message', question: true, skills: ['6.2'], topic: 'demo', expect: 'Dropout switches off random units at every training step, so no unit can count on any particular other unit being there; each learns something useful on its own, and the network memorizes less.', text: ':::question\nA network trained with dropout does better on new data than the same network trained without it. Why?\n:::' },
        { id: '2026-01-07.5', ts: '2026-01-07T12:12:00.000Z', role: 'user', kind: 'answer', replyTo: '2026-01-07.4', text: 'random units off, so none can rely on another', topic: 'demo' },
        { id: '2026-01-07.6', ts: '2026-01-07T12:13:00.000Z', role: 'tutor', kind: 'grade', target: '2026-01-07.5', questionId: '2026-01-07.4', verdict: 'correct', skill: '6.2', topic: 'demo' },
      ].map(e => JSON.stringify(e) + '\n').join(''));
      const lesson = (text, ...a) => { const r = run(['post', '--topic', 'demo', '--track', 'a', ...a], text); assert(r.status === 0, r.stderr); return r.stdout; };
      out = lesson('Back to dropout.\n\n:::question\nYou train the same network twice, once with dropout and once without, and test both on new pictures. Which does better, and why?\n:::', '--skill', '6.2', '--expect',
        'With dropout: during training it switches off random units at every step, so no unit can count on any particular other unit being there. Each unit has to learn something useful on its own, and the network memorizes the training pictures less, so it does better on new ones. At test time every unit is on, their outputs scaled down to match the smaller crowd seen in training, which works like averaging thousands of thinned networks. The price: training needs more epochs before the loss settles, and a rate around half for hidden layers is usual, lower for inputs. Wrong: "dropout makes training faster", "the network with more units active learns more", or "it removes weights permanently".');
      assert(/^asked before: the learner already answered this idea: 2026-01-07\.4 /m.test(out), 'the old answer inside a longer rubric: ' + out);
      // the old answer as a step inside a new question (another scene): what the method wants, no warning
      out = lesson('On ensembles.\n\n:::question\nAn ensemble averages the answers of many separately trained models. Why is a network trained with dropout sometimes described as a cheap ensemble?\n:::', '--skill', '6.2', '--expect',
        'Every training step uses a different random subset of units, a different thinned network; switches off random units so no unit can count on any particular other unit; at test time all units on, scaled, is like averaging all those thinned networks. Wrong: it trains many full models.');
      assert(!/^asked before:/m.test(out), 'the old answer as a step in a new scene: ' + out);
      // the same idea missed on a later cold check (partial): the latest evidence says not known, so
      // asking it again is the review, not a repeat (#262: three queued reviews warned from same-day
      // passes, each missed on a cold check days later)
      fs.appendFileSync(path.join(copy, 'topics', 'demo', 'journal', '2026-01-07.jsonl'), [
        { id: '2026-01-07.20', ts: '2026-01-07T20:00:00.000Z', role: 'tutor', kind: 'message', question: true, skills: ['6.2'], topic: 'demo', expect: 'Dropout switches off random units at every training step, so no unit can count on any particular other unit being there; each learns something useful on its own, and the network memorizes less.', text: ':::question\nWhy does a network trained with dropout do better on new data than without it?\n:::' },
        { id: '2026-01-07.21', ts: '2026-01-07T20:02:00.000Z', role: 'user', kind: 'answer', replyTo: '2026-01-07.20', text: 'it trains faster?', topic: 'demo' },
        { id: '2026-01-07.22', ts: '2026-01-07T20:03:00.000Z', role: 'tutor', kind: 'grade', target: '2026-01-07.21', questionId: '2026-01-07.20', verdict: 'partial', skill: '6.2', topic: 'demo' },
      ].map(e => JSON.stringify(e) + '\n').join(''));
      out = lesson('Back to dropout, once more.\n\n:::question\nA network trained with dropout does better on new data than the same network trained without it. Why?\n:::', '--skill', '6.2', '--expect',
        'Dropout switches off random units at every training step, so no unit can count on any particular other unit being there; each learns something useful on its own, and the network memorizes less.');
      assert(!/^asked before:/m.test(out), 'an idea passed, then missed on a later check: ' + out);
      // the same idea filed under a neighbouring skill of the same chapter (#284: one scene passed
      // under one skill, asked again under its neighbour two days later): matched on its idea too;
      // a skill of another chapter sharing a few words is not (a day of its own, before the fixture's)
      fs.writeFileSync(path.join(copy, 'topics', 'demo', 'journal', '2026-01-04.jsonl'), [
        { id: '2026-01-04.4', ts: '2026-01-04T12:10:00.000Z', role: 'tutor', kind: 'message', question: true, skills: ['3.1'], topic: 'demo', expect: 'Logits are raw scores, any real number; softmax exponentiates each and divides by the sum, so they become positive and add up to one. A logit of 0 is not probability 0.', text: ':::question\nA model outputs the numbers 2, 0 and -1 for three tokens. Can you read them as probabilities?\n:::' },
        { id: '2026-01-04.5', ts: '2026-01-04T12:12:00.000Z', role: 'user', kind: 'answer', replyTo: '2026-01-04.4', text: 'no, raw scores, softmax makes them positive and sum to one', topic: 'demo' },
        { id: '2026-01-04.6', ts: '2026-01-04T12:13:00.000Z', role: 'tutor', kind: 'grade', target: '2026-01-04.5', questionId: '2026-01-04.4', verdict: 'correct', skill: '3.1', topic: 'demo' },
      ].map(e => JSON.stringify(e) + '\n').join(''));
      const neighbour = 'Logits are raw scores, any real number; softmax exponentiates each and divides by the sum, so they all become positive and add up to one. A logit of 0 is not probability 0.';
      out = lesson('On sampling.\n\n:::question\nThe last layer gives the next token a score of 0. Does that mean it will never be picked?\n:::', '--skill', '3.2', '--expect', neighbour);
      assert(/^asked before: the learner already answered this idea: 2026-01-04\.4 /m.test(out), 'the same idea under a neighbouring skill of the chapter: ' + out);
      out = lesson('On training.\n\n:::question\nWhy does the loss go down faster at the start of training than near the end?\n:::', '--skill', '6.2', '--expect', 'Big gradients far from the minimum, raw scores and sum to one do not matter here; near the minimum the slope is shallow so each step moves the loss less.');
      assert(!/^asked before:/m.test(out), 'another chapter sharing a few words: ' + out);
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('other box: post says when a reply gives away the question open in the other thread, or a review not shown yet; not for its own thread, not for an unrelated reply (#286)', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-otherbox-'));
    fs.cpSync(path.join(HOME, 'topics', 'cells'), path.join(home, 'topics', 'cells'), { recursive: true });
    fs.rmSync(path.join(home, 'topics', 'cells', 'journal'), { recursive: true, force: true });
    const cenv = { ...ENV, LEARN_HOME: home, LEARN_PORT: SPARE[352], LEARN_SESSION: '' };
    const store = `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))});`;
    const append = es => JSON.parse(execFileSync(process.execPath, ['-e', `${store} console.log(JSON.stringify(S.appendJournal('cells', JSON.parse(process.argv[1]))))`, JSON.stringify(es)], { env: cenv, encoding: 'utf8' }));
    const post = (track, text, ...a) => { const r = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--track', track, ...a], { env: cenv, input: text, encoding: 'utf8', timeout: 30000 }); assert(r.status === 0, r.stderr); return r.stdout; };
    const t0 = Date.now() - 3600e3, at = min => new Date(t0 + min * 60e3).toISOString();
    try {
      const [, , qa] = append([
        { role: 'tutor', kind: 'tracks', open: true, titles: { a: 'Lesson', b: 'Questions' }, ts: at(0) },
        { role: 'tutor', kind: 'message', track: 'a', text: 'Water molecules are bent, with a slightly negative oxygen end and two slightly positive hydrogen ends. Membranes are made of lipids with a head and a tail.', ts: at(1) },
        { role: 'tutor', kind: 'message', track: 'a', question: true, text: ':::question\nWhy does ice float on a pond instead of sinking to the bottom?\n:::', expect: 'Freezing locks the molecules into an open hexagonal lattice held by hydrogen bonds, with more room between them than in the liquid, so solid water is less dense. Core: hydrogen bonds fix an open lattice, so the solid is lighter per litre. "Ice is lighter" with no lattice = partial.', ts: at(2) },
        { role: 'user', kind: 'ask', track: 'b', text: 'why do lakes not freeze solid in winter?', ts: at(3) },
      ]);
      // a side answer in b that gives a's answer away
      let out = post('b', 'Because of a strange habit of water: as it freezes, its hydrogen bonds fix the molecules into an open hexagonal lattice, with more room between them, so the solid is lighter per litre and stays on top as a lid.');
      const lines = out.split('\n').filter(l => /^other box:/.test(l));
      assert(lines.length === 1 && lines[0].includes(`the open question ${qa.id} in thread a`) && /Why does ice float on a pond/.test(lines[0]) && /\(its rubric's words here: [^)]*lattice/.test(lines[0]) && lines[0].includes(`bin/learn question withdraw ${qa.id}`), 'flagged: ' + out);
      // an unrelated reply in b: nothing
      append([{ role: 'user', kind: 'ask', track: 'b', text: 'and what is a membrane made of?', ts: at(5) }]);
      out = post('b', 'Of lipids: each has a water-loving head and two oily tails, and they line up tail to tail in two sheets.');
      assert(!/^other box:/m.test(out), 'an unrelated reply: ' + out);
      // in a itself, under its own question (a hint, a follow-up): the tutor's call, not said
      out = post('a', 'A hint: think about the hydrogen bonds and the open lattice they fix when it freezes, and how much room that leaves.');
      assert(!/^other box:/m.test(out), 'its own thread: ' + out);
      // a review held in b (b's own question is open): a reply in b that gives it away is said, as not shown yet
      const [, rv] = append([
        { role: 'tutor', kind: 'message', track: 'b', question: true, text: ':::question\nWhat is a membrane made of?\n:::', ts: at(8) },
        { role: 'tutor', kind: 'message', track: 'b', question: true, queue: true, text: ':::question\nWhy does salt melt ice on a road?\n:::', expect: 'Dissolved salt particles get in the way of the molecules joining the crystal, so the freezing point drops below zero: brine stays liquid at minus five. Core: dissolved particles lower the freezing point.', ts: at(9) },
        { role: 'user', kind: 'ask', track: 'b', text: 'why is the sea not frozen at minus two?', ts: at(10) },
      ]);
      out = post('b', 'The salt in it: dissolved particles crowd the water, which then needs more cold to lock into a crystal. Its freezing point drops, and brine stays liquid well under zero.');
      assert(new RegExp(`^other box: .*review ${rv.id.replace('.', '\\.')} \\(thread b, not shown yet\\)`, 'm').test(out), 'a held review: ' + out);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
  await test('no grade: questions closed without a grade are counted (not a skip, not one unanswered or not replied to yet); post says so under the first box after the second, once; signals and the snapshot count them', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-nograde-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    fs.rmSync(path.join(copy, 'topics', 'cells', 'journal'), { recursive: true, force: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[348], LEARN_SESSION: '' };
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8', timeout: 30000 });
    const node = code => execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}), G = require(${JSON.stringify(path.join(CODE, 'app', 'signals.js'))}); ${code}`], { env: cenv, encoding: 'utf8' });
    const append = es => JSON.parse(node(`console.log(JSON.stringify(S.appendJournal('cells', ${JSON.stringify(es)})))`));
    const post = text => { const r = run(['post', '--topic', 'cells', '--expect', 'x'], text); assert(r.status === 0, r.stderr); return { out: r.stdout, id: (r.stdout.match(/posted message (\S+)/) || [])[1] }; };
    const nudge = /^no grade:/m;
    try {
      const t0 = Date.now() - 3 * 3600e3, at = min => new Date(t0 + min * 60e3).toISOString();
      const [q1] = append([{ role: 'tutor', kind: 'message', question: true, text: ':::question\nWhere is the DNA kept?\n:::', ts: at(0) }]);
      const [a1] = append([{ role: 'user', kind: 'answer', replyTo: q1.id, text: 'in the nucleus', ts: at(1) }]);
      const [, q2] = append([{ role: 'tutor', kind: 'grade', target: a1.id, questionId: q1.id, verdict: 'correct', ts: at(2) },
        { role: 'tutor', kind: 'message', question: true, replyTo: a1.id, text: 'Right.\n\n:::question\nWhat copies it?\n:::', ts: at(2) }]);
      const [a2] = append([{ role: 'user', kind: 'answer', replyTo: q2.id, text: 'a guess: some enzyme', ts: at(3) }]);
      const [q3] = append([{ role: 'tutor', kind: 'message', question: true, replyTo: a2.id, text: 'You named it a guess, so no grade.\n\n:::question\nWhat does a ribosome read?\n:::', ts: at(4) }]);
      append([{ role: 'user', kind: 'action', replyTo: q3.id, text: 'skip', ts: at(5) }]);
      const closed = () => JSON.parse(node(`console.log(JSON.stringify(G.closedQuestions('cells')))`));
      let c = closed();
      assert(c.length === 2 && c[0].id === q1.id && c[0].graded && c[1].id === q2.id && !c[1].graded && c[1].reply === q3.id, 'graded, ungraded; the skip is not counted: ' + JSON.stringify(c));
      // one closed without a grade: nothing said
      let p = post('Then this.\n\n:::question\nWhere are proteins folded?\n:::');
      assert(!nudge.test(p.out), 'one of two: ' + p.out);
      const q5 = p.id;
      const [a5] = append([{ role: 'user', kind: 'answer', replyTo: q5, text: 'no idea, we never had that' }]);
      assert(closed().length === 2, 'an answer not replied to yet is not closed');
      // the reply that closes the second without a grade, with the next box: said
      p = post('That needed a piece I hadn\'t given, so no grade. Here it is.\n\n:::question\nSo where is it folded?\n:::');
      assert(new RegExp(`^no grade: 2 of the last 3 questions the learner answered here \\(24 h\\) closed without a grade \\(${q2.id.replace('.', '\\.')}, ${q5.replace('.', '\\.')}\\).*which fact does its answer turn on.*post --corrects ${p.id.replace('.', '\\.')}.*"Ask only for what can be deduced"`, 'm').test(p.out), p.out);
      c = closed();
      assert(c.length === 3 && c[2].id === q5 && c[2].answer === a5.id && !c[2].graded, JSON.stringify(c));
      // the next box, nothing closed since: said once is enough
      p = post('And one more.\n\n:::question\nWhat folds it?\n:::');
      assert(!nudge.test(p.out), 'said again: ' + p.out);
      const sig = run(['signals', 'cells', '--days', '1']).stdout;
      assert(new RegExp(`2 of 3 answered questions closed without a grade: ${q2.id.replace('.', '\\.')}, ${q5.replace('.', '\\.')}`).test(sig), sig);
      const snap = node(`console.log(G.snapshotLines(Date.now() - 86400e3).join('\\n'))`);
      assert(/- cells: [^\n]*; 2 of 3 answered question\(s\) closed without a grade \(/.test(snap), snap);
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('not landing: post says when the learner keeps asking about an open question and says they do not get it (#299), again only when they say so again; not for curiosity, another skill, or a reply that asks something new; signals and the snapshot list it', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-stuck-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics', 'cells'), path.join(copy, 'topics', 'cells'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    fs.rmSync(path.join(copy, 'topics', 'cells', 'journal'), { recursive: true, force: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[348], LEARN_SESSION: '', LEARN_HANDOFF_MESSAGES: '1' };
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8', timeout: 30000 });
    const node = code => execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}), G = require(${JSON.stringify(path.join(CODE, 'app', 'signals.js'))}); ${code}`], { env: cenv, encoding: 'utf8' });
    const append = es => JSON.parse(node(`console.log(JSON.stringify(S.appendJournal('cells', ${JSON.stringify(es)})))`));
    const said = /^not landing: /m;
    const ask = text => append([{ role: 'user', kind: 'ask', text }])[0].id;
    const post = (text, ...a) => { const r = run(['post', '--topic', 'cells', ...a], text); assert(r.status === 0, r.stderr); return { out: r.stdout, id: (r.stdout.match(/posted message (\S+)/) || [])[1] }; };
    const reply = (text, skill = '1.1', more = 'An explanation.') => post(more, '--reply-to', ask(text), '--skill', skill);
    const box = ':::question\nWhy does the gate stay shut?\n:::';
    try {
      const q = post('The gate.\n\n' + box, '--skill', '1.1', '--expect', 'x').id;
      // curiosity: as many asks as you like, and one doubt among them
      for (const x of ['how fast does it open?', 'is it the same one in plants?', 'who found it?', "I don't get the second picture"]) assert(!said.test(reply(x).out), 'curious: ' + x);
      // (the words of the passage they ask about are not theirs)
      assert(!said.test(reply("> I still don't understand it, said the first keeper\n\nwho was that?").out), 'a quote');
      assert(!said.test(reply("still not clear to me what a mill does", '1.2').out), 'about another skill');
      // the second time they say it: said, naming the question and where they said it
      let p = reply("still not grasping why it's shut");
      assert(new RegExp(`^not landing: 6 asks about what ${q.replace('.', '\\.')} turns on .*come at it another way.*question withdraw ${q.replace('.', '\\.')}`, 'm').test(p.out), p.out);
      assert(!said.test(reply('and in winter?').out), 'said again without a new sign');
      assert(!said.test(reply('zero intuition why, sorry', '1.1', 'Smaller step.\n\n' + box.replace('Why does', 'Which way does')).out), 'the reply asks something new: the course has changed');
      const sig = run(['signals', 'cells', '--days', '1']).stdout;
      assert(sig.includes(`stuck on the open question ${q}: 6 asks`), sig);
      const snap = node(`console.log(G.snapshotLines(Date.now() - 86400e3).join('\\n'))`);
      assert(snap.includes(`still not getting it, to ${q} (6 asks)`), snap);
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('not landing: asking for the answer itself, or holding that they had it right, counts as a sign too (2026-12-29); post says to open with what was right and answer in one sentence', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-direct-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics', 'cells'), path.join(copy, 'topics', 'cells'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[348], LEARN_SESSION: '', LEARN_HANDOFF_MESSAGES: '1' };
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8', timeout: 30000 });
    const node = code => execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); ${code}`], { env: cenv, encoding: 'utf8' });
    const ask = text => JSON.parse(node(`console.log(JSON.stringify(S.appendJournal('cells', [${JSON.stringify({ role: 'user', kind: 'ask', text })}])))`))[0].id;
    const reply = text => { const r = run(['post', '--topic', 'cells', '--reply-to', ask(text), '--skill', '1.1'], 'An explanation.'); assert(r.status === 0, r.stderr); return r.stdout; };
    try {
      run(['post', '--topic', 'cells', '--skill', '1.1', '--expect', 'x'], 'The gate.\n\n:::question\nWhy does the gate stay shut?\n:::');
      assert(!/^not landing/m.test(reply('is it the same in plants?')), 'curiosity');
      assert(!/^not landing/m.test(reply('so I had everything correctly, but you say no?')), 'two asks');
      const out = reply('so say it clearly, is it shut or not?');
      assert(/^not landing: 3 asks .*Open with what in their words was right; then the literal question .* in one sentence; only then/m.test(out), out);
      assert(/^not landing: 4 asks/m.test(reply('and the original question still unanswered')), 'again');
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('bin/learn taught (#319): the sentence that says a fact in other words, by a term\'s other name, in a fold; as corrected; not app talk, question boxes or the learner\'s quoted words; what was graded near it, the page; "nothing close" for the rest', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-taught-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[348], LEARN_SESSION: '' }, T = path.join(copy, 'topics/demo');
    const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { env: cenv, encoding: 'utf8', timeout: 30000 });
    const E = (n, o) => JSON.stringify({ id: `2026-01-09.${n}`, ts: `2026-01-09T10:0${n}:00.000Z`, role: 'tutor', kind: 'message', topic: 'demo', skills: ['4.1'], ...o });
    try {
      fs.appendFileSync(path.join(T, 'glossary.md'), '\n## harbour ferry\naliases: HF\nskill: 4.1\n\nA boat on a chain.\n');
      fs.writeFileSync(path.join(T, 'pages/zz-ferry.md'), '# Ferry\n\nThe harbour ferry is pulled along a chain on the seabed.\n');
      fs.writeFileSync(path.join(T, 'journal/2026-01-09.jsonl'), [
        E(1, { text: 'The HF crosses on a chain that lies on the seabed.\n\n:::nitty Older ones\nBefore the diesel engine, horses walked in a treadmill to winch it.\n:::' }),
        E(2, { text: 'A pendulum clock gains seconds in summer.' }),
        E(3, { kind: 'correction', target: '2026-01-09.2', newText: 'A pendulum clock loses seconds in summer.', note: 'the other way' }),
        E(4, { role: 'user', kind: 'ask', text: 'do lighthouse lenses focus moonlight onto barnacles?' }),
        E(5, { replyTo: '2026-01-09.4', text: '> do lighthouse lenses focus moonlight onto barnacles?\n\nNo.' }),
        E(6, { meta: true, text: 'The zeppelin button now has a purple outline.' }),
        E(7, { question: true, expect: 'the harbour ferry crosses on a chain on the seabed', text: ':::question\nWhat pulls the ferry across the harbour, a marmalade tugboat?\n:::' }),
        E(8, { role: 'user', kind: 'answer', replyTo: '2026-01-09.7', text: 'a chain on the seabed' }),
        E(9, { kind: 'grade', target: '2026-01-09.8', questionId: '2026-01-09.7', verdict: 'correct', skill: '4.1' }),
      ].join('\n') + '\n');
      const say = (...a) => { const r = run('taught', 'demo', ...a); assert(r.status === 0, r.stderr); return r.stdout; };
      let out = say('the harbour ferries cross on a chain on the seabed');
      assert(/^  said  2026-01-09\.1 \[4\.1\] \d+ days ago: "The HF crosses/m.test(out) && /^  asked 2026-01-09\.7: right/m.test(out) && /^  on    pages\/zz-ferry\.md/m.test(out), out);
      out = say('horses in a treadmill winched it before diesel engines');
      assert(/^  said  2026-01-09\.1 [^\n]*only in a fold/m.test(out) && /^  on    no page/m.test(out), out);
      assert(/"A pendulum clock loses seconds/.test(say('pendulum clocks lose seconds in the summer')), 'the current text');
      const none = say('lighthouse lenses focus moonlight onto barnacles', 'the zeppelin button has a purple outline', 'a marmalade tugboat eats soup');
      assert((none.match(/^  nothing close/gm) || []).length === 3 && /no lesson uses "zeppelin"/.test(none), none);
      assert(/^  said  demo\/2026-01-09\.1/m.test(run('taught', '--all', 'the ferry crosses on a chain on the seabed').stdout), '--all');
      assert(run('taught', 'demo').status === 1 && /usage: taught/.test(run('taught', 'demo').stderr), 'nothing asked');
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('bin/learn taught, reviewed: a word nothing uses still leaves the nearest lesson; what stands only on hover or in a fold is said so, beside an open sentence too; a short name in capitals is not the everyday word; "doesn\'t" is no content; a table row after one of figures; a page that clears the bar over one that ranks higher', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-taught2-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[348], LEARN_SESSION: '' }, T = path.join(copy, 'topics/demo');
    const E = (n, text) => JSON.stringify({ id: `2026-01-09.${n}`, ts: `2026-01-09T10:0${n}:00.000Z`, role: 'tutor', kind: 'message', topic: 'demo', skills: ['4.1'], text });
    const say = q => { const r = spawnSync(process.execPath, [BIN, 'taught', 'demo', q], { env: cenv, encoding: 'utf8', timeout: 30000 }); assert(r.status === 0, r.stderr); return r.stdout; };
    const W = 'brindok cobvar dovmir fenlor gantup hawsok jaspim kelvor latmir mizlor nougup osprok quarvim'.split(' ');
    const filler = Array.from({ length: 70 }, (_, i) => 'x' + String.fromCharCode(97 + i % 26, 97 + (i * 7) % 26) + 'q' + String.fromCharCode(97 + (i >> 2)));
    try {
      fs.appendFileSync(path.join(T, 'glossary.md'), '\n## nitrous gauge\naliases: NO\nskill: 4.1\n\nA dial.\n');
      fs.writeFileSync(path.join(T, 'journal/2026-01-09.jsonl'), [
        E(1, 'The harbour ferry crosses on a chain.'),
        E(2, '[The brass dial](more:manometer) climbs when steam builds.'),
        E(3, 'The clockmaker polishes the escapement.\n\n:::nitty\nHe files the verge pallets with a diamond lap.\n:::'),
        E(4, 'There is no valve in the bagpipe drone.'),
        E(5, 'Turpentine thins varnish.'),
      ].join('\n') + '\n');
      fs.writeFileSync(path.join(T, 'pages/zz-a.md'), `# A\n\n:::nitty\nThe ${W.slice(0, 8).join(' ')} ${filler.join(' ')}.\n:::\n`);
      fs.writeFileSync(path.join(T, 'pages/zz-b.md'), `# B\n\nThe ${W.slice(0, 7).join(' ')}.\n`);
      fs.writeFileSync(path.join(T, 'pages/zz-c.md'), `# C\n\nThe ${W.slice(7).join(' ')}.\n`);
      fs.writeFileSync(path.join(T, 'pages/zz-d.md'), `# D\n\nThe ${W.slice(8).join(' ')}.\n`);   // (each word on two pages: they weigh the same)
      let out = say('zorbling ferries cross');
      assert(/nothing close \(nearest: 2026-01-09\.1, without zorbling\); no lesson uses "zorbling"/.test(out), 'the nearest: ' + out);
      out = say('the manometer climbs when steam builds');
      assert(/^  said  2026-01-09\.2 [^\n]*only on hover/m.test(out), 'on hover: ' + out);
      out = say('the clockmaker files the verge pallets with a diamond lap');
      assert(/^  said  2026-01-09\.3 [^\n]*only in a fold/m.test(out), 'in a fold: ' + out);
      out = say('there is no valve in the bagpipe drone');
      assert(/^  said  2026-01-09\.4 /m.test(out) && !/not there/.test(out), 'the everyday "no" is not the gauge: ' + out);
      out = say('NO thins varnish');
      assert(!/^  said/m.test(out) && /no lesson uses "NO"/.test(out), 'a name no lesson uses is not dropped: ' + out);
      out = say(W.join(' '));
      assert(/^  on    pages\/zz-a\.md/m.test(out), 'the page over the bar: ' + out);
      const lib = JSON.parse(execFileSync(process.execPath, ['-e', `const T = require(${JSON.stringify(path.join(CODE, 'app', 'taught.js'))}); const x = T.load('demo');
        console.log(JSON.stringify({ st: T.statement(x.lessons, "it doesn’t thin varnish and it's not brass, they weren't").map(p => p.word), rows: T.sentences('| Metal | Uses |\\n|---|---|\\n| 1 | 120 |\\n| [tin](more:stannum) | solder |\\n| lead | roofs |').map(s => [s.where, s.row]) }))`], { env: cenv, encoding: 'utf8' }));
      assert(lib.st.join() === 'thin,varnish,brass', JSON.stringify(lib.st));
      assert(JSON.stringify(lib.rows) === JSON.stringify([['open', 'head'], ['hover', 'row'], ['open', 'row'], ['open', 'row']]), JSON.stringify(lib.rows));
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('the hand-over files behind the lesson (#298): resume and the hand-over steps say in one line which question "Resume here" calls open though it was answered, and that log.md has no entry for a long stretch; nothing when they are current', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-behind-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics', 'cells'), path.join(copy, 'topics', 'cells'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    fs.rmSync(path.join(copy, 'topics', 'cells', 'journal'), { recursive: true, force: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[348], LEARN_SESSION: 'behind-session', LEARN_HANDOFF_MESSAGES: '1' };
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8', timeout: 30000 });
    const node = code => execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}), G = require(${JSON.stringify(path.join(CODE, 'app', 'signals.js'))}); ${code}`], { env: cenv, encoding: 'utf8' });
    const append = es => JSON.parse(node(`console.log(JSON.stringify(S.appendJournal('cells', ${JSON.stringify(es)})))`));
    const progress = text => fs.writeFileSync(path.join(copy, 'topics/cells/progress.md'), `# Cells\n\n## Resume here (read first)\n\n${text}\n`);
    const line = () => { const r = run(['resume', 'cells']); assert(r.status === 0, r.stderr); return (r.stdout.match(/^⚠ Behind the lesson: .*$/m) || [''])[0]; };
    try {
      const q = (n, track) => ({ id: `2026-01-02.${n}`, role: 'tutor', kind: 'message', track, question: true, text: ':::question\nWhich one?\n:::' });
      const a = (n, to, track) => ({ id: `2026-01-02.${n}`, role: 'user', kind: 'answer', track, replyTo: `2026-01-02.${to}`, text: 'that one' });
      const J = path.join(copy, 'topics/cells/journal'); fs.mkdirSync(J);
      const write = es => fs.writeFileSync(path.join(J, '2026-01-02.jsonl'), es.map((e, i) => JSON.stringify({ ts: new Date(Date.parse('2026-01-02T10:00:00Z') + i * 60e3).toISOString(), ...e })).join('\n') + '\n');
      const es = [{ id: '2026-01-02.1', role: 'tutor', kind: 'tracks', open: true, titles: { a: 'x', b: 'y' } }, q(2, 'a'), q(3, 'b'), a(4, 2, 'a'), q(5, 'a')];
      write(es);
      progress('**Open questions:** a: 02.2 (the gate). b: 02.3.\n\nTaught in 2026-01-02.2, the gates open slowly.');
      assert(/calls 2026-01-02\.2 open, answered in 2026-01-02\.4\.$/.test(line()), 'the first of two: ' + line());
      progress('- **Thread A:** Open question `2026-01-02.2` (the gate).');
      assert(/calls 2026-01-02\.2 open/.test(line()), 'by its full id: ' + line());
      for (const ok of ['Open in a: 02.5. b: 02.3.', 'The gates open slowly; taught in 2026-01-02.2.', 'Open question 02.2: answered since (02.4), graded right.', 'Skill 1.1 opened 02.2.']) { progress(ok); assert(!line(), ok + ' -> ' + line()); }
      // the log: twenty messages after its last entry, on later days
      write([...es, ...Array.from({ length: 19 }, (_, i) => a(6 + i, 5, 'a'))]);
      const log = path.join(copy, 'topics/cells/log.md');
      fs.writeFileSync(log, '# Cells: session log\n\n### 2026-01-01\n- began\n');
      assert(/log\.md has no entry since 2026-01-01, with 20 learner messages after it/.test(line()), line());
      fs.writeFileSync(log, '# Cells: session log\n');
      progress('**Open question 02.2**');
      assert(/calls 2026-01-02\.2 open, .*log\.md has no entry yet, with 20 learner messages/.test(line()), 'both in one line: ' + line());
      // the tutor about to hand over is told the same, in the step that rewrites the file
      fs.mkdirSync(path.join(copy, 'state'), { recursive: true });
      const steps = () => {
        fs.writeFileSync(path.join(copy, 'state/session.json'), JSON.stringify({ id: 'behind-session', topic: 'cells', kind: 'fresh', startedAt: '2026-01-01T00:00:00.000Z', launcherPid: 0 }));
        node(`S.ensureDir(S.INBOX); S.enqueue(S.appendJournal('cells', [{ role: 'user', kind: 'ask', track: 'a', text: 'one more thing' }])[0])`);
        const o = run(['wait']); assert(/── HANDOFF ──/.test(o.stdout), o.stdout + o.stderr); return o.stdout;
      };
      assert(/^ {5}Now: "Resume here" calls 2026-01-02\.2 open, answered in .*log\.md has no entry yet/m.test(steps()), 'the hand-over steps');
      assert(run(['log', 'cells', 'the gates']).status === 0); progress('Open in b: 02.3.');
      assert(!line() && !/^ {5}Now:/m.test(steps()), 'current again: nothing said');
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('signals: a learner line reads like a miss when something did not land, not when they think aloud before a right answer, wonder, speak of others, or quote the tutor', async () => {
    const { missLine } = (await import(path.join(CODE, 'app/signals.js'))).default;
    const m = (text, o = {}, e = {}) => missLine({ text, ...e }, o);
    for (const x of ["I don't understand the second step", 'that is not clear to me', '"the left lever" - which one?', 'which drawing do you mean?', 'the gearbox was never explained', 'no clue what a flywheel is', 'I have zero understanding of this'])
      assert(m(x), 'a miss: ' + x);
    for (const x of ['how does a sorter know which one to drop?', 'the edges are not clearly drawn, is that on purpose?', 'the first builders did fine though they did not understand steel'])
      assert(!m(x), 'not a miss: ' + x);
    const open = 'no idea what alloys exist, but I would make the beam thicker';
    assert(m(open) && !m(open, { right: true }), 'not knowing counts unless the answer was right');
    assert(m('no idea what lever you mean', { right: true }) && m("I don't get it", { right: true }), "about the tutor's words, or said outright: always");
    const quoted = "> I don't understand it: the beam carries the load";
    assert(!m(quoted + '\n\nso is it the beam?', {}, { quote: 'x' }) && m(quoted + "\n\nstill unclear", {}, { quote: 'x' }), 'the passage they ask about is not their line');
  });
  await test('two threads: post says when a thread is left with nothing for the learner to answer and nothing queued (#279), not while a question or a reply is due there', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-idle-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    fs.rmSync(path.join(copy, 'topics', 'cells', 'journal'), { recursive: true, force: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[348], LEARN_SESSION: '' };
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8', timeout: 30000 });
    const post = (text, ...a) => { const r = run(['post', '--topic', 'cells', ...a], text); assert(r.status === 0, r.stderr); return { out: r.stdout, id: (r.stdout.match(/posted message (\S+)/) || [])[1] }; };
    const idle = t => new RegExp(`^thread ${t}: nothing for the learner to answer`, 'm');
    try {
      // one thread: never said
      let p = post('A plain message.');
      assert(!/^thread /m.test(p.out), 'one thread: ' + p.out);
      assert(run(['track', '--topic', 'cells', 'open', 'main', 'second']).status === 0, 'track open');
      p = post('Main line.\n\n:::question\nWhere is the DNA kept?\n:::', '--track', 'a', '--expect', 'nucleus');
      assert(idle('b').test(p.out) && !idle('a').test(p.out) && /bin\/learn track close/.test(p.out), 'b has nothing yet: ' + p.out);
      const qb = post('Second line.\n\n:::question\nWhat copies it?\n:::', '--track', 'b', '--expect', 'polymerase');
      assert(!/^thread /m.test(qb.out), 'both have a question: ' + qb.out);
      // the learner answers b; the tutor's reply there asks nothing: b is idle, said with "unless your next post"
      const ans = JSON.parse(execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); console.log(JSON.stringify(S.appendJournal('cells', [{ role: 'user', kind: 'answer', track: 'b', replyTo: '${qb.id}', text: 'an enzyme' }])))`], { env: cenv, encoding: 'utf8' }))[0];
      p = post('Right, DNA polymerase.', '--track', 'b', '--grade', 'correct', '--grade-skill', '1.1');
      assert(ans.id && idle('b').test(p.out) && /unless your next post here asks one/.test(p.out) && !idle('a').test(p.out), p.out);
      // a review question queued in b: b is not idle any more
      p = post('Review.\n\n:::question\nWhat does a ribosome read?\n:::', '--track', 'b', '--queue', '--expect', 'mRNA');
      p = post('More of the main line.', '--track', 'a');
      assert(!idle('b').test(p.out) && !idle('a').test(p.out), 'a still has its question, b a queued one: ' + p.out);
      // `resume` says it when NO thread has anything: a fresh tutor, told to post nothing, and the
      // learner would each wait for the other
      const J = path.join(copy, 'topics', 'cells', 'journal');
      const nothing = (entries, ago) => {
        fs.rmSync(J, { recursive: true, force: true }); fs.mkdirSync(J);
        const ts = i => new Date(Date.now() - ago - (entries.length - i) * 1000).toISOString();
        fs.writeFileSync(path.join(J, '2026-01-02.jsonl'), entries.map((e, i) => JSON.stringify({ id: `2026-01-02.${i + 1}`, ts: ts(i), ...e })).join('\n') + '\n');
        const o = run(['resume', 'cells']); assert(o.status === 0, o.stderr);
        return (o.stdout.match(/^→ NOTHING IS WAITING FOR THE LEARNER.*$/m) || [''])[0];
      };
      const two = { role: 'tutor', kind: 'tracks', open: true, titles: { a: 'main', b: 'second' } };
      const q = (track, extra = {}) => ({ role: 'tutor', kind: 'message', track, question: true, text: ':::question\nWhich one?\n:::', ...extra });
      const says = (track, extra = {}) => ({ role: 'tutor', kind: 'message', track, text: 'Right.', ...extra });
      const u = (track, extra = {}) => ({ role: 'user', kind: 'answer', track, text: 'the nucleus', ...extra });
      const done = [two, q('a'), u('a'), says('a')];
      let l = nothing(done, 2 * 60e3);
      assert(/Post the next step now/.test(l) && /good night/.test(l), 'they are here, nothing is open: ' + l);
      l = nothing(done, 5 * 3600e3);
      assert(/the topic is resting: post nothing/.test(l), 'they left hours ago: ' + l);
      assert(/Post the next step now/.test(nothing([q(), u(), says()].map(({ track, ...e }) => e), 60e3)), 'one thread');
      assert(nothing([...done, says('a', { hold: true })], 60e3), 'a held reply that asks nothing is nothing to do');
      for (const [what, more] of [['an open question in b', [q('b')]], ['a queued one', [q('b', { queue: true })]], ['a held one', [q('b', { hold: true })]], ['a message of theirs to answer', [u('b')]]])
        assert(!nothing([...done, ...more], 60e3), what + ': something is waiting');
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('wiki: a page citing a lesson corrected after the page was written is flagged; a correction of the question box alone is not; what the lesson said before, copied onto a page or a card, is named by post --corrects and the review (#253)', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-corr-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[348], LEARN_SESSION: '' };
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8', timeout: 30000 });
    try {
      const tr = /--track a or --track b/.test(run(['post', '--topic', 'demo'], 'probe').stderr) ? ['--track', 'a'] : [];
      const post = (text, ...a) => { const r = run(['post', '--topic', 'demo', ...tr, ...a], text); assert(r.status === 0, r.stderr); return (r.stdout.match(/posted message (\S+)/) || [])[1]; };
      const a = post('Temperature divides every logit.\n\n:::question\nWhat does T = 2 do?\n:::', '--expect', 'flattens'), b = post('Temperature also scales the gradient.');
      const f = path.join(copy, 'topics/demo/terms/temperature.md');
      fs.appendFileSync(f, `\nAs taught in [one lesson](msg:${a}) and [another](msg:${b}).\n`);
      const g = path.join(copy, 'topics/demo/terms/softmax.md');   // cites a longer id that begins with b's
      fs.writeFileSync(g, `# softmax\n\nSee [a lesson](msg:${b}9).\n`);
      const old = new Date(Date.now() - 60e3); fs.utimesSync(f, old, old); fs.utimesSync(g, old, old);
      let r = run(['post', '--topic', 'demo', '--corrects', a, '--note', 'new question'], 'Temperature divides every logit.\n\n:::question\nWhat does T = 3 do?\n:::');
      assert(r.status === 0, r.stderr);
      r = run(['post', '--topic', 'demo', '--corrects', b, '--note', 'it was wrong'], 'Temperature does not touch the weights.');
      assert(r.status === 0, r.stderr);
      const w = run(['wiki', 'demo', '--only', 'stale', '--all']).stdout;
      assert(new RegExp(`cites ${b.replace('.', '\\.')}, corrected since`).test(w) && !new RegExp(`cites ${a.replace('.', '\\.')}, corrected`).test(w), w);
      assert((w.match(/corrected since/g) || []).length === 1, 'only the page that cites it, not one citing a longer id: ' + w);
      // what a corrected lesson said before, copied onto a page that doesn't cite it and onto a glossary
      // card: post --corrects names them, and so does the review (#253: a fact-check's numbers stayed
      // on five pages and a card for a day after the lessons were put right)
      const c = post('With a temperature of 2, softmax halves every gap between the logits before it exponentiates them.');
      const p = path.join(copy, 'topics/demo/pages/notes-on-softmax.md');
      fs.appendFileSync(p, '\nA temperature of 2 means softmax halves every gap between the logits, so the output is flatter.\n');
      fs.appendFileSync(path.join(copy, 'topics/demo/glossary.md'), '\n## logit gap\nThe difference between two logits; softmax halves every gap between the logits at a temperature of 2.\n');
      fs.appendFileSync(path.join(copy, 'topics/demo/cheatsheet.md'), '\n- T = 2: softmax halves every gap between the logits.\n');
      fs.appendFileSync(f, `\nFlatter output at a higher temperature ([lesson](msg:${c})).\n`);
      for (const x of [p, f]) fs.utimesSync(x, old, old);
      r = run(['post', '--topic', 'demo', '--corrects', c, '--note', 'divides by 2: the gaps shrink to half'], 'With a temperature of 2, softmax divides each logit by 2, so the gaps between them shrink to half, before it exponentiates them.');
      assert(r.status === 0, r.stderr);
      assert(new RegExp(`^wiki: 3 texts may still say what ${c.replace('.', '\\.')} said before: (pages/notes-on-softmax\\.md|the glossary card "logit gap"|the cheat sheet \\(cheatsheet\\.md\\)) \\("[^"]*halves every gap`, 'm').test(r.stdout)
        && r.stdout.includes('pages/notes-on-softmax.md (') && r.stdout.includes('the glossary card "logit gap" (') && r.stdout.includes('the cheat sheet (cheatsheet.md) (') && !/^wiki:.*terms\/temperature\.md/m.test(r.stdout), r.stdout);
      const o = run(['wiki', 'demo', '--only', 'old', '--all']).stdout;
      assert(new RegExp(`pages/notes-on-softmax\\.md[^\\n]*\\n\\s+· still has what ${c.replace('.', '\\.')} said before it was corrected \\([^)]*divides by 2[^)]*\\): "[^"]*halves every gap`).test(o), o);
      assert(/Glossary cards \(and the cheat sheet\) that may still say /.test(o) && /^\s+the glossary card "logit gap": /m.test(o) && /^\s+the cheat sheet \(cheatsheet\.md\): /m.test(o) && !/terms\/temperature\.md/.test(o), o);
      // the page put right: no longer said
      fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('softmax halves every gap between the logits', 'softmax divides each logit by 2'));
      { const again = run(['wiki', 'demo', '--only', 'old', '--all']).stdout; assert(!/still has what/.test(again), 'a page put right is not listed again: ' + again); }
      // a card read after the correction and still true where it stands: --read stamps it, and only it
      { const rd = run(['wiki', 'demo', '--read', 'glossary.md#logit gap']); assert(rd.status === 0, rd.stderr);
        const o2 = run(['wiki', 'demo', '--only', 'old', '--all']).stdout;
        assert(!/the glossary card "logit gap": /.test(o2) && /^\s+the cheat sheet \(cheatsheet\.md\): /m.test(o2), 'the card read is not listed again, the sheet is: ' + o2);
        assert(run(['wiki', 'demo', '--read', 'glossary.md#no such card']).status !== 0, 'an unknown card is refused');
        assert(run(['wiki', 'demo', '--read', 'cheatsheet.md']).status === 0 && !/Glossary cards \(and the cheat sheet\)/.test(run(['wiki', 'demo', '--only', 'old', '--all']).stdout), 'the sheet read too: nothing left');
        // a card's name is not a path; a # elsewhere is refused; a page named "glossary" is still the page by its bare name
        const stampsOf = () => JSON.parse(fs.readFileSync(path.join(copy, 'topics/demo/wiki-read.json'), 'utf8'));
        assert(run(['wiki', 'demo', '--read', 'glossary.md#../../topics.json']).status !== 0 && run(['wiki', 'demo', '--read', 'pages/notes-on-softmax.md#x']).status !== 0, 'a crafted card name is refused');
        fs.writeFileSync(path.join(copy, 'topics/demo/pages/glossary.md'), '# Glossary notes\n\nA page of its own.\n');
        assert(run(['wiki', 'demo', '--read', 'glossary']).status === 0 && stampsOf()['pages/glossary.md'], 'the bare name of a page called glossary: ' + JSON.stringify(stampsOf()));
        // a card whose term left the glossary leaves its stamp at the next --read; a page gone, its own
        const gl = path.join(copy, 'topics/demo/glossary.md');
        fs.writeFileSync(gl, fs.readFileSync(gl, 'utf8').replace(/\n## logit gap\n[^\n]*\n/, '\n'));
        fs.rmSync(path.join(copy, 'topics/demo/pages/glossary.md'));
        assert(run(['wiki', 'demo', '--read', 'cheatsheet.md']).status === 0, 'read again');
        const st = stampsOf();
        assert(!st['glossary.md#logit gap'] && !st['pages/glossary.md'] && st['cheatsheet.md'], 'stale stamps dropped: ' + JSON.stringify(st)); }
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('explained or only mentioned: each glossary term\'s status from the lessons (bold in one, or a page); post says once when a question box leans on a term never explained; term show, resume and the learner\'s card say it', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-untaught-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[347], LEARN_SESSION: '' };
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8', timeout: 30000 });
    try {
      for (const [name, short] of [['glimmer gland', 'A made-up gland that sends a signal.'], ['flux body', 'A made-up organelle.'], ['zarn factor', 'A made-up factor.'], ['plain wall', 'An everyday name.']])
        assert(run(['term', 'add', 'cells', name, '--short', short]).status === 0, 'term add ' + name);
      fs.mkdirSync(path.join(copy, 'topics/cells/terms'), { recursive: true });
      fs.writeFileSync(path.join(copy, 'topics/cells/terms/zarn-factor.md'), 'What the zarn factor does.');
      const tr = /--track a or --track b/.test(run(['post', '--topic', 'cells'], 'probe').stderr) ? ['--track', 'a'] : [];
      const post = (text, ...a) => { const r = run(['post', '--topic', 'cells', ...tr, ...a], text); assert(r.status === 0, r.stderr); return r.stdout; };
      const status = name => (run(['term', 'show', 'cells', name]).stdout.match(/^status: .*$/m) || [''])[0];
      assert(status('glimmer gland') === 'status: not used in a lesson yet', status('glimmer gland'));
      // used in passing (and in a hover note, which is no teaching); flux body given in bold
      post('The glimmer gland sends its signal, and the **flux body** (a made-up organelle) takes it in. A [plain wall](tip:the glimmer gland is behind it) too.');
      assert(/^status: mentioned, not explained: used in 1 lesson message since \S+, none gave it in bold, no page$/m.test(run(['term', 'show', 'cells', 'glimmer gland']).stdout), status('glimmer gland'));
      assert(/^status: explained in \S+ \(in bold\)$/.test(status('flux body')) && /^status: explained on its page only, never in a lesson$/.test(status('zarn factor')), status('flux body') + ' / ' + status('zarn factor'));
      // a question box that leans on it, and only there: said, once; terms explained (bold, a page), and an everyday name, are not
      let out = post('Next step.\n\n:::question\nWhat does the glimmer gland send to the flux body, past the zarn factor and the plain wall?\n:::', '--expect', 'the signal');
      const id = (out.match(/posted message (\S+)/) || [])[1];
      assert(new RegExp(`^untaught: the question box leans on "glimmer gland", which no lesson has explained \\(never given in bold, no page; used in 2 lesson messages\\).*post --corrects ${id.replace('.', '\\.')}`, 'm').test(out), out);
      assert(!/flux body|zarn factor|plain wall/.test(out.match(/^untaught:.*$/m)[0]), 'only the untaught term: ' + out);
      out = post('Again.\n\n:::question\nAnd what does the glimmer gland do at night?\n:::', '--expect', 'rests');
      assert(!/^untaught:/m.test(out), 'said once a term: ' + out);
      // a box whose message explains the term above it (in bold) is fine
      assert(run(['term', 'add', 'cells', 'mote cell', '--short', 'A made-up cell.']).status === 0);
      out = post('A **mote cell** is a made-up cell that floats.\n\n:::question\nWhere does the mote cell float?\n:::', '--expect', 'up');
      assert(!/^untaught:/m.test(out), 'explained in the same message: ' + out);
      // the rubric leans on a term this message gives only as a clause in another row's cell: a
      // mention (#250); a term a cell opens with is that row's subject, taught by it
      out = post('| cell | what it does |\n|---|---|\n| **drift cell** | eats debris and calls for help: sends signals that reach the brain, where they raise the **blaze level** |\n\n:::question\nThe drift cells are spared and the rest are gone. Does the blaze level rise?\n:::', '--expect', 'Yes: drift cells send the signals that raise the blaze level.');
      assert(/^mentioned, not taught: your --expect leans on "blaze level", which no lesson explained before and this message gives only in a table cell about something else/m.test(out) && !/^mentioned[^\n]*drift cell/m.test(out), out);
      out = post('The **blaze level** is the set temperature the brain holds; drift cell signals raise it.\n\n:::question\nWhat happens to the blaze level when drift cells signal?\n:::', '--expect', 'it rises');
      assert(!/^mentioned, not taught:/m.test(out), 'taught in prose: ' + out);
      // a name new to the topic, used in passing, gets the glossary reminder too (#245); once used, it is no longer new
      out = post('The flux body also feeds the zentocytes nearby.');
      assert(/^glossary: names? new to this topic, not in bold, with no term: "zentocytes"/m.test(out), out);
      out = post('The zentocytes rest at night.');
      assert(!/zentocytes/.test(out.match(/^glossary:.*$/m)?.[0] || ''), 'only new to the topic once: ' + out);
      // resume lists it among the terms used and never explained, most used first
      const r = run(['resume', 'cells']).stdout;
      assert(/^Used in lessons, never explained \(no lesson gave it in bold, no page; the learner's card says "mentioned, not explained yet"\), most used first: glimmer gland \(3\)[,.]/m.test(r) && !/never explained[^\n]*(flux body|zarn factor|mote cell)/.test(r), r.slice(r.indexOf('## Glossary'), r.indexOf('## Glossary') + 900));
      // a word another course has a page for was taught there: not "never explained" here
      assert(run(['term', 'add', 'demo', 'glimmer gland', '--short', 'The same made-up gland.']).status === 0);
      fs.mkdirSync(path.join(copy, 'topics/demo/terms'), { recursive: true });
      fs.writeFileSync(path.join(copy, 'topics/demo/terms/glimmer-gland.md'), 'What the glimmer gland does.');
      assert(/^status: taught in the course .+ \(it has its page there\), used in 3 lesson messages here$/.test(status('glimmer gland')) && !/never explained[^\n]*glimmer gland/.test(run(['resume', 'cells']).stdout), status('glimmer gland'));
      fs.rmSync(path.join(copy, 'topics/demo/terms/glimmer-gland.md'));
      // bold once in a lesson, and it is explained from then on
      post('The **glimmer gland** is a made-up gland at the base of the cell.');
      assert(/^status: explained in /.test(status('glimmer gland')) && !/never explained[^\n]*glimmer gland/.test(run(['resume', 'cells']).stdout), status('glimmer gland'));
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
    // the learner's side: the card, the term's panel and the glossary rows say it
    learn('term', 'add', 'cells', 'quillon body', '--short', 'A made-up body.');
    post('cells', 'The quillon body sits next to it.');
    await page.nav(`${BASE}/#/cells/wiki/term/quillon body`, 1200);
    const p = await page.waitFor(`(() => { const s = document.querySelector('.sheet'); const c = s && s.querySelector('.chip-untaught'); if (!c) return null;
      return { chip: c.textContent, heads: [...s.querySelectorAll('.group-h')].map(g => g.textContent), btn: [...s.querySelectorAll('.actions .btn')].map(b => b.textContent).join('|') }; })()`, { timeout: 5000 });
    assert(p.chip === 'mentioned, not explained yet' && p.heads.some(x => /^Mentioned in/.test(x)) && /Explain this(?! again)/.test(p.btn), JSON.stringify(p));
    await page.nav(`${BASE}/#/cells/wiki/glossary`, 1200);
    const marks = await page.waitFor(`(() => { const rows = [...document.querySelectorAll('.gl-row')]; return rows.length ? rows.filter(r => r.querySelector('.gl-untaught')).map(r => r.querySelector('.gl-name').textContent) : null; })()`, { timeout: 5000 });
    assert(marks.some(x => x.includes('quillon body')) && !marks.some(x => /nucleus|DNA polymerase/.test(x)), 'marked rows: ' + marks);
    await page.shot('term-untaught');
  });
  await test('resume lists the words the last question boxes lean on that the learner may not have: no glossary term, not everyday English (nor a common word with a prefix, a suffix or another joined to it), never in bold, never written by the learner (#200); and the places named in lessons never shown on a picture (#205)', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-boxwords-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[349], LEARN_SESSION: '' };
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8', timeout: 30000 });
    try {
      const tr = /--track a or --track b/.test(run(['post', '--topic', 'cells'], 'probe').stderr) ? ['--track', 'a'] : [];
      const post = (text, ...a) => { const r = run(['post', '--topic', 'cells', ...tr, ...a], text); assert(r.status === 0, r.stderr); return r.stdout; };
      const line = () => (run(['resume', 'cells']).stdout.match(/^Words the last question boxes lean on[^\n]*$/m) || [''])[0];
      assert(!line(), 'no boxes, no line');
      post('Plants keep their sugar for later.\n\n:::question\nWhich carbohydrate does a plant keep, and how would an overactive pump in a freshwater cell cope with it?\n:::', '--expect', 'starch');
      post('The **zymoplast** is a made-up store of sugar.\n\n:::question\nWhere would you look for a zymoplast, and what does an organelle have to do with it?\n:::', '--expect', 'near');
      let l = line();
      assert(/carbohydrate/.test(l) && !/overactive|freshwater|zymoplast|organelle|plant|sugar|cope/.test(l), 'listed: the word of a subject the box takes for granted; not a common word with a prefix or another joined, one given in bold, a glossary term, an everyday one: ' + l);
      // the learner writes it (asks what it is, uses it in an answer): it is theirs now, and the tutor has heard of it
      fs.writeFileSync(path.join(copy, 'w.js'), `require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}).appendJournal('cells', [{ role: 'user', kind: 'answer', text: 'What is a carbohydrate?' }]);`);
      assert(spawnSync(process.execPath, [path.join(copy, 'w.js')], { env: cenv, encoding: 'utf8' }).status === 0);
      l = line();
      assert(!/carbohydrate/.test(l), 'not once the learner has written it: ' + l);
      // a place the lessons keep naming, explained only in words: named until a lesson shows it (#205)
      const places = () => (run(['resume', 'cells']).stdout.match(/^Places named in lessons but never shown on a picture[^\n]*$/m) || [''])[0];
      assert(run(['term', 'add', 'cells', 'quillon gland', '--short', 'A small gland behind the knee that makes a made-up hormone.']).status === 0);
      // a body with a heading would start another term inside glossary.md: refused, with where a term page goes
      const hd = run(['term', 'add', 'cells', 'quillon duct', '--short', 'A made-up duct.', '--body', '-'], '## Where it is\nBehind the knee.\n');
      assert(hd.status !== 0 && /heading line.*terms\/quillon-duct\.md/.test(hd.stderr) && !/quillon duct/.test(fs.readFileSync(path.join(copy, 'topics/cells/glossary.md'), 'utf8')), hd.stderr);
      for (let i = 0; i < 4; i++) post(`Lesson ${i}: the **quillon gland** answers the signal.`);
      assert(/quillon gland \(4\)/.test(places()), 'named after four lessons in words: ' + places());
      post('Here it is:\n\n![the knee from behind](visual:ball-crosses)\n\nThe quillon gland sits there.');
      assert(!/quillon gland/.test(places()), 'not once a lesson naming it carries a picture: ' + places());
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('post nudges for what fast lessons miss: a question box pointing outside itself, a word the lessons lean on with no term, the wiki behind a skill, a shorthand for a part of a visual; resume and wiki show the debt and the open rubrics', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-nudge-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[343], LEARN_SESSION: '' };
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8', timeout: 30000 });
    try {
      // every page of the topic written long ago, and a day of 64 synthetic lessons on 4.2 since
      for (const d of ['pages', 'terms']) for (const f of fs.readdirSync(path.join(copy, 'topics/demo', d))) fs.utimesSync(path.join(copy, 'topics/demo', d, f), new Date('2025-01-01'), new Date('2025-01-01'));
      const D = '2026-01-20', filler = i => `Lesson ${i}: we look again at how the model picks the next word from the scores it gives, and why a small change in one score can move the whole picture of what comes out next.`;
      const lines = Array.from({ length: 64 }, (_, i) => JSON.stringify({ id: `${D}.${i + 1}`, ts: `${D}T08:${String(i).padStart(2, '0')}:00.000Z`, topic: 'demo', role: 'tutor', kind: 'message', skills: ['4.2'],
        text: filler(i) + (i >= 62 ? ' The zorbitol in it matters here.' : '') }));
      fs.writeFileSync(path.join(copy, 'topics/demo/journal', `${D}.jsonl`), lines.join('\n') + '\n');
      const tr = /--track a or --track b/.test(run(['post', '--topic', 'demo'], 'probe').stderr) ? ['--track', 'a'] : [];
      const post = (text, ...a) => { const r = run(['post', '--topic', 'demo', ...tr, ...a], text); assert(r.status === 0, r.stderr); return r.stdout; };
      // a word new to the topic, no term, now in three lessons: said once, by the third
      let out = post(filler(70) + ' And zorbitol once more.', '--skill', '4.1');
      assert(/^words: "zorbitol" is now in 3 of your last 30 lesson messages/m.test(out), out);
      assert(!/^words:/m.test(post(filler(71) + ' Zorbitol, a fourth time.', '--skill', '4.1')), 'said again at four');
      // the question box: "the rule" with no rule outside it, "in bold", "Of the two," flagged; a table that is there, "each of the two helices", not
      out = post('Some text with **a bold claim**.\n\n:::question\nBy the rule in bold, what happens next? Of the two, softmax and argmax, which one keeps the order?\n:::', '--expect', 'x');
      assert(/^question box: the learner reads it on its own.*"the rule" \("rule" is not in this message outside the box\); "in bold".*"Of the two" \(two of what/m.test(out) && /^  The box alone: By the rule in bold/m.test(out), out);
      // a box that opens by pointing back at the message or the question before
      out = post('A man is hurt in a fall.\n\n:::question\nThe same person, an hour later: what happens to his blood pressure?\n:::', '--expect', 'x');
      assert(/^question box: .*"The same person" \(the box opens by pointing at something before it/m.test(out), out);
      assert(!/question box:/.test(post(':::question\nTwo people eat the same lunch; one runs. Where does the fat go?\n:::', '--expect', 'x')), 'the same further in, naming its thing');
      out = post('| a | b |\n|---|---|\n| 1 | 2 |\n\n:::question\nFrom the table, which row is larger, and in each of the two helices?\n:::', '--expect', 'the RUBRICMARK', '--skill', '4.2');
      const qid = (out.match(/posted message (\S+)/) || [])[1];
      assert(!/question box:/.test(out), 'a table that is in the message, or two helices: ' + out);
      // the wiki behind 4.2: said at 8 lessons since its pages were written, then every 4 (not between)
      const debt = () => JSON.parse(spawnSync(process.execPath, ['-e', `console.log(JSON.stringify(require(${JSON.stringify(path.join(CODE, 'app', 'wikireview.js'))}).debt('demo', ['4.2'])[0].n))`], { env: cenv, encoding: 'utf8' }).stdout);
      let n = debt(), said = [], line = '';
      assert(n >= 8, 'lessons on 4.2 since its pages: ' + n);
      for (let k = 0; k < 5; k++) { out = post(filler(80 + k), '--skill', '4.2'); n++; const m = out.match(/^wiki: (\d+) lessons on 4\.2 \(.*$/m); if (m) { said.push(n); line = m[0]; assert(+m[1] === n, line); } }
      assert(said.length >= 1 && said.every(x => (x - 8) % 4 === 0) && /its pages were last written \(\S+\.md/.test(line), 'wiki debt said at ' + said.join(',') + ' (n now ' + n + '): ' + line);
      // resume: the terms used lately with no page (whatever their skill), the words, the skills behind
      const r = run(['resume', 'demo']).stdout, tp = r.slice(r.indexOf('## Term pages'), r.indexOf('## Term pages') + 1500);
      assert(/Used in the last \d+ lessons and without a page/.test(tp) && /Words the last 30 lessons keep using that are no glossary term.*zorbitol \(\d\)/.test(tp) && /Wiki behind: \d+ lessons on 4\.2/.test(tp), tp);
      // the wiki report: the open question's rubric, so an editor knows what not to write yet
      const w = run(['wiki', 'demo']).stdout;
      assert(new RegExp(`Open questions \\(\\d+\\)[\\s\\S]*${qid.replace('.', '\\.')}[\\s\\S]*answer needs: the RUBRICMARK[\\s\\S]*pages near it: [^\\n]*pages/`).test(w), w.slice(w.indexOf('Open questions'), w.indexOf('Open questions') + 600));
      // a part of an embedded visual called by a shorthand; one written in the drawing (its parts: line), a colour or a definition is fine
      const vf = path.join(copy, 'topics/cells/visuals/ball-crosses.js');
      fs.writeFileSync(vf, fs.readFileSync(vf, 'utf8').replace(/^use: .*$/m, '$&\nparts: the names written in it: "gate" (the gap in the wall), "left room"'));
      const ctr = /--track a or --track b/.test(run(['post', '--topic', 'cells'], 'probe').stderr) ? ['--track', 'a'] : [];
      const cpost = t => { const x = run(['post', '--topic', 'cells', ...ctr], t); assert(x.status === 0, x.stderr); return x.stdout; };
      out = cpost('Look.\n\n![The ball\'s arrow turns round](visual:ball-crosses)');
      assert(/^visual ball-crosses: the caption of ball-crosses names "The ball's arrow", a part the learner can find only by what is drawn.*written in the drawing \(its `parts:` line\): "gate", "left room"/m.test(out), out);
      out = cpost('Look.\n\n![The gate band is where it squeezes; the blue arrow leaves](visual:ball-crosses)');
      assert(!/^visual ball-crosses: the caption/m.test(out), 'a name written in the drawing, or a colour: ' + out);
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('show: ids repeat across topics, so show takes --topic t or t/<id> and says when an id is in two topics', async () => {
    const ids = topic => fs.readdirSync(path.join(HOME, 'topics', topic, 'journal')).flatMap(f => fs.readFileSync(path.join(HOME, 'topics', topic, 'journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).id));
    const common = () => { const demo = new Set(ids('demo')); return ids('cells').find(id => demo.has(id)); };
    if (!common()) for (const t of ['cells', 'demo']) post(t, 'An entry of today, so both topics have one.');   // (the first of a day is .1 in each)
    const both = common();
    assert(both, 'no id in both topics to test with');
    const showErr = (...a) => spawnSync(process.execPath, [BIN, 'show', ...a], { env: ENV, encoding: 'utf8' });
    const a = showErr('--topic', 'cells', both), b = showErr(`cells/${both}`), c = showErr(both), d = showErr('--topic', 'demo', both);
    assert(a.status === 0 && b.stdout === a.stdout && d.status === 0 && d.stdout !== a.stdout, 'show --topic / t/<id>: ' + a.stderr + b.stderr);
    assert(/also in (cells|demo): `show (cells|demo)\//.test(c.stderr), 'no hint about the other topic: ' + c.stderr);
    assert(/^learn: not found: 2099-01-01\.1 in cells/m.test(showErr('--topic', 'cells', '2099-01-01.1').stderr), 'missing id');
    assert(/show \[--topic t\] <id>[^·\n]*· show <topic>\/<id>/.test(learn('help')), 'help lists the topic/id form');
  });
  await test('reading view: show / recent / resume print what was said (drawings folded, hover notes as their words), shorten by block, and resume has the learner\'s own words; --raw is the source', async () => {
    // its own data home (the pristine fixture plus one day), so nothing here leans on the tests before it
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-reading-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[341], LEARN_SESSION: '' };
    const run = (args, input) => spawnSync(process.execPath, [BIN, ...args], { env: cenv, encoding: 'utf8', timeout: 20000, input });
    const D = '2026-01-09', long = w => Array.from({ length: 90 }, (_, i) => `${w}${i}`).join(' ') + '.';
    const code = '// CODEMARK a curve with its points\nconst pts = [' + Array.from({ length: 600 }, (_, i) => i * 7 % 101).join(', ') + '];\nctx.d3.select(el).append("svg");';
    const question = ':::question\nQUESTIONSTART Look at [row 2 of the table](msg:#table-row2): which token wins,\n\nand why does the rest QUESTIONEND\n:::';
    const table = ['| token | logit | share |', '|---|---|---|', ...Array.from({ length: 9 }, (_, i) => `| tok${i} | ${i}.5 | ROW${i} |`)].join('\n');
    const src = ['# A heading', `OPENING ${long('alpha')} CLOSING`,
      'The [query](tip:what this token looks for (here: a place word)) meets [the stored side](more:keys | one per earlier token) of {{bank|bank k}}, see [softmax](term:softmax) and [the recap](msg:2026-01-05.16) and [the page](wiki:page/residual-stream).',
      '![A ball crosses the wall](visual:ball-crosses?step=2)', '![The fork](media:fork.png)',
      '```viz js\n' + code + '\n```', '```viz bars\n{ items: [{label:"river", value:0.6}, {label:"money", value:0.3}], title: "SMALLBARS" }\n```',
      '```python\nprint("[kept](tip:as it is)")\n```', table, `MIDDLE ${long('beta')} MIDEND`, question].join('\n\n');
    const E = (n, o) => JSON.stringify({ id: `${D}.${n}`, ts: `${D}T10:${String(n).padStart(2, '0')}:00.000Z`, topic: 'demo', ...o });
    fs.writeFileSync(path.join(copy, 'topics/demo/journal', `${D}.jsonl`), [
      E(1, { role: 'tutor', kind: 'message', text: src, question: true, skills: ['4.2'] }),
      E(2, { role: 'user', kind: 'answer', replyTo: `${D}.1`, text: 'tok8 wins i think,\nbecuase its the biggest??', toTutor: 'fewer tables please' }),
      E(3, { role: 'tutor', kind: 'grade', target: `${D}.2`, questionId: `${D}.1`, verdict: 'partial', skill: '4.2' }),
      E(4, { role: 'tutor', kind: 'message', text: '# Next\n\nThe biggest logit wins the largest share. A second sentence that is not the gist.\n\nMore text.' }),
      E(5, { role: 'user', kind: 'ask', text: 'what is a share exactly' }),
      E(6, { role: 'user', kind: 'answer', text: '', toTutor: 'slower from here' }),
      E(7, { role: 'tutor', kind: 'message', text: 'A share is its probability.\n\n:::question\nSECONDQ what do the shares sum to\n:::', question: true }),
      E(8, { role: 'user', kind: 'answer', replyTo: `${D}.7`, text: 'one' }),
      E(9, { role: 'tutor', kind: 'grade', target: `${D}.8`, questionId: `${D}.7`, verdict: 'correct', skill: '3.1' }),
      E(10, { role: 'tutor', kind: 'message', text: 'Right.\n\n:::question\nTHIRDQ and with T very large\n:::', question: true }),
      E(11, { role: 'user', kind: 'answer', replyTo: `${D}.10`, text: 'NEWESTANSWER all equal' }),
      E(12, { role: 'tutor', kind: 'message', text: 'Yes, all equal.' }),
    ].join('\n') + '\n');
    try {
      // 1. show: the reading view by default, the exact source with --raw
      const show = run(['show', `demo/${D}.1`]).stdout, raw = run(['show', `demo/${D}.1`, '--raw']).stdout;
      assert(raw.includes(src) && !show.includes('const pts'), 'show --raw is the source; show has no drawing code');
      assert(new RegExp(`^\\[drawing: viz js "CODEMARK a curve with its points", \\d\\.\\d KB; show ${D}\\.1 --raw for the code\\]$`, 'm').test(show), 'the drawing, as one line: ' + show.match(/^\[drawing[^\n]*/m)?.[0]);
      assert(show.includes('```viz bars\n{ items:') && show.includes('SMALLBARS'), 'a small declarative drawing stays: its numbers are what the learner saw');
      assert(show.includes('[picture: A ball crosses the wall (visual:ball-crosses?step=2)]') && show.includes('[picture: The fork (media:fork.png)]'), 'pictures: ' + show.match(/^\[picture[^\n]*/m)?.[0]);
      assert(show.includes('The query meets the stored side of bank, see softmax and [the recap](msg:2026-01-05.16) and [the page](wiki:page/residual-stream).'), 'hover notes and colour marks as their words; msg: and wiki: addresses kept');
      assert(show.includes('print("[kept](tip:as it is)")') && show.includes(table) && show.includes(question) && show.includes(long('beta')), 'code, the table, the question and the prose are whole');
      assert(show.length < raw.length / 2, `show ${show.length} of ${raw.length} chars`);
      const bad = run(['show', `demo/${D}.1`, '--source']);
      assert(bad.status === 1 && /unknown option --source/.test(bad.stderr), 'unknown flag: ' + bad.stderr);
      // a correction started from the reading view would put the folded line where the drawing was: refused, pointing at --raw
      const corr = run(['post', '--topic', 'demo', '--corrects', `${D}.1`, '--note', 'typo'], show.split('\n').slice(2).join('\n'));
      assert(corr.status !== 0 && /copied from the reading view[\s\S]*show 2026-01-09\.1 --raw/.test(corr.stderr), 'correction from the reading view: ' + corr.stderr + corr.stdout);
      assert(run(['show', `demo/${D}.1`, '--raw']).stdout === raw, 'the refused correction changed nothing');

      // 2. shortened by block (recent, resume): drawings go first, then the middle of long paragraphs, then table rows; the question is whole
      const rec = run(['recent', '12', '--topic', 'demo']).stdout, one = rec.slice(rec.indexOf(`${D}.1 [tutor ?]`), rec.indexOf(`${D}.2 [answer`));
      assert(one.includes(question.replace(/^/gm, '  ')), 'the question block, whole: ' + one);
      assert(one.includes('| token | logit | share |') && one.includes('ROW0') && one.includes('ROW3') && !one.includes('ROW8') && /… 5 more rows/.test(one), 'the table keeps its header and first rows, and says how many went: ' + one);
      assert(/OPENING alpha0 [^\n]* … \d+ chars … [^\n]*alpha89\. CLOSING/.test(one), 'a long paragraph loses its middle, and says how much: ' + one);
      assert(/\n  … 1 paragraph, \d+ chars\n/.test(one) && !one.includes('MIDEND'), 'still too long: a whole paragraph from the middle goes, and the line says so: ' + one);
      assert(/\[drawing: viz js "CODEMARK[^\n]*KB\]/.test(one) && /\[drawing: viz bars "SMALLBARS", \d+ chars\]/.test(one) && !one.includes('items:'), 'drawings are a line each, the small one too: ' + one);
      assert(one.length < 2200, `recent prints ${one.length} chars of it`);
      const full = run(['recent', '12', '--topic', 'demo', '--full']).stdout, rraw = run(['recent', '12', '--topic', 'demo', '--raw']).stdout;
      assert(full.includes('ROW8') && full.includes(long('beta')) && !full.includes('const pts') && rraw.includes('const pts') && rraw.includes('(tip:what this token'), 'recent --full: the reading view uncut; --raw: the source');
      assert(rec.includes(`${D}.2 [answer → ${D}.1]\n  tok8 wins i think,\n  becuase its the biggest??\n  [instruction to the tutor, not part of the answer] fewer tables please`), 'the learner\'s messages are never cut or changed');

      // 3. resume: the learner's own words, uncut, each under a line of what it replied to; the newest stand in the last entries, once
      const r = run(['resume', 'demo']).stdout, own = r.slice(r.indexOf('## The learner\'s own words'), r.indexOf('## Last 6 journal entries')), last = r.slice(r.indexOf('## Last 6 journal entries'));
      assert(/^## The learner's own words: their last 17 answers and questions, whole unless longer than 1500 characters \(the newest 2 are in the entries below; each under one line/.test(own), own.slice(0, 200));
      assert(own.includes(`${D}.2 [answer] graded partial (4.2)\n  to ${D}.1: QUESTIONSTART Look at row 2 of the table: which token wins, and why does the rest QUESTIONEND\n  > tok8 wins i think,\n  > becuase its the biggest??\n  [instruction to the tutor, not part of the answer] fewer tables please`), 'an answer, verbatim, under its question: ' + own.slice(own.indexOf(`${D}.2`)));
      assert(own.includes(`${D}.5 [ask]\n  after ${D}.4: The biggest logit wins the largest share.\n  > what is a share exactly`), 'an ask, under the first sentence of the message before it: ' + own.slice(own.indexOf(`${D}.5`)));
      assert(own.includes(`${D}.6 [instruction]\n  after ${D}.4: (the same)\n  [instruction to the tutor, not part of the answer] slower from here`), 'an instruction, marked: ' + own.slice(own.indexOf(`${D}.6`)));
      assert(/2026-01-05\.3 \[answer\] graded correct \(1\.1\)\n  to 2026-01-05\.2: [^\n]{20,141}\n  > I think the text gets chopped/.test(own), 'older ones too, the reply line within its length');
      assert(!own.includes('NEWESTANSWER') && !own.includes(`${D}.8 [`) && last.includes(`${D}.11 [answer]\n  NEWESTANSWER all equal`) && last.includes(`${D}.8 [answer]\n  one`), 'the newest are in the last entries, not twice');
      assert(last.includes('  :::question\n  THIRDQ and with T very large\n  :::') && !/\]\(tip:|const pts/.test(r), 'the last entries are in the reading view');
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('reading view: code spans and formulas stay as written; show never changes a learner\'s message; a correction copied from the reading view is refused for its hover notes too; "(the same)" never points at an entry left out for size', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-reading2-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[341], LEARN_SESSION: '' };
    const run = (args, input) => spawnSync(process.execPath, [BIN, ...args], { env: cenv, encoding: 'utf8', timeout: 20000, input });
    const D = '2026-01-09', E = (n, o) => JSON.stringify({ id: `${D}.${n}`, ts: `${D}T10:${String(n).padStart(2, '0')}:00.000Z`, topic: 'demo', ...o });
    const first = 'Plain `{{ user|upper }}` and $\\frac{{a}}{{b}}$ with [a note](tip:holds $z_i$ (twice)) on {{bank|bank k}}.', src = `${first}\n\nA second paragraph with a tpyo.`;
    const mine = 'what does {{ user|upper }} do in [my](tip:x) template';
    fs.writeFileSync(path.join(copy, 'topics/demo/journal', `${D}.jsonl`), [
      E(1, { role: 'tutor', kind: 'message', text: src }),
      E(2, { role: 'user', kind: 'ask', text: mine }),
      ...[3, 4, 5, 6, 7, 8].map(n => E(n, { role: 'user', kind: 'ask', text: `BIGASK${n} ` + 'word '.repeat(1700) })),
      E(9, { role: 'user', kind: 'ask', text: 'SECONDASK on the same message' }),
      ...[10, 12, 14].flatMap(n => [E(n, { role: 'tutor', kind: 'message', text: `Reply ${n}.` }), E(n + 1, { role: 'user', kind: 'ask', text: `ask ${n + 1}` })]),
    ].join('\n') + '\n');
    try {
      const show = run(['show', `demo/${D}.1`]).stdout;
      assert(show.includes('Plain `{{ user|upper }}` and $\\frac{{a}}{{b}}$ with a note on bank.'), 'a code span and a formula are what the learner saw; the note (with its formula) and the colour mark around them go: ' + show);
      assert(run(['show', `demo/${D}.2`]).stdout.includes(mine), 'the learner\'s message, as typed');
      // a correction from the reading view of a message without a drawing: its hover note would go, silently
      const body = t => t.split('\n').slice(2).join('\n').replace('tpyo', 'typo');
      const flat = run(['post', '--topic', 'demo', '--corrects', `${D}.1`, '--note', 'typo'], body(show));
      assert(flat.status !== 0 && /as the reading view prints it[\s\S]*show 2026-01-09\.1 --raw/.test(flat.stderr), 'refused: ' + flat.stderr + flat.stdout);
      const ok = run(['post', '--topic', 'demo', '--corrects', `${D}.1`, '--note', 'typo'], body(run(['show', `demo/${D}.1`, '--raw']).stdout));
      assert(ok.status === 0 && run(['show', `demo/${D}.1`, '--raw']).stdout.includes(`${first}\n\nA second paragraph with a typo.`), 'from --raw it goes through, note and mark kept: ' + ok.stderr);
      // show's own lines in the text (#169): its header and "(corrected …)" at the top are taken off,
      // with a word; such a line further down is refused
      const whole = run(['show', `demo/${D}.1`, '--raw']).stdout;
      assert(/^2026-01-09\.1 tutor message \S+\n\(corrected /.test(whole), 'show --raw header: ' + whole.slice(0, 200));
      const top = run(['post', '--topic', 'demo', '--corrects', `${D}.1`, '--note', 'one word'], whole.replace('typo.', 'typo, fixed.'));
      const nowRaw = run(['show', `demo/${D}.1`, '--raw']).stdout;
      assert(top.status === 0 && /took off the first lines/.test(top.stderr) && nowRaw.split('\n').slice(3).join('\n').startsWith(first) && (nowRaw.match(/tutor message/g) || []).length === 1, 'header at the top: ' + top.stderr + nowRaw);
      const mid = run(['post', '--topic', 'demo', '--corrects', `${D}.1`, '--note', 'x'], `${first}\n\n${D}.3 tutor message 2026-01-09T10:00:00.000Z\n\nmore`);
      assert(mid.status !== 0 && /not posted: the text has a line that `show` prints/.test(mid.stderr), 'header further down: ' + mid.stderr);
      const fresh = run(['post', '--topic', 'demo', '--meta'], `${D}.1 tutor message 2026-01-09T10:00:00.000Z\n\nfresh words`);
      const posted = fs.readdirSync(path.join(copy, 'topics/demo/journal')).flatMap(f => fs.readFileSync(path.join(copy, 'topics/demo/journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))).filter(e => /fresh words/.test(e.text || ''));
      assert(fresh.status === 0 && /took off the first line /.test(fresh.stderr) && posted.length === 1 && posted[0].text === 'fresh words', 'a new post: ' + fresh.stderr + JSON.stringify(posted));
      // six long asks after one message: each is cut in its middle (one pasted document must not empty the section), and together
      // they still push the oldest out; the first one left was said after the same message as those gone, which now has to be named
      const r = run(['resume', 'demo']).stdout, own = r.slice(r.indexOf('## The learner\'s own words'), r.indexOf('## Last 6 journal entries'));
      const firstAfter = own.match(new RegExp(`${D.replace(/-/g, '\\-')}\\.\\d+ \\[ask\\]\\n  after ${D}\\.1: (\\S+)`));
      assert(/older left out for size/.test(own) && !own.includes('BIGASK3 ') && own.includes('BIGASK8 ') && /chars left out here: bin\/learn show 2026-01-09\.8/.test(own) && firstAfter && firstAfter[1] === 'Plain' && own.includes('SECONDASK'), own.slice(0, 1500));
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
}
