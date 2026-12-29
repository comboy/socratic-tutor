// The body component's hooks into the app on the server side (components/README.md says what each
// hook is). Read by app/components.js; nothing else of the app reaches into this folder.
'use strict';
const fs = require('fs');
const path = require('path');

module.exports = {
  about: 'The human body in 3D, from real anatomy (a male body from BodyParts3D, CC BY 4.0, lymph nodes and nerves from Z-Anatomy, CC BY-SA 4.0; a female body from HuBMAP, CC BY 4.0): the Notebook\'s Body tab, its views, and ![…](body:…) in lessons',
  // bin/learn <name>: (argv, cli) -> …
  commands: { anatomy: (argv, cli) => require('./server/cli').anatomy(argv, cli) },
  help: [
    'bin/learn anatomy fetch [--from dir|url] [--body male|female] [--force] · anatomy status [t] [--mark] [--json] · anatomy init [t] · anatomy organs · anatomy views [t]',
    'the body in 3D (Notebook → Body): the model, fetched once into the data home\'s cache/',
    '(a male body: BodyParts3D, CC BY 4.0, lymph nodes and nerves from Z-Anatomy, CC BY-SA 4.0; a female body: HuBMAP, CC BY 4.0),',
    'and per topic the organs its lessons covered (anatomy.json;',
    'kept by the maintenance run, not the tutor)',
  ],
  // GET routes under prefixes this component owns: (req, res, p) -> true when answered.
  // The models (built into the data home's cache): our own files only, by these names (body: the male,
  // female: the female); gzipped ahead for whoever takes gzip.
  routes: {
    '/anatomy/': (req, res, p) => {
      if (!/^\/anatomy\/(body|female)\.(json|bin)$/.test(p)) return false;
      const dir = require('./server/anatomy').cacheDir(), file = path.join(dir, path.basename(p));
      if (!fs.existsSync(file)) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'no body model yet: bin/learn anatomy fetch' }));
        return true;
      }
      // (with its length: sent in chunks without one, the end of about one load in six never came out of
      // headless Chrome's fetch, though the server had sent it all, and the tab stayed on "Loading"; #317)
      const gz = p.endsWith('.bin') && /\bgzip\b/.test(req.headers['accept-encoding'] || '') && fs.existsSync(file + '.gz');
      const from = gz ? file + '.gz' : file;
      res.writeHead(200, { 'content-length': fs.statSync(from).size, 'content-type': p.endsWith('.json') ? 'application/json' : 'application/octet-stream', 'x-content-type-options': 'nosniff',
        'cache-control': p.endsWith('.json') ? 'no-store' : 'private, max-age=604800', ...(gz ? { 'content-encoding': 'gzip', vary: 'accept-encoding' } : {}) });
      fs.createReadStream(from).on('error', () => res.destroy()).pipe(res);
      return true;
    },
  },
  // a topic's files sent to the UI with the topic (GET /api/topic/<slug>): key -> JSON file in the
  // topic folder (null when it has none). anatomy.json: the organs and views linked to lessons; its
  // presence gives the topic its Body tab.
  topicFiles: { anatomy: 'anatomy.json' },
  // ![caption](body:<ref>) in a message or page, for post and check: the view must exist (an error:
  // the learner would get a card that leads nowhere), an organ or system it names that the
  // catalogue lacks is a warning (it is left out of the picture)
  markup(slug) {
    const H = require('../../app/host'), C = require('./web/anatomy.js');
    const file = path.join(H.topicDir(slug), 'anatomy.json'), has = fs.existsSync(file);
    let links = null; try { links = H.readJSON(file, null); } catch {}
    let model = null; try { model = require('./server/anatomy').model(); } catch {}
    return text => {
      const out = [], add = (ref, why, error) => out.push({ type: 'body', id: ref, why, error });
      for (const line of String(text || '').split('\n')) {
        for (const m of line.matchAll(/(!?)\[([^\]\n]*)\]\(body:([^)\s]*)\)/g)) {
          const ref = m[3];
          if (!m[1]) { add(ref, 'written as a link: a view of the body is an image line, ![caption](body:' + ref + '), on its own line', true); continue; }
          const { view, problems } = C.resolveView(ref, links);
          for (const p of problems) add(ref, p.why, p.error);
          if (view && !view.show.length) add(ref, 'it shows no organ', true);
          if (!has) add(ref, `this topic has no anatomy.json, so no Body tab for the card to open (bin/learn anatomy init ${slug} makes one; the maintenance run keeps it)`, true);
          else if (view && !model) add(ref, 'the body model is not on this computer yet (bin/learn anatomy fetch): the learner sees the card, and the tab says how to get the model', false);
          if (line.replace(m[0], '').trim()) add(ref, 'not on a line of its own: it is drawn as a card, a block, so give it its own line', false);
        }
      }
      return out;
    };
  },
  // bin/learn check <topic>: problems in this component's files of the topic. report: { bad, warn }
  check(slug, { bad, warn }) {
    if (!fs.existsSync(path.join(require('../../app/host').topicDir(slug), 'anatomy.json'))) return;
    for (const p of require('./server/anatomy').topicState(slug).problems) (/^anatomy\.json:/.test(p) ? bad('anatomy.json', p.replace(/^anatomy\.json: /, '')) : warn('anatomy.json', p));
  },
};
