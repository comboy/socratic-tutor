// The sections of the acceptance tests, in the order a full run takes them. Each is a file here that exports
// one function; the harness (test, page, learn, api …) comes from ../lib/harness.mjs. A new section: a file and
// a line here.
//   noBrowser: it opens the browser itself (openPage), or needs none
import path from 'node:path';

const CASES = [
  { file: 'launcher', heading: 'Launcher & protocol', noBrowser: true },
  { file: 'tutor-commands', heading: 'Tutor commands', noBrowser: true },
  { file: 'rendering', heading: 'Rendering' },
  { file: 'talking', heading: 'Talking to the tutor' },
  { file: 'answer-forms', heading: 'Answer forms' },
  { file: 'drafts', heading: 'Drafts on two machines' },
  { file: 'handoff', heading: 'Handoff' },
  { file: 'views', heading: 'Views' },
  { file: 'glossary', heading: 'Glossary & feedback: wiki, terms & links' },
  { file: 'post-says', heading: 'Glossary & feedback: what post and resume say' },
  { file: 'pictures', heading: 'Glossary & feedback: pictures, print & the System page' },
  { file: 'lesson-text', heading: 'Lesson text' },
  { file: 'threads', heading: 'Two threads, held replies & later' },
  { file: 'viz-check', heading: 'Two threads, held replies & later: drawings checked' },
  { file: 'visuals', heading: 'Two threads, held replies & later: visuals prepared ahead' },
  { file: 'app', heading: 'Two threads, held replies & later: updates, themes, a copy to show' },
  { file: 'language', heading: 'Language' },
  { file: 'phone', heading: 'Phone' },
  { file: 'body', heading: 'Body (3D)' },
  { file: 'chemistry', heading: 'Chemistry' },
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
