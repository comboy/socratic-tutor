// The UI's language. The code is written in English, and English strings are the keys: t('Send
// answer') returns the dictionary's entry for the configured language (web/i18n/<code>.js), or the
// English text when there is none, so an untranslated string shows in English and nothing breaks.
// That makes a missing translation visible to the person using the app, and costs nothing when no
// language is set (the dictionary is empty and t returns its argument).
//
//   t('Target {n} · {name}', { n, name })       {name} placeholders, filled after the lookup
//   tn(n, '{n} day ago', '{n} days ago')        plural: the entry under the second (plural) key is
//                                               an object by Intl.PluralRules category, e.g. for
//                                               Polish { one, few, many, other }; {n} is filled in
//   ts(text)                                    text that arrives in English from the server or the
//                                               journal (button actions, "Session started", errors):
//                                               exact entry, else the first of dict.__patterns
//                                               ([regex source, replacement with $1…]) that matches
//
// A word that needs two translations depending on where it stands gets a context after '|' in the
// key, dropped when there is no entry: t('Answer|tab') and t('Answer|noun').
import { LANG, dict, LANGUAGES, AUDIENCE, SETUP, SEND_KEY } from './settings.js';
export { LANG, LANGUAGES, AUDIENCE, SETUP, SEND_KEY };
export const CHILD = AUDIENCE === 'child';

// A component's own words (components/<name>/web/i18n/<code>.js), kept in its folder so it can move
// to a repo of its own: it adds them here when it loads, before anything is drawn. { pl: {…}, … }
export function addWords(byLang) {
  const d = byLang?.[LANG];
  if (!d) return;
  for (const [k, v] of Object.entries(d)) if (k !== '__patterns') dict[k] = v;
  if (d.__patterns) for (const [re, to] of d.__patterns) patterns.push([new RegExp(re), to]);
}
const fill = (s, vars) => vars ? String(s).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : s;
const plain = key => { const i = key.lastIndexOf('|'); return i > 0 && !/\s/.test(key.slice(i + 1)) ? key.slice(0, i) : key; };
export function t(key, vars) {
  const v = dict[key];
  return fill(typeof v === 'string' ? v : plain(key), vars);
}
const rules = (() => { try { return new Intl.PluralRules(LANG); } catch { return new Intl.PluralRules('en'); } })();
export function tn(n, one, other, vars) {
  const forms = dict[other];
  const all = { n, ...vars };
  if (forms && typeof forms === 'object') return fill(forms[rules.select(n)] ?? forms.other ?? forms.many ?? other, all);
  return fill(typeof forms === 'string' ? forms : n === 1 ? one : other, all);
}
const patterns = (dict.__patterns || []).map(([re, to]) => [new RegExp(re), to]);
export function ts(text) {
  if (text == null || LANG === 'en') return text;
  const s = String(text), v = dict[s];
  if (typeof v === 'string') return v;
  for (const [re, to] of patterns) if (re.test(s)) return s.replace(re, to);
  return s;
}
// dates and numbers in the UI's language (undefined = the browser's own, as before)
export const LOCALE = LANG === 'en' ? undefined : LANG;

// The static shell (index.html) is written in English too: translate its texts and tooltips once,
// before anything is drawn into it. Module scripts run after the document is parsed, so it is all there.
if (LANG !== 'en') {
  document.documentElement.lang = LANG;
  for (const el of document.querySelectorAll('body *')) {
    for (const a of ['title', 'placeholder', 'aria-label']) if (el.hasAttribute(a)) el.setAttribute(a, t(el.getAttribute(a)));
    for (const n of el.childNodes) if (n.nodeType === 3 && n.nodeValue.trim()) n.nodeValue = n.nodeValue.replace(n.nodeValue.trim(), t(n.nodeValue.trim()));
  }
}
if (CHILD) document.documentElement.dataset.audience = 'child';
