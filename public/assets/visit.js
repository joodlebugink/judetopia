// The visitor counter: tells the site's Worker (/api/visit, in src/worker.js) about each page view,
// so Jude can see on /admin/visitors.html how many people came and where they came from.
// Nothing about the person is stored: no cookies, and the Worker keeps no IP addresses.
(() => {
  // automated browsers announce themselves; and Jude's own visits don't count once they've opened /admin/ in this browser
  if (navigator.webdriver) return;
  try { if (localStorage.getItem('judetopia.me')) return; } catch {}

  const SESSION = 'judetopia.visiting';
  let first = false;
  try { first = !sessionStorage.getItem(SESSION); sessionStorage.setItem(SESSION, '1'); } catch {}

  // a tagged link (judetopia.com/?src=story, or the /bio and /story short links): read the tag, then tidy it
  // out of the address so a copied link isn't counted as another story tap
  const params = new URLSearchParams(location.search);
  const tag = params.get('src') || params.get('utm_source') || '';
  if (params.has('src') || params.has('utm_source')) {
    ['src', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].forEach(k => params.delete(k));
    const rest = params.toString();
    history.replaceState(history.state, '', location.pathname + (rest ? `?${rest}` : '') + location.hash);
  }

  const view = {
    path: location.pathname.replace(/\.html$/, '').replace(/\/index$/, '/') || '/',
    first,
    ref: first ? document.referrer : '',
    tag: first ? tag : '',
  };

  // count the view once the page has been on screen for a moment, so a page that's opened and
  // thrown away by a link checker doesn't count
  let sent = false;
  const send = () => {
    if (sent) return;
    sent = true;
    const body = JSON.stringify(view); // sent as plain text: every browser allows that in a beacon
    if (!navigator.sendBeacon?.('/api/visit', body)) {
      fetch('/api/visit', { method: 'POST', body, keepalive: true }).catch(() => {});
    }
  };
  let timer = null;
  const wait = () => {
    clearTimeout(timer);
    if (document.visibilityState === 'visible') timer = setTimeout(send, 1500);
  };
  document.addEventListener('visibilitychange', wait);
  // assets/buttons.js says how many button eyes someone has found, and when they've found every one
  const tell = data => {
    const body = JSON.stringify(data);
    if (!navigator.sendBeacon?.('/api/visit', body)) fetch('/api/visit', { method: 'POST', body, keepalive: true }).catch(() => {});
  };
  addEventListener('judetopia:hunt-progress', e => tell({ hunt: 'progress', found: e.detail?.found, total: e.detail?.total }));
  addEventListener('judetopia:hunt-done', () => tell({ hunt: 'done' }));
  ['pointerdown', 'keydown', 'scroll'].forEach(e => addEventListener(e, send, { once: true, passive: true }));
  wait();
})();
