// The sections of the acceptance tests, in the order a full run takes them. Each is a file here that exports
// one function; the harness (test, page, learn, api …) comes from ../lib/harness.mjs. A new section: a file and
// a line here. Every section passes on its own (`bin/learn test --parallel` runs each in a process of its own),
// so a test may lean on an earlier one in its file, never on another file.
//   seconds: about how long it takes alone (2026-12-29, a busy machine); the longest start first when they run at the same time
//   noBrowser: it opens the browser itself (openPage), or needs none
import path from 'node:path';

const CASES = [
  { file: 'launcher', heading: 'Launcher & protocol', seconds: 35, noBrowser: true },
  { file: 'tutor-commands', heading: 'Tutor commands', seconds: 55, noBrowser: true },
  { file: 'rendering', heading: 'Rendering', seconds: 10 },
  { file: 'talking', heading: 'Talking to the tutor', seconds: 160 },
  { file: 'answer-forms', heading: 'Answer forms', seconds: 40 },
  { file: 'drafts', heading: 'Drafts on two machines', seconds: 155 },
  { file: 'handoff', heading: 'Handoff', seconds: 185 },
  { file: 'views', heading: 'Views', seconds: 55 },
  { file: 'glossary', heading: 'Glossary & feedback: wiki, terms & links', seconds: 165 },
  { file: 'post-says', heading: 'Glossary & feedback: what post and resume say', seconds: 35 },
  { file: 'pictures', heading: 'Glossary & feedback: pictures, print & the System page', seconds: 120 },
  { file: 'lesson-text', heading: 'Lesson text', seconds: 135 },
  { file: 'threads', heading: 'Two threads, held replies & later', seconds: 95 },
  { file: 'viz-check', heading: 'Two threads, held replies & later: drawings checked', seconds: 205 },
  { file: 'visuals', heading: 'Two threads, held replies & later: visuals prepared ahead', seconds: 250 },
  { file: 'app', heading: 'Two threads, held replies & later: updates, themes, a copy to show', seconds: 30 },
  { file: 'language', heading: 'Language', seconds: 35 },
  { file: 'phone', heading: 'Phone', seconds: 110 },
  { file: 'body', heading: 'Body (3D)', seconds: 115 },
  { file: 'chemistry', heading: 'Chemistry', seconds: 15 },
  { file: 'real-topics', heading: 'Real topics (read-only copy)', real: true },
];

// The ones a run takes: all, or those --section names, by a part of the heading or by the file
// ("Phone|Body", phone.mjs, test/cases/phone.mjs). real-topics only with --real.
export function pick({ section, real }) {
  const names = section == null ? null : section.split('|');
  // (a file's name means that file alone: "threads" is also in the headings of three others)
  const isFile = s => CASES.some(c => c.file === path.basename(s, '.mjs'));
  const got = CASES.filter(c => (real || !c.real) && (!names || names.some(s => (isFile(s) ? c.file === path.basename(s, '.mjs') : c.heading.includes(s)))));
  if (!got.length) throw new Error(`no section "${section}"; there are:\n${CASES.map(c => `  ${c.heading}  (${c.file})`).join('\n')}`);
  return got;
}
