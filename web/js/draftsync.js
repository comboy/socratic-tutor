// The machinery of drafts.js without the page: what is stored here, what the server has, and the steps
// that bring one in line with the other (draftmerge.js decides each). Everything from outside is given
// to it, so test/drafts-sim.mjs can run several browsers against the server's code in one process, with
// a network that loses and reorders, in seconds.
//   store   { get(k, d), set(k, v), del(k), keys() }: the browser's, shared by its tabs
//   ask     (since) => the list · (saves, { leaving }) => results; throws when there is no answer
//   tell    (id, what): 'adopted' the box's text was brought in · 'kept' the rows over it changed · 'emptied' by the learner
import { kindOf, norm, eq, contains, decide } from './draftmerge.js';

const PAUSE = 800, AT_MOST = 4000;    // ms after the last key; and while they go on typing, at least this often
const TYPING = 3000;                  // a box written in this lately is not touched
const TOUCHED = 10 * 60e3;

export function makeSync({ store, list, save, tell, now = Date.now, later = setTimeout, cancel = clearTimeout, hidden = () => false }) {
  const rand = () => Math.random().toString(36).slice(2, 12);
  const me = store.get('sync:client', null) || (store.set('sync:client', rand() + rand()), store.get('sync:client', 'none'));
  const count = () => { const n = store.get('sync:n', 0) + 1; store.set('sync:n', n); return n; };
  const recOf = id => store.get('sync:' + id, null), setRec = (id, M) => store.set('sync:' + id, M);
  let epoch = store.get('sync:epoch', null), seq = 0, live = false;   // live: the server has answered
  const remote = new Map();      // id -> the server's doc, as last seen
  const wrote = new Map();       // id -> when it was last written in on this page
  const held = new Map();        // id -> how many sends are on their way from it
  const goingOut = new Map();    // id -> what is being sent
  const flagged = new Set();     // sent or cleared elsewhere, and changed here
  const refused = new Map();     // id -> the value the server would not take (too long): not asked again
  let quiet = false, composing = false;

  // ---------- a draft here, out of the keys it is kept in
  const mapKey = id => { const m = /^(pick|form):([^:]+):(.+)$/.exec(id); return m ? { key: `${m[1]}s:${m[2]}`, qid: m[3] } : null; };
  const filled = id => !!store.get(id, '')?.trim?.() || store.get('att:' + id, []).length > 0;
  function collect(id) {
    const k = kindOf(id), m = mapKey(id);
    if (m) return norm(id, (store.get(m.key, {}) || {})[m.qid]);
    const v = store.get(id, null);
    if (k === 'text') return v == null ? null : norm(id, { text: v });
    if (k === 'new') return norm(id, v);
    return norm(id, { text: v, to: store.get('draftto:' + id, null), words: store.get('wordsfor:' + id, null), files: store.get('att:' + id, []), quote: store.get('quoted:' + id, null) });
  }
  function quietly(fn) { const q = quiet; quiet = true; try { fn(); } finally { quiet = q; } }
  const put = (id, v) => quietly(() => {
    const k = kindOf(id), m = mapKey(id), set = (key, x) => (x == null ? store.del(key) : store.set(key, x));
    if (m) { const all = store.get(m.key, {}) || {}; if (v == null) delete all[m.qid]; else all[m.qid] = v; set(m.key, Object.keys(all).length ? all : null); }
    else if (k === 'text') store.set(id, id === 'draft:instructions' ? v?.text ?? null : v?.text ?? '');
    else if (k === 'new') store.set(id, v || {});
    else {
      store.set(id, v?.text ?? '');
      if (v || store.get('att:' + id, []).length) store.set('att:' + id, v?.files || []);
      set('draftto:' + id, v?.to); set('wordsfor:' + id, v?.words); set('quoted:' + id, v?.quote);
    }
  });
  // the drafts a changed key belongs to
  function idsOf(key) {
    const id = key.replace(/^(att|wordsfor|draftto|quoted):/, '');
    if (kindOf(id)) return [id];
    const m = /^(pick|form)s:([^:]+)$/.exec(key);
    if (!m) return [];
    const pre = `${m[1]}:${m[2]}:`, out = new Set(Object.keys(store.get(key, {}) || {}).map(q => pre + q).filter(kindOf));
    for (const k of store.keys()) if (k.startsWith('sync:' + pre)) out.add(k.slice(5));
    return [...out];
  }
  function here() { const out = new Set(); for (const k of store.keys()) for (const id of k.startsWith('sync:') ? (kindOf(k.slice(5)) ? [k.slice(5)] : []) : idsOf(k)) out.add(id); return out; }

  // ---------- the record, and what the server said
  // (one the server has forgotten and that is empty here needs no record: they would pile up for ever)
  const share = (id, doc) => { if (!doc.rev && collect(id) == null) { store.del('sync:' + id); remote.delete(id); } else setRec(id, { rev: doc.rev, by: doc.by, value: norm(id, doc.value) }); };
  // what it said last, whatever order its answers come in
  const seen = (id, doc) => { if (doc && !(remote.get(id)?.rev > doc.rev)) remote.set(id, doc); };
  const known = id => remote.get(id) || { rev: 0, by: null, value: null };
  // the kept texts taken into the box here: dropped on the server by the save (or the message) that has them, offered till then to the others
  const taken = id => store.get('taken:' + id, []);
  const untake = (id, ks) => { const left = taken(id).filter(k => !ks.includes(k)); if (left.length) store.set('taken:' + id, left); else store.del('taken:' + id); };
  // another file of the server's than the one we shared our drafts with: nothing is shared any more
  function newEpoch(e) {
    // (another tab of this browser may have seen to the records, and written since)
    if (store.get('sync:epoch', null) !== e) for (const k of store.keys()) {
      if (k.startsWith('taken:')) store.del(k);
      const id = k.startsWith('sync:') ? k.slice(5) : '';
      if (!kindOf(id)) continue;
      if (now() - (wrote.get(id) ?? -Infinity) < TOUCHED && collect(id) != null) setRec(id, { rev: 0, by: null, value: null }); else store.del(k);   // (being written: no old draft)
    }
    remote.clear(); flagged.clear(); refused.clear(); seq = 0;
    epoch = e; store.set('sync:epoch', e);
  }
  const isTyping = id => composing || now() - (wrote.get(id) ?? -Infinity) < TYPING;

  async function post(saves, opts = {}) {
    const j = await save({ client: me, epoch, saves }, opts);
    if (j.epoch !== epoch) { newEpoch(j.epoch); soonPull(); throw new Error('another state'); }
    return j.results;
  }
  let pulling = null, again = false;
  function pull() {
    if (pulling) { again = true; return pulling; }
    return (pulling = (async () => {
      do {
        again = false;
        let j;
        try { j = await list(seq); } catch { live = false; retry(); return; }
        if (!j?.epoch) return;
        if (j.epoch !== epoch) { const part = seq > 0; newEpoch(j.epoch); if (part) { again = true; continue; } }
        seq = Math.max(seq, j.seq); live = true; wait = 0;
        const rows = id => JSON.stringify(remote.get(id)?.kept || []), had = new Map(Object.keys(j.docs).map(id => [id, rows(id)]));
        for (const [id, d] of Object.entries(j.docs)) seen(id, d);
        const ids = new Set(j.ids);
        // (one we shared that is not there any more was cleared, longer ago than the server remembers)
        for (const id of [...remote.keys(), ...here()]) if (!ids.has(id) && !(remote.get(id)?.rev > j.seq)) remote.set(id, { rev: 0, by: null, value: null, asOf: j.seq });
        await Promise.all([...new Set([...Object.keys(j.docs), ...here()])].filter(kindOf).map(check));
        for (const id of had.keys()) if (had.get(id) !== rows(id)) tell(id, 'kept');
      } while (again);
    })().finally(() => { pulling = null; }));
  }
  let pullTimer = null, wait = 0, retryTimer = null;
  function soonPull(ms = 50) { cancel(pullTimer); pullTimer = later(pull, ms); }
  function retry() { cancel(retryTimer); wait = Math.min(60e3, wait ? wait * 2 : 5000); retryTimer = later(() => { if (!hidden()) pull(); }, wait); }

  // one draft brought in line with the server's, one step at a time and one run at a time per draft
  const running = new Map();
  function check(id) {
    if (!live) return Promise.resolve();
    const p = (running.get(id) || Promise.resolve()).then(() => step(id)).catch(() => { retry(); });
    running.set(id, p);
    p.then(() => { if (running.get(id) === p) running.delete(id); });
    return p;
  }
  const deciding = id => ({ id, L: collect(id), M: recOf(id), R: known(id), me, typing: isTyping(id) });
  async function step(id) {
    for (let i = 0; i < 8; i++) {
      if (held.has(id)) return;   // (its text is on its way to the tutor: checked again when it has gone, or not)
      const now4 = deciding(id), { L, M, R } = now4, T = taken(id);
      // (another tab of this browser is ahead of what this one last saw)
      if (M && R.rev < M.rev && !(R.rev === 0 && (R.asOf ?? -1) >= M.rev)) return void soonPull(300);
      if (refused.has(id)) { if (refused.get(id) === JSON.stringify(L)) return; refused.delete(id); }
      const act = decide(now4);
      if (act !== 'flag' && flagged.delete(id)) tell(id, 'kept');
      if (act === 'none') {
        const still = T.filter(k => R.kept?.some(x => x.k === k));
        if (still.length) seen(id, (await post([{ id, drop: still }]))[id]?.doc);   // (the box had its words already, saved)
        if (T.length) { untake(id, T); tell(id, 'kept'); }
        return;
      }
      if (act === 'wait') { later(() => check(id), 1000); return; }
      if (act === 'flag') { if (!flagged.has(id)) { flagged.add(id); tell(id, 'kept'); } return; }
      if (act === 'adopt') { put(id, norm(id, R.value)); share(id, R); tell(id, 'adopted'); continue; }
      if (act === 'meta' || act === 'rebase') { share(id, R); continue; }
      const offer = act === 'offer';
      const r = (await post([offer ? { id, keep: L } : { id, base: R.rev, n: count(), value: L, ...(act === 'keep' ? { keep: R.value } : {}), ...(T.length ? { drop: T } : {}) }]))[id];
      if (!r) return;
      if (r.error) { refused.set(id, JSON.stringify(L)); if (T.length) { untake(id, T); tell(id, 'kept'); } return; }
      seen(id, r.doc);
      if (r.conflict) continue;
      if (offer) {
        const k = r.doc.kept?.find(x => eq(norm(id, x.value), L))?.k, was = recOf(id);
        if (!was || 'old' in was) { if (eq(collect(id), L)) setRec(id, { old: L, k }); } else if (k && contains(collect(id), L)) store.set('taken:' + id, [...new Set([...taken(id), k])]);   // (written in meanwhile: its own save takes the offer's place)
      } else {
        untake(id, T);
        if (!(recOf(id)?.rev > r.doc.rev) && !recOf(id)?.cleared) share(id, r.doc);   // (else a later save's answer came first, or it was sent since)
      }
      if (act !== 'push') tell(id, 'kept');
    }
  }

  // ---------- when
  const timers = new Map(), since = new Map();
  const unschedule = id => { cancel(timers.get(id)); timers.delete(id); since.delete(id); };
  function schedule(id) {
    if (!since.has(id)) since.set(id, now());
    cancel(timers.get(id));
    const ms = collect(id) == null ? 0 : Math.max(0, Math.min(PAUSE, AT_MOST - (now() - since.get(id))));
    timers.set(id, later(() => { unschedule(id); check(id); }, ms));
  }
  // The learner changed a key here. Emptied, a box forgets the question its words were for (that is
  // the only place, and the page draws it again: draftto has one rule). Written in, it is no old
  // draft: the record says it started from what we last saw, or from nothing.
  function written(key) {
    if (quiet) return;
    for (const id of idsOf(key)) {
      const box = kindOf(id) === 'box';
      if (box && !filled(id) && (store.get('draftto:' + id, null) || store.get('wordsfor:' + id, null) != null)) quietly(() => { store.del('draftto:' + id); store.del('wordsfor:' + id); });
      if (box && !filled(id) && (key === id || key === 'att:' + id)) Promise.resolve().then(() => tell(id, 'emptied'));
      const L = collect(id), M = recOf(id), R = remote.get(id), old = M && 'old' in M;
      if (old ? eq(L, M.old) : (mapKey(id) && eq(L, M?.value))) continue;
      if (old && M.k) store.set('taken:' + id, [...taken(id), M.k]);
      if (old || (!M && L != null)) setRec(id, { rev: live && R && R.value == null ? R.rev : 0, by: null, value: null });
      wrote.set(id, now()); schedule(id);
    }
  }
  // the page is being left: everything not up yet goes in requests that outlive it (fits: how many characters of JSON may)
  function flush(fits = Infinity) {
    if (!live) return;
    let saves = [], size = 0;
    const go = (batch, ks) => { if (batch.length) post(batch, { leaving: true }).then(res => {
      for (const [id, r] of Object.entries(res)) { if (r.doc) seen(id, r.doc); if (r.ok) { untake(id, ks[id]); if (!(recOf(id)?.rev > r.doc.rev) && !recOf(id)?.cleared) share(id, r.doc); } check(id); }
    }, () => { retry(); }); };
    const T = {};
    for (const id of new Set([...timers.keys(), ...running.keys(), ...wrote.keys()])) {
      unschedule(id);
      if (held.has(id) || refused.has(id)) continue;
      const x = deciding(id);
      if (decide(x) !== 'push') { check(id); continue; }
      T[id] = taken(id);
      const s = { id, base: x.R.rev, n: count(), value: x.L, ...(T[id].length ? { drop: T[id] } : {}) }, b = JSON.stringify(s).length;
      if (size + b > fits) go([s], T); else { size += b; saves.push(s); }   // (a long one alone: with it, none of them would outlive the page)
    }
    go(saves, T);
  }

  return {
    pull, soonPull, flush, written, collect, check,
    changed(to = Infinity) { if (!hidden() && to > seq) soonPull(); },
    composing(on) { composing = on; }, isTyping,
    // a send from a box -> what goes with the message, so the server clears the draft with it; nothing of it is saved meanwhile
    sending(id) {
      held.set(id, (held.get(id) || 0) + 1);
      const value = collect(id), rev = recOf(id)?.rev ?? 0;
      goingOut.set(id, { value, rev });
      // (the kept texts taken into it, and those not shown because it has their words: they are sent)
      const drop = [...new Set([...taken(id), ...(remote.get(id)?.kept || []).filter(x => contains(value, norm(id, x.value))).map(x => x.k)])];
      return { id, client: me, n: count(), rev, value, ...(drop.length ? { drop } : {}) };
    },
    // (call it when the box has been emptied, ok, or the send has failed). What is written after it is newer than that send, whenever its trace arrives.
    sendingDone(id, ok) {
      if (!held.has(id)) return;
      if (held.get(id) > 1) held.set(id, held.get(id) - 1); else held.delete(id);
      const { value, rev } = goingOut.get(id) || {}; goingOut.delete(id);
      // (unless another tab has saved more of it since: then the record is that save's)
      if (ok && value && (recOf(id)?.rev ?? 0) === rev) { setRec(id, { rev, by: me, value: null, cleared: value }); store.del('taken:' + id); }
      wrote.delete(id); unschedule(id); soonPull(0);
    },
    // the draft's words are this browser's own (or not shared yet), not brought in from another
    isMine(id) { const M = recOf(id); return !M || 'old' in M || M.by === me || !eq(collect(id), M.value); },
    keptOf(id) { const L = collect(id), T = taken(id); return (remote.get(id)?.kept || []).map(x => ({ k: x.k, value: norm(id, x.value) })).filter(x => x.value && !T.includes(x.k) && !contains(L, x.value)); },
    sentElsewhere: id => flagged.has(id),
    take(id, k) { store.set('taken:' + id, [...new Set([...taken(id), k])]); wrote.set(id, now()); schedule(id); tell(id, 'kept'); },
    async drop(id, k) {
      const d = remote.get(id);
      if (d?.kept) { remote.set(id, { ...d, kept: d.kept.filter(x => x.k !== k) }); tell(id, 'kept'); }
      try { seen(id, (await post([{ id, drop: k }]))[id]?.doc); } catch { seq = 0; retry(); }   // (not dropped: shown again after the next look)
      return check(id);
    },
    // into the box, whole, by the learner's act: with its question, files and quoted passage
    putDraft(id, value) { put(id, value); written(id); },
    // "sent elsewhere, and changed here": they clear it, or it goes on as a draft of its own
    settle(id, clear) {
      const R = known(id), L = collect(id);
      flagged.delete(id);
      if (clear) { put(id, norm(id, R.value)); share(id, R); }
      else { setRec(id, { rev: 0, by: me, value: null, cleared: L }); schedule(id); }   // (as words begun after that send; what is there now is put aside)
      tell(id, 'adopted');
    },
  };
}
