// The UI's language. This file is the default (English, nothing to choose); the server answers
// /js/settings.js itself (app/payloads.js settingsJs) with the language config.json sets and its
// dictionary, so every module that imports this gets them before it builds its first string. A
// read-only copy gets the same file written into it.
export const LANG = 'en';
export const dict = {};
export const LANGUAGES = null;  // { code: name } while the language may still be chosen (no topic yet)
export const SETUP = null;      // { audience: 'adult' | 'child', age } while the setup may still be changed (no topic yet)
export const AUDIENCE = null;  // 'child' (config.json "audience"): the UI asks less and explains itself more simply
export const SEND_KEY = true;  // does Ctrl/⌘+Enter send an answer? For a child only with config.json "childSendKey" (app/store.js sendKey)
