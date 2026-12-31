// The organs of the 3D body (Notebook → Body, components/body/web/body.js) and which of them a topic has covered.
// Shared by the page and by `bin/learn anatomy` (components/body/server/anatomy.js, via require). No DOM.
//
// ORGANS says, for each organ: its system, which BodyParts3D parts make it (`parts`: a regular
// expression over the FMA concept names each part belongs to, as the source's parts lists give them,
// lowercased; `not`: concepts that keep a part out), its share of the triangles (`budget`, which
// components/body/server/anatomy.js multiplies by its DETAIL), and the names that mean it in a glossary (`names`: the
// organ itself, in English and Polish; `also`: the things inside it, whose term means the organ was
// taught too: an alveolus is in a lung). A part goes to the
// first organ that takes it, so the specific organs come before the catch-alls (arteries, veins).
//
// Covered: an organ is covered in a topic when its glossary has a term for it (one of `names` or
// `also`, matched like any lookup: the term, an alias or a native name), or when a skill that
// anatomy.json links to it is at level 1 or more. anatomy.json (in the topic folder, optional; kept
// by the maintenance run, never the tutor: docs/formats.md) adds links the names can't find:
//   { "terms": { "<organ id>": ["term", …] }, "skills": { "<organ id>": ["2.5", …] },
//     "seen": ["<organ id>", …],   (seen: the organs a run has already reported, `anatomy status --mark`)
//     "views": [ … ],              (the topic's own views, for its lessons: VIEWS below says what one is)
//     "animations": [ … ] }        (views in steps, for a mechanism: ANIMATIONS below)

export const SYSTEMS = [
  { id: 'heart', name: 'Heart and vessels', color: '#c0443a' },
  { id: 'lungs', name: 'Lungs and airways', color: '#e0928c' },
  { id: 'gut', name: 'Gut, liver, pancreas', color: '#c98d4e' },
  { id: 'kidneys', name: 'Kidneys and urinary tract', color: '#b5654a' },
  { id: 'nerves', name: 'Brain and nerves', color: '#e2c25a' },
  { id: 'glands', name: 'Hormone glands', color: '#a77bd0' },
  { id: 'reproductive', name: 'Reproductive organs', color: '#c96f8e' },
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
  { id: 'aortic-valve', name: 'Aortic valve', system: 'heart', color: '#e6d3a8', parts: /cusp of aortic valve$/, budget: 500, names: ['aortic valve'], pl: ['zastawka aortalna'], hra: /\/ VH_F_aortic_valve$/ },
  { id: 'pulmonary-valve', name: 'Pulmonary valve', system: 'heart', color: '#e6d3a8', parts: /cusp of pulmonary valve$/, budget: 500, names: ['pulmonary valve'], pl: ['zastawka pnia płucnego', 'zastawka płucna'], hra: /\/ VH_F_pulmonary_valve$/ },
  { id: 'mitral-valve', name: 'Mitral valve', system: 'heart', color: '#e6d3a8', parts: /leaflet of mitral valve$/, budget: 700, names: ['mitral valve', 'bicuspid valve'], pl: ['zastawka mitralna', 'zastawka dwudzielna'], hra: /\/ VH_F_mitral_valve$/ },
  { id: 'tricuspid-valve', name: 'Tricuspid valve', system: 'heart', color: '#e6d3a8', parts: /leaflet of tricuspid valve$/, budget: 700, names: ['tricuspid valve'], pl: ['zastawka trójdzielna'], hra: /\/ VH_F_tricuspid_valve$/ },
  { id: 'left-atrium', name: 'Left atrium', system: 'heart', color: '#c9584c', parts: /^wall of left atrium$/, budget: 2000, names: ['left atrium', 'atrium', 'atria', 'heart'], pl: ['lewy przedsionek', 'przedsionek', 'serce'], hra: /\/ VH_F_left_cardiac_atrium$/ },
  { id: 'right-atrium', name: 'Right atrium', system: 'heart', color: '#c9584c', parts: /^wall of right atrium$/, budget: 2500, names: ['right atrium', 'atrium', 'atria', 'heart'], also: ['sa node', 'sinoatrial node', 'pacemaker', 'av node'], pl: ['prawy przedsionek', 'przedsionek', 'serce'], hra: /\/ VH_F_right_cardiac_atrium$/ },
  { id: 'ventricles', name: 'Ventricles', system: 'heart', color: '#b23f37', parts: /^wall of ventricle$|papillary muscle/, budget: 5000, names: ['ventricle', 'ventricles', 'left ventricle', 'right ventricle', 'heart'], also: ['stroke volume', 'cardiac output', 'heart muscle', 'myocardium'], pl: ['komora', 'komory', 'serce'], hra: /\/ VH_F_(left_ventricle|right_ventricle|interventricular_septum)$|\/ VH_F_papillary_muscle_of_heart \// },
  { id: 'coronary-arteries', name: 'Coronary arteries', system: 'heart', color: ART, parts: /^coronary artery$/, budget: 2500, names: ['coronary artery', 'coronary arteries'], pl: ['tętnica wieńcowa', 'tętnice wieńcowe'], hra: /\/ VH_F_arteries_of_heart \/ VH_F_(left|right|diagonal|posterior)_/ },
  { id: 'aorta', name: 'Aorta', system: 'heart', color: ART, parts: /^aorta$/, budget: 2000, names: ['aorta'], pl: ['aorta'], hra: /\/ VH_F_aorta \/ VH_F_(aortic_arch|ascending_aorta|descending_aorta)/ },
  { id: 'vena-cava', name: 'Venae cavae', system: 'heart', color: VEIN, parts: /^(superior|inferior) vena cava$/, budget: 1200, names: ['vena cava', 'venae cavae', 'superior vena cava', 'inferior vena cava'], pl: ['żyła główna', 'żyły główne'], hra: /\/ VH_F_vena_cava \// },
  { id: 'pulmonary-arteries', name: 'Pulmonary arteries', system: 'heart', color: VEIN, parts: /^(pulmonary trunk|pulmonary artery)$/, budget: 4500, names: ['pulmonary artery', 'pulmonary arteries', 'pulmonary trunk'], pl: ['tętnica płucna', 'tętnice płucne', 'pień płucny'], note: 'Blue: they carry blood low in oxygen, from the heart to the lungs.', hra: /\/ VH_F_pulmonary_artery \// },
  { id: 'pulmonary-veins', name: 'Pulmonary veins', system: 'heart', color: ART, parts: /^pulmonary vein$/, budget: 3500, names: ['pulmonary vein', 'pulmonary veins'], pl: ['żyła płucna', 'żyły płucne'], note: 'Red: they carry blood rich in oxygen, from the lungs to the heart.', hra: /\/ VH_F_pulmonary_vein \// },
  { id: 'carotid-arteries', name: 'Carotid arteries', system: 'heart', color: ART, parts: /^(common|internal|external) carotid artery$/, budget: 900, names: ['carotid artery', 'carotid arteries', 'carotid'], also: ['carotid sinus', 'carotid body'], pl: ['tętnica szyjna', 'tętnice szyjne'], hra: /\/ VH_F_left_common_carotid_artery \// },
  { id: 'portal-vein', name: 'Portal vein', system: 'heart', color: VEIN, parts: /^(hepatic )?portal vein$/, budget: 1800, names: ['portal vein', 'hepatic portal vein'], also: ['first-pass metabolism', 'first pass metabolism', 'first-pass effect'], pl: ['żyła wrotna'], hra: /\/ VH_F_(hepatic_portal_vein|right_branch_of_portal_vein|left_branch_of_portal_vein)$/ },
  { id: 'arteries', name: 'Arteries', system: 'heart', color: ART, parts: /^(systemic artery|artery)$/, budget: 22000, wide: true, names: ['artery', 'arteries'], also: ['arteriole'], pl: ['tętnica', 'tętnice'], hra: /VH_F_circulatory_system \/ .*(arter|celiac_trunk)/, hraNot: /blood_vasculature_of_eye/ },
  { id: 'veins', name: 'Veins', system: 'heart', color: VEIN, parts: /^(systemic vein|vein|cardiac vein|venous tree organ)$/, not: /^cavity of/, budget: 18000, wide: true, names: ['vein', 'veins'], also: ['venule'], pl: ['żyła', 'żyły'], hra: /VH_F_circulatory_system \/ .*vein/, hraNot: /blood_vasculature_of_eye/ },

  // ---- lungs and airways
  { id: 'lung-left', name: 'Left lung', system: 'lungs', color: '#e8a7a3', v3: 'left', budget: 4500, names: ['lung', 'lungs', 'left lung'], also: ['alveolus', 'alveoli', 'pleura', 'pleural space', 'pneumothorax'], pl: ['płuco', 'płuca'], approx: 'lungs', hra: /\/ VH_F_left_lungs_L \// },
  { id: 'lung-right', name: 'Right lung', system: 'lungs', color: '#e8a7a3', v3: 'right', budget: 5000, names: ['lung', 'lungs', 'right lung'], also: ['alveolus', 'alveoli', 'pleura', 'pleural space', 'pneumothorax'], pl: ['płuco', 'płuca'], approx: 'lungs', hra: /\/ VH_F_lungs_R \// },
  { id: 'trachea', name: 'Trachea', system: 'lungs', color: '#d9cab5', parts: /^trachea$/, budget: 900, names: ['trachea', 'windpipe'], pl: ['tchawica'], hra: /\/ VH_F_trachea_of_respiratory_system \// },
  { id: 'bronchi', name: 'Bronchi', system: 'lungs', color: '#d9cab5', parts: /^tracheobronchial tree$/, budget: 5000, names: ['bronchus', 'bronchi', 'bronchial tree'], also: ['bronchiole', 'bronchioles'], pl: ['oskrzele', 'oskrzela'], hra: /\/ VH_F_bronchi \//, hraNot: /cartilage/ },
  { id: 'larynx', name: 'Larynx', system: 'lungs', color: '#d9cab5', parts: /^(thyroid cartilage|cricoid cartilage|arytenoid cartilage|epiglottis|corniculate cartilage|cuneiform cartilage)$/, budget: 1500, names: ['larynx', 'voice box'], also: ['vocal cords', 'epiglottis'], pl: ['krtań'], hra: /\/ VH_F_larynx \// },
  { id: 'diaphragm', name: 'Diaphragm', system: 'lungs', color: '#a9574b', parts: /^diaphragm$/, budget: 4000, names: ['diaphragm'], pl: ['przepona'] },

  // ---- gut, liver, pancreas
  { id: 'esophagus', name: 'Oesophagus', system: 'gut', color: '#d4907c', parts: /^esophagus$/, budget: 700, names: ['esophagus', 'oesophagus', 'gullet'], pl: ['przełyk'] },
  { id: 'stomach', name: 'Stomach', system: 'gut', color: '#dc9b7d', parts: /^stomach$/, budget: 1800, names: ['stomach'], also: ['stomach acid', 'gastric acid'], pl: ['żołądek'] },
  { id: 'small-intestine', name: 'Small intestine', system: 'gut', color: '#e3ad86', parts: /^small intestine$/, not: /^ileocecal junction$/, budget: 7000, names: ['small intestine', 'small bowel', 'duodenum', 'jejunum', 'ileum'], also: ['villus', 'villi', 'chylomicron', 'peyer\'s patches', 'peyer\'s patch', 'peyer patches', 'gut-associated lymphoid tissue', 'galt'], pl: ['jelito cienkie', 'dwunastnica'], hra: /\/ VH_F_small_intestine \//, hraNot: /sphincter/ },
  // the caecum and the sigmoid colon before the rest of the large intestine (HuBMAP has them as nodes; BodyParts3D's are the
  // ends of its colon's parts, cut off by components/body/server/colon.js); a term for the large intestine covers them too
  { id: 'caecum', name: 'Caecum and appendix', system: 'gut', color: '#d29a6c', make: 'colon', budget: 700, names: ['caecum', 'cecum', 'appendix', 'vermiform appendix', 'large intestine', 'colon', 'large bowel'], also: ['ileocaecal valve', 'ileocecal valve', 'appendicitis', 'gut bacteria'], pl: ['jelito ślepe', 'kątnica', 'wyrostek robaczkowy', 'jelito grube'], hra: /\/ VH_F_colon \/ VH_F_(caecum|ileocecal_valve|vermiform_appendix)$/ },
  { id: 'sigmoid-colon', name: 'Sigmoid colon', system: 'gut', color: '#b97f57', make: 'colon', budget: 900, names: ['sigmoid colon', 'sigmoid', 'large intestine', 'colon', 'large bowel'], also: ['gut bacteria', 'diverticulitis'], pl: ['esica', 'okrężnica esowata', 'jelito grube', 'okrężnica'], hra: /\/ VH_F_colon \/ VH_F_sigmoid_colon$/ },
  { id: 'large-intestine', name: 'Large intestine', system: 'gut', color: '#c58b62', parts: /^(large intestine|appendix)$/, not: /^taenia /, budget: 3500, names: ['large intestine', 'colon', 'large bowel', 'rectum'], also: ['gut bacteria'], pl: ['jelito grube', 'okrężnica'], hra: /\/ VH_F_colon \// },
  { id: 'liver', name: 'Liver', system: 'gut', color: '#99493b', parts: /^(hepatovenous segment [ivx]+|caudate lobe of liver)$/, budget: 6000, names: ['liver'], also: ['hepatocyte'], pl: ['wątroba'], hra: /\/ VH_F_liver \//, hraNot: /couinaud|ligament/ },
  { id: 'gallbladder', name: 'Gallbladder and bile ducts', system: 'gut', color: '#5f9a4e', parts: /^(gallbladder|cystic duct|common hepatic duct|common bile duct)$/, budget: 900, names: ['gallbladder', 'gall bladder', 'bile duct'], also: ['bile'], pl: ['pęcherzyk żółciowy'], hra: /\/ VH_F_gallbladder$|\/ VH_F_ducts_of_(gallbladder|liver) \/|\/ VH_F_(common_bile_duct|hepatopancreatic_ampulla)$/ },
  { id: 'pancreas', name: 'Pancreas', system: 'gut', color: '#e0b66d', systems: ['gut', 'glands'], parts: /^pancreas$/, not: /^(parenchyma of pancreas|pancreatic duct|pancreatic duct tree)$/, budget: 1600, names: ['pancreas'], also: ['islet', 'islets of langerhans', 'beta cell', 'insulin', 'glucagon', 'digestive enzyme'], pl: ['trzustka'], hra: /\/ VH_F_pancreas \// },

  // ---- kidneys and urinary tract
  { id: 'kidney-left', name: 'Left kidney', system: 'kidneys', color: '#a5503e', parts: /^left kidney$/, budget: 1600, names: ['kidney', 'kidneys', 'left kidney'], also: ['nephron', 'glomerulus', 'renal tubule', 'kidney tubule', 'renin'], pl: ['nerka', 'nerki'], hra: /\/ VH_F_left_kidney \/ VH_F_(kidney_capsule|hilum_of_kidney)_L$/ },
  { id: 'kidney-right', name: 'Right kidney', system: 'kidneys', color: '#a5503e', parts: /^right kidney$/, budget: 1600, names: ['kidney', 'kidneys', 'right kidney'], also: ['nephron', 'glomerulus', 'renal tubule', 'kidney tubule', 'renin'], pl: ['nerka', 'nerki'], hra: /\/ VH_F_right_kidney \/ VH_F_(kidney_capsule|hilum_of_kidney)_R$/ },
  { id: 'ureters', name: 'Ureters', system: 'kidneys', color: '#d6ae5e', parts: /^(left|right) ureter$/, budget: 900, names: ['ureter', 'ureters'], pl: ['moczowód', 'moczowody'], hra: /\/ VH_F_(left|right)_ureter$|\/ VH_F_renal_pelvis_[LR]$/ },
  { id: 'bladder', name: 'Urinary bladder', system: 'kidneys', color: '#d79a6e', parts: /^urinary bladder$/, budget: 400, names: ['bladder', 'urinary bladder'], pl: ['pęcherz moczowy'], hra: /\/ VH_F_(fundus_of_urinary_bladder_dome|fundus_of_urinary_bladder_base|urinary_bladder_neck_smooth_muscle)$/ },
  { id: 'urethra', name: 'Urethra', system: 'kidneys', color: '#d6ae5e', parts: /^urethra$/, budget: 300, names: ['urethra'], pl: ['cewka moczowa'] },

  // ---- brain and nerves
  { id: 'hypothalamus', name: 'Hypothalamus', system: 'nerves', color: '#d98f6e', systems: ['nerves', 'glands'], parts: /^(hypothalamus|tuber cinereum|mammillary body)$/, budget: 700, names: ['hypothalamus'], also: ['osmoreceptor'], pl: ['podwzgórze'], hra: /\/ Allen_(hypothalamus|\w+_region_of_HTH)(_[LR])?$/ },
  // the deep parts of the brain, before the cerebrum that holds them: BodyParts3D has the thalamus and the hippocampus (its
  // part files for the others are missing: those come from Z-Anatomy, whose brain is BodyParts3D's), HuBMAP's brain (after the Allen atlas) all five
  { id: 'thalamus', name: 'Thalamus', system: 'nerves', color: '#c98fa0', parts: /^thalamus$/, budget: 800, names: ['thalamus'], also: ['relay station'], pl: ['wzgórze'], hra: /\/ Allen_(thalamus|\w*nucle\w*_of_thalamus|pulvinar_of_thalamus|ventral_posterior_\w+_nucleus|dorsal_lateral_geniculate_nucleus|medial_geniculate_nuclei|midline_nuclear_complex)(_[LR])?$/ },
  { id: 'basal-ganglia', name: 'Basal ganglia', system: 'nerves', color: '#b98ac4', budget: 1500, za: { in: /^7: Nervous system & Sense organs$/, path: /(^| \/ )(Caudate nucleus|Putamen|Globus pallidus)\.[lr]$/, brain: true }, approx: 'z-anatomy-brain', names: ['basal ganglia', 'basal nuclei', 'striatum', 'caudate nucleus', 'putamen', 'globus pallidus', 'nucleus accumbens'], pl: ['jądra podstawy', 'prążkowie'], hra: /\/ Allen_(head_of_caudate|body_of_caudate|tail_of_caudate|putamen|posteroventral_putamen|nucleus_accumbens|external_segment_of_globus_pallidus|internal_segment_of_globus_pallidus)(_[LR])?$/ },
  { id: 'hippocampus', name: 'Hippocampus', system: 'nerves', color: '#d7a35e', parts: /^hippocampus$/, budget: 800, names: ['hippocampus', 'hippocampi'], also: ['memory consolidation'], pl: ['hipokamp'], hra: /\/ Allen_hippocampus(_[LR])? \// },
  { id: 'amygdala', name: 'Amygdala', system: 'nerves', color: '#d0705f', budget: 500, za: { in: /^7: Nervous system & Sense organs$/, path: /(^| \/ )Amygdaloid body\.[lr]$/, brain: true }, approx: 'z-anatomy-brain', names: ['amygdala', 'amygdalae'], pl: ['ciało migdałowate'], hra: /\/ Allen_(amygdaloid_complex|anterior_amygdaloid_area|central_nuclear_group|lateral_nucleus|basolateral_nucleus_basal_nucleus|basomedial_nucleus_accessory_basal_nucleus|anterior_cortical_nucleus|posterior_cortical_nucleus|medial_nucleus|amygdalohippocampal_area)(_[LR])?$/ },
  { id: 'corpus-callosum', name: 'Corpus callosum', system: 'nerves', color: '#efe3c2', budget: 800, za: { in: /^7: Nervous system & Sense organs$/, path: /(^| \/ )Corpus callosum$/, brain: true }, approx: 'z-anatomy-brain', names: ['corpus callosum'], pl: ['ciało modzelowate'], hra: /\/ Allen_corpus_callosum(_[LR])?$/ },
  { id: 'cerebrum', name: 'Cerebrum', system: 'nerves', color: '#ddbcb0', parts: /^telencephalon$/, not: /ventricle|choroid plexus|^cavity/, budget: 16000, names: ['cerebrum', 'brain', 'cerebral cortex', 'cerebral hemisphere'], pl: ['mózg', 'kresomózgowie', 'kora mózgowa'], hra: /\/ Allen_brain_hemisphere_[LR] \//, hraNot: /ventricle|aqueduct|central_canal|olfactory_(bulb|tract)|cerebell|vermis|pons|pontine|medulla_oblongata|inferior_olive|colliculus|peduncle|substantia_nigra|red_nucleus|midbrain|pretectal|white_matter_of_hindbrain|optic_tract|pineal/ },
  { id: 'cerebellum', name: 'Cerebellum', system: 'nerves', color: '#cfa596', parts: /^cerebellum$/, budget: 4000, names: ['cerebellum', 'brain'], pl: ['móżdżek'], hra: /\/ Allen_(cerebellar_vermis|cerebellar_deep_nuclei|paravermis_of_cerebellum|lateral_hemisphere_of_cerebellum|white_matter_of_hindbrain)(_[LR])?$/ },
  { id: 'brainstem', name: 'Brainstem', system: 'nerves', color: '#d6b09f', parts: /^brainstem$/, not: /ventricle|aqueduct/, budget: 2500, names: ['brainstem', 'brain stem', 'medulla oblongata', 'pons', 'midbrain'], also: ['vasomotor centre', 'respiratory centre'], pl: ['pień mózgu', 'rdzeń przedłużony'], hra: /\/ Allen_(substantia_nigra|superior_colliculus|inferior_colliculus|cerebral_peduncle_crus_cerebri|superior_cerebellar_peduncle_brachium_conjunctivum|middle_cerebellar_peduncle|inferior_cerebellar_peduncle|basilar_part_of_pons|pontine_tegmentum|pyramidal_part_of_medulla_oblongata|tegmentum_of_medulla_oblongata|inferior_olive|red_nucleus|midbrain_tegmentum|pretectal_region)(_[LR])?$/ },
  { id: 'spinal-cord', name: 'Spinal cord', system: 'nerves', color: '#e7cb63', make: 'spinal-cord', approx: 'spinal-cord', budget: 2000, names: ['spinal cord'], pl: ['rdzeń kręgowy'], hra: /\/ VH_F_spinal_cord \// },
  { id: 'optic-nerves', name: 'Optic nerves', system: 'nerves', color: '#e7cb63', parts: /^(optic nerve|optic chiasm|optic tract)$/, budget: 700, names: ['optic nerve', 'optic nerves'], pl: ['nerw wzrokowy'], hra: /\/ VH_F_nerves_of_eye \/|\/ VH_F_optic_chiasm$|\/ Allen_optic_tract(_[LR])?$/ },
  // (from Z-Anatomy, `za`: components/body/server/zanatomy.js; its nerves are curves, drawn as tubes)
  { id: 'vagus-nerves', name: 'Vagus nerves', system: 'nerves', color: '#e7cb63', za: { in: /^7: Nervous system & Sense organs$/, path: /(^| \/ )Vagus nerve \(X\)\.[lr]$/ }, budget: 1500, names: ['vagus nerve', 'vagus nerves', 'vagus', 'cranial nerve x', 'tenth cranial nerve'], also: ['vagal tone', 'vagal stimulation', 'inflammatory reflex', 'cholinergic anti-inflammatory pathway'], pl: ['nerw błędny', 'nerwy błędne'], approx: 'z-anatomy' },
  { id: 'sympathetic-trunks', name: 'Sympathetic trunks', system: 'nerves', color: '#e2b552', za: { in: /^7: Nervous system & Sense organs$/, path: /(^| \/ )(Sympathetic trunk|Ganglia of sympathetic trunk|Sympathetic nerves)\.[lr]$/ }, budget: 1500, names: ['sympathetic trunk', 'sympathetic trunks', 'sympathetic chain', 'sympathetic ganglia', 'sympathetic ganglion'], also: ['sympathetic nervous system', 'sympathetic nerve', 'sympathetic nerves', 'fight or flight', 'fight-or-flight'], pl: ['pień współczulny', 'pnie współczulne', 'układ współczulny'], approx: 'z-anatomy' },
  { id: 'cranial-nerves', name: 'Cranial nerves', system: 'nerves', color: '#e7cb63', za: { in: /^Cranial nerves$/, type: 'curve', not: /(^| \/ )Optic nerve \(II\)\.[lr]$/ }, budget: 2500, names: ['cranial nerve', 'cranial nerves', 'facial nerve', 'trigeminal nerve', 'hypoglossal nerve', 'glossopharyngeal nerve', 'accessory nerve', 'oculomotor nerve'], pl: ['nerwy czaszkowe', 'nerw czaszkowy', 'nerw twarzowy', 'nerw trójdzielny'], approx: 'z-anatomy' },
  { id: 'spinal-nerves', name: 'Nerves of the trunk and limbs', system: 'nerves', color: '#ecd27a', za: { in: /^7: Nervous system & Sense organs$/, type: 'curve', path: /(nerve|nerves|plexus|branch|branches|Cauda equina)[^/]*$/i, not: /Central canal|Ciliary body|root of spinal nerve|digital/ }, budget: 8000, wide: true, names: ['nerve', 'nerves', 'peripheral nerve', 'peripheral nerves', 'peripheral nervous system', 'spinal nerve', 'spinal nerves', 'sciatic nerve', 'median nerve', 'ulnar nerve', 'radial nerve', 'femoral nerve', 'brachial plexus', 'lumbar plexus', 'sacral plexus', 'intercostal nerve', 'intercostal nerves', 'cauda equina'], also: ['motor nerve', 'sensory nerve', 'nerve fibre', 'nerve fiber'], pl: ['nerw', 'nerwy', 'nerwy obwodowe', 'nerwy rdzeniowe', 'nerw kulszowy', 'splot ramienny'], approx: 'z-anatomy' },

  // ---- hormone glands
  { id: 'pituitary', name: 'Pituitary gland', system: 'glands', color: '#b977a6', parts: /^pituitary gland$/, budget: 500, names: ['pituitary gland', 'pituitary', 'hypophysis'], also: ['acth', 'tsh', 'adh', 'growth hormone'], pl: ['przysadka', 'przysadka mózgowa'] },
  { id: 'thyroid', name: 'Thyroid gland', system: 'glands', color: '#a8506a', make: 'thyroid', names: ['thyroid gland', 'thyroid'], also: ['thyroid hormone', 'thyroxine', 't4', 't3'], pl: ['tarczyca', 'gruczoł tarczowy'], approx: 'thyroid' },
  { id: 'parathyroids', name: 'Parathyroid glands', system: 'glands', color: '#d39a3a', make: 'parathyroids', approx: 'parathyroids', budget: 300, names: ['parathyroid gland', 'parathyroid glands', 'parathyroid', 'parathyroids'], also: ['parathyroid hormone', 'parathormone', 'pth'], pl: ['przytarczyce', 'przytarczyca', 'gruczoły przytarczyczne'] },
  { id: 'adrenals', name: 'Adrenal glands', system: 'glands', color: '#d9a441', parts: /^(left|right) adrenal gland$/, budget: 1400, names: ['adrenal gland', 'adrenal glands', 'adrenal', 'adrenals', 'suprarenal gland'], also: ['adrenal cortex', 'adrenal medulla', 'cortisol', 'aldosterone'], pl: ['nadnercze', 'nadnercza'] },
  { id: 'pineal', name: 'Pineal gland', system: 'glands', color: '#b48bb3', parts: /^pineal body$/, budget: 200, names: ['pineal gland', 'pineal body', 'pineal'], also: ['melatonin'], pl: ['szyszynka'], hra: /\/ Allen_pineal_body(_[LR])?$/ },
  { id: 'testes', name: 'Testes', system: 'reproductive', systems: ['reproductive', 'glands'], sex: 'male', color: '#d1a2b0', parts: /^(left|right) testis$/, budget: 500, names: ['testis', 'testes', 'testicle', 'testicles'], also: ['testosterone'], pl: ['jądro', 'jądra'] },
  { id: 'prostate', name: 'Prostate', system: 'reproductive', sex: 'male', color: '#c08585', parts: /^prostate$/, budget: 300, names: ['prostate', 'prostate gland'], pl: ['prostata', 'gruczoł krokowy'] },
  // ---- reproductive organs (the female ones from HuBMAP's female body; the testes and the prostate, above, from BodyParts3D's male one)
  { id: 'uterus', name: 'Uterus', system: 'reproductive', sex: 'female', color: '#c9607a', hra: /\/ VH_F_uterus \//, hraNot: /abdominal_ostium/, budget: 1500, names: ['uterus', 'womb', 'cervix'], also: ['endometrium', 'myometrium', 'menstruation', 'menstrual cycle', 'implantation'], pl: ['macica', 'szyjka macicy'] },
  { id: 'ovaries', name: 'Ovaries', system: 'reproductive', systems: ['reproductive', 'glands'], sex: 'female', color: '#d98fb0', hra: /\/ VH_F_(left|right)_ovary$/, budget: 500, names: ['ovary', 'ovaries'], also: ['ovulation', 'oocyte', 'egg cell', 'corpus luteum', 'oestrogen', 'estrogen', 'progesterone'], pl: ['jajnik', 'jajniki'] },
  { id: 'uterine-tubes', name: 'Uterine tubes', system: 'reproductive', sex: 'female', color: '#e0a3b8', hra: /\/ VH_F_fallopian_tube \/|\/ VH_F_abdominal_ostium_of_uterine_tube$/, budget: 900, names: ['uterine tube', 'uterine tubes', 'fallopian tube', 'fallopian tubes', 'oviduct'], also: ['fertilisation', 'fertilization'], pl: ['jajowód', 'jajowody'] },
  { id: 'vagina', name: 'Vagina', system: 'reproductive', sex: 'female', color: '#c97f8a', hra: /\/ VH_F_vagina( \/|$)/, budget: 600, names: ['vagina'], also: ['birth canal'], pl: ['pochwa'] },
  { id: 'breasts', name: 'Breasts', system: 'reproductive', sex: 'female', color: '#e8b9a6', hra: /\/ VH_F_mammary_gland_[LR] \/ VH_F_(fat|nipple|areola|areolar_tubercles)_[LR]$/, budget: 3000, names: ['breast', 'breasts'], also: ['nipple', 'areola'], pl: ['pierś', 'piersi'] },
  { id: 'mammary-glands', name: 'Mammary glands', system: 'reproductive', sex: 'female', color: '#d9898f', hra: /\/ VH_F_mammary_gland_[LR] \/ VH_F_(mammary_lobes|main_lactiferous_ducts|main_lactiferous_sinuses)_[LR]$/, budget: 2500, names: ['mammary gland', 'mammary glands', 'lactiferous duct', 'milk duct'], also: ['lactation', 'breastfeeding', 'breast milk', 'prolactin'], pl: ['gruczoł sutkowy', 'gruczoły sutkowe'] },

  // ---- immune organs
  { id: 'thymus', name: 'Thymus', system: 'immune', color: '#8fbf8a', parts: /^(left|right) lobe of thymus$/, budget: 700, names: ['thymus'], also: ['t cell', 't-cell', 't cells'], pl: ['grasica'], hra: /\/ VH_F_thymus \// },
  { id: 'spleen', name: 'Spleen', system: 'immune', color: '#86476a', parts: /^spleen$/, budget: 900, names: ['spleen'], pl: ['śledziona'], hra: /\/ VH_F_spleen \// },
  // the lymph nodes, by region (from Z-Anatomy: components/body/server/zanatomy.js; named groups of nodes, each node a small ellipsoid)
  { id: 'lymph-nodes-neck', name: 'Lymph nodes of the head and neck', system: 'immune', color: '#7fbf6a', za: { in: /^6: Lymphoid organs$/, path: /^(Lymph nodes of head|Facial nodes|Deep parotid nodes|Lymph nodes of neck|Anterior cervical nodes|Lateral cervical nodes|Deep anterior cervical nodes|Superior deep lateral nodes|Inferior deep lateral cervical nodes)\.g \/ /, grow: 6 }, budget: 2500, names: ['lymph node', 'lymph nodes', 'lymph gland', 'lymph glands', 'lymphatic system', 'cervical lymph nodes', 'cervical nodes', 'submandibular lymph nodes', 'neck lymph nodes'], also: ['lymph', 'lymphatic', 'lymphatic vessel', 'lymphatic vessels', 'germinal centre', 'germinal center', 'high endothelial venule', 'swollen lymph nodes', 'lymphadenopathy'], pl: ['węzeł chłonny', 'węzły chłonne', 'układ chłonny', 'układ limfatyczny', 'węzły chłonne szyjne'], approx: 'z-anatomy' },
  { id: 'lymph-nodes-axillary', name: 'Lymph nodes of the armpit and arm', system: 'immune', color: '#7fbf6a', za: { in: /^6: Lymphoid organs$/, path: /^(Axillary nodes|Lymph nodes of upper limb)\.g \/ /, grow: 6 }, budget: 2000, names: ['lymph node', 'lymph nodes', 'lymph gland', 'lymph glands', 'lymphatic system', 'axillary lymph nodes', 'axillary nodes', 'axillary lymph node'], also: ['lymph', 'lymphatic', 'lymphatic vessel', 'lymphatic vessels', 'germinal centre', 'germinal center', 'high endothelial venule', 'swollen lymph nodes', 'lymphadenopathy'], pl: ['węzeł chłonny', 'węzły chłonne', 'układ chłonny', 'układ limfatyczny', 'węzły chłonne pachowe'], approx: 'z-anatomy' },
  { id: 'lymph-nodes-chest', name: 'Lymph nodes of the chest', system: 'immune', color: '#7fbf6a', za: { in: /^6: Lymphoid organs$/, path: /^(Mediastinal lymph nodes|Parietal thoracic lymph nodes|Pulmonary lymph nodes)\.g \/ /, grow: 6 }, budget: 2500, names: ['lymph node', 'lymph nodes', 'lymph gland', 'lymph glands', 'lymphatic system', 'mediastinal lymph nodes', 'mediastinal nodes', 'hilar lymph nodes', 'tracheobronchial lymph nodes'], also: ['lymph', 'lymphatic', 'lymphatic vessel', 'lymphatic vessels', 'germinal centre', 'germinal center', 'high endothelial venule', 'swollen lymph nodes', 'lymphadenopathy'], pl: ['węzeł chłonny', 'węzły chłonne', 'układ chłonny', 'układ limfatyczny', 'węzły chłonne śródpiersiowe'], approx: 'z-anatomy' },
  { id: 'lymph-nodes-abdomen', name: 'Lymph nodes of the abdomen', system: 'immune', color: '#7fbf6a', za: { in: /^6: Lymphoid organs$/, path: /^(Visceral abdominal lymph nodes|Parietal abdominal lymph nodes|Superior mesenteric nodes|Inferior mesenteric nodes|Pancreatic nodes|Pancreaticoduodenal nodes|Pyloric nodes|Hepatic nodes|Left lumbar nodes|Right lumbar nodes)\.g \/ /, grow: 6 }, budget: 3000, names: ['lymph node', 'lymph nodes', 'lymph gland', 'lymph glands', 'lymphatic system', 'mesenteric lymph nodes', 'mesenteric nodes', 'para-aortic lymph nodes', 'coeliac lymph nodes', 'celiac lymph nodes'], also: ['lymph', 'lymphatic', 'lymphatic vessel', 'lymphatic vessels', 'germinal centre', 'germinal center', 'high endothelial venule', 'swollen lymph nodes', 'lymphadenopathy'], pl: ['węzeł chłonny', 'węzły chłonne', 'układ chłonny', 'układ limfatyczny', 'węzły chłonne krezkowe'], approx: 'z-anatomy' },
  { id: 'lymph-nodes-pelvis', name: 'Lymph nodes of the pelvis and leg', system: 'immune', color: '#7fbf6a', za: { in: /^6: Lymphoid organs$/, path: /^(Common iliac nodes|External iliac nodes|Internal iliac nodes|Visceral pelvic lymph nodes|Paravesical nodes|Gluteal nodes|Superficial inguinal nodes|Deep inguinal nodes|Popliteal nodes|Lymph nodes of lower limb)\.g \/ /, grow: 6 }, budget: 2500, names: ['lymph node', 'lymph nodes', 'lymph gland', 'lymph glands', 'lymphatic system', 'inguinal lymph nodes', 'inguinal nodes', 'iliac lymph nodes', 'popliteal lymph nodes', 'groin lymph nodes'], also: ['lymph', 'lymphatic', 'lymphatic vessel', 'lymphatic vessels', 'germinal centre', 'germinal center', 'high endothelial venule', 'swollen lymph nodes', 'lymphadenopathy'], pl: ['węzeł chłonny', 'węzły chłonne', 'układ chłonny', 'układ limfatyczny', 'węzły chłonne pachwinowe'], approx: 'z-anatomy' },
  // the thoracic duct with the cisterna chyli, and the right lymphatic duct: in no source, drawn here along their course (components/body/server/lymph.js)
  { id: 'lymph-ducts', name: 'Thoracic duct and right lymphatic duct', system: 'immune', color: '#5f9e4f', make: 'lymph-ducts', approx: 'lymph-ducts', budget: 600, names: ['thoracic duct', 'cisterna chyli', 'right lymphatic duct', 'lymphatic duct', 'lymphatic ducts', 'left lymphatic duct'], also: ['chyle'], pl: ['przewód piersiowy', 'zbiornik mleczu', 'przewód chłonny prawy', 'przewód limfatyczny'] },
  { id: 'tonsils', name: 'Palatine tonsils', system: 'immune', color: '#9fcf7f', za: { in: /^6: Lymphoid organs$/, path: /^(Pharyngeal lymphoid ring)\.g \/ /, grow: 6 }, budget: 400, names: ['tonsil', 'tonsils', 'palatine tonsil', 'palatine tonsils'], also: ['tonsillitis'], pl: ['migdałek', 'migdałki', 'migdałek podniebienny'], approx: 'z-anatomy', hra: /\/ VH_F_palatine_tonsil_[LR]$/ },

  // ---- skeleton
  { id: 'skull', name: 'Skull', system: 'skeleton', parts: /^skull$/, not: /tooth|cartilage/, budget: 7000, names: ['skull', 'cranium'], pl: ['czaszka'] },
  { id: 'spine', name: 'Spine', system: 'skeleton', parts: /^(vertebral column|sacrum|coccyx)$/, budget: 7000, names: ['spine', 'vertebral column', 'vertebra', 'vertebrae', 'backbone'], pl: ['kręgosłup', 'kręg'], hra: /\/ VH_F_vertebrae \/|\/ VH_F_(sacrum|coccyx)$/ },
  { id: 'rib-cage', name: 'Rib cage', system: 'skeleton', parts: /^(rib|sternum|costal cartilage)$/, budget: 6000, names: ['rib cage', 'ribcage', 'rib', 'ribs', 'sternum', 'breastbone'], also: ['chest wall'], pl: ['klatka piersiowa', 'żebro', 'żebra', 'mostek'], hra: /\/ VH_F_(sternum|manubrium)$/ },
  { id: 'shoulder-girdle', name: 'Collarbones and shoulder blades', system: 'skeleton', parts: /^(clavicle|scapula)$/, budget: 2500, names: ['clavicle', 'collarbone', 'scapula', 'shoulder blade'], pl: ['obojczyk', 'łopatka'] },
  { id: 'arm-bones', name: 'Arm bones', system: 'skeleton', parts: /^(humerus|radius|ulna)$/, budget: 2000, names: ['humerus', 'radius', 'ulna'], pl: ['kość ramienna'] },
  { id: 'hand-bones', name: 'Hand bones', system: 'skeleton', parts: /^(carpal bone|metacarpal bone|phalanx of finger)$/, budget: 3000, names: ['carpal bone', 'metacarpal'], pl: [] },
  { id: 'pelvis', name: 'Pelvis', system: 'skeleton', parts: /^hip bone$/, budget: 2500, names: ['pelvis', 'hip bone'], pl: ['miednica'], hra: /\/ VH_F_(pubis|ilium|ischium)_compact_bone_[LR]$/ },
  { id: 'leg-bones', name: 'Leg bones', system: 'skeleton', parts: /^(femur|patella|tibia|fibula)$/, budget: 2500, names: ['femur', 'thigh bone', 'tibia', 'fibula', 'patella', 'kneecap'], pl: ['kość udowa'], hra: /\/ VH_F_knee_joint_[LR] \/ VH_F_(femur|tibia|fibula|patella)_[LR]$/ },
  { id: 'foot-bones', name: 'Foot bones', system: 'skeleton', parts: /^(tarsal bone|metatarsal bone|phalanx of toe)$/, budget: 3000, names: ['tarsal bone', 'metatarsal'], pl: [] },

  // ---- the skin: the body's outline, for finding one's way (always drawn faint, whatever is covered)
  { id: 'skin', name: 'Skin', system: 'skin', parts: /^skin$/, budget: 14000, names: ['skin'], also: ['sebaceous gland', 'hair follicle', 'sweat gland', 'epidermis', 'dermis'], pl: ['skóra'], context: true, hra: /\/ VH_F_skin$/ },
];

// How the parts a model's source lacks were made (shown on the organ's card, and in the credits). Which
// organ is approximate, and how, is the built model's to say (its organs' `approx`): the spinal cord is
// drawn here in the male body and HuBMAP's own in the female. The numbers are those measured on the
// real models (components/body/README.md says how).
export const APPROX = {
  lungs: 'The lungs’ outer surface is missing from BodyParts3D 4.0: these lobes are from its release 3.0, moved into this body by the best fit of 49 bones present in both (3 mm left over). 93% of this body’s bronchi and lung vessels fall inside them.',
  'spinal-cord': 'BodyParts3D has no spinal cord: this one is drawn here as a tube down the middle of this body’s own vertebral canal, from the medulla oblongata to the disc between the 1st and 2nd lumbar vertebrae, as wide as textbooks give it (13 mm at the neck’s enlargement, 10 mm in the chest). Its path is right, its surface simplified.',
  'z-anatomy': 'BodyParts3D has none of these: they are from Z-Anatomy (CC BY-SA 4.0), an atlas built on BodyParts3D with what it lacks added by hand. Its parts are moved into this body by the shift that lays its organs on these (exact for the kidneys and the spleen), then by how far this body’s bones and vessels lie from Z-Anatomy’s around each point, so that a node keeps its place by its vessel and a nerve follows its bones. Checked: half the nodes lie within 6 mm of the vessel they lie by in Z-Anatomy (2 mm there), none inside a bone, all under the skin. Each node is drawn as a 6 mm ball (real ones are 2 mm to 2 cm), each nerve as a smooth tube along its course; the small nerves of the fingers and toes are left out.',
  fitted: 'HuBMAP’s female body has none: this is the male body’s (BodyParts3D; his thyroid and parathyroids are drawn here), made to fit hers by a smooth warp of space that lays 52 structures both bodies have onto hers (her vertebrae, breastbone, hip and thigh bones, eyes, brain and organs) and 8 points of the skin of her head and shoulders (5 mm left over on average). Where it lies is right to a centimetre or so, among her own organs; its shape is a man’s (a woman’s skull is smaller and smoother). Her organs and his differ in shape (her liver is larger and reaches further left): where a soft part landed inside one of hers, it was pushed out to that organ’s surface, so it is dented where they meet (a quarter of the stomach had to move; 2% still overlaps).',
  'z-anatomy-brain': 'BodyParts3D’s archive lacks the part files of these: they are from Z-Anatomy (CC BY-SA 4.0), whose brain is made of BodyParts3D’s own parts. They are moved into this body by the shift that lays Z-Anatomy’s thalamus and hippocampus on this body’s own (9 mm), so they keep their places around them.',
  'fitted-ribs': 'The breastbone is her own (HuBMAP). Her source has no ribs: these ribs and their cartilages are the male body’s (BodyParts3D), made to fit her by a smooth warp of space that lays 52 structures both bodies have onto hers (her vertebrae, breastbone, organs and others; 5 mm left over on average), so they reach from her spine to her breastbone around her lungs. Their shape is a man’s: a woman’s ribs are slighter.',
  'fitted-arm': 'HuBMAP’s female body has no arm or hand bones: these are the male body’s (BodyParts3D). Her arms hang further from her sides than his, so each arm is turned and scaled onto hers as a whole: the middle line of his arm (from his skin, shoulder to fingertip) laid on the middle line of hers, and twisted so his palm faces as hers does. Each bone is in its place along her arm to a centimetre or two; their shape and thickness are a man’s.',
  'fitted-foot': 'HuBMAP’s female body has no foot bones: these are the male body’s (BodyParts3D), each foot moved, turned and scaled as a whole so that his ankle, the tip of his toes and his heel land on hers (within a centimetre). Their shape is a man’s.',
  'lymph-ducts': 'No source model has the lymphatic ducts: these are drawn here along their textbook course among this body’s own organs. The thoracic duct begins at the cisterna chyli on the first and second lumbar vertebrae, right of the aorta, goes up on the front of the spine between the aorta and the azygos vein, crosses behind the oesophagus to the left at the fifth thoracic vertebra, goes up by its left side into the neck and arches out to end where the left internal jugular and subclavian veins meet; the right lymphatic duct is the short one at the same meeting on the right. Its course is right; its width is drawn even (4 mm; real ones are 2–5 mm, and vary), and the cisterna only as wide as the room this model leaves between the aorta, the vena cava and the spine.',
  'lymph-ducts-her': 'No source model has the lymphatic ducts: these are drawn here in her body as in the male one, along her own spine and aorta, by the oesophagus fitted to her and to the veins of the neck, which her source lacks and which are the male body’s fitted to her. The thoracic duct begins at the cisterna chyli on the first and second lumbar vertebrae, right of the aorta, goes up on the front of the spine right of the aorta, crosses behind the oesophagus to the left at the fifth thoracic vertebra, goes up by its left side into the neck and arches out to end where the left internal jugular and subclavian veins meet; the right lymphatic duct is the short one at the same meeting on the right. Its course is right to a centimetre or so; its width is drawn even (4 mm; real ones are 2–5 mm).',
  parathyroids: 'No source model has the parathyroid glands: these four are drawn here from textbook measurements, on the back of this body’s thyroid lobes (which are drawn too): the upper pair at the level of the cricoid cartilage’s lower border, the lower pair near the lobes’ lower poles. Real ones are about 6 mm long and 1–2 mm thick, drawn a little thicker to be seen; their number and place vary from person to person (the lower pair most).',
  thyroid: 'BodyParts3D has no thyroid gland: this one is drawn here from textbook measurements (lobes about 5 cm long, the isthmus over the 2nd to 4th rings of the trachea, the upper poles at the thyroid cartilage, the lower ones at the 5th–6th ring), around this body’s own trachea and larynx. Its place is right, its shape only approximate.',
};

// what kind of approximate each is: moved in from another model, drawn here, or the male body's fitted to the female
export const APPROX_KIND = { lungs: 'moved', 'z-anatomy': 'moved', 'z-anatomy-brain': 'moved', 'spinal-cord': 'drawn', thyroid: 'drawn', parathyroids: 'drawn', 'lymph-ducts': 'drawn', 'lymph-ducts-her': 'drawn', fitted: 'fitted', 'fitted-ribs': 'fitted', 'fitted-arm': 'fitted', 'fitted-foot': 'fitted' };

// What a word means that several organs share ("kidney": both of them), for the search box and for a
// term's link to the body: the group's name, and its organs, in the catalogue's order.
export const GROUPS = [
  { name: 'Heart', ids: ['left-atrium', 'right-atrium', 'ventricles'] },
  { name: 'Atria', ids: ['left-atrium', 'right-atrium'] },
  { name: 'Lungs', ids: ['lung-left', 'lung-right'] },
  { name: 'Whole large intestine', ids: ['caecum', 'sigmoid-colon', 'large-intestine'] },
  { name: 'Kidneys', ids: ['kidney-left', 'kidney-right'] },
  { name: 'Brain', ids: ['cerebrum', 'cerebellum'] },
  { name: 'Lymph nodes', ids: ['lymph-nodes-neck', 'lymph-nodes-axillary', 'lymph-nodes-chest', 'lymph-nodes-abdomen', 'lymph-nodes-pelvis'] },
];
// organ and system ids -> [{ name, ids }], a whole group as one ("Kidneys, Ureters", not "Left kidney, Right kidney, …")
export function groupsOf(ids) {
  const left = [...new Set(ids)], out = [];
  while (left.length) {
    const g = GROUPS.find(g => g.ids.includes(left[0]) && g.ids.every(id => left.includes(id)));   // (the larger groups are listed first)
    const at = g || { name: (organById(left[0]) || SYSTEMS.find(s => s.id === left[0])).name, ids: [left[0]] };
    out.push({ name: at.name, ids: [...at.ids] });
    for (const id of at.ids) left.splice(left.indexOf(id), 1);
  }
  return out;
}
export const namesOf = ids => groupsOf(ids).map(g => g.name);

export const organById = id => ORGANS.find(o => o.id === id) || null;
const norm = s => String(s || '').trim().toLowerCase();

// The glossary entry that means this name (the term, an alias, then a native name), as terms.js findTerm
// (finder: over the whole catalogue, an index: a glossary of 600 terms is searched for some 500 names)
function finder(glossary) {
  const named = new Map(), native = new Map(), put = (m, k, t) => { if (k && !m.has(k)) m.set(k, t); };
  for (const t of glossary) {
    for (const a of [t.term, ...(t.aliases || [])]) put(named, norm(a), t);
    for (const a of String(t.native || '').split(/[(),;/]+/)) put(native, norm(a), t);
  }
  return name => { const n = norm(name); return n ? named.get(n) || native.get(n) || null : null; };
}

// What a topic covers of the body: per organ { covered, terms: [glossary entries that name it],
// related: [entries for things in it], skills: [{ id, level }] (from anatomy.json), why }.
//   glossary: parsed entries ({ term, aliases, native }); levelOf(skillId) -> number | null;
//   links: the topic's anatomy.json (or null)
export function coverage(glossary, levelOf, links) {
  const look = finder(glossary || []), L = links || {}, out = {};
  for (const o of ORGANS) {
    // (anatomy.json is written by hand: a link that is not a list counts for nothing, linkProblems says so)
    const pick = names => [...new Set((Array.isArray(names) ? names : []).map(look).filter(Boolean))];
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
  const out = [], look = finder(glossary || []);
  if (!links) return out;
  if (typeof links !== 'object' || Array.isArray(links)) return ['anatomy.json is not an object'];
  for (const k of Object.keys(links)) if (!['terms', 'skills', 'seen', 'note', 'views', 'animations'].includes(k)) out.push(`unknown key "${k}" (terms, skills, seen, views, animations, note)`);
  for (const [key, label] of [['terms', 'term'], ['skills', 'skill']]) {
    const m = links[key];
    if (m == null) continue;
    if (typeof m !== 'object' || Array.isArray(m)) { out.push(`${key} should be { "<organ id>": [ … ] }`); continue; }
    for (const [id, list] of Object.entries(m)) {
      if (!organById(id)) out.push(`${key}: no organ "${id}" (bin/learn anatomy organs lists them)`);
      if (!Array.isArray(list)) { out.push(`${key}.${id} should be a list`); continue; }
      for (const x of list) {
        if (label === 'term' && !look(x)) out.push(`terms.${id}: "${x}" is not in the glossary`);
        if (label === 'skill' && skillExists && !skillExists(String(x))) out.push(`skills.${id}: no skill ${x} in the tree`);
      }
    }
  }
  if (links.seen != null && !Array.isArray(links.seen)) out.push('seen should be a list of organ ids');
  return out.concat(viewProblems(links.views, skillExists), animProblems(links, skillExists));
}

// ---------------------------------------------------------------- views
// A view: which organs show, which are brought forward, from where, and whether a half is cut away.
// The Body tab offers them in one click (the learner had to switch everything else off to see the
// heart and its vessels: #256), and a tutor puts one in a lesson with ![caption](body:<ref>)
// (docs/formats.md, "The body in 3D"). Ready-made ones are here (VIEWS, and one per system); a
// topic's own, made for its lessons, are in its anatomy.json "views", kept by the maintenance run.
//   { id, name, note?, skills?: [skill ids, a topic's own view],
//     show: [organ or system ids]   drawn in their colours
//     faint?: [...]                 drawn pale, for where things are (ribs, spine): pale, not
//                                   see-through, so not an organ in front of what the view is about
//     hl?: [...]                    brought forward: these in colour, the rest of `show` pale
//     frame?: [...]                 what the camera fits (default: hl, else show, without the
//                                   vessels and bones that run head to toe)
//     from?: 'front' | 'back' | 'left' | 'right' | 'top' | '<yaw>,<pitch>' (degrees; 0,0 the front)
//     cut?: 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom'   that half cut away, through
//                                   the middle of cutAt (default: frame), to see inside
//     cutAt?: [...]
//     body?: 'male' | 'female'      which body it is shown on; without it, the one the learner has
//                                   on, unless the view names organs of only the other's sex (the
//                                   uterus: the female body), and that body is built }
// Organs are named by id (bin/learn anatomy organs), a system by its id meaning all of its organs;
// a name the model in use lacks is left out, so a new organ or a second body slots in by its id.
export const ANGLES = ['front', 'back', 'left', 'right', 'top'];
export const CUTS = ['front', 'back', 'left', 'right', 'top', 'bottom'];
const CHAMBERS = ['left-atrium', 'right-atrium', 'ventricles'];
const VALVES = ['aortic-valve', 'pulmonary-valve', 'mitral-valve', 'tricuspid-valve'];
const GREAT_VESSELS = ['aorta', 'vena-cava', 'pulmonary-arteries', 'pulmonary-veins'];
// the chest and belly, for where the organs sit (the visual asked for in a lesson, 12-01: "where's
// heart related to them, how much space in back vs the front, not so clear")
// (Drawn on the real model, 12-13: a faint organ is pale but not see-through, so one in front of
// the view's subject hides it: lungs faint over the heart left only lungs to see, and the
// diaphragm, a dome, drawn from the front or the back is a curtain over the liver, the stomach and
// the spleen. Faint is for thin landmarks (ribs, spine); the diaphragm shows where it reads, in the
// cut down the middle. And from the left side, uncut, only the left lung, the diaphragm and the
// bowel show, the heart hidden behind the lung: the side view is that cut, which is what shows how
// far forward or back each organ lies.)
const TRUNK = ['lung-left', 'lung-right', 'trachea', ...CHAMBERS, 'aorta', 'vena-cava', 'diaphragm', 'esophagus', 'liver', 'gallbladder', 'stomach', 'pancreas', 'spleen',
  'kidney-left', 'kidney-right', 'adrenals', 'small-intestine', 'caecum', 'sigmoid-colon', 'large-intestine', 'bladder'];
const TRUNK_OPEN = TRUNK.filter(id => id !== 'diaphragm');
const TRUNK_FRAME = ['lung-left', 'lung-right', ...CHAMBERS, 'liver', 'stomach', 'kidney-left', 'kidney-right', 'small-intestine', 'large-intestine', 'bladder'];
const TRUNK_BONES = ['rib-cage', 'spine', 'pelvis'];
export const VIEWS = [
  { id: 'heart-inside', name: 'The heart cut open, from the front', show: [...CHAMBERS, ...VALVES, ...GREAT_VESSELS, 'coronary-arteries'], frame: CHAMBERS, from: 'front', cut: 'front',
    note: 'The front half cut away: the four chambers, and the four valves between them and the great vessels.' },
  { id: 'heart-outside', name: 'The heart and its great vessels', show: [...CHAMBERS, ...VALVES, ...GREAT_VESSELS, 'coronary-arteries'], frame: CHAMBERS, from: 'front' },
  { id: 'organs-front', name: 'Where the organs sit, from the front', show: TRUNK_OPEN, faint: TRUNK_BONES, frame: TRUNK_FRAME, from: 'front' },
  { id: 'organs-side', name: 'Where the organs sit, cut down the middle, from the left', show: TRUNK, faint: TRUNK_BONES, frame: TRUNK_FRAME, from: 'left', cut: 'left',
    note: 'The left half cut away down the middle, seen from the left, the front to the left: how far forward or back each organ lies, the heart behind the breastbone, the spine at the back.' },
  { id: 'organs-back', name: 'Where the organs sit, from the back', show: TRUNK_OPEN, faint: TRUNK_BONES, frame: TRUNK_FRAME, from: 'back',
    note: 'From behind: the kidneys against the back wall, under the lowest ribs.' },
  // the brain (the learner, 12-13: "brain will be useful to have too": it was there, but pale grey
  // until a lesson covers it, and under the skull)
  { id: 'brain', name: 'The brain, from the left', show: ['cerebrum', 'cerebellum', 'brainstem', 'spinal-cord', 'optic-nerves'], frame: ['cerebrum', 'cerebellum', 'brainstem'], from: 'left' },
  { id: 'brain-inside', name: 'The brain cut down the middle, from the left', show: ['cerebrum', 'corpus-callosum', 'thalamus', 'hypothalamus', 'pituitary', 'pineal', 'cerebellum', 'brainstem', 'spinal-cord', 'optic-nerves'],
    frame: ['cerebrum', 'cerebellum', 'brainstem'], from: 'left', cut: 'left',
    note: 'The left half cut away down the middle, the front to the left: the corpus callosum joining the two halves, the thalamus and the hypothalamus under it, the pituitary hanging below, the brainstem and the cerebellum at the back.' },
  { id: 'brain-deep', name: 'The deep parts of the brain', show: ['thalamus', 'basal-ganglia', 'hippocampus', 'amygdala', 'corpus-callosum', 'hypothalamus', 'brainstem', 'cerebellum'],
    frame: ['thalamus', 'basal-ganglia', 'hippocampus', 'amygdala', 'corpus-callosum'], from: '40,25',
    note: 'The cortex taken away, seen from the front and the left: the thalamus in the middle, the basal ganglia around it, the hippocampus and the amygdala below, the corpus callosum arching over.' },
  { id: 'pelvic-organs', name: 'The organs of the pelvis, cut down the middle, from the left', show: ['bladder', 'urethra', 'uterus', 'ovaries', 'uterine-tubes', 'vagina', 'prostate', 'testes', 'ureters'], faint: ['pelvis', 'spine'],
    frame: ['bladder', 'uterus', 'vagina', 'ovaries', 'prostate', 'testes'], from: 'left', cut: 'left',
    note: 'The left half cut away down the middle, the front to the left: the bladder behind the pubic bone; in the female body the uterus leaning over it and the vagina below, in the male the prostate under the bladder.' },
  { id: 'chest-across', name: 'The chest cut across at the heart, from above', show: ['lung-left', 'lung-right', ...CHAMBERS, ...VALVES, ...GREAT_VESSELS, 'esophagus'], faint: ['rib-cage', 'spine'],
    frame: ['lung-left', 'lung-right', ...CHAMBERS], cutAt: CHAMBERS, from: 'top', cut: 'top',
    note: 'Everything above the middle of the heart cut away, seen from above, the front at the bottom: what lies in front of what.' },
];
// one per system: everything of that system, nothing else
export const systemViews = () => SYSTEMS.filter(s => s.id !== 'skin').map(s => ({ id: s.id, name: s.name, show: [s.id], from: 'front', system: true }));

const idList = v => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map(x => String(x).trim()).filter(Boolean);
// organ or system ids -> organ ids (and the names that are neither)
export function expand(list) {
  const out = [], unknown = [];
  for (const id of idList(list)) {
    if (SYSTEMS.some(s => s.id === id)) { for (const o of ORGANS) if ((o.system === id || (o.systems || []).includes(id)) && !out.includes(o.id)) out.push(o.id); }
    else if (organById(id)) { if (!out.includes(id)) out.push(id); }
    else unknown.push(id);
  }
  return { ids: out, unknown };
}
// the views on offer: the topic's own first (its anatomy.json), then the ready-made ones, then the systems
export function viewsOf(links) {
  const own = Array.isArray(links?.views) ? links.views.filter(v => v && typeof v === 'object' && v.id).map(v => ({ ...v, own: true })) : [];
  return [...own, ...VIEWS, ...systemViews()];
}
// organs (and systems) by their ids with commas -> what a view of where they are shows, or null when one is neither
const LANDMARKS = ['skull', 'rib-cage', 'spine', 'pelvis'];
function placeOf(ref) {
  const items = [...new Set(idList(ref))], { ids, unknown } = expand(items);
  if (!ids.length || unknown.length) return null;
  const names = namesOf(items);
  const core = ids.filter(id => !organById(id).wide);
  return { name: names.join(', '), names, show: [...new Set(ids.flatMap(id => organById(id).systems || [organById(id).system]))], faint: LANDMARKS, hl: ids, frame: core.length ? core : ids };
}
// "heart-inside?hl=mitral-valve&from=left" -> { id, params }
export function parseRef(ref) {
  const s = String(ref || '').replace(/&amp;/g, '&').trim(), q = s.indexOf('?');
  const dec = x => { try { return decodeURIComponent(x); } catch { return x; } };
  const params = {};
  for (const kv of (q < 0 ? '' : s.slice(q + 1)).split('&')) { if (!kv) continue; const i = kv.indexOf('='); params[dec(i < 0 ? kv : kv.slice(0, i)).trim()] = i < 0 ? '' : dec(kv.slice(i + 1)).trim(); }
  return { id: dec(q < 0 ? s : s.slice(0, q)).trim(), params };
}
const PARAMS = ['show', 'faint', 'hl', 'hide', 'frame', 'from', 'cut', 'cutAt', 'body'];
export const BODIES = ['male', 'female'];
// a ref with some of its parameters changed (null: taken out): refWith('gut', { hide: 'liver' }) -> 'gut?hide=liver'
export function refWith(ref, changes) {
  const { id, params } = parseRef(ref), enc = x => encodeURIComponent(x).replace(/%2C/g, ',');
  const q = Object.entries({ ...params, ...changes }).filter(([, v]) => v != null).map(([k, v]) => `${enc(k)}=${enc(v)}`).join('&');
  return id + (q ? '?' + q : '');
}
// ---- what the learner has put in the picture, one part after another (#324)
// A view of where parts are (body:<ids with commas>) or of one system is a list of picks: the tab shows
// each as a chip, the search adds to them. -> its organ and system ids, or null for a picture that
// someone composed (a named view, an animation, a ref with its own show, hl, faint or frame).
export function picksOf(ref, links) {
  const { id, params } = parseRef(ref);
  if (!id || ['show', 'hl', 'faint', 'frame'].some(k => params[k])) return null;
  if (animsOf(links).some(a => a.id === id) || viewsOf(links).some(v => v.id === id && !v.system)) return null;
  const { ids, unknown } = expand(id);
  return ids.length && !unknown.length ? [...new Set(idList(id))] : null;
}
const picksRef = (items, params, hide) => refWith(items.join(','), { ...params, hide: hide.length ? hide.join(',') : null });
// the ref with these picked as well (ref '': these alone): what was hidden of them shows, and a half is no
// longer cut away, nor the body asked for (either could leave out what was just picked)
export function addPicks(ref, ids, links) {
  let items = picksOf(ref, links) || [];
  for (const id of ids) {
    const mine = expand([id]).ids, have = expand(items).ids;
    if (mine.every(x => have.includes(x))) continue;
    items = [...items.filter(x => !expand([x]).ids.every(o => mine.includes(o))), id];   // (an organ of a system now picked whole goes into it)
  }
  const params = picksOf(ref, links) ? parseRef(ref).params : {}, now = expand(ids).ids;   // (of a composed picture nothing stays)
  return picksRef(items, params.from ? { from: params.from } : {}, expand(params.hide).ids.filter(x => !now.includes(x)));
}
// … and without these, or null when nothing is left
export function dropPicks(ref, ids, links) {
  const items = (picksOf(ref, links) || []).filter(x => !ids.includes(x)), { params } = parseRef(ref), gone = expand(ids).ids;
  return items.length ? picksRef(items, params, expand(params.hide).ids.filter(x => !gone.includes(x))) : null;
}
const angleOk = a => a == null || a === '' || ANGLES.includes(a) || /^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(String(a));
const cutOk = c => c == null || c === '' || c === 'none' || CUTS.includes(c);
// What a ref shows: { view, problems: [{ why, error }] }, view null when the ref names nothing.
// The ref: a view's id (the topic's, a ready-made one, a system), or an organ's id or several with
// commas (body:kidney-left,kidney-right: where it is, in colour, its system and the bones around it
// see-through, so a deep one is not behind them: `organ` in the view), or nothing with show= (?show=kidneys,spine&from=back),
// with any of PARAMS after ? changing the view for this once.
export function resolveView(ref, links) {
  const { id, params } = parseRef(ref), problems = [];
  const anim = id ? animsOf(links).find(a => a.id === id) : null;
  if (anim) return resolveAnim(anim, params, links);
  let base = id ? viewsOf(links).find(v => v.id === id) : null;
  const list = !base && id ? placeOf(id) : null;
  if (list) base = { id, ...list, organ: true };
  if (!base && id) return { view: null, problems: [{ why: `no view or organ "${id}" (bin/learn anatomy views lists them${links?.views?.length ? '' : '; a topic\'s own go in its anatomy.json'})`, error: true }] };
  if (!base && !params.show && !params.hl) return { view: null, problems: [{ why: 'nothing to show: name a view (body:heart-inside) or give show= (body:?show=kidneys,spine&from=back)', error: true }] };
  for (const k of Object.keys(params)) if (!PARAMS.includes(k)) problems.push({ why: `unknown parameter "${k}" (${PARAMS.join(', ')})`, error: false });
  const spec = { ...(base || { id: '', name: '' }), ...Object.fromEntries(PARAMS.filter(k => params[k] != null && k in params).map(k => [k, params[k]])) };
  return { view: viewFrom(spec, problems), problems };
}
// a view's spec -> the organs it names, checked
function viewFrom(spec, problems = []) {
  const take = key => { const r = expand(spec[key]); for (const u of r.unknown) problems.push({ why: `${key}: no organ or system "${u}" (bin/learn anatomy organs)`, error: false }); return r.ids; };
  let show = take('show'); const hl = take('hl'), faint = take('faint').filter(x => !show.includes(x));
  for (const x of hl) if (!show.includes(x)) show = [...show, x];
  // (left out of the picture, kept in the lists above: what is on offer to be shown again, and so that
  // hiding what a view brings forward does not turn the rest of it from pale to full colour)
  const hide = take('hide');
  if (hide.length && show.length && show.every(x => hide.includes(x))) problems.push({ why: 'hide: leaves nothing of what the view shows', error: false });
  const frame = take('frame'), cutAt = take('cutAt');
  const from = spec.from == null || spec.from === '' ? null : String(spec.from), cut = spec.cut == null || spec.cut === '' || spec.cut === 'none' ? null : String(spec.cut);
  if (!angleOk(from)) problems.push({ why: `from: "${from}" is not one of ${ANGLES.join(', ')} or "<yaw>,<pitch>" in degrees`, error: false });
  if (!cutOk(cut)) problems.push({ why: `cut: "${cut}" is not one of ${CUTS.join(', ')}`, error: false });
  const body = spec.body == null || spec.body === '' ? null : String(spec.body);
  if (body && !BODIES.includes(body)) problems.push({ why: `body: "${body}" is not one of ${BODIES.join(', ')}`, error: false });
  // (no body asked for: the one whose sex the organs it is about have, when they are of one sex only:
  // what it brings forward, else what it shows; body:uterus shows its system pale, the testes too)
  const sexes = new Set((hl.length ? hl : show).map(id => organById(id)?.sex).filter(Boolean));
  return { id: spec.id || '', name: spec.name || '', names: spec.names || null, note: spec.note || '', skills: idList(spec.skills), own: !!spec.own, system: !!spec.system, organ: !!spec.organ,
    show, faint, hl, hide, frame, cutAt, from: angleOk(from) ? from : null, cut: cutOk(cut) ? cut : null,
    body: BODIES.includes(body) ? body : null, sex: sexes.size === 1 ? [...sexes][0] : null };
}
// ---------------------------------------------------------------- animations
// An animation: a view in steps, for a mechanism (the learner, decision 13 on #256: "doing some
// animations showing that mechanics on it should also be pretty doable"; feedback #261). Played
// in the Body tab with numbered steps like a prepared visual's (Back, Next, Play all, the step's
// caption under its title), and named by a lesson as ![…](body:<id>?step=n). The meshes are real
// anatomy and stay still; between steps the camera glides, the organs a step brings forward
// light up, and an organ can be scaled about its own centre (`scale`), which is how a heart beat
// is shown: a pump filling and squeezing, not a model of how the wall moves. An animation that
// scales anything is marked schematic wherever it is shown, so no one takes it for measurements.
//   { id, name, note?, skills?, view?: '<a view's id>' (what step 1 starts from),
//     any of PARAMS (the start for every step, over `view`),
//     steps: [ { title, text?, any of PARAMS, scale?: { '<organ id>': 0.5…1.5 | [0.5…1.5, side] }, dur?: seconds } ] }
// A side (one of CUTS: 'top', 'bottom', 'front', …) scales the organ about the middle of that face of
// its box instead of its centre, so it stays joined there: the ventricles about their top stay on
// the valves and the atria, as the real ones do, where about their centre they part from them.
// A step says only what changes: a key it doesn't name is as in the step before (`scale` too, as a
// whole: `"scale": {}` puts every organ back to its size). `dur`: how long the glide into it takes
// (default 0.9 s). Kept in a topic's anatomy.json "animations", by the maintenance run.
const STEP_KEYS = ['title', 'text', 'scale', 'dur', ...PARAMS];
const ANIM_KEYS = ['id', 'name', 'note', 'skills', 'view', 'steps', ...PARAMS];
export const SCALE_MIN = 0.5, SCALE_MAX = 1.5;
export const animsOf = links => (Array.isArray(links?.animations) ? links.animations.filter(a => a && typeof a === 'object' && a.id && Array.isArray(a.steps) && a.steps.length) : []);
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o && o[k] != null).map(k => [k, o[k]]));
// an animation, at the step params.step (1-based; default 1) -> { view, problems }: the step's view,
// with view.anim: { id, name, step (0-based), steps: [{ title, text, view, scale, dur }], schematic }
function resolveAnim(a, params, links) {
  const problems = [], seen = new Set(), note = p => { if (!seen.has(p.why)) { seen.add(p.why); problems.push(p); } };
  for (const k of Object.keys(params)) if (k !== 'step' && !PARAMS.includes(k)) note({ why: `unknown parameter "${k}" (step, ${PARAMS.join(', ')})`, error: false });
  const base = a.view ? viewsOf(links).find(v => v.id === a.view) : null;
  if (a.view && !base) note({ why: `animation ${a.id}: no view "${a.view}" to start from`, error: false });
  let acc = { ...pick(base, PARAMS), ...pick(a, PARAMS) }, scale = {};
  const once = pick(params, PARAMS);
  const steps = a.steps.map(s => {
    s = s && typeof s === 'object' ? s : {};
    acc = { ...acc, ...pick(s, PARAMS) };
    if (s.scale !== undefined) scale = s.scale && typeof s.scale === 'object' ? s.scale : {};
    const probs = [];
    const view = viewFrom({ ...acc, ...once, id: a.id, name: a.name, note: a.note, skills: a.skills, own: true }, probs);
    probs.forEach(note);
    const sc = {};
    for (const [id, x] of Object.entries(scale)) {
      const [f, at] = Array.isArray(x) ? x : [x, null], n = Number(f);
      if (Number.isFinite(n)) for (const o of expand([id]).ids) sc[o] = { f: Math.min(SCALE_MAX, Math.max(SCALE_MIN, n)), at: CUTS.includes(at) ? at : null };
    }
    const dur = Number(s.dur);
    return { title: String(s.title || ''), text: String(s.text || ''), view, scale: sc, dur: Number.isFinite(dur) && dur >= 0 ? Math.min(dur, 10) : 0.9 };
  });
  let step = 0;
  if (params.step != null && params.step !== '') {
    const n = Math.round(Number(params.step));
    if (!Number.isFinite(n) || n < 1 || n > steps.length) note({ why: `step: "${params.step}" is not a step of ${a.id} (1 to ${steps.length})`, error: false });
    else step = n - 1;
  }
  const schematic = steps.some(s => Object.keys(s.scale).length);
  const view = { ...steps[step].view, anim: { id: a.id, name: String(a.name || ''), note: String(a.note || ''), step, steps, schematic } };
  return { view, problems };
}
// a topic's own animations (anatomy.json "animations"), for linkProblems
function animProblems(links, skillExists) {
  const anims = links.animations, out = [];
  if (anims == null) return out;
  if (!Array.isArray(anims)) return ['animations should be a list of { "id", "name", "steps": [ … ] }'];
  const ids = new Set(), viewIds = new Set(viewsOf(links).map(v => v.id));
  for (const [i, a] of anims.entries()) {
    if (!a || typeof a !== 'object' || Array.isArray(a)) { out.push(`animations[${i}] is not an object`); continue; }
    const at = `animations.${a.id || '[' + i + ']'}`;
    if (!a.id || !/^[a-z0-9][a-z0-9-]*$/.test(String(a.id))) out.push(`${at}: an id of lowercase letters, digits and dashes is needed (it is how a lesson names it: body:<id>?step=1)`);
    else if (ids.has(a.id)) out.push(`${at}: the id is used twice`);
    else if (viewIds.has(a.id) || organById(a.id)) out.push(`${at}: the id is a view's or an organ's too (body:${a.id} would mean two things)`);
    ids.add(a.id);
    if (!a.name) out.push(`${at}: no name (what the learner reads on its button)`);
    for (const k of Object.keys(a)) if (!ANIM_KEYS.includes(k)) out.push(`${at}: unknown key "${k}" (${ANIM_KEYS.join(', ')})`);
    if (a.view != null && !viewIds.has(a.view)) out.push(`${at}: no view "${a.view}" to start from (bin/learn anatomy views)`);
    if (!Array.isArray(a.steps) || !a.steps.length) { out.push(`${at}: steps should be a non-empty list of { "title", … }`); continue; }
    for (const [k, s] of a.steps.entries()) {
      const sat = `${at}.steps[${k + 1}]`;
      if (!s || typeof s !== 'object' || Array.isArray(s)) { out.push(`${sat} is not an object`); continue; }
      if (!s.title) out.push(`${sat}: no title (the step's name over its caption)`);
      for (const key of Object.keys(s)) if (!STEP_KEYS.includes(key)) out.push(`${sat}: unknown key "${key}" (${STEP_KEYS.join(', ')})`);
      if (s.scale != null) {
        if (typeof s.scale !== 'object' || Array.isArray(s.scale)) out.push(`${sat}: scale should be { "<organ id>": factor }`);
        else for (const [id, f] of Object.entries(s.scale)) {
          if (!expand([id]).ids.length) out.push(`${sat}: scale: no organ or system "${id}"`);
          const [n, side] = Array.isArray(f) && f.length === 2 ? f : [f, null];
          if (typeof n !== 'number' || n < SCALE_MIN || n > SCALE_MAX) out.push(`${sat}: scale.${id}: ${JSON.stringify(f)} is not a number from ${SCALE_MIN} to ${SCALE_MAX}, or [number, side] (a schematic change of size, kept small enough to read against the real shape)`);
          else if (side != null && !CUTS.includes(side)) out.push(`${sat}: scale.${id}: "${side}" is not one of ${CUTS.join(', ')} (the side it stays fixed at)`);
        }
      }
      if (s.dur != null && !(typeof s.dur === 'number' && s.dur >= 0 && s.dur <= 10)) out.push(`${sat}: dur should be seconds, 0 to 10`);
    }
    const r = resolveAnim(a, {}, links);
    for (const p of r.problems) if (!/^animation [^:]+: no view/.test(p.why)) out.push(`${at}: ${p.why}`);   // (a missing view is said above)
    r.view.anim.steps.forEach((s, k) => { if (!s.view.show.length) out.push(`${at}.steps[${k + 1}]: shows no organ`); });
    if (skillExists) for (const sk of idList(a.skills)) if (!skillExists(sk)) out.push(`${at}: no skill ${sk} in the tree`);
  }
  return out;
}

// a topic's own views (anatomy.json "views"), for linkProblems
function viewProblems(views, skillExists) {
  const out = [];
  if (views == null) return out;
  if (!Array.isArray(views)) return ['views should be a list of { "id", "name", "show", … }'];
  const seen = new Set();
  for (const [i, v] of views.entries()) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) { out.push(`views[${i}] is not an object`); continue; }
    const at = `views.${v.id || '[' + i + ']'}`;
    if (!v.id || !/^[a-z0-9][a-z0-9-]*$/.test(String(v.id))) out.push(`${at}: an id of lowercase letters, digits and dashes is needed (it is how a lesson names it: body:<id>)`);
    else if (seen.has(v.id)) out.push(`${at}: the id is used twice`);
    seen.add(v.id);
    if (!v.name) out.push(`${at}: no name (what the learner reads on its button)`);
    for (const k of Object.keys(v)) if (!['id', 'name', 'note', 'skills', ...PARAMS].includes(k)) out.push(`${at}: unknown key "${k}" (id, name, note, skills, ${PARAMS.join(', ')})`);
    const probs = [];
    const view = viewFrom(v, probs);
    if (!view.show.length) out.push(`${at}: show names no organ`);
    for (const p of probs) out.push(`${at}: ${p.why}`);
    if (skillExists) for (const s of view.skills) if (!skillExists(s)) out.push(`${at}: no skill ${s} in the tree`);
  }
  return out;
}
