// The Guestbook: signing it and reading it (guestbook.html), and Jude's page for new notes (/admin/).
// Notes are stored by the site's Worker (src/worker.js): /api/guestbook for visitors, /admin/api/notes for Jude.
(() => {
  const API = '/api/guestbook';
  const ADMIN_API = '/admin/api/notes';
  // the doodle pad is a 320 by 200 grid; the Worker checks these same inks and pen sizes
  const PAD_W = 320, PAD_H = 200;
  const INKS = [
    ['Black', '#1b1420'], ['Pink', '#e0258f'], ['Purple', '#8b2cff'], ['Blue', '#2f7fe0'],
    ['Green', '#3fb34a'], ['Red', '#d8282c'], ['Orange', '#ff8a1f'], ['Yellow', '#ffd21f'],
    ['Teal', '#12b5b0'], ['Brown', '#8a5a2b'],
    ['Eraser', '#fffdf8'], // paints in the pad's paper color, the same paper the doodles are shown on
    ['Lavender', '#b98cff'], ['Gray', '#8a8291'], ['Light pink', '#ffa3d1'], ['Sky blue', '#7cc8ff'],
    ['Lime', '#a6e03c'], ['Navy', '#1f2f7a'], ['White', '#ffffff'], ['Maroon', '#7d1d3f'],
  ];
  // saved doodles store each ink by its place in this list: never reorder or remove, only add at the end (and raise INKS in src/worker.js)
  const ERASER = INKS.findIndex(([name]) => name === 'Eraser');
  // on the pad the colors come first, in list order, and the eraser last
  const PAD_INKS = [...INKS.keys()].filter(i => i !== ERASER).concat(ERASER);
  const ERASER_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.6 3.4 21 9.8 11.8 19H6.9l-3.6-3.6a1.6 1.6 0 0 1 0-2.3z" fill="#ff8fc4"/><path d="M8.2 8.6 15.4 15.8 11.8 19H6.9l-3.6-3.6a1.6 1.6 0 0 1 0-2.3z" fill="#7fb4ff"/><path d="M14.6 3.4 21 9.8 11.8 19H6.9l-3.6-3.6a1.6 1.6 0 0 1 0-2.3zM8.2 8.6l7.2 7.2M11.8 19H21" fill="none" stroke="#1b1420" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>';
  const PENS = [['Thin', 3], ['Medium', 6], ['Thick', 12]];
  const MAX_POINTS = 6000;
  const STOCKS = ['lilac', 'sky', 'mint', 'peach', 'pink', 'aqua', 'butter', 'salmon', 'leaf', 'powder'];
  const SVG = 'http://www.w3.org/2000/svg';

  const $ = (sel, root = document) => root.querySelector(sel);
  const el = (tag, props = {}, ...kids) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...kids.filter(k => k != null && k !== false));
    return node;
  };
  const day = ms => new Date(ms).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

  // A doodle as an SVG picture: each stroke is [ink, pen, x, y, x, y, …]
  function doodleSvg(doodle, label) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', `0 0 ${PAD_W} ${PAD_H}`);
    svg.setAttribute('class', 'doodle');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label);
    for (const [ink, pen, ...xy] of doodle.s) {
      const path = document.createElementNS(SVG, 'path');
      let d = '';
      for (let i = 0; i < xy.length; i += 2) d += `${i ? 'L' : 'M'}${xy[i]} ${xy[i + 1]}`;
      path.setAttribute('d', d);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', (INKS[ink] ?? INKS[0])[1]);
      path.setAttribute('stroke-width', pen);
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-linejoin', 'round');
      svg.append(path);
    }
    return svg;
  }

  // One note as a paper card. Everything people wrote goes in as text, never as HTML.
  function noteCard(n) {
    const card = el('li', { className: 'note paper boxed' });
    card.style.setProperty('--stock', `var(--${STOCKS[n.id % STOCKS.length]})`);
    card.style.setProperty('--tilt', `${[-1.2, .8, -.5, 1.1, -.9, .4][n.id % 6]}deg`);
    card.append(
      el('p', { className: 'note-who', textContent: n.place ? `${n.name}, ${n.place}` : n.name }),
      el('p', { className: 'note-when', textContent: day(n.created) }),
      el('p', { className: 'note-msg', textContent: n.message }),
    );
    if (n.doodle) card.append(doodleSvg(n.doodle, `A doodle by ${n.name}.`));
    if (n.reply) card.append(el('div', { className: 'reply' },
      el('img', { className: 'reply-face', src: '/assets/img/jude-avatar.webp', alt: '', width: 44, height: 44, loading: 'lazy' }),
      el('div', { className: 'reply-text' }, el('strong', { textContent: 'Jude says' }), n.reply)));
    return card;
  }

  async function call(url, { method = 'GET', body, password } = {}) {
    const headers = {};
    if (body) headers['content-type'] = 'application/json';
    if (password) headers.authorization = `Bearer ${password}`;
    let res, data = {};
    try {
      res = await fetch(url, { method, headers, body: body && JSON.stringify(body) });
      data = await res.json();
    } catch {
      throw Object.assign(new Error('The guestbook couldn’t be reached. Check your connection and try again.'), { status: 0 });
    }
    if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Please try again.'), { status: res.status });
    return data;
  }

  const page = document.body.dataset.page;
  if (page === 'guestbook') { signing(); reading(); }
  if (page === 'admin') admin();

  // ---------- the doodle pad ----------
  function doodlePad(fieldset) {
    const canvas = $('canvas', fieldset);
    const ctx = canvas.getContext('2d');
    const scale = canvas.width / PAD_W;
    const strokes = [];
    let ink = 0, pen = 6, current = null, points = 0;

    const radios = (box, items, isOn, pick, make) => {
      const buttons = items.map(([name, value], i) => {
        const b = make(name, value);
        b.type = 'button';
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-label', name);
        b.addEventListener('click', () => { pick(i, value); sync(); });
        box.append(b);
        return b;
      });
      const sync = () => buttons.forEach((b, i) => {
        b.setAttribute('aria-checked', String(isOn(i, items[i][1])));
        b.tabIndex = isOn(i, items[i][1]) ? 0 : -1;
      });
      box.addEventListener('keydown', e => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const at = buttons.indexOf(document.activeElement);
        const next = buttons[(at + step + buttons.length) % buttons.length];
        next.click();
        next.focus();
      });
      sync();
    };
    radios($('.inks', fieldset), PAD_INKS.map(i => [INKS[i][0], i]), (k, i) => i === ink, (k, i) => { ink = i; canvas.classList.toggle('erasing', i === ERASER); }, (name, i) => {
      if (i === ERASER) {
        // a labeled button with a drawing of an eraser, so it reads as one at a glance
        const b = el('button', { className: 'ink-dot eraser', title: 'Eraser' });
        b.innerHTML = ERASER_ICON;
        b.append(el('span', { textContent: 'Eraser' }));
        return b;
      }
      const b = el('button', { className: 'ink-dot' });
      b.style.setProperty('--c', INKS[i][1]);
      return b;
    });
    radios($('.pens', fieldset), PENS, (i, size) => size === pen, (i, size) => { pen = size; }, (name, size) => {
      const b = el('button', { className: 'pen-dot' }, el('i'));
      b.firstChild.style.setProperty('--s', `${Math.max(4, size * 1.4)}px`);
      return b;
    });

    const undo = $('[data-act="undo"]', fieldset);
    const clear = $('[data-act="clear"]', fieldset);
    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const [i, p, ...xy] of strokes) {
        ctx.strokeStyle = INKS[i][1];
        ctx.lineWidth = p * scale;
        ctx.beginPath();
        for (let k = 0; k < xy.length; k += 2) ctx[k ? 'lineTo' : 'moveTo'](xy[k] * scale, xy[k + 1] * scale);
        ctx.stroke();
      }
      undo.disabled = clear.disabled = !strokes.length;
    };
    const spot = e => {
      const r = canvas.getBoundingClientRect();
      const x = Math.round(((e.clientX - r.left) / r.width) * PAD_W);
      const y = Math.round(((e.clientY - r.top) / r.height) * PAD_H);
      return [Math.min(PAD_W, Math.max(0, x)), Math.min(PAD_H, Math.max(0, y))];
    };
    canvas.addEventListener('pointerdown', e => {
      if (e.button > 0 || points >= MAX_POINTS) return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      const [x, y] = spot(e);
      current = [ink, pen, x, y, x, y]; // a tap leaves a dot
      strokes.push(current);
      points += 2;
      draw();
    });
    canvas.addEventListener('pointermove', e => {
      if (!current || points >= MAX_POINTS) return;
      const [x, y] = spot(e);
      const lx = current[current.length - 2], ly = current[current.length - 1];
      if (Math.hypot(x - lx, y - ly) < 1.5) return;
      current.push(x, y);
      points++;
      draw();
    });
    const lift = () => { current = null; };
    canvas.addEventListener('pointerup', lift);
    canvas.addEventListener('pointercancel', lift);
    undo.addEventListener('click', () => {
      const gone = strokes.pop();
      if (gone) points -= (gone.length - 2) / 2;
      draw();
    });
    clear.addEventListener('click', () => { strokes.length = 0; points = 0; draw(); });
    draw();

    return {
      // a pad with nothing but eraser strokes on it is blank, so it sends no doodle
      value: () => (strokes.some(s => s[0] !== ERASER) ? { s: strokes.map(s => s.slice()) } : null),
      reset: () => clear.click(),
    };
  }

  // ---------- signing ----------
  function signing() {
    const form = $('form.sign');
    const pad = doodlePad($('.pad', form));
    const status = $('.status', form);
    const submit = $('.sign-btn', form);
    const message = form.elements.message;
    const left = $('.count-left', form);
    const say = (text, kind) => { status.textContent = text; status.className = `status ${kind}`; };

    const count = () => {
      const n = 600 - [...message.value].length;
      left.textContent = `${n} letter${n === 1 ? '' : 's'} left`;
      left.classList.toggle('low', n < 40);
    };
    message.addEventListener('input', count);
    count();
    for (const input of [form.elements.name, message]) {
      input.addEventListener('input', () => input.removeAttribute('aria-invalid'));
    }

    form.addEventListener('submit', async e => {
      e.preventDefault();
      const name = form.elements.name.value.trim();
      const text = message.value.trim();
      const missing = [!name && form.elements.name, !text && message].filter(Boolean);
      missing.forEach(input => input.setAttribute('aria-invalid', 'true'));
      if (missing.length) {
        say(!name ? 'Please add your name (a nickname is fine).' : 'Please write a little note.', 'bad');
        missing[0].focus();
        return;
      }
      submit.disabled = true;
      say('Sending…', '');
      try {
        await call(API, {
          method: 'POST',
          body: { name, place: form.elements.place.value.trim(), message: text, doodle: pad.value(), website: form.elements.website.value },
        });
        form.reset();
        pad.reset();
        count();
        say('Thank you! Your note is on its way to Jude, and will show up here once they’ve read it.', 'ok');
      } catch (err) {
        say(err.message, 'bad');
      } finally {
        submit.disabled = false;
      }
    });
  }

  // ---------- reading ----------
  function reading() {
    const list = $('.notes');
    const more = $('.more');
    const empty = $('.book-empty');
    let oldest = null;
    const load = async () => {
      more.disabled = true;
      try {
        const { notes, more: hasMore } = await call(oldest ? `${API}?before=${oldest}` : API);
        list.append(...notes.map(n => noteCard(n)));
        if (notes.length) oldest = notes[notes.length - 1].id;
        empty.hidden = list.children.length > 0;
        more.hidden = !hasMore;
      } catch {
        empty.textContent = 'The guestbook is taking a nap. Please check back soon!';
        empty.hidden = list.children.length > 0;
        more.hidden = true;
      } finally {
        more.disabled = false;
      }
    };
    more.addEventListener('click', load);
    load();
  }

  // ---------- Jude's page ----------
  function admin() {
    const KEY = 'judetopia.admin';
    const gate = $('.gate');
    const desk = $('.desk');
    const choices = $('.choices');
    const title = $('.page-head h1');
    const lede = $('.page-head .lede');
    const list = $('.admin-notes');
    const tabs = $('.tabs');
    const gateStatus = $('.status', gate);
    let password = sessionStorage.getItem(KEY);
    let notes = [];
    let showing = 'pending';
    const LABELS = { pending: 'Waiting', approved: 'Shown', hidden: 'Hidden' };

    const signOut = (why = '') => {
      sessionStorage.removeItem(KEY);
      password = null;
      desk.hidden = true;
      choices.hidden = true;
      gate.hidden = false;
      if (location.hash) history.replaceState(null, '', location.pathname);
      route();
      gateStatus.textContent = why;
      gateStatus.className = 'status bad';
      gate.elements.password.focus();
    };

    const render = () => {
      tabs.replaceChildren(...Object.entries(LABELS).map(([status, label]) => {
        const b = el('button', { type: 'button', className: 'chip-btn', textContent: `${label} (${notes.filter(n => n.status === status).length})` });
        b.setAttribute('aria-pressed', String(status === showing));
        b.addEventListener('click', () => { showing = status; render(); });
        return b;
      }));
      const these = notes.filter(n => n.status === showing);
      list.replaceChildren(...these.map(n => adminCard(n)));
      if (!these.length) list.append(el('li', { className: 'book-empty', textContent: showing === 'pending' ? 'No new notes. All caught up!' : 'Nothing here.' }));
    };

    const act = async (n, body, button) => {
      button.disabled = true;
      try {
        await call(`${ADMIN_API}/${n.id}`, { method: 'POST', body, password });
        if (body.action === 'delete') notes = notes.filter(x => x !== n);
        if (body.action === 'approve') n.status = 'approved';
        if (body.action === 'hide') n.status = 'hidden';
        if (body.action === 'reply') n.reply = body.reply.trim() || null;
        render();
      } catch (err) {
        if (err.status === 401) return signOut(err.message);
        alert(err.message);
        button.disabled = false;
      }
    };

    function adminCard(n) {
      const card = noteCard(n);
      card.querySelector('.reply')?.remove();
      card.querySelector('.note-who').append(el('span', { className: `badge ${n.status}`, textContent: LABELS[n.status] }));

      const reply = el('textarea', { rows: 2, maxLength: 600, value: n.reply ?? '' });
      const save = el('button', { type: 'button', className: 'chip-btn', textContent: n.reply ? 'Save reply' : 'Add reply' });
      save.addEventListener('click', () => act(n, { action: 'reply', reply: reply.value }, save));
      card.append(el('label', { className: 'field reply-box' }, el('span', { textContent: 'Your reply (shown under the note)' }), reply));

      const acts = el('div', { className: 'note-acts' });
      if (n.status !== 'approved') {
        const b = el('button', { type: 'button', className: 'chip-btn approve', textContent: 'Show on the guestbook' });
        b.addEventListener('click', () => act(n, { action: 'approve' }, b));
        acts.append(b);
      }
      if (n.status !== 'hidden') {
        const b = el('button', { type: 'button', className: 'chip-btn', textContent: 'Hide' });
        b.addEventListener('click', () => act(n, { action: 'hide' }, b));
        acts.append(b);
      }
      acts.append(save);
      const del = el('button', { type: 'button', className: 'chip-btn delete', textContent: 'Delete' });
      del.addEventListener('click', () => {
        if (confirm(`Delete the note from ${n.name} for good? This can’t be undone.`)) act(n, { action: 'delete' }, del);
      });
      acts.append(del);
      card.append(acts);
      return card;
    }

    const open = async () => {
      try {
        ({ notes } = await call(ADMIN_API, { password }));
        sessionStorage.setItem(KEY, password);
        try { localStorage.setItem('judetopia.me', '1'); } catch {} // the visitor counter skips Jude's own visits from this browser
        gate.hidden = true;
        const waiting = notes.filter(n => n.status === 'pending').length;
        const count = $('.choice-count');
        count.textContent = waiting ? `${waiting} new` : 'All caught up';
        count.classList.toggle('new', waiting > 0);
        count.hidden = false;
        route();
        render();
      } catch (err) {
        signOut(err.message);
      }
    };

    // the choice of pages (/admin/), or the notes (/admin/#notes)
    function route() {
      const signedIn = !!password && gate.hidden;
      const onNotes = signedIn && location.hash === '#notes';
      choices.hidden = !signedIn || onNotes;
      desk.hidden = !onNotes;
      title.textContent = onNotes ? 'Guestbook notes' : 'Hi, Jude!';
      lede.replaceChildren(...(onNotes
        ? ['New notes wait here until you show them on the ', el('a', { href: '/guestbook.html', textContent: 'Guestbook' }), '.']
        : [signedIn ? 'What would you like to look at?' : 'Sign in to write posts and see your Guestbook notes and visitors.']));
      document.title = `${onNotes ? 'Guestbook notes' : 'Admin'} — Judetopia`;
    }
    addEventListener('popstate', route);
    addEventListener('hashchange', () => { route(); scrollTo(0, 0); });
    $('.back').addEventListener('click', e => { e.preventDefault(); history.pushState(null, '', location.pathname); route(); });

    gate.addEventListener('submit', e => {
      e.preventDefault();
      password = gate.elements.password.value;
      gate.elements.password.value = '';
      gateStatus.textContent = 'Opening…';
      gateStatus.className = 'status';
      open();
    });
    $('.signout').addEventListener('click', () => signOut());
    route();
    if (password) open();
  }
})();
