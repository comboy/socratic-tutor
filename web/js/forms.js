// Answer forms: a question that asks for its answer in another form than words or options
// (feedback #292: "sometimes something other than the textbox or multiple choice will be more
// suitable (say point to some specific part of the body/tissue …)"). Chosen by the tutor per
// question, with one line in its :::question block, after what the form works on:
//
//     :::question
//     Click the nucleus.
//
//     ![A cell](media:cell.png)
//
//     [answer: point]
//     :::
//
// The answer box stays: words alone answer the question as ever, and words written with the form go
// with it. This file is the half shared by the browser, `post` and the server (no DOM, no imports);
// the half that draws a form is registered in the browser (answer.js). A form's result travels as
// text, an ordinary answer any reader can read, with { form: { type, value } } beside it so the
// conversation can draw it again as the learner gave it.
//
// A form here is { what, problems?(md, key), key?(value) -> { key } | { error }, clean?(value) -> value | null,
// read?(value, key) -> words for the tutor, keyText?(key) }, all optional but `what`; a component adds
// its own with `answerForms` in component.js (app/components.js). Without `clean` any small JSON is kept.
//
// The key (`post --key '<json>'` or `--key @file`: for `point`, the named regions) is stored on the
// message as `formKey`, and what the server read from the answer with it as `formRead` on the answer:
// neither ever leaves for a browser (app/payloads.js forBrowser), like the rubric.

export const FORM_LINE = /^ {0,3}\[answer:\s*([a-z][a-z0-9-]*)(?:[ \t]+([^\]\n]*?))?\s*\][ \t]*$/;
export const VALUE_MAX = 20000;   // characters of JSON: a molecule or a small circuit fits, a picture does not

const noFences = md => String(md || '').replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm, '');
const block = md => (String(md || '').match(/^:::question[^\n]*\n([\s\S]*?)^:::\s*$/m) || [])[1] ?? null;
const lines = src => noFences(src).split('\n').map(l => FORM_LINE.exec(l)).filter(Boolean);

// a message's answer form: { type, arg } or null
export function formOf(md) {
  const b = block(md), m = b != null && lines(b)[0];
  return m ? { type: m[1], arg: m[2] || '' } : null;
}
// the question without its form line (where its words are shown on their own)
export const withoutForm = src => String(src || '').split('\n').filter(l => !FORM_LINE.test(l)).join('\n');

// What the learner points at: the last picture or drawing above the form line, in the question, else
// in the message before it -> its markdown, or null. The browser puts the layer on the same one
// (answer-point.js hostFor); one below the line is neither, so `post` refuses it.
// (code is matched too, and left out: a picture written in an example is not one)
const PICTURE = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$|`[^`\n]+`|!\[[^\]\n]*\]\((?:media|visual|https?):[^)\s]*(?:[ \t]+"[^"\n]*")?\)/gm;
const last = src => (String(src || '').match(PICTURE) || []).filter(m => m[0] === '!' || /^ {0,3}(?:`{3,}|~{3,})[ \t]*viz[ \t]/.test(m)).at(-1) || null;
export function pointTarget(md) {
  const b = block(md);
  if (b == null) return null;
  const L = b.split('\n'), at = L.findIndex(l => FORM_LINE.test(l));
  return last(L.slice(0, at < 0 ? L.length : at).join('\n')) || last(String(md).slice(0, String(md).search(/^:::question/m)));
}
// the picture itself, whatever its caption or the size it is shown at: a mark stays right while this is the same
export const pictureOf = target => {
  const m = /^!\[[^\]\n]*\]\(([^)\s]*)/.exec(target || '');
  if (!m) return target || null;
  const [file, q = ''] = m[1].split(/\?(.*)/s), rest = q.split('&').filter(kv => kv && !/^w=/.test(kv)).join('&');
  return file + (rest ? '?' + rest : '');
};

const num = v => typeof v === 'number' && Number.isFinite(v);
const unit = v => num(v) && v >= 0 && v <= 1;

// ---- regions: { name, x, y, w, h } (a box from its top left) or { name, points: [[x, y], …] },
// in fractions (0–1) of the picture as shown, from its top left
function regionProblem(r, i) {
  const who = `region ${i + 1}${r?.name ? ` ("${r.name}")` : ''}`;
  if (!r || typeof r !== 'object' || typeof r.name !== 'string' || !r.name.trim()) return `${who} has no name`;
  if (Array.isArray(r.points)) return r.points.length >= 3 && r.points.every(p => Array.isArray(p) && p.length === 2 && p.every(unit)) ? null : `${who}: points needs three or more [x, y], each 0–1`;
  if (![r.x, r.y, r.w, r.h].every(num)) return `${who} needs x, y, w, h or points`;
  if (![r.x, r.y, r.w, r.h].every(unit) || !r.w || !r.h || r.x + r.w > 1.001 || r.y + r.h > 1.001) return `${who} is not inside the picture: x, y, w, h are fractions of it (0–1, from the top left), so divide pixels by its width and height`;
  return null;
}
const corners = r => r.points || [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]];
function inside(P, [x, y]) {
  let on = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [xi, yi] = P[i], [xj, yj] = P[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) on = !on;
  }
  return on;
}
const area = P => Math.abs(P.reduce((a, [x, y], i) => { const [X, Y] = P[(i + 1) % P.length]; return a + x * Y - X * y; }, 0) / 2);
// how far a place is from a region's edge, in picture widths (ratio: height over width)
function away(P, [x, y], ratio) {
  let d = Infinity;
  P.forEach(([x1, y1], i) => {
    const [x2, y2] = P[(i + 1) % P.length], dx = x2 - x1, dy = (y2 - y1) * ratio, px = x - x1, py = (y - y1) * ratio;
    const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
    d = Math.min(d, Math.hypot(px - t * dx, py - t * dy));
  });
  return d;
}

export const FORMS = {
  math: {
    what: 'an equation, typed plainly or in LaTeX and drawn as they type; it arrives as LaTeX',
    clean: v => (typeof v === 'string' && v.trim() ? v.slice(0, 4000) : null),
  },
  point: {
    what: 'a place on the picture or drawing above it',
    problems(md) {
      if (!pointTarget(md)) return ['[answer: point] needs a picture or drawing to point at, above it in the question or in the message: ![…](media:…), ![…](visual:…) or a viz block'];
      return [];
    },
    key(v) {
      const regions = Array.isArray(v) ? v : v?.regions;
      if (!Array.isArray(regions) || !regions.length) return { error: 'the key of [answer: point] is a list of regions: [{ "name": "nucleus", "x": 0.4, "y": 0.3, "w": 0.2, "h": 0.2 }, …], or "points": [[x, y], …] for a shape' };
      const bad = regions.map(regionProblem).filter(Boolean);
      const names = regions.map(r => String(r?.name).trim().toLowerCase()), twice = names.find((n, i) => names.indexOf(n) !== i);
      if (twice) bad.push(`two regions are named "${twice}"`);
      return bad.length ? { error: bad.join('; ') } : { key: { regions: regions.map(r => ({ name: r.name.trim(), ...(r.points ? { points: r.points } : { x: r.x, y: r.y, w: r.w, h: r.h }) })) } };
    },
    clean(v) {
      if (!Array.isArray(v?.at) || v.at.length !== 2 || !v.at.every(unit)) return null;
      const r = n => Math.round(n * 1e4) / 1e4;
      return { at: v.at.map(r), ...(num(v.ratio) && v.ratio > 0 && v.ratio < 100 ? { ratio: r(v.ratio) } : {}), ...(typeof v.part === 'string' && v.part ? { part: v.part.slice(0, 80) } : {}) };
    },
    read(v, key) {
      const out = [`x ${v.at[0].toFixed(2)}, y ${v.at[1].toFixed(2)} (fractions from the top left)`];
      if (key?.regions?.length) {
        const R = key.regions.map(r => ({ name: r.name, P: corners(r) }));
        const hit = R.filter(r => inside(r.P, v.at)).sort((a, b) => area(a.P) - area(b.P));
        const near = R.map(r => ({ name: r.name, d: away(r.P, v.at, v.ratio || 1) })).sort((a, b) => a.d - b.d)[0];
        out.push(hit.length ? `in "${hit[0].name}"${hit.length > 1 ? ` (which is within ${hit.slice(1).map(r => `"${r.name}"`).join(', ')})` : ''}`
          : `in none of your regions; the nearest is "${near.name}", ${Math.max(1, Math.round(near.d * 100))}% of the picture's width away`);
      }
      if (v.part) out.push(`on the part of the drawing keyed "${v.part}"`);
      return out.join('; ');
    },
    keyText: key => `regions: ${key.regions.map(r => `"${r.name}" (${r.points ? `a shape: ${r.points.map(p => p.join(' ')).join(', ')}` : `x ${r.x}, y ${r.y}, w ${r.w}, h ${r.h}`})`).join('; ')}`,
  },
};

// What is wrong with a message's answer form and its key, for `post` (empty: nothing). forms: the
// forms there are (this file's and the components'). hasChoice: its question has options too.
export function formProblems(md, key, forms = FORMS, hasChoice = false) {
  const b = block(md), inQ = b == null ? [] : lines(b), all = lines(md);
  // a line meant as one that isn't would be read by the learner as text
  const near = !all.length && b != null && noFences(b).replace(/`[^`\n]+`/g, '').match(/[^\n]*\[\s*answer\s*:[^\n]*/i);
  if (near) return [`"${near[0].trim().slice(0, 80)}" is not read as an answer form, so the learner would see it as text: it is a line of its own, in small letters, like [answer: point]`];
  if (!all.length) return key ? ['--key was given as JSON, the key of an answer form, and this :::question has no [answer: …] line'] : [];
  if (all.length > inQ.length && b != null && /^:::[ \t]*[a-z]/m.test(b)) return ['the question ends at the first ::: line, and that one closes a block inside it, so the [answer: …] line is outside: put the inner block before the question'];
  if (all.length > inQ.length) return ['the [answer: …] line belongs inside the :::question block, after what it is about'];
  const out = [], { type } = formOf(md), F = Object.hasOwn(forms, type) ? forms[type] : null;
  if (inQ.length > 1) out.push('one [answer: …] line per question');
  if (!F) return [...out, `there is no answer form "${type}" (there are: ${Object.keys(forms).join(', ')})`];
  if (hasChoice) out.push(`its question has options and [answer: ${type}]: ask for one or the other`);
  if (key && !F.key) out.push(`[answer: ${type}] takes no --key: say what a good answer needs with --expect`);
  if (F.problems) out.push(...F.problems(md, key));
  return out;
}

// A form's value as a browser sent it with an answer to this question -> { form, read } or null
// (then the answer is kept as its text alone). read: for the tutor only.
export function formAnswer(q, sent, forms = FORMS) {
  const f = q && formOf(q.text), F = f && Object.hasOwn(forms, f.type) ? forms[f.type] : null;
  if (!F || !sent || sent.type !== f.type || sent.value == null) return null;
  if (JSON.stringify(sent.value).length > VALUE_MAX) return null;
  const value = F.clean ? F.clean(sent.value) : sent.value;
  if (value == null) return null;
  return { form: { type: f.type, value }, read: F.read ? F.read(value, q.formKey || null) : null };
}
