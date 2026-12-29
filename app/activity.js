// When the learner is here, and when they pause: for a maintenance run, which may go on while they
// learn and times what would disturb them by it (#308: "some tool can show more easily for the
// orchestrator when user was active inactive so then it can be timed intelligently").
//
//   bin/learn activity [--days n]     per day when they were active and how long the pauses were, and now
//   bin/learn activity --quiet <min>  exit 0 when they have done nothing for that long, else 1 (for a loop that waits)
//
// Two sources. The journals: when each message, answer and button press was sent, for as long as there
// are journals. And state/presence.json { at }, only the last time: they did something in the app that
// the server heard of (a browser's POST: sent, saved, clicked, typed, since unsent text is saved as they type;
// opening the page or coming back to it asks for the drafts). Reading and scrolling are not heard.
'use strict';
const path = require('path');
const S = require('./store');

const FILE = path.join(S.STATE, 'presence.json');
const MIN = 60e3, PAUSE = 20 * MIN;   // (a gap this long between two messages ends a sitting)

let noted = 0;   // (only so that a minute's typing is one write)
function seen(now = Date.now()) {
  if (Math.abs(now - noted) < MIN) return;
  try { S.ensureDir(S.STATE); S.writeJSON(FILE, { at: new Date(now).toISOString() }); noted = now; } catch {}
}
const presence = () => { try { return Date.parse(S.readJSON(FILE, {})?.at) || null; } catch { return null; } };

// what they sent since a time, over all topics, oldest first -> [{ at, topic }]
function sent(since) {
  const out = [], day = S.localDate(new Date(since - 864e5));   // (a day's file is named by local or UTC date: one more to be sure)
  for (const topic of S.listTopics()) for (const f of S.journalFiles(topic)) {
    if (f.slice(0, 10) < day) continue;
    for (const e of S.readJournalFile(topic, f)) { const at = Date.parse(e.ts); if (e.role === 'user' && !e.imported && at >= since) out.push({ at, topic }); }
  }
  return out.sort((a, b) => a.at - b.at);
}
// -> [{ from, to, n, topics }]: stretches with no gap of 20 minutes or more
function sittings(msgs, pause = PAUSE) {
  const out = [];
  for (const m of msgs) {
    const s = out.at(-1);
    if (s && m.at - s.to < pause) { s.to = m.at; s.n++; s.topics.add(m.topic); } else out.push({ from: m.at, to: m.at, n: 1, topics: new Set([m.topic]) });
  }
  return out;
}
// the last sign of them -> { at, message: { at, topic } | null } (null: none in 30 days)
function last(now = Date.now(), msgs = sent(now - 30 * 864e5)) {
  const message = msgs.at(-1) || null, at = Math.max(presence() || 0, message?.at || 0) || null;
  return { at, message };
}
const quietFor = (now = Date.now()) => { const l = last(now); return l.at == null ? Infinity : Math.max(0, now - l.at); };

const hm = t => new Date(t).toTimeString().slice(0, 5);
const span = ms => { const m = Math.round(ms / MIN); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
// one line: are they here?
function nowLine(now = Date.now(), l = last(now)) {
  if (l.at == null) return 'no sign of the learner in the last 30 days';
  const q = Math.max(0, now - l.at), msg = l.message ? `; last message ${span(now - l.message.at)} ago (${l.message.topic})` : '';
  const what = q < 5 * MIN ? 'HERE NOW' : q < PAUSE ? 'probably here, reading or thinking' : q < 864e5 ? 'not here' : 'away';
  return `${what}: last did something in the app ${q < MIN ? 'just now' : q < 2 * 864e5 ? span(q) + ' ago' : Math.round(q / 864e5) + ' days ago'}${msg}`;
}
// What a run needs to choose its moment, as text
function report({ days = 7, now = Date.now() } = {}) {
  const start = new Date(now); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - days + 1);
  const msgs = sent(start.getTime()), out = [`Now ${S.localDate(new Date(now))} ${hm(now)} (this computer's time). The learner: ${nowLine(now)}`];
  if (!msgs.length) return [...out, `No messages in the last ${days} day(s).`].join('\n');
  // how long they are silent while they are here: shorter than this is reading, not a pause
  const gaps = msgs.slice(1).map((m, i) => m.at - msgs[i].at).filter(g => g < PAUSE).sort((a, b) => a - b);
  if (gaps.length >= 10) out.push(`Within a sitting they send something every ${span(gaps[gaps.length >> 1])} (median); 9 of 10 silences are shorter than ${span(gaps[Math.floor(gaps.length * 0.9)])}.`);
  out.push('', 'Per day, half an hour a mark (· nothing, ▪ up to 4 messages, █ more), then each sitting with its messages, and the pauses between (20 min or more):', '            00    03    06    09    12    15    18    21');
  for (let d = new Date(start); d.getTime() <= now; d.setDate(d.getDate() + 1)) {
    const key = S.localDate(d), mine = msgs.filter(m => S.localDate(new Date(m.at)) === key), marks = Array(48).fill(0);
    for (const m of mine) { const t = new Date(m.at); marks[t.getHours() * 2 + (t.getMinutes() >= 30 ? 1 : 0)]++; }
    const strip = marks.map((n, i) => (key === S.localDate(new Date(now)) && i > new Date(now).getHours() * 2 + (new Date(now).getMinutes() >= 30 ? 1 : 0) ? ' ' : n > 4 ? '█' : n ? '▪' : '·')).join('');
    const ss = sittings(mine), text = ss.map((s, i) => `${i ? `  [${span(s.from - ss[i - 1].to)}]  ` : ''}${hm(s.from)}${s.to - s.from >= MIN ? '-' + hm(s.to) : ''} (${s.n})`).join('');
    out.push(`${d.toDateString().slice(0, 3)} ${key.slice(5)}   ${strip}  ${text || 'no messages'}`);
  }
  out.push('', 'Only what they sent, and the last click or key, is known: a silent stretch can be reading.');
  return out.join('\n');
}

function cli(argv, { flags, noStrayFlags, die }) {
  const spec = { days: 'string', quiet: 'string' }, f = noStrayFlags(flags(argv, spec), spec, 'activity [--days n] | --quiet <minutes>');
  const num = (v, name) => { const n = Number(v); if (!(n > 0)) die(`--${name} needs a number above 0`); return n; };
  if (f.quiet != null) {
    const min = num(f.quiet, 'quiet'), q = quietFor();
    console.log(nowLine());
    if (q < min * MIN) process.exitCode = 1;
    return;
  }
  console.log(report({ days: f.days == null ? 7 : Math.min(90, Math.ceil(num(f.days, 'days'))) }));
}

module.exports = { FILE, seen, sent, sittings, last, quietFor, nowLine, report, cli };
