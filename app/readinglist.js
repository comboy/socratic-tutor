// The reading list's archive: books once recommended and taken off the list (#275).
//
// learner/reading.md is kept short on purpose (what to start this month, docs/formats.md), so the
// maintenance runs replace entries as the lessons move. The learner asked that nothing they might
// still want to read just vanish: "if you change the list removing some create some archive with
// list of books previously recommended so I don't have to worry about some disappearing". So a
// book taken off the list goes to learner/reading-archive.md, the latest first, and the Books tab
// shows it folded under the list. The run that takes one off moves it there itself, with why;
// this module is the net under that: whenever the list is read for the learner (the Books tab, the
// maintenance snapshot) it compares the list with the one it saw last (state/reading-last.md) and
// moves any entry that left the file without reaching the archive, so an agent that forgets the
// rule can't make a book disappear.
const fs = require('fs');
const path = require('path');
const S = require('./store');

const LIST = () => path.join(S.LEARNER, 'reading.md');
const ARCHIVE = () => path.join(S.LEARNER, 'reading-archive.md');
const LAST = () => path.join(S.STATE, 'reading-last.md');
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const write = (f, text) => { S.ensureDir(path.dirname(f)); const tmp = `${f}.${process.pid}.tmp`; fs.writeFileSync(tmp, text); fs.renameSync(tmp, f); };
const HEAD = '# Previously recommended\n\nBooks that were on your reading list and were taken off it, the latest first. Nothing is deleted from here.\n';

// The entries of a list: a list item whose first words are a bold title, with everything under it
// up to the next item or heading. key: the title as compared (case, punctuation and spacing aside).
const keyOf = title => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function entries(text) {
  const out = [];
  let section = '', cur = null;
  for (const line of String(text || '').split('\n')) {
    const h = line.match(/^#{1,2} +(.*)/), item = line.match(/^[-*] +\*\*(.+?)\*\*/);
    if (h || /^[-*] /.test(line)) { if (cur) out.push(cur); cur = null; }
    if (h) { section = line.startsWith('## ') ? h[1].trim() : section; continue; }
    if (item) cur = { key: keyOf(item[1]), title: item[1].trim(), section, lines: [line] };
    else if (cur) cur.lines.push(line);
  }
  if (cur) out.push(cur);
  for (const e of out) { while (e.lines.length > 1 && !e.lines[e.lines.length - 1].trim()) e.lines.pop(); e.text = e.lines.join('\n'); }
  return out.filter(e => e.key);
}

// Put entries at the top of the archive (after its title and lead), each marked with the day it
// left and where it stood.
function archive(gone, day = S.localDate()) {
  let text = read(ARCHIVE()) ?? '';
  if (!text.trim()) text = HEAD;
  const block = gone.map(e => {
    const [first, ...rest] = e.lines;
    return [`${first} · removed ${day}${e.section ? ` (from "${e.section}")` : ''}`, ...rest].join('\n');
  }).join('\n\n') + '\n';
  const at = text.search(/^[-*] /m);
  text = at < 0 ? text.replace(/\n*$/, '\n\n') + block : text.slice(0, at) + block + '\n' + text.slice(at);
  write(ARCHIVE(), text);
}

// Who wrote it: the first line's words after the title, before " · added" (", Author (year)"), so
// a title whose spelling or subtitle was edited is still the same book, not one leaving.
const bylineOf = e => keyOf(e.lines[0].replace(/^[-*] +\*\*.+?\*\*/, '').split(' · ')[0]);
const sameBook = (a, b) => a.key === b.key || (Math.min(a.key.length, b.key.length) > 3 && (a.key.startsWith(b.key + ' ') || b.key.startsWith(a.key + ' '))) || (a.by.length > 3 && a.by === b.by);

// Compare the list with the one seen last; move what left it without reaching the archive. Returns
// the titles it moved. Cheap when nothing changed (two small reads).
// A list written a moment ago may be half written (an editor or an agent truncates, then writes:
// a GET in between read it as every book removed and archived them all) or be one half of a move
// whose other half, into the archive, is coming: what it seems to drop is looked at again a few
// seconds later, not archived now.
const SETTLE = 3000;
let retry = null;
function sweep() {
  const cur = read(LIST());
  if (cur == null) return [];             // no list (yet, or for now): what it held is kept for when it is back
  const last = read(LAST());
  let moved = [];
  if (last != null && last !== cur) {
    const have = entries(cur), kept = entries(read(ARCHIVE()) || '');
    for (const e of [...have, ...kept]) e.by = bylineOf(e);
    const gone = entries(last).filter(e => { e.by = bylineOf(e); return !have.some(x => sameBook(x, e)) && !kept.some(x => sameBook(x, e)); });
    if (gone.length) {
      let age = Infinity; try { age = Date.now() - fs.statSync(LIST()).mtimeMs; } catch {}
      if (age < SETTLE) {
        if (!retry) { retry = setTimeout(() => { retry = null; safeSweep(); }, SETTLE - Math.max(0, age) + 200); retry.unref?.(); }
        return [];
      }
      archive(gone); moved = gone.map(e => e.title);
      // (moved by the app, not by an agent that commits its work: committed here, so it is not left lying in the data repo)
      if (!process.env.LEARN_NO_GIT) try { S.commitData(`Books: ${moved.join(', ')} left the reading list, kept in the archive`.slice(0, 200), [ARCHIVE()]); } catch {}
    }
  }
  if (last !== cur) { try { write(LAST(), cur); } catch {} }
  return moved;
}
// (for the Books tab: never let the net break the page)
function safeSweep() { try { return sweep(); } catch { return []; } }

module.exports = { entries, sweep: safeSweep, ARCHIVE, LIST, HEAD };
