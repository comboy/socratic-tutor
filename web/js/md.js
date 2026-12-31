// Markdown rendering with the workspace extensions:
//   $math$ / $$math$$ (KaTeX, with \k{key}{tex} highlight keys; \ce{…} chemistry: its mhchem extension, vendor/katex/mhchem.min.js)
//   {{text|key}} linked-highlight spans
//   :::question / :::note / :::recap / :::insight / :::warn / :::details Title  containers
//   :::aside  a fun or interesting fact off the main line, drawn small and dimmed (a book's [i] box)
//   :::fog  what's beyond what the learner has covered, drawn faded ("Not covered yet")
//   :::nitty Title  how it actually works, in full detail: folded, optional, nothing in it to remember
//   :::refresh Title  earlier material restated because a new step leans on it: quiet, "Reminder · learned earlier"
//   :::private  personal health content: drawn exactly like the text around it; a shared view leaves it out
//   ```viz <type>``` visualization blocks (mounted after insertion: rich.js mountAll)
//   [x](msg:ID) [x](term:T) [x](skill:ID) [x](map:NODE) [x](wiki:PAGE) internal links (spaces allowed),
//     drawn as real links to the address that opens them (refHref), a plain click kept by the app
//   [x](tip:a note for this message) per-message hover note (spaces and one level of (…) allowed)
//   [plain words](more:real name | optional detail) the actual name and more behind a simplified phrase
//   [x](msg:ID#table2) one block of a message (table, fig; -row3 marks a row); msg:#table is this message's own
//   [x](msg:ID#"words from it") the paragraph (list item, table row) of the message those words stand in
//   [x](msg:topic/ID) a message of another topic (its card says which; a click opens that topic at it)
//   ![caption](media:file.png) a downloaded image from the topic's media/ folder, with its credit;
//     media:file.png?w=420 draws it at most 420 px wide
//   ![caption](visual:name?step=3) a drawing or animation prepared ahead (topics/<slug>/visuals/, web/viz/visual.js)
//   ![caption](<scheme>:<ref>) a component's own markup (registerEmbed; the body's body:<view>), drawn as a viz of that type
/* global marked, katex */
import { commonsName } from './commons.js';
import { asset } from './readonly.js';
import { TASK, MULTI, MAX_OPTIONS } from './choice.js';
import { FORM_LINE } from './forms.js';
import { t as tr } from './i18n.js';   // (tr: `t` is a local name in several functions here)
import { passageOf, keyedCe, EMBED_REF, EMBED_CAPTION, trustTex } from './markup.js';

const KATEX_OPTS = {
  throwOnError: false,
  strict: false,
  trust: trustTex,
  macros: { '\\k': '\\htmlData{k=#1}{#2}' },
};

export function renderMath(tex, display) {
  try { return katex.renderToString(keyedCe(tex), { ...KATEX_OPTS, displayMode: display }); }
  catch (e) { return `<code class="math-error">${esc(tex)}</code>`; }
}

export function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const CONTAINERS = new Set(['question', 'note', 'recap', 'insight', 'warn', 'details', 'example', 'tip', 'fog', 'aside', 'nitty', 'refresh', 'private']);
const LABELS = { question: tr('Question'), note: tr('Note'), recap: tr('Recap'), insight: tr('Insight'), warn: tr('Careful'), example: tr('Example'), tip: tr('Tip'), fog: tr('Not covered yet'), aside: tr('Aside') };

const CLOSE = { details: '</div></details>', nitty: '</div></details>', private: '</div>' };
// A choice question's options (choice.js): the first run of two or more "- [ ] …" lines in a
// :::question become a group of option buttons, lettered a, b, c… Drawn inert ("disabled") here,
// as everywhere the message is shown (wiki, sessions, print); the conversation makes the open
// question's live (learn-picks.js, wireChoices). A link inside an option is drawn as its words: a button
// can't hold another, and a tap on an option is a pick.
function choiceHtml(run, multi) {
  const opts = run.slice(0, MAX_OPTIONS).map((o, i) => {
    const inner = marked.parseInline(o.text, { renderer, gfm: true }).replace(/<(button|a)\b[^>]*>([\s\S]*?)<\/\1>/g, '$2');
    const l = 'abcdefgh'[i];
    return `<button type="button" class="choice" data-c="${l}" disabled aria-pressed="false"><span class="choice-l">${l}</span><span class="choice-t">${inner}</span></button>`;
  });
  return `<div class="choices${multi ? ' multi' : ''}" role="group" data-n="${opts.length}">${opts.join('')}</div>`;
}
// A container's title line, drawn as a line of its body is: links, emphasis, code, formulas (#322: a
// "[from 12-21](msg:…)" in a :::refresh title was shown as its address). In one span: the label is a
// flex row, where a link and the words around it would each be an item, their spaces lost.
// HTML is not read in it: "List<T> in Java" keeps its T, and a tag can't break the box out of its frame.
// (By the tokenizer, not the renderer: after a <code> or <script> marked passes the text on unescaped.)
let titleTokens = null;
const titleHtml = (title, cls = 'callout-title') => {
  titleTokens ||= Object.assign(Object.create(marked.defaults.tokenizer), { tag() {} });
  return `<span class="${cls}">${marked.parseInline(title, { renderer, gfm: true, tokenizer: titleTokens })}</span>`;
};
// Turn ::: containers into HTML blocks marked will pass through (markdown inside still parsed).
// question: the whole text is a question's body (the box above the answer box shows only that)
function containers(src, { question = false } = {}) {
  const lines = src.split('\n');
  const out = [];
  const stack = [];
  let fence = null, choiceDone = false;
  // a question's own words, its options left out: "all that apply" makes it pick-several
  const multiFrom = i => { const own = []; for (let k = i; k < lines.length && !/^:::\s*$/.test(lines[k]); k++) if (!TASK.test(lines[k])) own.push(lines[k]); return MULTI.test(own.join('\n')); };
  let multi = question ? multiFrom(0) : false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const f = line.match(/^\s*(```+|~~~+)/);
    if (f) {
      if (!fence) fence = f[1]; else if (line.trim().startsWith(fence)) fence = null;
      out.push(line); continue;
    }
    if (fence) { out.push(line); continue; }
    if ((question || stack.includes('question')) && !choiceDone && TASK.test(line)) {
      const run = [];
      for (let k = i; k < lines.length; k++) { const t = TASK.exec(lines[k]); if (!t) break; run.push({ mark: t[1], text: t[2] }); }
      if (run.length >= 2) { out.push('', choiceHtml(run, multi), ''); choiceDone = true; i += run.length - 1; continue; }
    }
    // [answer: point]: the place of the question's answer form (forms.js), empty here and drawn in the
    // conversation while the question is open (answer.js): the wiki, a print and the side panel show the question
    const form = (question || stack.includes('question')) && FORM_LINE.exec(line);
    if (form) { out.push('', `<div class="answer-form" data-form="${form[1]}" data-arg="${esc(form[2] || '')}"></div>`, ''); continue; }
    const open = line.match(/^:::\s*([a-z]+)\s*(.*)$/);
    if (open && CONTAINERS.has(open[1])) {
      const type = open[1], title = open[2].trim();
      stack.push(type);
      if (type === 'question') { choiceDone = false; multi = multiFrom(i + 1); }
      if (type === 'details') out.push('', `<details class="callout callout-details"><summary>${title ? titleHtml(title) : esc(tr('More'))}</summary><div class="callout-body">`, '');
      // the nitty-gritty (the learner, 2026-12-04): how it really goes, step by step, for a peek; folded,
      // and saying on its fold that nothing in it is to be remembered, so skipping it costs nothing
      else if (type === 'nitty') out.push('', `<details class="callout callout-nitty"><summary><span class="nitty-label">${esc(tr('Nitty-gritty'))}</span>${titleHtml(title, 'nitty-title')}<span class="nitty-note">${esc(tr('optional · nothing here to remember'))}</span></summary><div class="callout-body">`, '');
      // personal health content: nothing on screen says so (display: contents); a shared view drops it (markup.js withoutPrivate)
      else if (type === 'private') out.push('', '<div class="private-part">', '');
      // a reminder (#228): what the learner already learned, restated because the new step leans on
      // it. Quiet, and saying so on its label, so they can tell what to learn now from what to recall
      else if (type === 'refresh') out.push('', `<div class="callout callout-refresh"><div class="callout-label"><span class="refresh-label">${esc(tr('Reminder'))}</span>${title ? titleHtml(title, 'refresh-title') : ''}<span class="refresh-note">${esc(tr('learned earlier'))}</span></div><div class="callout-body">`, '');
      else out.push('', `<div class="callout callout-${type}"><div class="callout-label">${title ? titleHtml(title) : esc(LABELS[type])}</div><div class="callout-body">`, '');
      continue;
    }
    if (/^:::\s*$/.test(line) && stack.length) {
      const type = stack.pop();
      out.push('', CLOSE[type] || '</div></div>', '');
      continue;
    }
    out.push(line);
  }
  while (stack.length) { const t = stack.pop(); out.push('', CLOSE[t] || '</div></div>', ''); }
  return out.join('\n');
}

function decodeURIComponentSafe(s) { try { return decodeURIComponent(s); } catch { return s; } }

// Downloaded images (topics/<slug>/media/, `bin/learn image`): set per topic by rich.configure.
let media = { slug: null, index: {}, lookup: new Map() };
export function setMedia(slug, index = {}) {
  const lookup = new Map();
  for (const [file, m] of Object.entries(index || {})) {
    for (const u of m.from || []) lookup.set(u, file);
    const n = commonsName(m.title || '');
    if (n) lookup.set(n, file);
  }
  media = { slug, index: index || {}, lookup };
}
// Render another topic's text (a msg:<topic>/<id> card): its media: pictures are that topic's.
// A bare msg:ID in it is that topic's message too, so its link gets the topic's name.
let foreign = null;   // { slug: the topic whose text is being drawn, home: the topic on screen }
export function withMedia(slug, index, fn) {
  const keep = media, keepF = foreign;
  if (slug !== keep.slug) foreign = { slug, home: keepF?.home || keep.slug };
  setMedia(slug, index);
  try { return fn(); } finally { media = keep; foreign = keepF; }
}
// media:<file>, or a hotlinked Commons URL whose file was downloaded -> { src, info }
export function mediaImage(href) { return localImage(String(href || '')); }
// media:<file>?w=420: drawn at most 420 px wide (w: CSS px; a Commons download is 1280 px, and
// at the column's full width its labels come out several times the size of the text around it)
function localImage(href) {
  if (!media.slug) return null;
  const m = href.match(/^media:([^?#]+)(?:\?([^#]*))?/);
  const w = m && Number((/(?:^|&(?:amp;)?)w=(\d{2,4})(?:px)?(?:&|$)/.exec(m[2] || '') || [])[1]) || null;
  const file = m ? decodeURIComponentSafe(m[1]).trim()
    : /^https?:/i.test(href) ? media.lookup.get(href.replace(/[?#].*$/, '')) || media.lookup.get(commonsName(href)) : null;
  return file ? { src: asset(`/media/${media.slug}/${encodeURIComponent(file)}`), info: media.index[file] || null, w } : null;
}

export const topicSlug = () => media.slug;

// ---------------------------------------------------------------- link addresses
// Every link in the app's text is a real link: an <a href> to the address that opens what it names
// (app.js route()), so the browser's own ways with a link work: a middle or Ctrl/⌘ click, "Open
// link in new tab", copying its address. The learner asked for exactly that (#202). A plain click
// stays the app's (rich.js): a card in the side panel, the wiki's page in the middle, a block shown
// where it is. What a new tab opens: a term or a skill its wiki page, a message the conversation
// at it (and at its table or figure), a foundation the tree, a map node the map, a wiki page itself.
let foundations = new Set();   // (the topic's foundations: a skill: link to one leads to the tree)
export function setFoundations(ids) { foundations = new Set((ids || []).map(String)); }
const seg = s => encodeURIComponent(String(s));
// -> '#/<topic>/…', or null (nothing to address: no topic yet; msg:#table, whose address is the
// text it stands in: rich.js gives it one where it is drawn)
export function refHref(type, id, block = '', slug = media.slug) {
  id = String(id ?? '').trim();
  if (type === 'msg') {
    const m = id.match(/^([a-z0-9][a-z0-9-]*)\/(.*)$/);   // msg:<topic>/<id>, another topic's
    if (m) { slug = m[1]; id = m[2]; }
    return slug && id ? `#/${slug}/learn/m/${seg(id)}${block ? '/' + seg(block) : ''}` : null;
  }
  if (!slug || !id) return null;
  if (type === 'term') return `#/${slug}/wiki/term/${seg(id)}`;
  if (type === 'skill') return foundations.has(id) ? `#/${slug}/tree/${seg(id)}` : `#/${slug}/wiki/skill/${seg(id)}`;
  if (type === 'map') return `#/${slug}/map/${seg(id)}`;
  if (type === 'wiki') return `#/${slug}/wiki/${id.split('/').map(seg).join('/')}`;
  return null;
}
// The attributes every such link has: its address, and not draggable, so a selection can start on
// it as on the words around it (a link drags itself instead, and "Ask about this" never came).
// (href "#" until rich.js knows the address of a msg:#table's own text)
export const linkAttrs = href => `href="${esc(href || '#')}" draggable="false"`;

let vizSeq = 0;
export const vizSpecs = new Map(); // id -> {type, src}
// ![caption](visual:name?step=3&hl=lumen): a prepared visual with this embed's parameters, mounted
// like a ```viz visual``` block. Numbers become numbers; everything else stays a string.
const VISUAL = /^visual:([a-z0-9][a-z0-9-]*)(?:\?(.*))?$/;
function visualSpec(href, caption) {
  const m = decodeURIComponentSafe(String(href || '').replace(/&amp;/g, '&')).match(VISUAL);
  if (!m) return null;
  const spec = { name: m[1] };
  for (const kv of (m[2] || '').split('&')) { const [k, v = '1'] = kv.split('='); if (k && k !== 'name') spec[k] = v !== '' && Number.isFinite(Number(v)) ? Number(v) : v; }
  if (caption) spec.caption = caption;
  return spec;
}

// A component's markup in messages (components/README.md): ![caption](<scheme>:<ref>), drawn by the
// viz component registered under the same name with { ref, caption } (the body's ![…](body:heart-inside)).
const EMBEDS = new Set();
export function registerEmbed(scheme) { if (/^[a-z][a-z0-9-]*$/.test(scheme) && !['media', 'visual', 'http', 'https', 'data'].includes(scheme)) EMBEDS.add(scheme); }
function embedSpec(href, caption) {
  const m = String(href || '').match(/^([a-z][a-z0-9-]*):(.*)$/);
  if (!m || !EMBEDS.has(m[1])) return null;
  const [ref, cap] = decodeURIComponentSafe(m[2].replace(/&amp;/g, '&')).split('\u0003');
  return { type: m[1], ref, caption: cap ?? caption };
}
const embedSrc = () => `!\\[(${EMBED_CAPTION})\\]\\((${[...EMBEDS].join('|') || '(?!)'}):(${EMBED_REF})\\)`;
const embedRe = () => new RegExp(embedSrc(), 'g');
// A ref is the component's own language (a molecule's: C(=O)[O-], F/C=C\\F), and its caption may hold
// a formula: both are put out of reach of markdown and maths, in the address, before those are read.
const shieldEmbeds = src => (EMBEDS.size ? src.replace(new RegExp('(```[\\s\\S]*?```|~~~[\\s\\S]*?~~~|`[^`\\n]+`)|' + embedSrc(), 'g'),
  (all, code, cap, scheme, ref) => (code ? all : `![${/[$`[]/.test(cap) ? '' : cap}](${scheme}:${encodeURIComponent(ref + '\u0003' + cap).replace(/[()'*]/g, c => '%' + c.charCodeAt(0).toString(16))})`)) : src);
// markdown's other ways to write code (four spaces in front, two backticks) keep an example as it was written
const unshield = code => code.replace(/!\[[^\]\n]*\]\(([a-z][a-z0-9-]*):([^()\s]*)%03([^()\s]*)\)/g, (all, scheme, ref, cap) => (EMBEDS.has(scheme) ? `![${decodeURIComponentSafe(cap)}](${scheme}:${decodeURIComponentSafe(ref)})` : all));

// One tilde is "about" here (~30 trillion cells … ~25 trillion of them), never strikethrough: GFM's
// single-tilde <del> struck out whatever stood between two of them on a line. ~~two~~ still strikes.
marked.use({ tokenizer: { del(src) {
  const m = /^~~(?=[^\s~])([\s\S]*?[^\s~])~~(?=[^~]|$)/.exec(src);
  return m ? { type: 'del', raw: m[0], text: m[1], tokens: this.lexer.inlineTokens(m[1]) } : undefined;
} } });

function makeRenderer() {
  const r = new marked.Renderer();
  r.code = (code, info) => {
    const lang = (info || '').trim();
    const m = lang.match(/^viz\s+([a-z0-9_-]+)/i);
    if (m) {
      const id = 'v' + (++vizSeq);
      vizSpecs.set(id, { type: m[1].toLowerCase(), src: code });
      return `<div class="viz viz-${esc(m[1])}" data-viz="${id}"></div>`;
    }
    return `<pre><code${lang ? ` class="lang-${esc(lang.split(/\s/)[0])}"` : ''}>${esc(unshield(code))}</code></pre>`;
  };
  // (marked has already escaped a code span's text, and the address in it holds nothing to escape)
  r.codespan = text => `<code>${/%03/.test(text) ? text.replace(/!\[[^\]\n]*\]\([^()\s]*\)/g, m => esc(unshield(m))) : text}</code>`;
  // marked has already escaped the alt text and title
  r.image = (href, title, text) => {
    const es = embedSpec(href, text || title || '');
    if (es) {
      const id = 'v' + (++vizSeq);
      vizSpecs.set(id, { type: es.type, src: JSON.stringify({ ref: es.ref, caption: es.caption }) });
      return `<div class="viz viz-embed viz-${es.type}" data-viz="${id}"></div>`;
    }
    const vs = visualSpec(href, text || title || '');
    if (vs) {
      const id = 'v' + (++vizSeq);
      vizSpecs.set(id, { type: 'visual', src: JSON.stringify(vs) });
      return `<div class="viz viz-visual" data-viz="${id}"></div>`;
    }
    const loc = localImage(String(href || ''));
    if (!loc) return marked.Renderer.prototype.image.call(r, href, title, text);
    const i = loc.info, cap = text || title || '';
    const credit = i ? [i.author, i.license].filter(Boolean).map(esc).join(' · ') + (i.source ? ` · <a href="${esc(i.source)}" target="_blank" rel="noopener">${esc(tr('source'))}</a>` : '') : '';
    return `<span class="media-fig"${loc.w ? ` style="--w:${loc.w}px"` : ''}><img src="${loc.src}" alt="${text}" loading="lazy"><span class="media-cap">${cap ? `<span class="media-cap-text">${cap}</span>` : ''}${credit ? `<span class="media-credit">${credit}</span>` : ''}</span></span>`;
  };
  r.link = (href, title, text) => {
    const m = String(href || '').match(/^(msg|term|skill|map|wiki|tip|more):(.+)$/);
    if (m && m[1] === 'more') return `<span class="moreref" data-more="${esc(decodeURIComponentSafe(m[2]))}">${text}</span>`;
    if (m && m[1] === 'msg') {
      // msg:ID#table2-row3 names one block of the message; msg:#table one of the message it stands in
      // msg:topic/ID: another topic's message (marked: a click leaves this topic)
      // (at the first #: a passage's words, msg:ID#"…", may hold another)
      const raw = decodeURIComponentSafe(m[2]), at = raw.indexOf('#');
      let id = (at < 0 ? raw : raw.slice(0, at)).trim(), block = at < 0 ? '' : raw.slice(at + 1);
      const passage = passageOf(block) != null;
      if (foreign && id && !id.includes('/')) id = foreign.slug + '/' + id;
      const away = (id.match(/^([a-z0-9][a-z0-9-]*)\//) || [])[1], home = foreign ? foreign.home : media.slug;
      const other = away && away !== home;
      return `<a class="ref ref-msg${block ? ' ref-block' : ''}${passage ? ' ref-passage' : ''}${other ? ' ref-other' : ''}" ${linkAttrs(refHref('msg', id, block.trim()))} data-ref="msg" data-id="${esc(id)}"${block ? ` data-block="${esc(block.trim())}"` : ''}>${text}</a>`;
    }
    if (m && m[1] === 'tip') return `<span class="tipref" data-tip="${esc(decodeURIComponentSafe(m[2]))}">${text}</span>`;
    // another topic's term/skill/wiki/map ids mean nothing here: its words, without a link to the wrong place
    if (m && foreign && foreign.slug !== foreign.home) return `<span class="ref-foreign">${text}</span>`;
    if (m) { const id = decodeURIComponentSafe(m[2]); return `<a class="ref ref-${m[1]}" ${linkAttrs(refHref(m[1], id))} data-ref="${m[1]}" data-id="${esc(id)}">${text}</a>`; }
    return `<a href="${esc(href)}" target="_blank" rel="noopener"${title ? ` title="${esc(title)}"` : ''}>${text}</a>`;
  };
  return r;
}
let renderer = null;

// Main entry: markdown string -> HTML string
export function md(src, { inline = false, question = false } = {}) {
  if (!renderer) renderer = makeRenderer();
  src = String(src || '');
  const slots = [];
  const slot = html => `\u0001${slots.push(html) - 1}\u0002`;
  src = shieldEmbeds(src);
  // protect code, extract math + {{links}}
  src = src.replace(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|(?<!\\)\$([^\s$](?:[^$\n]*?[^\s$\\])?)\$(?!\d)|\\\((.+?)\\\)|\{\{([^{}|\n]+?)(?:\|([^{}\n]+?))?\}\}|\]\((msg|term|skill|map|wiki|tip|more):((?:[^()\n]|\([^()\n]*\))+)\)/g,
    (all, code, dm, dm2, im, im2, lkText, lkKey, refType, refId) => {
      if (code) return code;
      // internal links may contain spaces ("term:learning rate") and tips parentheses, which markdown link syntax doesn't allow
      if (refType) return `](${refType}:${encodeURIComponent(decodeURIComponentSafe(refId.trim())).replace(/\(/g, '%28').replace(/\)/g, '%29')})`;
      if (dm != null || dm2 != null) return '\n\n' + slot(renderMath((dm ?? dm2).trim(), true)) + '\n\n';
      if (im != null || im2 != null) return slot(renderMath(im ?? im2, false));
      if (lkText != null) {
        const key = (lkKey || lkText).trim();
        const inner = /\$/.test(lkText) ? lkText.replace(/\$([^$]+)\$/g, (_, t) => renderMath(t, false)) : marked.parseInline(lkText);
        return slot(`<span class="lk" data-k="${esc(key)}">${inner}</span>`);
      }
      return all;
    });
  if (!inline) src = containers(src, { question });
  let html = inline ? marked.parseInline(src, { renderer, gfm: true }) : marked.parse(src, { renderer, gfm: true });
  // restore slots (may be wrapped in <p> when display math stood alone — unwrap)
  html = html.replace(/<p>\s*(<div class="viz viz-(?:visual|embed viz-[a-z0-9-]+)" data-viz="v\d+"><\/div>)\s*<\/p>/g, '$1')   // a visual (or a component's markup) on its own line is a block
             .replace(/<p>\s*\u0001(\d+)\u0002\s*<\/p>/g, (_, i) => slots[+i])
             .replace(/\u0001(\d+)\u0002/g, (_, i) => slots[+i]);
  return html;
}

// Markdown for a short preview (the hover card of a msg: link): drawings become a small
// placeholder (a preview never runs one), and the cut never lands inside a code block, a viz or
// display maths, so the preview can't show a half-parsed block.
const VIZ_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*viz[ \t]+([A-Za-z0-9_-]+)[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm;
export function previewSource(src, max = 1400) {
  let t = String(src || '').replace(VIZ_FENCE, (_, f, type) => `\n<div class="viz-ph">${type.toLowerCase() === 'js' ? tr('Drawing') : tr('Diagram ({type})', { type: esc(type.toLowerCase()) })} · ${tr('open the message to see it')}</div>\n`)
    .replace(/!\[([^\]\n]*)\]\(visual:[^)\s]+\)/g, (_, cap) => `\n<div class="viz-ph">${tr('Animation')}${cap ? ': ' + esc(cap) : ''} · ${tr('open the message to see it')}</div>\n`)
    .replace(embedRe(), (_, cap, scheme) => `\n<div class="viz-ph">${cap ? esc(cap) : esc(scheme)} · ${tr('open the message to see it')}</div>\n`);
  if (t.length <= max) return t;
  t = t.slice(0, max);
  const para = t.lastIndexOf('\n\n');
  if (para > max / 2) t = t.slice(0, para);
  // an unclosed fence or $$ at the cut: drop everything from where it opened
  for (;;) {
    const fences = [...t.matchAll(/^ {0,3}(`{3,}|~{3,})/gm)];
    if (fences.length % 2) { t = t.slice(0, fences.at(-1).index); continue; }
    const dm = [...t.matchAll(/\$\$/g)];
    if (dm.length % 2) { t = t.slice(0, dm.at(-1).index); continue; }
    break;
  }
  return t.replace(/\s+$/, '') + '\n\n…';
}

// Plain text preview of markdown (for lists / search results)
export function plain(src, n = 200) {
  const t = String(src || '')
    .replace(/```[\s\S]*?```/g, ` ${tr('[code]')} `)
    .replace(/\$\$[\s\S]*?\$\$/g, ` ${tr('[formula]')} `)
    .replace(/(?<!\\)\$([^\s$](?:[^$\n]*?[^\s$\\])?)\$(?!\d)/g, '$1')
    .replace(/\\ce\{([^{}]*)\}/g, '$1')
    .replace(/\{\{([^|}]+)(\|[^}]*)?\}\}/g, '$1')
    .replace(embedRe(), '$1')
    .replace(/!?\[([^\]]*)\]\((?:[^()]|\([^()]*\))+\)/g, '$1')
    .replace(/^:::.*$/gm, '')
    .replace(new RegExp(FORM_LINE.source, 'gm'), '')
    .replace(/^ {0,3}[-*+] \[[ xX]\][ \t]+/gm, '· ')   // (a choice question's options)
    .replace(/[*_#>`|]/g, '')
    .replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}
