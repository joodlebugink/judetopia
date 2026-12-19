// Jude's visitor numbers (/admin/visitors.html), from the site's Worker (/admin/api/visits in src/worker.js).
// Signs in with the same admin password as /admin/, and shares its sign-in for the browser tab.
(() => {
  const API = '/admin/api/visits';
  const KEY = 'judetopia.admin';
  const $ = (sel, root = document) => root.querySelector(sel);
  const el = (tag, props = {}, ...kids) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...kids.filter(k => k != null && k !== false));
    return node;
  };

  // what each source is called on the page
  const NAMES = {
    'tag:story': 'Instagram story', 'tag:bio': 'Instagram link in bio',
    'social:instagram': 'Instagram (no tag: DMs, posts, old links)',
    'search:google': 'Google search', 'search:bing': 'Bing search', 'search:duckduckgo': 'DuckDuckGo search',
    'search:yahoo': 'Yahoo search', 'search:ecosia': 'Ecosia search', 'search:brave': 'Brave search',
    'search:yandex': 'Yandex search', 'search:baidu': 'Baidu search', 'search:startpage': 'Startpage search', 'search:kagi': 'Kagi search',
    'social:facebook': 'Facebook', 'social:threads': 'Threads', 'social:tiktok': 'TikTok', 'social:x': 'X (Twitter)',
    'social:reddit': 'Reddit', 'social:pinterest': 'Pinterest', 'social:linktree': 'Linktree', 'social:bluesky': 'Bluesky',
    'social:youtube': 'YouTube', 'social:etsy': 'Etsy', 'social:tumblr': 'Tumblr', 'social:discord': 'Discord', 'social:linkedin': 'LinkedIn',
    site: 'Other websites (listed below)', direct: 'Direct: typed in, bookmarks, texts and emails',
  };
  const sourceName = s => NAMES[s] ?? (s?.startsWith('tag:') ? `Link tagged “${s.slice(4)}”` : s ?? 'Unknown');
  const PAGES = {
    '/': 'Home', '/records': 'Hall of Records', '/gallery': 'Gallery', '/zines': 'Zines', '/tuba': 'Tuba’s Corner',
    '/gravy': 'Gravy Train', '/tarot': 'Tarot', '/bug': 'Bug of the Week', '/guestbook': 'Guestbook',
  };
  const DEVICES = { phone: 'Phones', computer: 'Computers', tablet: 'Tablets' };
  const RANGES = [[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [365, 'Last year']];
  const n = v => Number(v ?? 0).toLocaleString('en-US');
  // "Baltimore, MD" in the US; "Toronto, Canada" elsewhere
  const countries = new Intl.DisplayNames(['en'], { type: 'region' });
  const countryName = code => { try { return countries.of(code); } catch { return code; } };
  const placeName = ({ city, region, country }) => country === 'US'
    ? [city, region].filter(Boolean).join(', ') || 'Somewhere in the US'
    : [city, countryName(country)].filter(Boolean).join(', ');

  const gate = $('.gate');
  const stats = $('.stats');
  const gateStatus = $('.status', gate);
  let password = sessionStorage.getItem(KEY);
  let days = 30;

  async function call(url) {
    let res, data = {};
    try {
      res = await fetch(url, { headers: { authorization: `Bearer ${password}` } });
      data = await res.json();
    } catch {
      throw Object.assign(new Error('The site couldn’t be reached. Check your connection and try again.'), { status: 0 });
    }
    if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Please try again.'), { status: res.status });
    return data;
  }

  // a list of labeled bars, longest first
  const bars = (list, rows, empty) => {
    const top = Math.max(1, ...rows.map(r => r.value));
    const total = rows.reduce((a, r) => a + r.value, 0);
    list.replaceChildren(...rows.map(r => {
      const li = el('li', {},
        el('span', { className: 'b-name', textContent: r.label }),
        el('span', { className: 'b-num', textContent: `${n(r.value)}${r.share !== false && total ? ` · ${Math.round((r.value / total) * 100)}%` : ''}` }),
      );
      li.style.setProperty('--w', `${(r.value / top) * 100}%`);
      return li;
    }));
    if (!rows.length) list.append(el('li', { className: 'b-empty', textContent: empty }));
  };

  const show = data => {
    const sum = k => data.daily.reduce((a, d) => a + Number(d[k] ?? 0), 0);
    const turned = data.screened.reduce((a, r) => a + Number(r.n), 0);
    const t = data.todayTotals ?? {};
    $('.totals').replaceChildren(...[
      ['Visitors today', t.visitors],
      ['Visitors', sum('visitors'), 'each person counted once a day'],
      ['Visits', sum('visits')],
      ['Pages viewed', sum('views')],
      ['Eye hunt winners', data.hunts, 'people who found every button eye'],
      ['Bots blocked', turned],
    ].map(([label, value, note]) => el('li', { className: 'paper boxed', title: note ?? '' },
      el('b', { textContent: n(value) }), el('span', { textContent: label }))));

    // one bar per day, oldest on the left, with empty days filled in
    const byDay = new Map(data.daily.map(d => [d.day, d]));
    const all = [];
    for (let i = data.days - 1; i >= 0; i--) {
      const d = new Date(`${data.today}T12:00:00`);
      d.setDate(d.getDate() - i);
      const key = d.toLocaleDateString('en-CA');
      all.push({ key, d, visitors: Number(byDay.get(key)?.visitors ?? 0) });
    }
    const top = Math.max(1, ...all.map(x => x.visitors));
    const chart = $('.days');
    chart.style.setProperty('--count', all.length);
    chart.setAttribute('aria-label', `Visitors each day: ${all.map(x => `${x.d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${x.visitors}`).join('; ')}`);
    const every = Math.ceil(all.length / 8);
    chart.replaceChildren(...all.map((x, i) => {
      const col = el('div', { className: 'day', title: `${x.d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}: ${x.visitors}` },
        el('i'),
        el('span', { textContent: (all.length - 1 - i) % every === 0 ? x.d.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' }) : '' }));
      col.style.setProperty('--h', `${(x.visitors / top) * 100}%`);
      return col;
    }));

    // the button-eye hunt: how far each hunter got, grouped (each row knows how many there were to find that day)
    const hunt = (data.progress ?? []).map(r => ({ found: Number(r.found), total: Number(r.total), people: Number(r.people) }));
    const hunters = hunt.reduce((a, r) => a + r.people, 0);
    const groups = [
      ['Found every one', r => r.found >= r.total],
      ['So close: 1 to 3 left', r => r.found < r.total && r.total - r.found <= 3],
      ['More than halfway', r => r.total - r.found > 3 && r.found * 2 > r.total],
      ['Up to halfway', r => r.total - r.found > 3 && r.found * 2 <= r.total && r.found > 1],
      ['Just one', r => r.found === 1 && r.total - r.found > 3],
    ];
    const close = hunt.filter(r => r.found < r.total).sort((a, b) => (a.total - a.found) - (b.total - b.found))[0];
    $('.hunt-sum').textContent = hunters
      ? `${n(hunters)} ${hunters === 1 ? 'person' : 'people'} found at least one button eye.`
        + (close ? ` The closest call stopped at ${close.found} of ${close.total}.` : '')
      : '';
    bars($('.hunt'), hunters ? groups.map(([label, test]) => ({ label, value: hunt.filter(test).reduce((a, r) => a + r.people, 0) })) : [],
      'Nobody has found a button eye yet.');

    bars($('.sources'), data.sources.map(r => ({ label: sourceName(r.source), value: Number(r.visits) })), 'No visits yet.');
    bars($('.places'), (data.places ?? []).map(r => ({ label: placeName(r), value: Number(r.visits) })), 'None yet.');
    bars($('.sites'), data.sites.map(r => ({ label: r.host, value: Number(r.visits) })), 'None yet.');
    bars($('.pages'), data.pages.map(r => ({ label: PAGES[r.path] ?? r.path, value: Number(r.views) })), 'None yet.');
    bars($('.devices'), data.devices.map(r => ({ label: DEVICES[r.device] ?? r.device, value: Number(r.visits) })), 'None yet.');
    bars($('.screened'), data.screened.map(r => ({ label: r.reason[0].toUpperCase() + r.reason.slice(1), value: Number(r.n), share: false })), 'None yet.');
  };

  const tabs = $('.tabs');
  const renderTabs = () => tabs.replaceChildren(...RANGES.map(([d, label]) => {
    const b = el('button', { type: 'button', className: 'chip-btn', textContent: label });
    b.setAttribute('aria-pressed', String(d === days));
    b.addEventListener('click', () => { days = d; renderTabs(); load(); });
    return b;
  }));

  const signOut = (why = '') => {
    sessionStorage.removeItem(KEY);
    password = null;
    stats.hidden = true;
    gate.hidden = false;
    gateStatus.textContent = why;
    gateStatus.className = 'status bad';
    gate.elements.password.focus();
  };

  const load = async () => {
    try {
      const data = await call(`${API}?days=${days}`);
      sessionStorage.setItem(KEY, password);
      try { localStorage.setItem('judetopia.me', '1'); } catch {} // Jude's own visits from this browser aren't counted
      gate.hidden = true;
      stats.hidden = false;
      show(data);
    } catch (err) {
      if (err.status === 401 || err.status === 429 || err.status === 503) return signOut(err.message);
      gateStatus.textContent = err.message;
      gateStatus.className = 'status bad';
    }
  };

  gate.addEventListener('submit', e => {
    e.preventDefault();
    password = gate.elements.password.value;
    gate.elements.password.value = '';
    gateStatus.textContent = 'Opening…';
    gateStatus.className = 'status';
    load();
  });
  $('.signout').addEventListener('click', () => signOut());
  renderTabs();
  if (password) load();
})();
