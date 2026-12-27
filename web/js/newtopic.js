// New topic page (#/new, and the first screen when there are no topics): the learner says what they
// want to learn; the server scaffolds the topic and queues a START message; the tutor maps the topic
// and starts a short diagnostic (docs/bootstrap.md).
import { h, $, store, MOD, isSendKey } from './util.js';
import { icon, tutorMark } from './icons.js';
import { app, refreshTopics, fetchT } from './app.js';
import { followBox, joined } from './drafts.js';
import { t, ts, LANG, LANGUAGES, CHILD, SETUP } from './i18n.js';

const EXAMPLES = ['How the immune system tells friend from foe', 'Linear algebra, enough for machine learning papers',
  'Cell biology: what actually happens inside a cell', 'How compilers turn code into machine instructions', 'Music theory for reading jazz charts'];
// A child (config.json "audience": "child") gets one box and examples of their size. What for and
// what they already know are things the tutor finds out by talking: a nine-year-old asked "how
// deep?" has nothing to say, and three boxes to fill before anything happens is a form, not a start.
const CHILD_EXAMPLES = ['How does a computer work?', 'Why do planes stay in the air?', 'Where does electricity come from?',
  'How do volcanoes work?', 'Why is the sky blue?'];
export function renderNewTopic(center, goal0 = '') {
  const first = !app.topics.length;
  const draft = store.get('draft:newtopic', {});
  const goal = h('textarea', { class: 'input nt-goal', id: 'ntGoal', rows: 3, placeholder: t('e.g. {example}', { example: t((CHILD ? CHILD_EXAMPLES : EXAMPLES)[Math.floor(Math.random() * EXAMPLES.length)]) }) });
  const why = h('textarea', { class: 'input', id: 'ntWhy', rows: 2, placeholder: t('e.g. to read papers in the field · just curious · an exam in March · down to the molecular level') });
  const know = h('textarea', { class: 'input', id: 'ntKnow', rows: 2, placeholder: t('e.g. high-school biology, long ago · I program for a living · nothing yet') });
  goal.value = goal0 || draft.goal || ''; why.value = draft.why || ''; know.value = draft.know || '';
  const save = () => store.set('draft:newtopic', { goal: goal.value, why: why.value, know: know.value });
  for (const el of [goal, why, know]) el.addEventListener('input', save);
  const note = h('div', { class: 'nt-note' });
  const btn = h('button', { class: 'btn btn-primary nt-start', type: 'submit' }, icon('send'), t('Start learning'), tutorMark());   // (a tutor starts on it: the spark, design.md)
  const submit = async ev => {
    ev?.preventDefault();
    if (goal.value.trim().length < 3) { goal.focus(); note.className = 'nt-note pop-warn'; note.textContent = t('Say what you want to learn, in your own words.'); return; }
    btn.disabled = true; note.className = 'nt-note'; note.textContent = t('Creating the topic…');
    // (an age typed a moment ago is saved first: once the topic exists the setup is closed)
    if (setup && !(await setup.flush())) { btn.disabled = false; note.className = 'nt-note'; note.textContent = ''; return; }
    try {
      const r = await fetchT('/api/topics/new', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ goal: goal.value, why: CHILD ? '' : why.value, know: CHILD ? '' : know.value }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || r.status);
      store.set('draft:newtopic', {});
      await refreshTopics();
      location.hash = `#/${j.slug}/learn`;
    } catch (e) { btn.disabled = false; note.className = 'nt-note pop-warn'; note.textContent = t('Could not create the topic: {error}', { error: ts(e.message) }); }
  };
  const field = (label, sub, el) => h('label', { class: 'nt-field' }, h('span', { class: 'nt-label' }, label, sub ? h('span', { class: 'nt-sub', text: sub }) : null), el);
  const keys = ev => { if (isSendKey(ev)) submit(ev); };
  const form = h('form', { class: 'nt-form', onsubmit: submit, onkeydown: keys },
    field(t('What do you want to learn?'), CHILD ? t('write it your own way; a question is fine too') : t('in your own words, as broad or as narrow as you like'), goal),
    CHILD ? null : field(t('What for, and how deep?'), t('optional'), why),
    CHILD ? null : field(t('What do you already know about it?'), t('optional; the tutor also knows your other topics'), know),
    h('div', { class: 'nt-actions' }, btn, h('kbd', { text: MOD + '↵' }), h('span', { class: 'spacer' }),
      !first ? h('button', { class: 'btn', type: 'button', onclick: () => history.back() }, t('Cancel')) : null),
    note);
  const steps = h('ol', { class: 'nt-steps' },
    ...(CHILD ? [
      [t('First we talk. '), t('The tutor asks you a few questions to find out what you already know. There are no wrong answers here; "I don\'t know" is a good answer too.')],
      [t('Then we find out how it works. '), t('Step by step, with pictures. Now and then the tutor asks you something, to see if it explained things well.')],
      [t('You can always ask. '), t('Anything you wonder about, any time: click "Ask" and write.')],
    ] : [
      [t('A few questions first. '), t('The tutor asks 3–5 questions, one at a time, to see where you stand. Answer in your own words; "no idea" is a fine answer.')],
      [t('A map of the topic. '), t('Meanwhile it builds a skill tree, a concept map and a glossary. They fill in as you learn (Tree, Map and Wiki tabs).')],
      [t('Then explain, check, repeat. '), t('A chunk of explanation, one question to check it, and your levels rise only on real evidence. Ask anything any time in the "Ask" box.')],
    ]).map(([b, text]) => h('li', {}, h('b', { text: b }), text)));
  const status = app.status?.launcher ? null : h('div', { class: 'pop-warn nt-warn' }, t('No tutor is running yet. Start one in a terminal with '), h('code', { text: 'bin/learn' }), t('; your topic will be waiting for it.'));
  // The setup, while it may still be changed (no topic yet: app/store.js setupOpen): the language,
  // who is learning, a child's age. The topics, notes and wiki are written for them from the first
  // message, so it is asked here, first, and the page reloads in a new language or audience; after
  // the first topic it stays (config.json), and a child can't switch the child rules off.
  const setup = first && SETUP ? setupBox(save) : null, setupCard = setup?.el;
  center.replaceChildren(h('div', { class: 'view nt-view' }, h('div', { class: 'view-body' }, h('div', { class: 'nt-wrap' }, setupCard,
    h('div', { class: 'group nt-card' },
      h('div', { class: 'group-h' }, icon('plus'), first ? t('Welcome. What do you want to learn?') : t('New topic')),
      h('div', { class: 'group-b' }, first ? h('p', { class: 'nt-intro', text: CHILD ? t('Here you can find out how anything works. Write what you are curious about, and the tutor will explain it and talk it through with you.') : t('A tutor that teaches you anything, up to research level: it explains, checks your understanding, and keeps a map of what you know. Everything stays in files on this computer.') }) : null,
        form, status)),
    h('div', { class: 'group nt-card' }, h('div', { class: 'group-h' }, icon('bulb'), t('What happens next')), h('div', { class: 'group-b' }, steps))))));
  // (what was typed here on another machine: drafts.js)
  form.prepend(followBox('draft:newtopic', { el: () => goal, show: v => { goal.value = v?.goal || ''; why.value = v?.why || ''; know.value = v?.know || ''; },
    use: v => { goal.value = joined(goal.value, v.goal); why.value = joined(why.value, v.why); know.value = joined(know.value, v.know); save(); } }));
  requestAnimationFrame(() => goal.focus());
}

// The setup card (first screen only). seg: a choice of buttons; a new language or audience reloads
// the page in it, the age is saved as it is typed (as an approximate year of birth, server-side).
function setupBox(saveDraft) {
  const note = h('div', { class: 'nt-note', role: 'status' });
  const warn = text => { note.className = 'nt-note pop-warn'; note.textContent = text; };
  const post = async (body, reload) => {
    saveDraft();
    try {
      const r = await fetchT('/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || r.status);
      if (reload) location.reload();
      return true;
    } catch (e) { warn(t('Could not save the setup: {error}', { error: ts(e.message) })); return false; }
  };
  const seg = (cls, label, options, cur, pick) => h('div', { class: `seg nt-seg ${cls}`, role: 'group', 'aria-label': label },
    ...options.map(([v, name, attrs = {}]) => h('button', { type: 'button', ...attrs, 'data-v': v, class: v === cur ? 'on' : '', 'aria-pressed': String(v === cur), onclick: () => { if (v !== cur) pick(v); } }, name)));
  const row = (label, sub, ...kids) => h('div', { class: 'nt-field nt-setup-row' }, h('span', { class: 'nt-label' }, label, sub ? h('span', { class: 'nt-sub', text: sub }) : null), ...kids);
  const langs = LANGUAGES && Object.keys(LANGUAGES).length > 1
    ? row('Language · Język', t('the tutor writes in it, and so do your notes'),
      seg('nt-lang', t('Language'), Object.entries(LANGUAGES).map(([code, name]) => [code, name, { lang: code }]), LANG, code => post({ language: code }, true)))
    : null;
  const who = SETUP.audience;
  const whoRow = row(t('Who is learning?'), who === 'child'
      ? t('a gentler start, simpler pages, and only the button sends an answer; these child rules stay on and can’t be switched off from the app')
      : t('direct feedback, without softening (Crocker’s rules); you can tell the tutor more about yourself later, on the System page'),
    seg('nt-who', t('Who is learning?'), [['adult', t('An adult')], ['child', t('A child')]], who, v => post({ audience: v }, true)));
  let ageRow = null, flush = async () => true;
  if (who === 'child') {
    const age = h('input', { class: 'input nt-age', id: 'ntAge', type: 'number', min: 3, max: 18, step: 1, inputmode: 'numeric', value: SETUP.age ?? '', 'aria-label': t('Age') });
    // saved a moment after typing stops (and before the topic is created: flush); a value the box
    // can't read ("e", 9.5) or out of range is said, and nothing is saved over the last good one
    let timer = null, pending = null;
    const saveAge = async () => {
      clearTimeout(timer); timer = null;
      const v = age.value.trim(), n = Number(v);
      if (age.validity.badInput || (v && !(Number.isInteger(n) && n >= 3 && n <= 18))) { warn(t('Age: a whole number from 3 to 18, or leave it empty.')); return false; }
      if (await post({ age: v ? n : null }, false)) { note.className = 'nt-note'; note.textContent = ''; return true; }
      return false;
    };
    age.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { pending = saveAge(); }, 400); });
    flush = async () => (timer ? saveAge() : pending ? pending : true);
    ageRow = row(t('Age'), t('optional; kept as an approximate year of birth, so it is still right next year'), age);
  }
  return { flush: () => flush(), el: h('div', { class: 'group nt-card nt-setup' },
    h('div', { class: 'group-h' }, icon('gear'), t('Before the first topic')),
    h('div', { class: 'group-b' }, langs, whoRow, ageRow,
      h('p', { class: 'nt-sub nt-setup-note', text: t('Chosen once: after the first topic it stays as it is (to change it then, edit config.json in the data folder).') }), note)) };
}
