// What `post` and `post --corrects` say about a message: what refuses it (formulas, coloured names), and
// the reminders printed once it is posted.
'use strict';
const S = require('../store');
const { die, ago, idleIn, stayingIn } = require('./common');

// What `post` says after the fact about things fast lessons kept missing, though method.md said
// them (each costs the learner round trips). Measured on real lessons before they were written, so
// each says something in a few posts in a hundred, not in most: a nudge that is always there is
// not read. What each would have said on the real journals is in its own comment (app/check.js,
// app/wikireview.js, app/visuals.js).
// a formula KaTeX can't read would reach the learner as its source, in red (app/check.js mathProblems);
// a coloured name the page can't pair, as its braces (brokenNames, #301)
function refuseMath(text, f) {
  const bad = require('../check').mathProblems(text);
  for (const p of bad) console.error(`error: formula ${p.tex.length > 120 ? p.tex.slice(0, 119) + '…' : p.tex}: ${p.why}`);
  const names = require('../check').brokenNames(text);
  for (const p of names) console.error(`error: ${p.text.length > 120 ? p.text.slice(0, 119) + '…' : p.text}: ${p.why}; ${p.fix}`);
  if (names.length && !f.force) die('not posted: fix the coloured name(s) above (or pass --force; an example of the markup goes in `code`).');
  if (bad.length && !f.force) die('not posted: fix the formula(s) above (or pass --force; dollar signs that are money: write each as \\$).');
}
// colours in formulas (web/js/markup.js): one key on two different symbols lights them up as if they were
// one thing (the learner, #292: "mousover on B highlights Epot also"); a symbol with no key shows nothing
// on hover. That one was said only of display equations with no key at all, and what slipped past it
// (one symbol keyed of four, p^2/2m in a sentence) the learner had to point out (#300). Measured
// on five topics' lesson messages as first posted: 33 of 1442, of the 75 with a formula (5 of 33 in the newest course).
function formulaNudges(text, id) {
  const M = require('../../web/js/markup.js'), out = [], bare = M.unkeyedFormulas(text), short = s => (s.length > 80 ? s.slice(0, 79) + '…' : s).replace(/\s+/g, ' ');
  for (const c of M.keyClashes(text)) out.push(`key: \\k{${c.key}} is on two different symbols, ${c.a} and ${c.b}: hovering one lights up the other, which reads as "these are the same". Give each its own key (a word that names one of them keeps that one's), unless they are one thing written two ways: \`bin/learn post --corrects ${id} --note "…"\`.`);
  if (bare.length) out.push(`no key: ${bare.slice(0, 4).map(b => `${short(b.tex)} (${b.symbols.join(', ')})`).join('; ')}${bare.length > 4 ? `; and ${bare.length - 4} more` : ''}: the learner hovers a symbol to see what it is, and the ones in brackets show nothing. \\k{key}{symbol} on each, constants too, and {{the word|key}} where the text says what it is: \`bin/learn post --corrects ${id} --note "…"\`.`);
  return out;
}
function postNudges(topic, text, msg, question) {
  const C = require('../check'), out = [], id = msg?.id || '<id>';
  // a question box that points at something outside it (app/check.js questionPointers)
  if (question) {
    const ptr = C.questionPointers(text);
    if (ptr.length) {
      const box = S.questionText(text).replace(/\s+/g, ' ').trim();
      out.push(`question box: the learner reads it on its own, above the answer box, and it points outside itself: ${ptr.map(p => `"${p.phrase}" (${p.why})`).join('; ')}.\n  The box alone: ${box.length > 400 ? box.slice(0, 399) + '…' : box}\n  Can it be answered from these words? If not, name the thing in the box (or link it: [the table](msg:<id>#table)) and put it right where it stands: \`bin/learn post --corrects ${id} --note "…"\`.`);
    }
  }
  out.push(...formulaNudges(text, id));
  // a part of an embedded prepared visual named by a shorthand of one's own ("the X's arrow")
  if (/\]\(visual:/.test(text)) out.push(...require('../visuals').partNotes(topic, text, { question, id }));
  if (!msg) return out;
  const J = S.readJournal(topic);
  // a reply far longer than what gets read, or long right after "still reading the last one" (app/signals.js longNudge)
  const lg = require('../signals').longNudge(msg, { J });
  if (lg) out.push(`long: ${lg.words} words unfolded${lg.said ? `, and ${lg.said} says the last reply${lg.prev ? ` (${lg.prev} words)` : ''} hasn't been taken in yet: another long one buries the step they are on` : ': replies over 300 words were followed by "I don\'t get it" three times as often as shorter ones'}. Keep ${lg.said ? 'the one step they are stuck on or asked about' : 'what they said they don\'t understand, and the question'}; put the rest in :::nitty (folded, not counted) or leave it for a later message: \`bin/learn post --corrects ${id} --note "shorter: the rest is folded"\`.`);
  // words this lesson keeps using that are no term: listed once, by the message that makes it three
  const words = C.recurringWords(topic, { J }).filter(w => w.n === 3 && w.ids.at(-1) === msg.id);
  if (words.length) out.push(`words: ${words.map(w => `"${w.word}"`).join(', ')} ${words.length > 1 ? 'are' : 'is'} now in 3 of your last 30 lesson messages, new to this topic, and no glossary term (nor everyday English). If the learner needs the word, give it a card: \`bin/learn term add ${topic} "<name>" --short "…"\` (\`--context\` if they need it to follow, not to learn); a word in passing, leave it.`);
  // glossary terms the question box leans on that no lesson explained (app/check.js unexplainedUse)
  const unexpl = C.unexplainedUse(topic, msg, { J });
  // what the rubric leans on that this message gives only in passing: a table cell about something else, a fold (app/check.js mentionedOnly)
  const ment = question && C.mentionedOnly(topic, msg, { J });
  if (ment?.length) out.push(`mentioned, not taught: your --expect leans on ${ment.map(x => `"${x.term}"`).join(', ')}, which no lesson explained before and this message gives only ${ment.every(x => x.where === 'fold') ? 'inside a folded part (never test what is only there)' : ment.every(x => x.where === 'table') ? 'in a table cell about something else (a clause in another row, not a row of its own)' : 'in a table cell about something else, or in a fold'}. Bold there reads as taught to you, not to the learner: a box built on it drew "it was just mentioned" and no grade. Before they answer, give ${ment.length > 1 ? 'each' : 'it'} its own lines above the box (what it is, how it works), or ask about something taught: \`bin/learn post --corrects ${id} --note "…"\`.`);
  if (unexpl.length) out.push(`untaught: the question box leans on ${unexpl.map(x => `"${x.term}"`).join(', ')}, which no lesson has explained (never given in bold, no page; used in ${unexpl.map(x => x.n).join(', ')} lesson message${unexpl.length === 1 && unexpl[0].n === 1 ? '' : 's'}): the learner has only seen ${unexpl.length > 1 ? 'them' : 'it'} in passing, and the card says "mentioned, not explained yet". If the answer needs ${unexpl.length > 1 ? 'them' : 'it'}, explain ${unexpl.length > 1 ? 'each' : 'it'} above the box in a line, the term in bold: \`bin/learn post --corrects ${id} --note "…"\`.`);
  // a question box the learner already answered hours or days ago (app/check.js repeatedQuestion)
  const rep = question && C.repeatedQuestion(topic, msg, { J });
  if (rep) {
    const box = rep.text.replace(/\s+/g, ' ').trim(), said = v => (v === 'correct' ? 'right' : 'answered, no grade');
    const also = rep.others.length ? `; also in ${rep.others.slice(-4).map(o => `${o.id} (${said(o.verdict)})`).join(', ')}${rep.others.length > 4 ? ` and ${rep.others.length - 4} more` : ''}` : '';
    out.push(`asked before: the learner already answered this ${rep.how === 'idea' ? 'idea' : 'question'}: ${rep.id} (${rep.ts.slice(0, 10)}, ${said(rep.verdict)} in ${rep.answer}): "${box.length > 160 ? box.slice(0, 159) + '…' : box}" (shared: ${rep.shared.slice(0, 8).join(', ')})${also}. Once shown, it's known (docs/method.md): asked again, even as a review, it tests what they showed and teaches nothing. Ask what they haven't shown yet (another idea of the skill, or this one as a step inside something new): \`bin/learn post --corrects ${id} --note "…"\`${msg.queue ? `, or \`bin/learn question withdraw ${id} --note "…"\`` : ''}.`);
  }
  // a reply that answers the question box open in the other thread, or a review not shown yet (app/check.js givesAwayOpen, #286)
  if (!msg.meta) for (const g of C.givesAwayOpen(topic, msg, { J }).slice(0, 2)) {
    const box = g.text.replace(/\s+/g, ' ').trim();
    out.push(`other box: this reply gives away much of what ${g.unseen ? `review ${g.id} (thread ${g.track}, not shown yet)` : `the open question ${g.id} in thread ${g.track}`} turns on: "${box.length > 160 ? box.slice(0, 159) + '…' : box}" (its rubric's words here: ${g.shared.slice(0, 8).join(', ')}). Read here first, that box then tests what they just read, not what they kept. If this reply does give its answer, take that part out (\`bin/learn post --corrects ${id} --note "…"\`) or withdraw the box and ask it another day from a new angle (\`bin/learn question withdraw ${g.id} --note "…"\`); next time, look at the other thread's box before answering a side question that heads its way.`);
  }
  // recent questions closed without a grade: ahead of the lesson, a named guess, a slip asked about (app/signals.js ungradedNudge)
  const ng = question && require('../signals').ungradedNudge(topic, msg, { J });
  if (ng) out.push(`no grade: ${ng.ungraded.length} of the last ${ng.of} questions the learner answered here (${ng.hours} h) closed without a grade (${ng.ungraded.join(', ')}), each a round trip that taught nothing new. Before they answer this box: which fact does its answer turn on, and was it given in this lesson or before? If not, give it above the box: \`bin/learn post --corrects ${id} --note "…"\` (docs/method.md, "Ask only for what can be deduced").`);
  // the learner asking again and again about what an open question is on (app/signals.js stuckNudge, #299)
  const st = require('../signals').stuckNudge(topic, msg, { J });
  if (st) out.push(`not landing: ${st.asks.length} asks about what ${st.q} turns on while it stands open, and they say they don't get it, or have no answer, in ${st.said.join(', ')}. Open with what in their words was right; then the literal question they keep asking, answered in one sentence; only then, if it still matters, the correction of a word (a run of six ended when the reply did that: until then each one corrected a term, and they took it for a "no" to a right answer). Is this reply that? If not: \`bin/learn post --corrects ${id} --note "…"\`. If it is the idea that doesn't land, the same explanation again, or pointing back at that question, will likely miss too: find the step they lack and come at it another way (a smaller case, numbers, a picture, the assumption they object to). If they say it was never given, \`bin/learn taught ${topic} "the fact"\` finds where. If ${st.q} can't be answered without it, \`bin/learn question withdraw ${st.q} --note "…"\` and ask about that step.`);
  // a thread left with nothing to answer (#279): the learner switches to it after sending and finds
  // it dead ("why the second thread seems dead?", 2 days with nothing open in b). Said on every post
  // while it lasts, about the other thread, and about this one when this message asks nothing.
  const only = stayingIn(J);
  if (!msg.meta && !msg.queue) out.push(...idleThreads(J, msg, question).map(t => `thread ${t.track}: nothing for the learner to answer there${t.last ? ` since ${t.last.id} (${ago(Date.now() - Date.parse(t.last.ts))})` : ''}, and nothing queued: ${only ? '"Stay here" is on: they mean to answer here, and a send doesn\'t take them to the other thread' : 'when they switch to it after sending, it looks dead'}. Give it a question (\`post --track ${t.track}\`, or \`--queue --track ${t.track}\` review questions)${t.track === S.trackOf(msg) ? ' unless your next post here asks one' : ''}${only ? '' : ', or close the second thread (\`bin/learn track close\`)'}.`));
  // the wiki behind the lessons on this message's skills: said at 8 lessons since its pages were last written, then every 4
  const W = require('../wikireview');
  // (only a message that counts, so a run of review questions doesn't say the same number again)
  if (W.teaches(msg)) for (const d of W.debt(topic, msg.skills || [], { J }))
    if (d.n >= 8 && (d.n - 8) % 4 === 0) out.push(`wiki: ${d.n} lessons on ${d.id} (${d.name}) since ${d.newest ? `its pages were last written (${d.newest.file}, ${d.newest.mtime.slice(5, 16).replace('T', ' ')} UTC)` : 'the start, and no page is about it yet'}${d.terms.length ? `; terms they used with no page: ${d.terms.slice(0, 8).join(', ')}${d.terms.length > 8 ? ` (+${d.terms.length - 8})` : ''}` : ''}. Write it down while the lesson is still in your context (after re-arming wait): the wiki job only has the journal.`);
  return out;
}

// The threads with nothing open for the learner after this post: no open question, nothing queued or
// held there, and no message of theirs waiting for a reply (the tutor is about to write there anyway).
// Only with two threads open: a single thread between questions is the lesson itself.
function idleThreads(J, msg, question) {
  if (!S.tracksState(J).open) return [];
  const stay = stayingIn(J);   // ("Stay here" on: only the thread they are in; the other is left alone on purpose, #327)
  return idleIn(J, (stay ? [stay] : ['a', 'b']).filter(t => !(t === S.trackOf(msg) && question)));
}

// A drawing can only be judged drawn: remind the tutor to check the hand-made ones right after
// posting (the learner's order: post first, check in the background, correct in place).
function vizReminder(text, id) {
  if (!id || !/^ {0,3}(`{3,}|~{3,})[ \t]*viz[ \t]+(js|figure)\b/m.test(text)) return;
  console.log(`drawing: check it now, in the background: \`bin/learn viz-check ${id}\`, and look at the PNG it saves. Wrong? \`bin/learn post --corrects ${id} --note "what changed"\` puts it right in place.`);
}

module.exports = {
  refuseMath, formulaNudges, postNudges, vizReminder,
};
