// Finding a part of the body by what someone would type, and the part a glossary term or a wiki page
// is about (the learner, #305: "a search box to quickly be able to find and show something, e.g. I've
// been just pondering where diaphragm exactly is … wiki pages of specific things could … link to
// relevant part on that model"). No DOM: used by the Body tab (body.js), the links (index.js), tests.
//
// Everything is worked out from what already decides which organs are covered: the catalogue's names,
// the topic's glossary (terms, aliases, native names) and its anatomy.json `terms`, so a new term is
// found, and links to the body, with nothing kept by hand.
import { ORGANS, SYSTEMS, GROUPS, coverage, organById, namesOf } from './anatomy.js';

// what else a system is called (in a search, and in a wiki page's title: "The immune system: …")
const SYSTEM_NAMES = {
  heart: ['circulation', 'circulatory system', 'cardiovascular system', 'blood vessel', 'blood vessels', 'układ krążenia', 'krążenie', 'naczynia krwionośne'],
  lungs: ['respiratory system', 'airway', 'airways', 'układ oddechowy', 'drogi oddechowe'],
  gut: ['gut', 'digestive system', 'digestion', 'bowel', 'bowels', 'układ pokarmowy', 'jelita'],
  kidneys: ['urinary system', 'urinary tract', 'układ moczowy'],
  nerves: ['nerves', 'nervous system', 'układ nerwowy', 'nerwy'],
  glands: ['hormones', 'hormone glands', 'endocrine system', 'endocrine glands', 'układ hormonalny', 'układ dokrewny', 'hormony'],
  reproductive: ['reproductive system', 'reproductive organs', 'układ rozrodczy'],
  immune: ['immune system', 'układ odpornościowy'],
  skeleton: ['skeleton', 'bone', 'bones', 'szkielet', 'kość', 'kości'],
};
// Parts people look for that the model has not (or not on their own), with the nearest that it has:
// the bones of a joint, the organ next to it or that holds it. Said as such, never shown as if it were it.
const NEAR = [
  [['muscle', 'muscles', 'mięsień', 'mięśnie'], []],
  [['biceps', 'triceps', 'elbow', 'forearm', 'upper arm', 'łokieć', 'przedramię'], ['arm-bones']],
  [['wrist', 'finger', 'fingers', 'thumb', 'palm', 'nadgarstek', 'palec', 'dłoń'], ['hand-bones']],
  [['shoulder', 'deltoid', 'rotator cuff', 'bark'], ['shoulder-girdle']],
  [['knee', 'thigh', 'calf', 'shin', 'quadriceps', 'hamstring', 'meniscus', 'kolano', 'udo', 'łydka'], ['leg-bones']],
  [['ankle', 'heel', 'toe', 'toes', 'achilles tendon', 'kostka', 'pięta'], ['foot-bones']],
  [['hip', 'buttock', 'gluteus', 'pelvic floor', 'groin', 'biodro', 'pośladek', 'pachwina'], ['pelvis']],
  [['intercostal muscles', 'intercostal', 'pectoral', 'mięśnie międzyżebrowe'], ['rib-cage']],
  [['jaw', 'mandible', 'tooth', 'teeth', 'sinus', 'sinuses', 'nose', 'mouth', 'żuchwa', 'szczęka', 'ząb', 'zęby', 'zatoki', 'nos', 'usta'], ['skull']],
  [['ear', 'ears', 'inner ear', 'cochlea', 'eardrum', 'ucho', 'ślimak'], ['skull', 'cranial-nerves']],
  [['eye', 'eyes', 'retina', 'cornea', 'oko', 'oczy', 'siatkówka'], ['optic-nerves']],
  [['tongue', 'throat', 'pharynx', 'język', 'gardło'], ['larynx', 'tonsils']],
  [['salivary gland', 'salivary glands', 'parotid gland', 'ślinianka', 'ślinianki'], ['skull', 'tonsils']],
  [['bone marrow', 'szpik', 'szpik kostny'], ['pelvis', 'rib-cage', 'spine']],
  [['disc', 'intervertebral disc', 'spinal canal', 'dysk'], ['spine']],
  [['peritoneum', 'mesentery', 'omentum', 'otrzewna', 'krezka'], ['small-intestine', 'large-intestine']],
  [['pericardium', 'osierdzie'], ['left-atrium', 'right-atrium', 'ventricles']],
  [['meninges', 'opony mózgowe'], ['cerebrum', 'cerebellum']],
  [['cerebral ventricles', 'cerebrospinal fluid'], ['thalamus', 'cerebrum']],
  [['anus', 'anal canal', 'odbyt'], ['large-intestine']],
  [['penis', 'scrotum', 'epididymis', 'seminal vesicle', 'seminal vesicles', 'prącie', 'moszna'], ['testes', 'prostate']],
  [['placenta', 'łożysko'], ['uterus']],
];

export const fold = s => String(s || '').normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/ł/g, 'l').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const formsOf = e => [e.term, ...(e.aliases || []), ...String(e.native || '').split(/[(),;/]+/)].map(s => String(s).trim()).filter(s => s.length > 1);
const byOrder = ids => ORGANS.map(o => o.id).filter(id => ids.includes(id));

// each glossary term's organs: Map entry -> { ids, inside } (inside: a thing in the organ, or that it
// makes, "nephron", "insulin", rather than the organ itself)
let last = null;
export function termOrgans(glossary, links) {
  if (last && last.glossary === glossary && last.links === links) return last.map;
  const cov = coverage(glossary, null, links), map = new Map();
  for (const inside of [false, true]) for (const o of ORGANS) for (const e of cov[o.id][inside ? 'related' : 'terms']) {
    const at = map.get(e);
    if (!at) map.set(e, { ids: [o.id], inside });
    else if (at.inside === inside) at.ids.push(o.id);
  }
  last = { glossary, links, map };
  return map;
}
// ids -> the ref of the view that shows where they are (anatomy.js resolveView)
export const refOf = ids => ids.join(',');
const nameOf = (ids, tr) => namesOf(ids).map(n => tr(n)).join(', ');

// everything that can be found: [{ ids, ref, name, system?, forms: [{ text, f, inside }] }]; tr: the interface's language
export function places(glossary, links, tr = s => s) {
  const at = new Map();
  // (organs that share a word and are no group are called by their own names: the word found is said beside them)
  const place = ids => { const k = refOf(ids); if (!at.has(k)) at.set(k, { ids, ref: k, name: nameOf(ids, tr), forms: [] }); return at.get(k); };
  const add = (p, text, inside = false) => { const f = fold(text); if (f && !p.forms.some(x => x.f === f)) p.forms.push({ text: String(text), f, inside }); };
  for (const g of GROUPS) { const p = place(g.ids); add(p, tr(g.name)); add(p, g.name); }
  for (const o of ORGANS) { const p = place([o.id]); add(p, tr(o.name)); add(p, o.name); }
  for (const s of SYSTEMS) {
    if (!SYSTEM_NAMES[s.id]) continue;
    const p = { ids: ORGANS.filter(o => (o.systems || [o.system]).includes(s.id)).map(o => o.id), ref: s.id, name: tr(s.name), system: true, forms: [] };
    for (const n of [tr(s.name), s.name, ...SYSTEM_NAMES[s.id]]) add(p, n);
    at.set('system ' + s.id, p);
  }
  // a name several organs have means all of them
  const shared = keys => {
    const m = new Map();
    for (const o of ORGANS) for (const k of keys) for (const n of o[k] || []) m.set(n, [...new Set([...(m.get(n) || []), o.id])]);
    return m;
  };
  for (const [n, ids] of shared(['names', 'pl'])) add(place(ids), n);
  for (const [n, ids] of shared(['also'])) add(place(ids), n, true);
  for (const [e, { ids, inside }] of termOrgans(glossary, links)) { const p = place(byOrder(ids)); for (const f of formsOf(e)) add(p, f, inside); }
  return [...at.values()];
}

// edits between two words, swaps of neighbours one ("diafragm" and "diaphragm": 2)
function edits(a, b) {
  let p2 = null, p = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(p[j] + 1, row[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (p2 && i > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], p2[j - 2] + 1);
    }
    p2 = p; p = row;
  }
  return p[b.length];
}
// how well a name answers what was typed (both folded): 0 the name, 1 its start, 2 the start of a word
// in it, 3 its words in any order, 4 inside a word; 9 not
function rank(f, q) {
  if (f === q) return 0;
  if (f.startsWith(q)) return 1;
  if ((' ' + f).includes(' ' + q)) return 2;
  const words = f.split(' ');
  if (q.includes(' ') && q.split(' ').every(w => words.some(x => x.startsWith(w)))) return 3;
  return q.length >= 3 && f.includes(q) ? 4 : 9;
}

// What a search finds: { hits: [{ place, via }], miss: { word, how } | null, near: [{ place, via }] }.
//   via: the name that matched, when it is not the place's own ("nephron" for the kidneys)
//   miss: what was typed is known and not in the model; near: the nearest that is (how: 'near'), or
//   the organs its glossary definition names (how: 'text')
export function search(all, query, glossary = [], max = 8) {
  const q = fold(query), none = { hits: [], miss: null, near: [] };
  if (!q) return none;
  const hit = (p, form) => ({ place: p, via: form && !fold(p.name).startsWith(form.f) ? form.text : null, inside: !!form?.inside });
  let found = [];
  for (const p of all) {
    let best = null, at = 99;
    for (const x of p.forms) { const r = rank(x.f, q); if (r === 9) continue; const s = r + (x.inside ? 0.5 : 0) + (p.system ? 0.2 : 0); if (s < at) { at = s; best = x; } }
    if (best) found.push({ at, len: best.f.length, ...hit(p, best) });
  }
  const sort = l => l.sort((a, b) => a.at - b.at || a.len - b.len);
  // known, and not in the model: said, unless something here goes by that very name or starts with it
  const placeOf = ids => all.find(p => p.ref === refOf(ids));
  let miss = null, near = [];
  if (!found.some(x => x.at < 2)) {
    const says = f => f === q || (q.length >= 4 && f.startsWith(q));
    const row = NEAR.find(([words]) => words.some(w => fold(w) === q)) || NEAR.find(([words]) => words.some(w => says(fold(w))));
    const term = row ? null : [f => f === q, says].map(is => (glossary || []).find(e => formsOf(e).some(f => is(fold(f))))).find(Boolean);
    if (row) {
      const whole = placeOf(row[1]);
      miss = { word: row[0].find(w => fold(w) === q) || row[0].find(w => says(fold(w))), how: 'near' };
      near = (whole ? [whole] : row[1].map(id => placeOf([id]))).filter(Boolean).map(p => hit(p, null));
    } else if (term && !found.some(x => x.at < 4)) {
      miss = { word: term.term, how: 'text' };
      near = named(all, term.short).slice(0, 3).map(p => hit(p, null));
    }
  }
  if (miss) found = found.filter(x => x.at < 4);   // ("ear" is not in "heart")
  // nothing: a slip of the fingers, or a spelling
  else if (!found.length && q.length >= 4) {
    const lim = q.length >= 8 ? 2 : 1;
    for (const p of all) {
      let best = null, at = 99;
      for (const x of p.forms) for (const w of [x.f, ...x.f.split(' ')]) {
        // (still typing: against as much of the name as is typed)
        for (const y of [w, w.slice(0, q.length)]) { if (Math.abs(y.length - q.length) > lim || y.length < 4) continue; const d = edits(q, y) + (x.inside ? 0.5 : 0) + (y === w ? 0 : 0.2); if (d <= lim + 0.7 && d < at) { at = d; best = x; } }
      }
      if (best) found.push({ at, len: best.f.length, ...hit(p, best) });
    }
  }
  return { hits: sort(found).slice(0, max).map(({ at, len, ...x }) => x), miss, near };
}

// Several at once, with commas ("kidneys, aorta, diaphragm", #324): what is before the last comma is taken
// at its best match, the last one is searched as usual. together: those places; lost: the words for which
// the model has nothing. (A name that has a comma of its own is that name.)
export function searchAll(all, query, glossary = [], max = 8) {
  const parts = String(query).split(/[,;]/), last = parts.pop(), whole = fold(query);
  if (!parts.length || all.some(p => p.forms.some(x => x.f === whole && /[,;]/.test(x.text)))) return { together: [], lost: [], last: query, ...search(all, query, glossary, max) };
  const together = [], lost = [];
  for (const w of parts.map(s => s.trim()).filter(s => fold(s))) {
    const r = search(all, w, glossary, 1), p = r.miss ? null : r.hits[0]?.place;
    if (!p) lost.push(w); else if (!together.includes(p)) together.push(p);
  }
  return { together, lost, last, ...search(all, last, glossary, max) };
}

// the places a text names, as whole words, in the order it names them, the longest name first
// ("small intestine", not "intestine")
function named(all, text, { inside = false } = {}) {
  let s = ' ' + fold(text) + ' ';
  const forms = all.flatMap(p => p.forms.filter(x => (inside || !x.inside) && x.f.length > 2).map(x => ({ p, f: x.f }))).sort((a, b) => b.f.length - a.f.length || (b.p.system ? 1 : 0) - (a.p.system ? 1 : 0));
  const out = [];
  for (const { p, f } of forms) {
    const i = s.indexOf(' ' + f + ' ');
    if (i < 0) continue;
    if (!out.some(o => o.p === p)) out.push({ p, i });
    s = s.replaceAll(' ' + f + ' ', ' ' + '#'.repeat(f.length) + ' ');
  }
  return out.sort((a, b) => a.i - b.i).map(o => o.p);
}

// where on the body a glossary term is: { ref, ids, inside, name } or null
export function placeOfTerm(entry, glossary, links, tr = s => s) {
  const at = termOrgans(glossary, links).get(entry);
  if (!at) return null;
  const ids = byOrder(at.ids);
  return { ref: refOf(ids), ids, inside: at.inside, name: nameOf(ids, tr) };
}
// … and a wiki page, by what its title names ("The kidneys: filter everything …"): systems and organs. Of
// two where one holds the other, the one named first ("Stomach and digestion": the stomach; "The gut
// and the liver": the gut), but a group for its parts ("The heart: atria and ventricles", in either order)
export function placeOfTitle(title, all) {
  const within = (a, b) => a.ids.every(id => b.ids.includes(id));
  let parts = [];
  for (const p of named(all, title)) {
    if (parts.some(q => within(p, q) || (p.system && within(q, p)))) continue;
    parts = [...parts.filter(q => !within(q, p)), p];
  }
  return parts.length ? { ref: parts.map(p => p.ref).join(','), ids: parts.flatMap(p => p.ids), name: parts.map(p => p.name).join(', ') } : null;
}
