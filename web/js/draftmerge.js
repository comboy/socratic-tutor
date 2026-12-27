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

// Are these words the ones that were sent (was: the draft as it stood in the box they went from)?
// Written for another question, they are another answer. fresh: written here with nothing shared
// before: then only the very same text is, not a word that happens to be in it.
export function wentWith(was, v, fresh = false) {
  if (!was || !v || (was.to?.id && v.to?.id && was.to.id !== v.to.id)) return false;
  return contains(was, v) && (!fresh || contains(v, was));
}

// What this browser should do about one draft. No clocks: the server numbers every change it takes
// (rev), and this browser remembers the last one it had in common with it.
//   L  what is here now            M  { rev, value }: the last state shared with the server. null:
//                                     never shared and not written in since: a draft from before (drafts.js makes one at the first key)
//   R  the server's { rev, by, value, was } (was: the draft that was cleared, when value is null)
//   me this browser                typing  written in within the last seconds
//   touched  written in since the page was last looked at
// -> none · push (ours goes up) · meta (nothing to do but remember R) · adopt (theirs comes in) ·
//    wait (theirs would, but not under the learner's hands) · rebase (remember R, ours stays and goes
//    up over it) · keep (ours stays, theirs is put aside where it can be got back) · aside (the box
//    goes the server's way, empty; ours is put aside) · offer (an old draft: only offered to the other
//    machines, never put in their boxes) · flag (sent elsewhere, and being changed here: ask)
export function decide({ id, L, M, R, me, typing = false, touched = false }) {
  const B = M?.value ?? null, dirty = !eq(L, B), k = kindOf(id), come = typing ? 'wait' : 'adopt', own = R.by === me;
  if (!M && L != null) {
    if (eq(L, R.value)) return 'meta';
    if (k === 'pick' || k === 'form') return R.rev === 0 ? 'push' : k === 'pick' ? 'adopt' : 'offer';
    return contains(R.value, L) || (R.value == null && wentWith(R.was, L)) ? 'adopt' : 'offer';
  }
  if (R.rev === (M?.rev ?? 0)) return dirty ? 'push' : 'none';
  if (eq(L, R.value)) return 'meta';
  if (R.value == null && wentWith(R.was, L, B == null)) return come;   // (what was sent)
  if (eq(R.value, B)) return 'meta';
  if (!dirty) return come;
  if (own) return 'rebase';                              // our own earlier save (or clearing), come back: what is here is newer
  if (L == null) return come;                            // (emptied here, changed there: nothing here to lose)
  if (R.value == null) return k === 'pick' || k === 'form' ? (touched ? 'rebase' : come) : touched || typing ? 'flag' : 'aside';
  if (k === 'pick') return 'rebase';                     // (one tap: the one made last here stands)
  if (k !== 'form') { if (contains(R.value, L)) return come; if (contains(L, R.value)) return 'rebase'; }
  return 'keep';
}
