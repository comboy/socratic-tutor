// The female body: HuBMAP's Human Reference Atlas, "3D Reference Organ Set for Female, united"
// (Kristen Browne and Heidi Schlehlein, HuBMAP, NIH Common Fund; from the Visible Human female of the
// US National Library of Medicine; the brain after the Allen Human Brain Atlas), CC BY 4.0. One
// binary glTF of the whole woman, every organ in one frame. Asked for by the learner (#256, #268:
// decision 14, "you can try to build it").
//
// What it has: the skin, the breasts and mammary glands, the uterus, ovaries, uterine tubes and
// vagina, the heart, the great vessels and the vessels of several organs, the lungs and airways, the
// liver, gallbladder, pancreas, the small and large intestine, the kidneys, ureters and bladder, the
// spleen, thymus and tonsils, a detailed brain with its deep parts, the spinal cord, and of the
// skeleton the spine, the pelvis, the breastbone and the leg bones. What it lacks (the stomach, the
// oesophagus, the diaphragm, the adrenal, thyroid and pituitary glands, the skull, the ribs, the
// bones of the arms, hands and feet, most of the vessels, the nerves and the lymph nodes) is either
// carried over from the male body (components/body/server/fit.js, marked approximate) or left out,
// and the page says which.
//
// The file is 319 MB; what a body needs of it (~50 MB) is read over HTTP ranges (glb.js). It is
// pinned: version 1.8 by its address (1.9, published 2026-12-16, dropped the liver, the pancreas and
// the intestines), its size, and the SHA-256 of its JSON, so a file changed under the address is
// refused, said, and not read. Downloads are untrusted: glb.js checks every number; nothing in it is run.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const G = require('./glb');

const VERSION = 'v1.8';
const BASE = `https://cdn.humanatlas.io/digital-objects/ref-organ/united-female/${VERSION}/assets/`;
const FILE = '3d-vh-f-united.glb';
const SIZE = 319466620, JSON_SHA256 = 'c0142e8a4e813bd7bfb9884bd22fa5560893ca6661a3d2edb01c10bb79af0865';
const SOURCE = process.env.LEARN_HUBMAP_SOURCE || BASE;
const CREDIT = {
  id: 'hubmap',
  name: 'HuBMAP Human Reference Atlas',
  by: 'Kristen Browne and Heidi Schlehlein (HuBMAP, NIH Common Fund), from the Visible Human female (US National Library of Medicine)',
  text: '3D Reference Organ Set for Female v1.8, by Kristen Browne and Heidi Schlehlein, HuBMAP, https://doi.org/10.48539/HBM726.WNMT.265, licensed under CC Attribution 4.0 International',
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  url: 'https://humanatlas.io/3d-reference-library',
  changes: 'The organs of its female body merged by organ, simplified to fewer triangles and quantised, turned into this app’s frame (millimetres, z up).',
};

// glTF's frame (metres, +y up, +z the front, +x the body's left) -> ours (millimetres, +z up, -y the front, +x the body's left)
const frame = (x, y, z) => [1000 * x, -1000 * z, 1000 * y];

// The organs whose `hra` (components/body/web/anatomy.js) takes a node of the file (its path: its
// ancestors' names and its own, " / " between), the first organ first, as BodyParts3D's parts are;
// and `marks`: { name: regex } for the meshes fit.js measures her by (her vertebrae one by one, her
// femurs…), read too. `from`: the folder of the file (a URL, or a local folder holding FILE: the
// tests' way), or the file itself.
//   -> { organs: Map(id -> mesh), marks: Map(name -> mesh), version } or null when there is no source
async function build(ORGANS, { from = SOURCE, opener, log = () => {}, marks = {} } = {}) {
  const local = !/^https?:\/\//i.test(from);
  let base = from, name = FILE;
  if (local) {
    if (fs.existsSync(from) && fs.statSync(from).isFile()) { base = path.dirname(from); name = path.basename(from); }
    if (!fs.existsSync(path.join(base, name))) return null;
  }
  const src = await opener(local ? base : base.replace(/\/?$/, '/'), name);
  try {
    if (from === BASE && src.size !== SIZE) throw new Error(`the file at ${new URL(BASE).host} is ${src.size} bytes, not the ${SIZE} of the version pinned (${VERSION})`);
    log(`reading HuBMAP's female body (${VERSION}, ${Math.round(src.size / 1e6)} MB; only the organs' meshes are downloaded)`);
    const glb = await G.open(src);
    if (from === BASE) {
      const h = crypto.createHash('sha256').update(glb.jsonBytes).digest('hex');
      if (h !== JSON_SHA256) throw new Error(`the file's description is not the one pinned (sha256 ${h.slice(0, 12)}…, expected ${JSON_SHA256.slice(0, 12)}…)`);
    }
    const nodes = G.meshNodes(glb.json), want = ORGANS.filter(o => o.hra);
    const take = new Map(), mark = new Map();
    for (const n of nodes) {
      const o = want.find(o => o.hra.test(n.path) && !(o.hraNot && o.hraNot.test(n.path)));
      if (o) take.set(n.node, o.id);
      for (const [k, re] of Object.entries(marks)) if (re.test(n.path)) (mark.get(k) || mark.set(k, []).get(k)).push(n.node);
    }
    const list = nodes.filter(n => take.has(n.node) || [...mark.values()].some(l => l.includes(n.node)));
    const meshes = await G.meshes(src, glb, list, { frame, log });
    const organs = new Map(), by = new Map();
    for (const n of list) if (take.has(n.node)) (by.get(take.get(n.node)) || by.set(take.get(n.node), []).get(take.get(n.node))).push(meshes.get(n.node));
    for (const [id, ms] of by) organs.set(id, G.merge(ms));
    const out = new Map();
    for (const [k, l] of mark) out.set(k, G.merge(l.map(i => meshes.get(i))));
    return { organs, marks: out, version: VERSION, file: local ? path.join(base, name) : new URL(name, base).href };
  } finally { src.close(); }
}

module.exports = { build, frame, CREDIT, SOURCE, BASE, FILE, VERSION, SIZE, JSON_SHA256 };
