// The body component's hooks into the app on the server side (components/README.md says what each
// hook is). Read by app/components.js; nothing else of the app reaches into this folder.
'use strict';
const fs = require('fs');
const path = require('path');

module.exports = {
  about: 'The human body in 3D, from real anatomy (BodyParts3D, CC BY 4.0): the Notebook\'s Body tab, its views, and ![…](body:…) in lessons',
  // bin/learn <name>: (argv, cli) -> …
  commands: { anatomy: (argv, cli) => require('./server/cli').anatomy(argv, cli) },
  help: [
    `bin/learn ${require('./server/cli').USAGE}`,
    'the body in 3D (Notebook → Body): the model, fetched once into the data home\'s cache/',
    '(BodyParts3D, CC BY 4.0), and per topic the organs its lessons covered (anatomy.json;',
    'kept by the maintenance run, not the tutor)',
  ],
  // GET routes under prefixes this component owns: (req, res, p) -> true when answered.
  // The model (built into the data home's cache): our own files only, by these two names; gzipped
  // ahead for whoever takes gzip.
  routes: {
    '/anatomy/': (req, res, p) => {
      if (!(p === '/anatomy/body.json' || p === '/anatomy/body.bin')) return false;
      const dir = require('./server/anatomy').cacheDir(), file = path.join(dir, path.basename(p));
      if (!fs.existsSync(file)) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'no body model yet: bin/learn anatomy fetch' }));
        return true;
      }
      const gz = p.endsWith('.bin') && /\bgzip\b/.test(req.headers['accept-encoding'] || '') && fs.existsSync(file + '.gz');
      res.writeHead(200, { 'content-type': p.endsWith('.json') ? 'application/json' : 'application/octet-stream', 'x-content-type-options': 'nosniff',
        'cache-control': p.endsWith('.json') ? 'no-store' : 'private, max-age=604800', ...(gz ? { 'content-encoding': 'gzip', vary: 'accept-encoding' } : {}) });
      fs.createReadStream(gz ? file + '.gz' : file).pipe(res);
      return true;
    },
  },
  // a topic's files sent to the UI with the topic (GET /api/topic/<slug>): key -> JSON file in the
  // topic folder (null when it has none). anatomy.json: the organs and views linked to lessons; its
  // presence gives the topic its Body tab.
  topicFiles: { anatomy: 'anatomy.json' },
  // bin/learn check <topic>: problems in this component's files of the topic. report: { bad, warn }
  check(slug, { bad, warn }) {
    if (!fs.existsSync(path.join(require('../../app/host').topicDir(slug), 'anatomy.json'))) return;
    for (const p of require('./server/anatomy').topicState(slug).problems) (/^anatomy\.json:/.test(p) ? bad('anatomy.json', p.replace(/^anatomy\.json: /, '')) : warn('anatomy.json', p));
  },
};
