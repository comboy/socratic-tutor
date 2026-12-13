// The components the UI loads (components/README.md; decision 13 on feedback #256): each one's
// web/index.js, which adds its words and its markup when it loads and says what it puts in the app
// (notebookTabs). One line per component; app/components.js is the server side's list.
import * as body from '../components/body/web/index.js';

export const COMPONENTS = [body];
export const notebookTabs = COMPONENTS.flatMap(c => c.notebookTabs || []);
