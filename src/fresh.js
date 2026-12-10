// Altijd de nieuwste versie: de browser (vooral op een gsm) houdt bestanden van het spel soms bij in zijn geheugen, of toont een
// tabblad terug zonder te herladen. Hier kijken we bij het openen en telkens als het tabblad weer zichtbaar wordt of online een
// nieuwere versie staat (version.js wordt bij elke commit ingevuld). Zo ja: alle eigen code-bestanden vers ophalen (dat ververst
// ook het browsergeheugen) en de pagina herladen. Grote bestanden (personages, beelden) worden niet opnieuw opgehaald.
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
    // Hooguit één keer per nieuwe versie herladen (geen eindeloze lus als iets toch oud blijft).
    if (sessionStorage.getItem(KEY) === v) return;
    sessionStorage.setItem(KEY, v);
    const urls = new Set([location.href]);
    for (const e of performance.getEntriesByType('resource')) {
      if (e.name.startsWith(location.origin) && CODE.test(e.name)) urls.add(e.name);
    }
    await Promise.all([...urls].map((u) => fetch(u, { cache: 'reload' }).catch(() => {})));
    location.reload();
  } catch {
    // offline of iets mislukt: gewoon verder spelen met wat er is
  } finally {
    busy = false;
  }
}

export function keepFresh() {
  check();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  window.addEventListener('pageshow', (e) => { if (e.persisted) check(); });
}
