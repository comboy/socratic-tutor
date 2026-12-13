// The organs of the 3D body (Notebook → Body, web/js/body.js) and which of them a topic has covered.
// Shared by the page and by `bin/learn anatomy` (app/anatomy.js, via require). No DOM.
//
// ORGANS says, for each organ: its system, which BodyParts3D parts make it (`parts`: a regular
// expression over the FMA concept names each part belongs to, as the source's parts lists give them,
// lowercased; `not`: concepts that keep a part out), its share of the triangles (`budget`, which
// app/anatomy.js multiplies by its DETAIL), and the names that mean it in a glossary (`names`: the
// organ itself, in English and Polish; `also`: the things inside it, whose term means the organ was
// taught too: an alveolus is in a lung). A part goes to the
// first organ that takes it, so the specific organs come before the catch-alls (arteries, veins).
//
// Covered: an organ is covered in a topic when its glossary has a term for it (one of `names` or
// `also`, matched like any lookup: the term, an alias or a native name), or when a skill that
// anatomy.json links to it is at level 1 or more. anatomy.json (in the topic folder, optional; kept
// by the maintenance run, never the tutor: docs/formats.md) adds links the names can't find:
//   { "terms": { "<organ id>": ["term", …] }, "skills": { "<organ id>": ["2.5", …] },
//     "seen": ["<organ id>", …] }   (seen: the organs a run has already reported, `anatomy status --mark`)

export const SYSTEMS = [
  { id: 'heart', name: 'Heart and vessels', color: '#c0443a' },
  { id: 'lungs', name: 'Lungs and airways', color: '#e0928c' },
  { id: 'gut', name: 'Gut, liver, pancreas', color: '#c98d4e' },
  { id: 'kidneys', name: 'Kidneys and urinary tract', color: '#b5654a' },
  { id: 'nerves', name: 'Brain and nerves', color: '#e2c25a' },
  { id: 'glands', name: 'Hormone glands', color: '#a77bd0' },
  { id: 'immune', name: 'Immune organs', color: '#5aa56b' },
  { id: 'skeleton', name: 'Skeleton', color: '#cfc6b0' },
  { id: 'skin', name: 'Body outline', color: '#9fb0c4' },
];
const ART = '#c0443a', VEIN = '#4f6fb8';

// The lungs' outer surface is missing from BodyParts3D 4.0 (it has their airways and vessels only),
// so the lobes come from its release 3.0, moved into 4.0's body: 4.0 moved the skeleton to make room
// for the organs, so the lobes are carried by the affine transform that best maps 49 bones present in
// both releases (24 ribs, the sternum, the 12 thoracic vertebrae and their disks) from 3.0 onto 4.0
// (least squares on their centroids: 3.0 mm rms left, from 18 mm before). Checked after the move: 93%
// of 4.0's segmental bronchi and 94% of its pulmonary vessels fall inside the lobes, 0.6% of the
// ribs and none of the intercostal muscles or the liver do (before the move: 88%, 16% and 20%).
export const LUNG_FROM_V3 = {
  release: '20110915', zip: 'BodyParts3D_3.0_obj_99.zip',
  transform: [[0.98114, 0.00602, 0.00283, -2.40115], [-0.00039, 1.01665, -0.01219, 16.69791], [-0.0003, -0.03318, 0.97954, 5.0314]],
  left: ['FMA7370', 'FMA7371'], right: ['FMA7333', 'FMA7383', 'FMA7337'],
};

export const ORGANS = [
  // ---- heart and vessels (valves before the walls they sit in; the chambers' cavities are left out: they are the blood, not the heart)
  { id: 'aortic-valve', name: 'Aortic valve', system: 'heart', color: '#e6d3a8', parts: /cusp of aortic valve$/, budget: 500, names: ['aortic valve'], pl: ['zastawka aortalna'] },
  { id: 'pulmonary-valve', name: 'Pulmonary valve', system: 'heart', color: '#e6d3a8', parts: /cusp of pulmonary valve$/, budget: 500, names: ['pulmonary valve'], pl: ['zastawka pnia płucnego', 'zastawka płucna'] },
  { id: 'mitral-valve', name: 'Mitral valve', system: 'heart', color: '#e6d3a8', parts: /leaflet of mitral valve$/, budget: 700, names: ['mitral valve', 'bicuspid valve'], pl: ['zastawka mitralna', 'zastawka dwudzielna'] },
  { id: 'tricuspid-valve', name: 'Tricuspid valve', system: 'heart', color: '#e6d3a8', parts: /leaflet of tricuspid valve$/, budget: 700, names: ['tricuspid valve'], pl: ['zastawka trójdzielna'] },
  { id: 'left-atrium', name: 'Left atrium', system: 'heart', color: '#c9584c', parts: /^wall of left atrium$/, budget: 2000, names: ['left atrium', 'atrium', 'atria', 'heart'], pl: ['lewy przedsionek', 'przedsionek', 'serce'] },
  { id: 'right-atrium', name: 'Right atrium', system: 'heart', color: '#c9584c', parts: /^wall of right atrium$/, budget: 2500, names: ['right atrium', 'atrium', 'atria', 'heart'], also: ['sa node', 'sinoatrial node', 'pacemaker', 'av node'], pl: ['prawy przedsionek', 'przedsionek', 'serce'] },
  { id: 'ventricles', name: 'Ventricles', system: 'heart', color: '#b23f37', parts: /^wall of ventricle$|papillary muscle/, budget: 5000, names: ['ventricle', 'ventricles', 'left ventricle', 'right ventricle', 'heart'], also: ['stroke volume', 'cardiac output', 'heart muscle', 'myocardium'], pl: ['komora', 'komory', 'serce'] },
  { id: 'coronary-arteries', name: 'Coronary arteries', system: 'heart', color: ART, parts: /^coronary artery$/, budget: 2500, names: ['coronary artery', 'coronary arteries'], pl: ['tętnica wieńcowa', 'tętnice wieńcowe'] },
  { id: 'aorta', name: 'Aorta', system: 'heart', color: ART, parts: /^aorta$/, budget: 2000, names: ['aorta'], pl: ['aorta'] },
  { id: 'vena-cava', name: 'Venae cavae', system: 'heart', color: VEIN, parts: /^(superior|inferior) vena cava$/, budget: 1200, names: ['vena cava', 'venae cavae', 'superior vena cava', 'inferior vena cava'], pl: ['żyła główna', 'żyły główne'] },
  { id: 'pulmonary-arteries', name: 'Pulmonary arteries', system: 'heart', color: VEIN, parts: /^(pulmonary trunk|pulmonary artery)$/, budget: 4500, names: ['pulmonary artery', 'pulmonary arteries', 'pulmonary trunk'], pl: ['tętnica płucna', 'tętnice płucne', 'pień płucny'], note: 'Blue: they carry blood low in oxygen, from the heart to the lungs.' },
  { id: 'pulmonary-veins', name: 'Pulmonary veins', system: 'heart', color: ART, parts: /^pulmonary vein$/, budget: 3500, names: ['pulmonary vein', 'pulmonary veins'], pl: ['żyła płucna', 'żyły płucne'], note: 'Red: they carry blood rich in oxygen, from the lungs to the heart.' },
  { id: 'carotid-arteries', name: 'Carotid arteries', system: 'heart', color: ART, parts: /^(common|internal|external) carotid artery$/, budget: 900, names: ['carotid artery', 'carotid arteries', 'carotid'], also: ['carotid sinus', 'carotid body'], pl: ['tętnica szyjna', 'tętnice szyjne'] },
  { id: 'portal-vein', name: 'Portal vein', system: 'heart', color: VEIN, parts: /^(hepatic )?portal vein$/, budget: 1800, names: ['portal vein', 'hepatic portal vein'], also: ['first-pass metabolism', 'first pass metabolism', 'first-pass effect'], pl: ['żyła wrotna'] },
  { id: 'arteries', name: 'Arteries', system: 'heart', color: ART, parts: /^(systemic artery|artery)$/, budget: 22000, wide: true, names: ['artery', 'arteries'], also: ['arteriole'], pl: ['tętnica', 'tętnice'] },
  { id: 'veins', name: 'Veins', system: 'heart', color: VEIN, parts: /^(systemic vein|vein|cardiac vein|venous tree organ)$/, not: /^cavity of/, budget: 18000, wide: true, names: ['vein', 'veins'], also: ['venule'], pl: ['żyła', 'żyły'] },

  // ---- lungs and airways
  { id: 'lung-left', name: 'Left lung', system: 'lungs', color: '#e8a7a3', v3: 'left', budget: 4500, names: ['lung', 'lungs', 'left lung'], also: ['alveolus', 'alveoli', 'pleura', 'pleural space', 'pneumothorax'], pl: ['płuco', 'płuca'], approx: 'lungs' },
  { id: 'lung-right', name: 'Right lung', system: 'lungs', color: '#e8a7a3', v3: 'right', budget: 5000, names: ['lung', 'lungs', 'right lung'], also: ['alveolus', 'alveoli', 'pleura', 'pleural space', 'pneumothorax'], pl: ['płuco', 'płuca'], approx: 'lungs' },
  { id: 'trachea', name: 'Trachea', system: 'lungs', color: '#d9cab5', parts: /^trachea$/, budget: 900, names: ['trachea', 'windpipe'], pl: ['tchawica'] },
  { id: 'bronchi', name: 'Bronchi', system: 'lungs', color: '#d9cab5', parts: /^tracheobronchial tree$/, budget: 5000, names: ['bronchus', 'bronchi', 'bronchial tree'], also: ['bronchiole', 'bronchioles'], pl: ['oskrzele', 'oskrzela'] },
  { id: 'larynx', name: 'Larynx', system: 'lungs', color: '#d9cab5', parts: /^(thyroid cartilage|cricoid cartilage|arytenoid cartilage|epiglottis|corniculate cartilage|cuneiform cartilage)$/, budget: 1500, names: ['larynx', 'voice box'], also: ['vocal cords', 'epiglottis'], pl: ['krtań'] },
  { id: 'diaphragm', name: 'Diaphragm', system: 'lungs', color: '#a9574b', parts: /^diaphragm$/, budget: 4000, names: ['diaphragm'], pl: ['przepona'] },

  // ---- gut, liver, pancreas
  { id: 'esophagus', name: 'Oesophagus', system: 'gut', color: '#d4907c', parts: /^esophagus$/, budget: 700, names: ['esophagus', 'oesophagus', 'gullet'], pl: ['przełyk'] },
  { id: 'stomach', name: 'Stomach', system: 'gut', color: '#dc9b7d', parts: /^stomach$/, budget: 1800, names: ['stomach'], also: ['stomach acid', 'gastric acid'], pl: ['żołądek'] },
  { id: 'small-intestine', name: 'Small intestine', system: 'gut', color: '#e3ad86', parts: /^small intestine$/, not: /^ileocecal junction$/, budget: 7000, names: ['small intestine', 'small bowel', 'duodenum', 'jejunum', 'ileum'], also: ['villus', 'villi', 'chylomicron'], pl: ['jelito cienkie', 'dwunastnica'] },
  { id: 'large-intestine', name: 'Large intestine', system: 'gut', color: '#c58b62', parts: /^(large intestine|appendix)$/, not: /^taenia /, budget: 4500, names: ['large intestine', 'colon', 'large bowel', 'rectum'], also: ['gut bacteria', 'appendix'], pl: ['jelito grube', 'okrężnica'] },
  { id: 'liver', name: 'Liver', system: 'gut', color: '#99493b', parts: /^(hepatovenous segment [ivx]+|caudate lobe of liver)$/, budget: 6000, names: ['liver'], also: ['hepatocyte'], pl: ['wątroba'] },
  { id: 'gallbladder', name: 'Gallbladder and bile ducts', system: 'gut', color: '#5f9a4e', parts: /^(gallbladder|cystic duct|common hepatic duct|common bile duct)$/, budget: 900, names: ['gallbladder', 'gall bladder', 'bile duct'], also: ['bile'], pl: ['pęcherzyk żółciowy'] },
  { id: 'pancreas', name: 'Pancreas', system: 'gut', color: '#e0b66d', systems: ['gut', 'glands'], parts: /^pancreas$/, not: /^(parenchyma of pancreas|pancreatic duct|pancreatic duct tree)$/, budget: 1600, names: ['pancreas'], also: ['islet', 'islets of langerhans', 'beta cell', 'insulin', 'glucagon', 'digestive enzyme'], pl: ['trzustka'] },

  // ---- kidneys and urinary tract
  { id: 'kidney-left', name: 'Left kidney', system: 'kidneys', color: '#a5503e', parts: /^left kidney$/, budget: 1600, names: ['kidney', 'kidneys', 'left kidney'], also: ['nephron', 'glomerulus', 'renal tubule', 'kidney tubule', 'renin'], pl: ['nerka', 'nerki'] },
  { id: 'kidney-right', name: 'Right kidney', system: 'kidneys', color: '#a5503e', parts: /^right kidney$/, budget: 1600, names: ['kidney', 'kidneys', 'right kidney'], also: ['nephron', 'glomerulus', 'renal tubule', 'kidney tubule', 'renin'], pl: ['nerka', 'nerki'] },
  { id: 'ureters', name: 'Ureters', system: 'kidneys', color: '#d6ae5e', parts: /^(left|right) ureter$/, budget: 900, names: ['ureter', 'ureters'], pl: ['moczowód', 'moczowody'] },
  { id: 'bladder', name: 'Urinary bladder', system: 'kidneys', color: '#d79a6e', parts: /^urinary bladder$/, budget: 400, names: ['bladder', 'urinary bladder'], pl: ['pęcherz moczowy'] },
  { id: 'urethra', name: 'Urethra', system: 'kidneys', color: '#d6ae5e', parts: /^urethra$/, budget: 300, names: ['urethra'], pl: ['cewka moczowa'] },

  // ---- brain and nerves
  { id: 'hypothalamus', name: 'Hypothalamus', system: 'nerves', color: '#d98f6e', systems: ['nerves', 'glands'], parts: /^(hypothalamus|tuber cinereum|mammillary body)$/, budget: 700, names: ['hypothalamus'], also: ['osmoreceptor'], pl: ['podwzgórze'] },
  { id: 'cerebrum', name: 'Cerebrum', system: 'nerves', color: '#ddbcb0', parts: /^(telencephalon|thalamus)$/, not: /ventricle|choroid plexus|^cavity/, budget: 16000, names: ['cerebrum', 'brain', 'cerebral cortex', 'cerebral hemisphere'], pl: ['mózg', 'kresomózgowie', 'kora mózgowa'] },
  { id: 'cerebellum', name: 'Cerebellum', system: 'nerves', color: '#cfa596', parts: /^cerebellum$/, budget: 4000, names: ['cerebellum', 'brain'], pl: ['móżdżek'] },
  { id: 'brainstem', name: 'Brainstem', system: 'nerves', color: '#d6b09f', parts: /^brainstem$/, not: /ventricle|aqueduct/, budget: 2500, names: ['brainstem', 'brain stem', 'medulla oblongata', 'pons', 'midbrain'], also: ['vasomotor centre', 'respiratory centre'], pl: ['pień mózgu', 'rdzeń przedłużony'] },
  { id: 'spinal-cord', name: 'Spinal cord', system: 'nerves', color: '#e7cb63', make: 'spinal-cord', approx: 'spinal-cord', budget: 2000, names: ['spinal cord'], pl: ['rdzeń kręgowy'] },
  { id: 'optic-nerves', name: 'Optic nerves', system: 'nerves', color: '#e7cb63', parts: /^(optic nerve|optic chiasm|optic tract)$/, budget: 700, names: ['optic nerve', 'optic nerves'], pl: ['nerw wzrokowy'] },
  // (from Z-Anatomy, `za`: components/body/zanatomy.js; its nerves are curves, drawn as tubes)
  { id: 'vagus-nerves', name: 'Vagus nerves', system: 'nerves', color: '#e7cb63', za: { in: /^7: Nervous system & Sense organs$/, path: /(^| \/ )Vagus nerve \(X\)\.[lr]$/ }, budget: 1500, names: ['vagus nerve', 'vagus nerves', 'vagus', 'cranial nerve x', 'tenth cranial nerve'], also: ['vagal tone', 'vagal stimulation', 'inflammatory reflex', 'cholinergic anti-inflammatory pathway'], pl: ['nerw błędny', 'nerwy błędne'], approx: 'z-anatomy' },
  { id: 'sympathetic-trunks', name: 'Sympathetic trunks', system: 'nerves', color: '#e2b552', za: { in: /^7: Nervous system & Sense organs$/, path: /(^| \/ )(Sympathetic trunk|Ganglia of sympathetic trunk|Sympathetic nerves)\.[lr]$/ }, budget: 1500, names: ['sympathetic trunk', 'sympathetic trunks', 'sympathetic chain', 'sympathetic ganglia', 'sympathetic ganglion'], also: ['sympathetic nervous system', 'sympathetic nerve', 'sympathetic nerves', 'fight or flight', 'fight-or-flight'], pl: ['pień współczulny', 'pnie współczulne', 'układ współczulny'], approx: 'z-anatomy' },
  { id: 'cranial-nerves', name: 'Cranial nerves', system: 'nerves', color: '#e7cb63', za: { in: /^Cranial nerves$/, type: 'curve', not: /(^| \/ )Optic nerve \(II\)\.[lr]$/ }, budget: 2500, names: ['cranial nerve', 'cranial nerves', 'facial nerve', 'trigeminal nerve', 'hypoglossal nerve', 'glossopharyngeal nerve', 'accessory nerve', 'oculomotor nerve'], pl: ['nerwy czaszkowe', 'nerw czaszkowy', 'nerw twarzowy', 'nerw trójdzielny'], approx: 'z-anatomy' },
  { id: 'spinal-nerves', name: 'Nerves of the trunk and limbs', system: 'nerves', color: '#ecd27a', za: { in: /^7: Nervous system & Sense organs$/, type: 'curve', path: /(nerve|nerves|plexus|branch|branches|Cauda equina)[^/]*$/i, not: /Central canal|Ciliary body|root of spinal nerve|digital/ }, budget: 8000, wide: true, names: ['nerve', 'nerves', 'peripheral nerve', 'peripheral nerves', 'peripheral nervous system', 'spinal nerve', 'spinal nerves', 'sciatic nerve', 'median nerve', 'ulnar nerve', 'radial nerve', 'femoral nerve', 'brachial plexus', 'lumbar plexus', 'sacral plexus', 'intercostal nerve', 'intercostal nerves', 'cauda equina'], also: ['motor nerve', 'sensory nerve', 'nerve fibre', 'nerve fiber'], pl: ['nerw', 'nerwy', 'nerwy obwodowe', 'nerwy rdzeniowe', 'nerw kulszowy', 'splot ramienny'], approx: 'z-anatomy' },

  // ---- hormone glands
  { id: 'pituitary', name: 'Pituitary gland', system: 'glands', color: '#b977a6', parts: /^pituitary gland$/, budget: 500, names: ['pituitary gland', 'pituitary', 'hypophysis'], also: ['acth', 'tsh', 'adh', 'growth hormone'], pl: ['przysadka', 'przysadka mózgowa'] },
  { id: 'thyroid', name: 'Thyroid gland', system: 'glands', color: '#a8506a', make: 'thyroid', names: ['thyroid gland', 'thyroid'], also: ['thyroid hormone', 'thyroxine', 't4', 't3'], pl: ['tarczyca', 'gruczoł tarczowy'], approx: 'thyroid' },
  { id: 'adrenals', name: 'Adrenal glands', system: 'glands', color: '#d9a441', parts: /^(left|right) adrenal gland$/, budget: 1400, names: ['adrenal gland', 'adrenal glands', 'adrenal', 'adrenals', 'suprarenal gland'], also: ['adrenal cortex', 'adrenal medulla', 'cortisol', 'aldosterone'], pl: ['nadnercze', 'nadnercza'] },
  { id: 'pineal', name: 'Pineal gland', system: 'glands', color: '#b48bb3', parts: /^pineal body$/, budget: 200, names: ['pineal gland', 'pineal body', 'pineal'], also: ['melatonin'], pl: ['szyszynka'] },
  { id: 'testes', name: 'Testes', system: 'glands', color: '#d1a2b0', parts: /^(left|right) testis$/, budget: 500, names: ['testis', 'testes', 'testicle', 'testicles'], also: ['testosterone'], pl: ['jądro', 'jądra'] },
  { id: 'prostate', name: 'Prostate', system: 'glands', color: '#c08585', parts: /^prostate$/, budget: 300, names: ['prostate', 'prostate gland'], pl: ['prostata', 'gruczoł krokowy'] },

  // ---- immune organs
  { id: 'thymus', name: 'Thymus', system: 'immune', color: '#8fbf8a', parts: /^(left|right) lobe of thymus$/, budget: 700, names: ['thymus'], also: ['t cell', 't-cell', 't cells'], pl: ['grasica'] },
  { id: 'spleen', name: 'Spleen', system: 'immune', color: '#86476a', parts: /^spleen$/, budget: 900, names: ['spleen'], pl: ['śledziona'] },
  // the lymph nodes, by region (from Z-Anatomy: components/body/zanatomy.js; named groups of nodes, each node a small ellipsoid)
  { id: 'lymph-nodes-neck', name: 'Lymph nodes of the head and neck', system: 'immune', color: '#7fbf6a', za: { in: /^6: Lymphoid organs$/, path: /^(Lymph nodes of head|Facial nodes|Deep parotid nodes|Lymph nodes of neck|Anterior cervical nodes|Lateral cervical nodes|Deep anterior cervical nodes|Superior deep lateral nodes|Inferior deep lateral cervical nodes)\.g \/ /, grow: 6 }, budget: 2500, names: ['lymph node', 'lymph nodes', 'lymph gland', 'lymph glands', 'lymphatic system', 'cervical lymph nodes', 'cervical nodes', 'submandibular lymph nodes', 'neck lymph nodes'], also: ['lymph', 'lymphatic', 'lymphatic vessel', 'lymphatic vessels', 'germinal centre', 'germinal center', 'high endothelial venule', 'swollen lymph nodes', 'lymphadenopathy'], pl: ['węzeł chłonny', 'węzły chłonne', 'układ chłonny', 'układ limfatyczny', 'węzły chłonne szyjne'], approx: 'z-anatomy' },
  { id: 'lymph-nodes-axillary', name: 'Lymph nodes of the armpit and arm', system: 'immune', color: '#7fbf6a', za: { in: /^6: Lymphoid organs$/, path: /^(Axillary nodes|Lymph nodes of upper limb)\.g \/ /, grow: 6 }, budget: 2000, names: ['lymph node', 'lymph nodes', 'lymph gland', 'lymph glands', 'lymphatic system', 'axillary lymph nodes', 'axillary nodes', 'axillary lymph node'], also: ['lymph', 'lymphatic', 'lymphatic vessel', 'lymphatic vessels', 'germinal centre', 'germinal center', 'high endothelial venule', 'swollen lymph nodes', 'lymphadenopathy'], pl: ['węzeł chłonny', 'węzły chłonne', 'układ chłonny', 'układ limfatyczny', 'węzły chłonne pachowe'], approx: 'z-anatomy' },
  { id: 'lymph-nodes-chest', name: 'Lymph nodes of the chest', system: 'immune', color: '#7fbf6a', za: { in: /^6: Lymphoid organs$/, path: /^(Mediastinal lymph nodes|Parietal thoracic lymph nodes|Pulmonary lymph nodes)\.g \/ /, grow: 6 }, budget: 2500, names: ['lymph node', 'lymph nodes', 'lymph gland', 'lymph glands', 'lymphatic system', 'mediastinal lymph nodes', 'mediastinal nodes', 'hilar lymph nodes', 'tracheobronchial lymph nodes'], also: ['lymph', 'lymphatic', 'lymphatic vessel', 'lymphatic vessels', 'germinal centre', 'germinal center', 'high endothelial venule', 'swollen lymph nodes', 'lymphadenopathy'], pl: ['węzeł chłonny', 'węzły chłonne', 'układ chłonny', 'układ limfatyczny', 'węzły chłonne śródpiersiowe'], approx: 'z-anatomy' },
  { id: 'lymph-nodes-abdomen', name: 'Lymph nodes of the abdomen', system: 'immune', color: '#7fbf6a', za: { in: /^6: Lymphoid organs$/, path: /^(Visceral abdominal lymph nodes|Parietal abdominal lymph nodes|Superior mesenteric nodes|Inferior mesenteric nodes|Pancreatic nodes|Pancreaticoduodenal nodes|Pyloric nodes|Hepatic nodes|Left lumbar nodes|Right lumbar nodes)\.g \/ /, grow: 6 }, budget: 3000, names: ['lymph node', 'lymph nodes', 'lymph gland', 'lymph glands', 'lymphatic system', 'mesenteric lymph nodes', 'mesenteric nodes', 'para-aortic lymph nodes', 'coeliac lymph nodes', 'celiac lymph nodes'], also: ['lymph', 'lymphatic', 'lymphatic vessel', 'lymphatic vessels', 'germinal centre', 'germinal center', 'high endothelial venule', 'swollen lymph nodes', 'lymphadenopathy', 'peyer\'s patches', 'gut-associated lymphoid tissue', 'galt'], pl: ['węzeł chłonny', 'węzły chłonne', 'układ chłonny', 'układ limfatyczny', 'węzły chłonne krezkowe'], approx: 'z-anatomy' },
  { id: 'lymph-nodes-pelvis', name: 'Lymph nodes of the pelvis and leg', system: 'immune', color: '#7fbf6a', za: { in: /^6: Lymphoid organs$/, path: /^(Common iliac nodes|External iliac nodes|Internal iliac nodes|Visceral pelvic lymph nodes|Paravesical nodes|Gluteal nodes|Superficial inguinal nodes|Deep inguinal nodes|Popliteal nodes|Lymph nodes of lower limb)\.g \/ /, grow: 6 }, budget: 2500, names: ['lymph node', 'lymph nodes', 'lymph gland', 'lymph glands', 'lymphatic system', 'inguinal lymph nodes', 'inguinal nodes', 'iliac lymph nodes', 'popliteal lymph nodes', 'groin lymph nodes'], also: ['lymph', 'lymphatic', 'lymphatic vessel', 'lymphatic vessels', 'germinal centre', 'germinal center', 'high endothelial venule', 'swollen lymph nodes', 'lymphadenopathy'], pl: ['węzeł chłonny', 'węzły chłonne', 'układ chłonny', 'układ limfatyczny', 'węzły chłonne pachwinowe'], approx: 'z-anatomy' },
  { id: 'tonsils', name: 'Palatine tonsils', system: 'immune', color: '#9fcf7f', za: { in: /^6: Lymphoid organs$/, path: /^(Pharyngeal lymphoid ring)\.g \/ /, grow: 6 }, budget: 400, names: ['tonsil', 'tonsils', 'palatine tonsil', 'palatine tonsils'], also: ['tonsillitis'], pl: ['migdałek', 'migdałki', 'migdałek podniebienny'], approx: 'z-anatomy' },

  // ---- skeleton
  { id: 'skull', name: 'Skull', system: 'skeleton', parts: /^skull$/, not: /tooth|cartilage/, budget: 7000, names: ['skull', 'cranium'], pl: ['czaszka'] },
  { id: 'spine', name: 'Spine', system: 'skeleton', parts: /^(vertebral column|sacrum|coccyx)$/, budget: 7000, names: ['spine', 'vertebral column', 'vertebra', 'vertebrae', 'backbone'], pl: ['kręgosłup', 'kręg'] },
  { id: 'rib-cage', name: 'Rib cage', system: 'skeleton', parts: /^(rib|sternum|costal cartilage)$/, budget: 6000, names: ['rib cage', 'ribcage', 'rib', 'ribs', 'sternum', 'breastbone'], also: ['chest wall'], pl: ['klatka piersiowa', 'żebro', 'żebra', 'mostek'] },
  { id: 'shoulder-girdle', name: 'Collarbones and shoulder blades', system: 'skeleton', parts: /^(clavicle|scapula)$/, budget: 2500, names: ['clavicle', 'collarbone', 'scapula', 'shoulder blade'], pl: ['obojczyk', 'łopatka'] },
  { id: 'arm-bones', name: 'Arm bones', system: 'skeleton', parts: /^(humerus|radius|ulna)$/, budget: 2000, names: ['humerus', 'radius', 'ulna'], pl: ['kość ramienna'] },
  { id: 'hand-bones', name: 'Hand bones', system: 'skeleton', parts: /^(carpal bone|metacarpal bone|phalanx of finger)$/, budget: 3000, names: ['carpal bone', 'metacarpal'], pl: [] },
  { id: 'pelvis', name: 'Pelvis', system: 'skeleton', parts: /^hip bone$/, budget: 2500, names: ['pelvis', 'hip bone'], pl: ['miednica'] },
  { id: 'leg-bones', name: 'Leg bones', system: 'skeleton', parts: /^(femur|patella|tibia|fibula)$/, budget: 2500, names: ['femur', 'thigh bone', 'tibia', 'fibula', 'patella', 'kneecap'], pl: ['kość udowa'] },
  { id: 'foot-bones', name: 'Foot bones', system: 'skeleton', parts: /^(tarsal bone|metatarsal bone|phalanx of toe)$/, budget: 3000, names: ['tarsal bone', 'metatarsal'], pl: [] },

  // ---- the skin: the body's outline, for finding one's way (always drawn faint, whatever is covered)
  { id: 'skin', name: 'Skin', system: 'skin', parts: /^skin$/, budget: 14000, names: ['skin'], also: ['sebaceous gland', 'hair follicle', 'sweat gland', 'epidermis', 'dermis'], pl: ['skóra'], context: true },
];

// How the parts BodyParts3D lacks were made (shown on the organ's card, and in the credits)
export const APPROX = {
  lungs: 'The lungs’ outer surface is missing from BodyParts3D 4.0: these lobes are from its release 3.0, moved into this body by the best fit of 49 bones present in both (3 mm left over). 93% of this body’s bronchi and lung vessels fall inside them.',
  'spinal-cord': 'BodyParts3D has no spinal cord: this one is drawn here as a tube down the middle of this body’s own vertebral canal, from the medulla oblongata to the disc between the 1st and 2nd lumbar vertebrae, as wide as textbooks give it (13 mm at the neck’s enlargement, 10 mm in the chest). Its path is right, its surface simplified.',
  'z-anatomy': 'BodyParts3D has none of these: they are from Z-Anatomy (CC BY-SA 4.0), an atlas built on BodyParts3D with what it lacks added by hand. Its parts are moved into this body by the shift that lays its organs on these (exact for the kidneys and the spleen), then by how far this body’s bones and vessels lie from Z-Anatomy’s around each point, so that a node keeps its place by its vessel and a nerve follows its bones. Checked: half the nodes lie within 6 mm of the vessel they lie by in Z-Anatomy (2 mm there), none inside a bone, all under the skin. Each node is drawn as a 6 mm ball (real ones are 2 mm to 2 cm), each nerve as a smooth tube along its course; the small nerves of the fingers and toes are left out.',
  thyroid: 'BodyParts3D has no thyroid gland: this one is drawn here from textbook measurements (lobes about 5 cm long, the isthmus over the 2nd to 4th rings of the trachea, the upper poles at the thyroid cartilage, the lower ones at the 5th–6th ring), around this body’s own trachea and larynx. Its place is right, its shape only approximate.',
};

export const organById = id => ORGANS.find(o => o.id === id) || null;
const norm = s => String(s || '').trim().toLowerCase();

// The glossary entry that means this name (the term, an alias, then a native name), as terms.js findTerm
function find(glossary, name) {
  const n = norm(name);
  if (!n) return null;
  return glossary.find(t => norm(t.term) === n || (t.aliases || []).some(a => norm(a) === n))
    || glossary.find(t => String(t.native || '').split(/[(),;/]+/).some(a => norm(a) === n)) || null;
}

// What a topic covers of the body: per organ { covered, terms: [glossary entries that name it],
// related: [entries for things in it], skills: [{ id, level }] (from anatomy.json), why }.
//   glossary: parsed entries ({ term, aliases, native }); levelOf(skillId) -> number | null;
//   links: the topic's anatomy.json (or null)
export function coverage(glossary, levelOf, links) {
  const gl = glossary || [], L = links || {}, out = {};
  for (const o of ORGANS) {
    // (anatomy.json is written by hand: a link that is not a list counts for nothing, linkProblems says so)
    const pick = names => [...new Set((Array.isArray(names) ? names : []).map(n => find(gl, n)).filter(Boolean))];
    const own = pick([...(o.names || []), ...(o.pl || [])]);
    const extra = pick((L.terms || {})[o.id]);
    const related = pick(o.also).filter(e => !own.includes(e) && !extra.includes(e));
    const sk = (L.skills || {})[o.id];
    const skills = (Array.isArray(sk) ? sk : []).map(id => ({ id: String(id), level: levelOf ? levelOf(String(id)) : null }));
    const taught = skills.filter(s => (s.level || 0) >= 1);
    const terms = [...own, ...extra.filter(e => !own.includes(e))];
    const why = terms.length ? 'term' : related.length ? 'related' : taught.length ? 'skill' : null;
    out[o.id] = { covered: !!why, terms, related, skills, why };
  }
  return out;
}

// anatomy.json's problems, for `bin/learn anatomy status` and `bin/learn check`: unknown organ ids,
// terms not in the glossary, skills not in the tree.
export function linkProblems(links, glossary, skillExists) {
  const out = [];
  if (!links) return out;
  if (typeof links !== 'object' || Array.isArray(links)) return ['anatomy.json is not an object'];
  for (const k of Object.keys(links)) if (!['terms', 'skills', 'seen', 'note'].includes(k)) out.push(`unknown key "${k}" (terms, skills, seen, note)`);
  for (const [key, label] of [['terms', 'term'], ['skills', 'skill']]) {
    const m = links[key];
    if (m == null) continue;
    if (typeof m !== 'object' || Array.isArray(m)) { out.push(`${key} should be { "<organ id>": [ … ] }`); continue; }
    for (const [id, list] of Object.entries(m)) {
      if (!organById(id)) out.push(`${key}: no organ "${id}" (bin/learn anatomy organs lists them)`);
      if (!Array.isArray(list)) { out.push(`${key}.${id} should be a list`); continue; }
      for (const x of list) {
        if (label === 'term' && !find(glossary || [], x)) out.push(`terms.${id}: "${x}" is not in the glossary`);
        if (label === 'skill' && skillExists && !skillExists(String(x))) out.push(`skills.${id}: no skill ${x} in the tree`);
      }
    }
  }
  if (links.seen != null && !Array.isArray(links.seen)) out.push('seen should be a list of organ ids');
  return out;
}
