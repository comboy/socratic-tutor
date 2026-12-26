// The molecules component in the browser (components/README.md), read by web/js/components.js: its
// words and styles, and ![caption](mol:<SMILES>) in messages (embed.js).
import { addWords } from '../../../js/host.js';
import './embed.js';
import pl from './i18n/pl.js';

addWords({ pl });
document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: new URL('./molecules.css', import.meta.url).href }));
