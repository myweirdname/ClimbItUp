// Always the newest version: the browser (especially on a phone) sometimes keeps files of the game in its cache, or shows a
// tab again without reloading. Here we check on opening and every time the tab becomes visible again whether a newer
// version is online (version.js is filled in on every commit). If so: fetch all our own code files fresh (that also
// refreshes the browser cache) and reload the page. Large files (characters, images) are not fetched again.
// Never in the middle of a climb or a computation: then a notice "New version, tap to load" is shown and the player decides.
import { VERSION } from './version.js';

const KEY = 'climbitup-fresh';
const CODE = /\.(js|css|html)(\?|$)|\/$/;

async function latest() {
  const url = new URL('./version.js', import.meta.url);
  url.searchParams.set('t', Date.now());
  const text = await (await fetch(url, { cache: 'no-store' })).text();
  return text.match(/VERSION = '(\d+)'/)?.[1];
}

// Fetches our code files anew and reloads the page
async function load(v) {
  sessionStorage.setItem(KEY, v);
  const urls = new Set([location.href]);
  for (const e of performance.getEntriesByType('resource')) {
    if (e.name.startsWith(location.origin) && CODE.test(e.name)) urls.add(e.name);
  }
  await Promise.all([...urls].map((u) => fetch(u, { cache: 'reload' }).catch(() => {})));
  location.reload();
}

function offer(v) {
  if (document.getElementById('newVersion')) return;
  const b = document.createElement('button');
  b.id = 'newVersion'; b.type = 'button'; b.textContent = 'New version, tap to load';
  b.onclick = () => { b.disabled = true; b.textContent = 'Loading…'; load(v); };
  document.body.appendChild(b);
}

let checking = false;
// canReload(): may the page be reloaded without the player losing anything?
async function check(canReload) {
  if (checking) return;
  checking = true;
  try {
    const v = await latest();
    if (!v || v === VERSION) return;
    // Reload at most once per new version (no endless loop if something stays old anyway).
    if (sessionStorage.getItem(KEY) === v) return;
    if (canReload()) await load(v); else offer(v);
  } catch {
    // offline or something failed: just keep playing with what is there
  } finally {
    checking = false;
  }
}

// atOpening(), later(): may it reload by itself, at the first check and at the ones after that?
export function keepFresh(atOpening, later) {
  check(atOpening);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(later); });
  window.addEventListener('pageshow', (e) => { if (e.persisted) check(later); });
}
