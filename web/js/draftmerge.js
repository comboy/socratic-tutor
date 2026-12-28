// What an unsent draft is, and what to do when two machines hold different ones (#304). The half
// shared by the browser (drafts.js) and the server (app/drafts.js): no DOM, no imports.
//
// A draft has an id, which is the localStorage key its text already had, and a value (null: nothing
// written). What belongs to the words travels in the value with them:
//   draft:answer:<topic>[:b], draft:ask:<topic>[:b]   the answer box: { text, to, words, files, quote }
//       to: the question it answers { id, track }; words: the question the words were written for;
//       files: the attachments' names; quote: the passage a question is about
//   draft:feedback, draft:instructions, draft:question:<topic>, draft:wait:<n>   { text }
//   draft:newtopic                                     { goal, why, know }
//   pick:<topic>:<message>, form:<topic>:<message>     a pick, an answer made in another form
const SLUG = '[a-z0-9][a-z0-9-]*', MSG = '\\d{4}-\\d{2}-\\d{2}\\.\\d+';
const KINDS = [['box', new RegExp(`^draft:(?:answer|ask):(${SLUG})(?::b)?$`)], ['text', new RegExp(`^draft:question:(${SLUG})$`)], ['text', /^draft:(?:feedback|instructions|wait:\d+)$/],
  ['new', /^draft:newtopic$/], ['pick', new RegExp(`^pick:(${SLUG}):${MSG}$`)], ['form', new RegExp(`^form:(${SLUG}):${MSG}$`)]];
export function kindOf(id) { return KINDS.find(([, re]) => re.test(id))?.[0] || null; }
export function topicOf(id) { for (const [, re] of KINDS) { const m = re.exec(id); if (m) return m[1] || null; } return null; }

const str = v => (typeof v === 'string' ? v : '');
const blank = s => !s.trim();
// a value in its one shape (so two are equal when their JSON is), or null: nothing written
export function norm(id, v) {
  if (v == null || typeof v !== 'object') return null;
  const k = kindOf(id);
  if (k === 'box') {
    const text = str(v.text), files = (Array.isArray(v.files) ? v.files : []).filter(f => typeof f?.name === 'string' && /^[\w.-]{1,120}$/.test(f.name)).slice(0, 10)
      .map(f => ({ name: f.name, type: str(f.type), size: Number(f.size) || 0, ...(str(f.orig) ? { orig: f.orig } : {}) }));
    if (blank(text) && !files.length) return null;
    const tr = x => (x === 'a' || x === 'b' ? { track: x } : {});
    return { text, ...(typeof v.to?.id === 'string' ? { to: { id: v.to.id, ...tr(v.to.track) } } : {}), ...(typeof v.words === 'string' ? { words: v.words } : {}),
      ...(files.length ? { files } : {}), ...(str(v.quote?.id) && str(v.quote?.text) ? { quote: { id: v.quote.id, text: v.quote.text, ...tr(v.quote.track) } } : {}) };
  }
  // (the instructions emptied are a draft: what is saved is not empty)
  if (k === 'text') return blank(str(v.text)) && id !== 'draft:instructions' ? null : { text: str(v.text) };
  if (k === 'new') { const o = { goal: str(v.goal), why: str(v.why), know: str(v.know) }; return blank(o.goal + o.why + o.know) ? null : o; }
  if (k === 'pick') {
    const o = { ...(Array.isArray(v.c) && v.c.length ? { c: v.c.map(String) } : {}), ...(v.idk ? { idk: true } : {}), ...(v.unsure ? { unsure: true } : {}) };
    return Object.keys(o).length ? o : null;
  }
  if (k === 'form') return typeof v.type === 'string' && v.value != null ? { type: v.type, value: v.value, ...(v.about != null ? { about: v.about } : {}) } : null;
  return null;
}
export const eq = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const squash = s => str(s).replace(/\s+/g, ' ').trim();
const names = v => (v?.files || []).map(f => f.name);
// is everything written in `small` in `big` too? (then `small` can go without anything being lost)
export function contains(big, small) {
  if (small == null) return true;
  if (big == null) return false;
  if ('goal' in small) return ['goal', 'why', 'know'].every(k => squash(big[k]).includes(squash(small[k])));
  if (!('text' in small)) return eq(big, small);
  const have = new Set(names(big));
  return squash(big.text).includes(squash(small.text)) && names(small).every(n => have.has(n));
}
// one text put after another, neither lost
export const joined = (a, b) => (blank(str(a)) ? str(b) : blank(str(b)) || squash(a).includes(squash(b)) ? str(a) : str(a).replace(/\s+$/, '') + '\n\n' + str(b));

// Is this the very text (spaces aside) with the very files? Written for another question, it is another answer.
export function same(a, b) {
  if (!a || !b || (a.to?.id && b.to?.id && a.to.id !== b.to.id)) return false;
  return contains(a, b) && contains(b, a);
}
const partOf = (w, v) => !(w.to?.id && v.to?.id && w.to.id !== v.to.id) && contains(w, v);

// What this browser should do about one draft. No clocks: the server numbers every change it takes
// (rev), and this browser remembers the last one it had in common with it.
//   L  what is here now
//   R  the server's { rev, by, value, was, kept } (was: the last texts that were sent or cleared)
//   M  this browser's record of the draft, one of
//        null                    never shared and not written in since: a draft from before
//        { old, k }              such a draft, offered to the others (k: its number among the kept texts)
//        { rev, value }          the last state both sides had ({ 0, null } from the first key on)
//        + cleared: value        this text was sent from here, and the server's trace of that not seen yet:
//                                the same words now are new ones ("yes" to the next question)
//   me this browser              typing  written in within the last seconds
// One rule above the others: a box that has something in it is emptied or replaced only when its
// text is exactly one that was sent, or exactly the last one both sides had. That the words occur in
// a longer sent text proves nothing (they may have just been typed). Anything else stays in its box, and the other text is offered.
// -> none · push (ours goes up) · meta (nothing to do but remember R) · adopt (theirs comes in) ·
//    wait (theirs would, but not under the learner's hands) · rebase (ours goes up over theirs) ·
//    keep (as rebase, and theirs is put aside where it can be got back) · offer (put aside for the
//    others; nobody's box changes) · flag (sent or cleared elsewhere, and changed here: ask)
export function decide({ id, L, M, R, me, typing = false }) {
  const k = kindOf(id), come = typing ? 'wait' : 'adopt', sent = !same(M?.cleared, L) && (R.was || []).some(w => same(w, L));
  if (L != null && (!M || 'old' in M)) {
    if (eq(L, R.value)) return 'meta';
    if (sent) return come;
    if (R.rev === 0 && (k === 'pick' || k === 'form')) return 'push';
    if (k === 'pick') return come;
    if (!M) return 'offer';
    // (offered: it stays here as it is, until there is a live draft, and only once ours is safe among the kept)
    return R.value == null ? 'none' : (R.kept || []).some(x => contains(x.value, L)) ? come : 'offer';
  }
  const B = M?.value ?? null, dirty = !eq(L, B);
  if (R.rev === (M?.rev ?? 0)) return dirty ? 'push' : 'none';
  if (eq(L, R.value)) return 'meta';
  if (sent) return come;
  // (part of a text that was sent, and never seen to be shared as it is: the page may have died before its save was
  // answered, and the rest been written and sent elsewhere. Not proof enough to clear it, too much to make it a live draft again)
  if (dirty && L != null && !M?.cleared && (R.was || []).some(w => partOf(w, L))) return 'flag';
  if (eq(R.value, B)) return 'meta';
  if (!dirty) return come;
  if (R.by === me) return 'rebase';                      // our own earlier save (or sending), come back: what is here is newer
  if (L == null) return come;                            // (emptied here, changed there: nothing here to lose)
  if (k === 'pick') return 'rebase';                     // (one tap: the one made last here stands)
  if (R.value == null) return 'flag';
  return k !== 'form' && contains(L, R.value) ? 'rebase' : 'keep';
}
