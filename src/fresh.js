// Always the newest version: the browser (especially on a phone) sometimes keeps files of the game in its cache, or shows a
// tab again without reloading. Here we check on opening and every time the tab becomes visible again whether a newer
// version is online (version.js is filled in on every commit). If so: fetch all our own code files fresh (that also
// refreshes the browser cache) and reload the page. Large files (characters, images) are not fetched again.
import { VERSION } from './version.js';

const KEY = 'climbitup-fresh';
const CODE = /\.(js|css|html)(\?|$)|\/$/;

async function latest() {
  const url = new URL('./version.js', import.meta.url);
  url.searchParams.set('t', Date.now());
  const text = await (await fetch(url, { cache: 'no-store' })).text();
  return text.match(/VERSION = '(\d+)'/)?.[1];
}

let busy = false;
async function check() {
  if (busy) return;
  busy = true;
  try {
    const v = await latest();
    if (!v || v === VERSION) return;
    // Reload at most once per new version (no endless loop if something stays old anyway).
    if (sessionStorage.getItem(KEY) === v) return;
    sessionStorage.setItem(KEY, v);
    const urls = new Set([location.href]);
    for (const e of performance.getEntriesByType('resource')) {
      if (e.name.startsWith(location.origin) && CODE.test(e.name)) urls.add(e.name);
    }
    await Promise.all([...urls].map((u) => fetch(u, { cache: 'reload' }).catch(() => {})));
    location.reload();
  } catch {
    // offline or something failed: just keep playing with what is there
  } finally {
    busy = false;
  }
}

export function keepFresh() {
  check();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  window.addEventListener('pageshow', (e) => { if (e.persisted) check(); });
}
