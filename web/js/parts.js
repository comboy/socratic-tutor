// The parts of a question: (a) … (b) … (c) …
// A question that really needs two parts numbers them (docs/method.md), and the learner answers
// with "a) … b) …". One parse of the markers serves both sides: the renderer turns each marker in a
// question into a small lettered chip and wraps what belongs to it, and the answer box says which
// part the caret is in, so that part of the question lights up while its answer is being written
// (the learner asked for both, 2026-11-27).
//
// A marker is "(a)" or "a)" (letters a–h) at the start of the text or after a space, followed by a
// space or the end. In a question the markers count only as a run a, b, c… of at least two, so a
// lone "(a)" in a sentence, or "as in (a)" after the parts, stays plain text.

const MARK = /(^|[\s ])(\(?)([a-h])\)(?=[\s .,:;]|$)/g;

// every marker in a string: [{ letter, index (of the marker itself), end, lineStart }]
export function findMarkers(str) {
  const out = [];
  for (const m of String(str || '').matchAll(MARK)) {
    const index = m.index + m[1].length;
    out.push({ letter: m[3], index, end: index + m[2].length + 2, lineStart: m.index === 0 || m[1] === '\n' });
  }
  return out;
}

// From candidates in reading order, the ones that are the parts: the first "a", the first "b"
// after it, and so on. Fewer than two: no parts.
export function inSequence(cands) {
  // a marker that opens a line or a block is the part itself; one inside a sentence may be a
  // mention ("answer (a) and (b):"), so for each letter a line start wins when there is one
  const out = [];
  for (let from = 0; ; ) {
    const letter = String.fromCharCode(97 + out.length);
    const rest = cands.slice(from).filter(c => c.letter === letter);
    const c = rest.find(c => c.lineStart) || rest[0];
    if (!c) break;
    out.push(c); from = cands.indexOf(c) + 1;
  }
  return out.length > 1 ? out : [];
}

// The answer box: the letters the text mentions, and the one the caret is in (the last marker
// before it). `letters`: the parts the question has; markers for others are ignored.
export function answerParts(text, caret, letters) {
  const ms = findMarkers(text).filter(m => letters.includes(m.letter));
  const before = ms.filter(m => m.index < caret);
  return { active: before.length ? before[before.length - 1].letter : null, mentioned: [...new Set(ms.map(m => m.letter))] };
}

// ---------------------------------------------------------------- DOM
const SKIP = 'code, pre, .katex, .viz, svg, button, a, .qp-mark, textarea, input';
const BLOCKS = new Set(['P', 'LI', 'DIV', 'UL', 'OL', 'BLOCKQUOTE', 'TABLE', 'TD', 'TH', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);

// Mark the parts in a rendered question (root: the question's body). Each marker becomes
// <span class="qp-mark" data-part="a">a</span>, and what belongs to the part carries data-part too:
// the rest of the marker's own block is wrapped in <span class="qp">, and whole blocks between this
// part's block and the next part's get class "qp-block". Returns the letters found.
export function markParts(root) {
  if (!root || root.querySelector('.qp-mark')) return partsIn(root);
  const cands = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.parentElement.closest(SKIP)) continue;
    // a text node that opens its block opens a line
    const opensBlock = () => { for (let x = n; x !== root; x = x.parentNode) { if (x.previousSibling) return x.previousSibling.nodeName === 'BR'; if (BLOCKS.has(x.parentNode.nodeName)) return true; } return true; };
    const first = opensBlock();
    for (const m of findMarkers(n.data)) cands.push({ ...m, node: n, lineStart: m.index === 0 ? first : m.lineStart });
  }
  const parts = inSequence(cands);
  if (!parts.length) return [];
  // back to front within a text node, so the offsets found above stay valid
  const chips = new Array(parts.length);
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    const tail = p.node.splitText(p.index);
    tail.data = tail.data.slice(p.end - p.index);
    const chip = document.createElement('span');
    chip.className = 'qp-mark'; chip.dataset.part = p.letter; chip.textContent = p.letter;
    tail.before(chip);
    chips[i] = chip;
  }
  chips.forEach((chip, i) => {
    const next = chips[i + 1] || null, letter = chip.dataset.part;
    // "**(a)** Where…": the bold is the marker
    let start = chip;
    while (start.parentNode !== root && !BLOCKS.has(start.parentNode.nodeName) && start.parentNode.textContent.trim() === letter) start = start.parentNode;
    const wrap = document.createElement('span');
    wrap.className = 'qp'; wrap.dataset.part = letter;
    start.before(wrap);
    for (let n = start; n && !(next && (n === next || n.contains(next))); ) { const nx = n.nextSibling; wrap.append(n); n = nx; }
    // whole blocks up to the next part's block belong to this one (a drawing or a second
    // paragraph); after the last part nothing more is claimed: a closing line isn't part of it
    if (!next) return;
    for (let up = wrap; up !== root && !up.contains(next); up = up.parentNode)
      for (let s = up.nextSibling; s && !s.contains(next); s = s.nextSibling)
        if (s.nodeType === 1) { s.classList.add('qp-block'); s.dataset.part = letter; }
  });
  root.classList.add('has-parts');
  return parts.map(p => p.letter);
}
export const partsIn = root => (root ? [...root.querySelectorAll('.qp-mark')].map(c => c.dataset.part) : []);

// Light up the part being answered and tick the ones the answer mentions, in every root given
// (the question above the box, and its message in the conversation).
export function showParts(roots, { active = null, mentioned = [] } = {}) {
  for (const root of roots) {
    if (!root) continue;
    for (const r of [root, ...root.querySelectorAll('.qp-answering')]) r.classList.toggle('qp-answering', r === root && !!active && root.classList.contains('has-parts'));
    for (const el of root.querySelectorAll('[data-part]')) {
      el.classList.toggle('on', el.dataset.part === active);
      if (el.classList.contains('qp-mark')) el.classList.toggle('done', mentioned.includes(el.dataset.part));
    }
  }
}
