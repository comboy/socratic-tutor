// [answer: math]: an equation written in the question and drawn as it is typed. Typed plainly, for
// someone who has never seen LaTeX: x^2/3, sqrt(x+1), alpha >= 2 pi r (AsciiMath, vendor/asciimath2tex,
// loaded when the first such question is drawn), with buttons for what is hard to type. A line
// with a backslash in it is LaTeX, as it is. One line per equation, so the steps of a working fit.
// It reaches the tutor as LaTeX between $$, which the conversation draws like any formula.
// Why not a structured editor (MathLive): docs/subject-tools.md.
/* global katex */
import { h, isSendKey } from './util.js';
import { t, SEND_KEY, LOCALE } from './i18n.js';
import { renderMath, esc } from './md.js';
import { registerAnswerForm } from './answer.js';

let parser = null, loading = null;
const load = () => (loading ||= import('../vendor/asciimath2tex/asciimath2tex.js').then(m => { parser = new m.default(); }).catch(e => { loading = null; console.error('asciimath2tex:', e); }));

// What people write that AsciiMath reads another way: signs a phone's or a Polish keyboard types,
// Δv/Δt (it takes one letter each side of the stroke), n!/k!
const SIGNS = { '√': 'sqrt ', '×': ' xx ', '÷': '-:', '·': '*', '−': '-', '–': '-', '≤': '<=', '≥': '>=', '≠': '!=', '±': '+-', '→': '->', '⇒': '=>', '∞': 'oo', '∫': 'int ', '∑': 'sum ', '²': '^2', '³': '^3', '°': '^circ', '≈': '~~',
  α: 'alpha ', β: 'beta ', γ: 'gamma ', δ: 'delta ', ε: 'epsilon ', θ: 'theta ', λ: 'lambda ', μ: 'mu ', π: 'pi ', ρ: 'rho ', σ: 'sigma ', τ: 'tau ', φ: 'phi ', ω: 'omega ', Δ: 'Delta ', Σ: 'Sigma ', Ω: 'Omega ' };
// 3,5 where the comma is the decimal sign (Polish): one number, or 3,5/2 would be 3 and five halves. Written with
// a dot for the parser, which keeps a number whole, and with its comma again in what comes out.
const COMMA = /,/.test((1.5).toLocaleString(LOCALE));
export function decimals(s, parse, comma = COMMA) {
  // (in brackets [1,2] and braces {1,2} a comma parts a list, a matrix)
  if (!comma || /[[{]/.test(s) && !s.includes('\\')) return parse(s);
  const nums = [];
  s = s.replace(/\d+[.,]\d+/g, n => { nums.push(n.includes(',')); return n.replace(',', '.'); });
  const out = parse(s), found = String(out).match(/\d+\.\d+/g) || [];
  if (typeof out !== 'string' || found.length !== nums.length) return out;
  let i = 0;
  return out.replace(/\d+\.\d+/g, n => (nums[i++] ? n.replace('.', '{,}') : n));
}
function plainly(s) {
  // 5!=120 is a factorial; x!=3 and x^2!=4 are "not equal"
  s = s.replace(/(?<![\w.^])(\d+)!=/g, '$1! =');
  s = s.replace(/[^\x00-\x7f]/g, c => SIGNS[c] ?? c);
  const D = '((?:Delta|delta) ?[A-Za-z](?:_\\w)?)';
  return s.replace(new RegExp(D + '\\s*/', 'g'), '($1)/').replace(new RegExp('/\\s*' + D, 'g'), '/($1)').replace(/([A-Za-z0-9]+)!\s*\//g, '($1!)/');
}
// a line as typed -> LaTeX, or null when it can't be drawn (yet)
export function texOf(line) {
  const s = String(line).replace(/\$/g, '').trim();
  if (!s) return null;
  let tex;
  // (a bare % would hide the rest of the line: LaTeX's comment)
  try { tex = s.includes('\\') ? decimals(s, x => x).replace(/\\[\s\S]|%/g, m => (m === '%' ? '\\%' : m)) : parser && decimals(s, x => parser.parse(plainly(x))); katex.renderToString(tex, { strict: false }); } catch { return null; }
  return tex || null;
}
const eqs = v => String(v || '').split('\n').filter(l => l.trim());
// (a line that can't be drawn goes as it was typed)
const asText = v => eqs(v).map(l => { const x = texOf(l); return x ? `$$${x}$$` : '`' + l.trim().replace(/`/g, "'") + '`'; }).join('\n\n');

// [what the button shows (LaTeX), typed plainly, in LaTeX, its name]. ■: the selected text; the caret goes to □
const KEYS = () => [
  ['\\frac{a}{b}', '(■)/(□)', '\\frac{■}{□}', t('Fraction')], ['x^{n}', '^(□)', '^{□}', t('Power')], ['x_{n}', '_(□)', '_{□}', t('Index, below the line')],
  ['\\sqrt{x}', 'sqrt(■□)', '\\sqrt{■□}', t('Square root')], ['\\times', ' xx ', '\\times ', t('Times')], ['\\pm', ' +- ', '\\pm ', t('Plus or minus')],
  ['\\le', ' <= ', '\\le ', t('At most')], ['\\ge', ' >= ', '\\ge ', t('At least')], ['\\ne', ' != ', '\\ne ', t('Not equal')], ['\\to', ' -> ', '\\to ', t('Arrow')],
  ['\\pi', 'pi ', '\\pi ', 'pi'], ['\\theta', 'theta ', '\\theta ', 'theta'], ['\\Delta', 'Delta ', '\\Delta ', 'Delta'], ['\\infty', 'oo ', '\\infty ', t('Infinity')],
  ['\\int', 'int_(□)^() ', '\\int_{□}^{} ', t('Integral')], ['\\sum', 'sum_(□)^() ', '\\sum_{□}^{} ', t('Sum')],
];
function insert(ta, plain, latex) {
  const a = ta.selectionStart, b = ta.selectionEnd, sel = ta.value.slice(a, b);
  let s = ta.value.includes('\\') ? latex : plain, at;
  if (s.includes('■') && !sel) { at = s.indexOf('■'); s = s.replace('■', '').replace('□', ''); }
  else { s = s.replace('■', () => sel); at = s.includes('□') ? s.indexOf('□') : s.length; s = s.replace('□', ''); if (sel && !plain.includes('■')) { s = sel + s; at += sel.length; } }
  ta.focus();
  let done = false;
  try { done = document.execCommand('insertText', false, s); } catch {}   // (so undo takes it back)
  if (!done) { ta.setRangeText(s, a, b, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
  ta.setSelectionRange(a + at, a + at);
}

registerAnswerForm('math', {
  text: asText,
  // (sent before the parser is here, a plain x^2/3 would arrive, and stay, as code)
  ready: v => (parser || eqs(v).every(l => l.includes('\\')) ? null : load()),
  hint: v => (v == null ? t('Type it plainly: x^2/3, sqrt(x+1), alpha >= 2 pi. LaTeX works too.') : ''),
  mount(el, { live, value, change, send, redraw }) {
    if (!live) return null;   // (sent: the equation stands in their message, drawn)
    const show = h('div', { class: 'am-show', 'aria-live': 'polite' });
    const ta = h('textarea', { class: 'input am-in', rows: 1, spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', 'aria-label': t('Your equation, one per line') });
    ta.setAttribute('autocorrect', 'off');
    ta.value = value || '';
    const draw = () => {
      const L = eqs(ta.value);
      show.innerHTML = L.length ? L.map(l => { const x = texOf(l); return x ? renderMath(x, true) : `<div class="am-raw">${esc(l)}</div>`; }).join('') : `<span class="am-empty">${esc(t('Your equation appears here as you type'))}</span>`;
      ta.rows = Math.min(6, Math.max(1, ta.value.split('\n').length));
    };
    ta.addEventListener('input', () => { draw(); change(ta.value.trim() ? ta.value : null, { later: true }); });
    ta.addEventListener('keydown', ev => { if (!isSendKey(ev)) return; ev.preventDefault(); ev.stopPropagation(); if (SEND_KEY) send(); });
    el.append(show, ta, h('div', { class: 'am-keys', role: 'group', 'aria-label': t('Put in a sign') }, ...KEYS().map(([tex, plain, latex, name]) =>
      h('button', { type: 'button', class: 'btn am-key', title: name, 'aria-label': name, html: renderMath(tex, false), onmousedown: ev => ev.preventDefault(), onclick: () => insert(ta, plain, latex) }))));
    draw();
    if (!parser) load().then(() => { if (!ta.isConnected) return; draw(); if (ta.value.trim()) redraw(); });
    // (called only for a change made elsewhere: taken back in the box, or brought in from another machine, drafts.js, which waits for the typing to pause)
    return { sync(v) { if (ta.value !== (v || '')) { ta.value = v || ''; draw(); } } };
  },
});
