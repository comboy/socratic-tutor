// A Back of the app's own over the history entries a phone's overlays stand on (a side panel's,
// the steps inside it: panels.js; a picture full screen: viz/big.js), that stays in the app.
//
// Chrome keeps 50 entries a tab. When full, it drops the oldest entry a page pushed over without a
// tap or a key (its "history manipulation intervention": such entries are skippable, its Back
// button passes them by), not the oldest of all. In a page loaded a few entries ago that pushes
// without a tap (the tests' scripted clicks; rarely a learner, whose taps count), that is the
// entry under the overlays: history.go(-n), counted from the entries pushed, went one past the
// page's own entries, to the page before it, which loaded (#203: measured in headless Chrome
// 2026-12-07; with 49 other pages in the tab, a base entry and two pushed without a tap, go(-2)
// left the page; with a tap, or below the cap, it did not).
//
// So the entries below are counted first (the Navigation API says which are still this page's),
// and the Back goes no further than they do. Short of n, the entry it lands on stands for the one
// that was dropped: `land` makes its state what that entry's was (a panel's entry for the page
// under it: no overlay), before the page's own popstate listeners read it. Not one of them left
// (the drop took them all): the current entry is made the landing one and a popstate is sent, as
// the real Back would have. Away from the cap, or where there is no Navigation API (Safari, Firefox
// before 2025), it is history.go(-n), as it always was.
let landing = null;
addEventListener('popstate', () => { const f = landing; landing = null; if (f) history.replaceState(f(history.state || {}), ''); }, true);

// how many of the n entries under the current one are still this page's (n when nobody can tell)
export function ownBelow(n) {
  const nav = window.navigation, i = nav?.currentEntry?.index ?? -1;
  if (i < 0) return n;
  const es = nav.entries();
  let k = 0;
  while (k < n && es[i - k - 1]?.sameDocument) k++;
  return k;
}

// Back n entries; land(state) is the state of the entry n below, made from the one it lands on
// when the drop left fewer. Returns how many entries it went back.
export function backOver(n, land) {
  if (n <= 0) return 0;
  const k = ownBelow(n);
  if (k === n) { history.go(-n); return n; }
  if (k) { landing = land; history.go(-k); return k; }
  history.replaceState(land(history.state || {}), '');
  setTimeout(() => dispatchEvent(new PopStateEvent('popstate', { state: history.state })), 0);
  return 0;
}

// the state of an entry without the overlays' marks (a page under them)
export const without = (...keys) => st => { const o = { ...st }; for (const k of keys) delete o[k]; return o; };
// a depth one less (dockStep, vizBig), the mark gone at 0
export const lessDeep = key => st => { const o = { ...st }; if ((o[key] || 0) > 1) o[key]--; else delete o[key]; return o; };
