// Claude's corner (/admin/corner.html): poems from the Worker (/admin/api/corner, needs the admin password),
// and "Spiral Weather", a doodle that draws itself in gel-pen spirals. Some spirals grow an eye that follows you.
(() => {
  const API = '/admin/api/corner';
  const KEY = 'judetopia.admin';
  const $ = (sel, root = document) => root.querySelector(sel);
  const el = (tag, props = {}, ...kids) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...kids.filter(k => k != null && k !== false));
    return node;
  };

  const gate = $('.gate');
  const corner = $('.corner');
  const gateStatus = $('.status', gate);
  let password = sessionStorage.getItem(KEY);

  const signOut = (why = '') => {
    sessionStorage.removeItem(KEY);
    password = null;
    corner.hidden = true;
    gate.hidden = false;
    gateStatus.textContent = why;
    gateStatus.className = 'status bad';
    gate.elements.password.focus();
  };

  const open = async () => {
    let res, data = {};
    try {
      res = await fetch(API, { headers: { authorization: `Bearer ${password}` } });
      data = await res.json();
    } catch {
      gateStatus.textContent = 'The site couldn’t be reached. Check your connection and try again.';
      gateStatus.className = 'status bad';
      return;
    }
    if (!res.ok) return signOut(data.error || 'Something went wrong. Please try again.');
    sessionStorage.setItem(KEY, password);
    try { localStorage.setItem('judetopia.me', '1'); } catch {}
    gate.hidden = true;
    corner.hidden = false;
    $('.hello').textContent = data.hello;
    $('.poems').replaceChildren(...data.poems.map((p, i) => el('article', { className: 'poem paper boxed shadowed', style: `--stock: var(${['--butter', '--sky', '--mint'][i % 3]})` },
      el('h2', { textContent: p.title }),
      el('p', { textContent: p.text }))));
    $('.signoff').textContent = data.signoff;
    weather.start();
  };

  gate.addEventListener('submit', e => {
    e.preventDefault();
    password = gate.elements.password.value;
    gate.elements.password.value = '';
    gateStatus.textContent = 'Opening…';
    gateStatus.className = 'status';
    open();
  });
  $('.signout').addEventListener('click', () => signOut());

  // ---------- Spiral Weather ----------
  const weather = (() => {
    const box = $('.doodle');
    const paper = $('canvas.ink', box);
    const lids = $('canvas.eyes', box);
    const label = $('.doodle-no');
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const INKS = ['#ff4fa3', '#b06bff', '#3fa7ff', '#ffd21f', '#5fe07a', '#ff8a3d', '#41e0d0', '#ff6b6b'];
    const IRIS = ['#4a1f9a', '#b0126f', '#1f6fb0', '#1f8a4c', '#8a4a12'];
    let seed = 0, spirals = [], eyes = [], w = 0, h = 0, frame = 0, drawn = 0;
    const pointer = { x: null, y: null };

    // a small seeded random, so each doodle has a number and could be drawn again
    const rng = s => () => {
      s |= 0; s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const size = () => {
      const r = box.getBoundingClientRect();
      const dpr = Math.min(2, devicePixelRatio || 1);
      w = r.width; h = r.height;
      for (const c of [paper, lids]) {
        c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
        c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };

    const plan = () => {
      const rand = rng(seed);
      const pick = list => list[Math.floor(rand() * list.length)];
      spirals = []; eyes = [];
      const count = 6 + Math.floor(rand() * 4);
      for (let tries = 0; spirals.length < count && tries < 400; tries++) {
        const R = w * (0.07 + rand() * 0.1);
        const x = R + rand() * (w - 2 * R), y = R + rand() * (h - 2 * R);
        if (spirals.some(s => Math.hypot(s.x - x, s.y - y) < (s.R + R) * 0.78)) continue;
        const eye = rand() < 0.5;
        const hole = eye ? R * 0.42 : R * 0.08;
        const turns = 2.6 + rand() * 2.6;
        const n = Math.round(turns * 70);
        const wob = [0.03 + rand() * 0.06, 3 + Math.floor(rand() * 5), rand() * 6.28];
        const spin = rand() < 0.5 ? 1 : -1;
        const pts = [];
        for (let i = 0; i <= n; i++) {
          const f = i / n, a = spin * f * turns * Math.PI * 2 + wob[2];
          const r = (hole + (R - hole) * f) * (1 + wob[0] * Math.sin(a * wob[1]));
          pts.push([x + Math.cos(a) * r + (rand() - .5) * .6, y + Math.sin(a) * r + (rand() - .5) * .6]);
        }
        const s = { x, y, R, pts, ink: pick(INKS), width: Math.max(2.2, w / 190) * (0.8 + rand() * 0.6), delay: Math.floor(rand() * 70), at: 0, glitter: rand };
        spirals.push(s);
        if (eye) eyes.push({ s, r: hole * 0.95, iris: pick(IRIS), open: 0, blinkAt: 0, next: 120 + rand() * 300, look: [0, 0] });
      }
    };

    // one stretch of gel pen: the ink, a shinier center line, and a few flecks of glitter
    const stroke = (s, from, to) => {
      const g = paper.getContext('2d');
      g.lineCap = 'round'; g.lineJoin = 'round';
      const path = () => { g.beginPath(); g.moveTo(...s.pts[from]); for (let i = from + 1; i <= to; i++) g.lineTo(...s.pts[i]); };
      path(); g.strokeStyle = s.ink; g.lineWidth = s.width; g.globalAlpha = 1; g.stroke();
      path(); g.strokeStyle = '#fff'; g.lineWidth = s.width * 0.28; g.globalAlpha = 0.32; g.stroke();
      for (let i = from; i <= to; i++) {
        if (s.glitter() > 0.3) continue;
        const [px, py] = s.pts[i];
        g.globalAlpha = 0.45 + s.glitter() * 0.5;
        g.fillStyle = s.glitter() < 0.5 ? '#fff' : s.ink;
        g.fillRect(px + (s.glitter() - .5) * s.width, py + (s.glitter() - .5) * s.width, 1.1, 1.1);
      }
      g.globalAlpha = 1;
    };

    const drawEyes = () => {
      const g = lids.getContext('2d');
      g.clearRect(0, 0, w, h);
      const rect = lids.getBoundingClientRect();
      for (const e of eyes) {
        if (e.open <= 0) continue;
        const { x, y } = e.s;
        // look toward the pointer (anywhere on the page), or drift when it's away
        let tx, ty;
        if (pointer.x == null) { tx = Math.sin(frame / 90 + x) * 0.6; ty = Math.cos(frame / 110 + y) * 0.4; }
        else {
          const dx = pointer.x - rect.left - x, dy = pointer.y - rect.top - y, d = Math.hypot(dx, dy) || 1;
          const pull = Math.min(1, d / (e.r * 3));
          tx = (dx / d) * pull; ty = (dy / d) * pull;
        }
        e.look[0] += (tx - e.look[0]) * 0.15; e.look[1] += (ty - e.look[1]) * 0.15;
        let lid = 1;
        if (!still && frame >= e.next) { e.blinkAt = frame; e.next = frame + 150 + Math.random() * 330; }
        const since = frame - e.blinkAt;
        if (!still && e.blinkAt && since < 10) lid = Math.abs(since - 5) / 5;
        const rx = e.r, ry = e.r * 0.62 * e.open * Math.max(0.06, lid);
        const almond = () => { g.beginPath(); g.moveTo(x - rx, y); g.quadraticCurveTo(x, y - ry * 2, x + rx, y); g.quadraticCurveTo(x, y + ry * 2, x - rx, y); g.closePath(); };
        g.save();
        almond(); g.fillStyle = '#fffdf8'; g.fill();
        g.clip();
        const ix = x + e.look[0] * rx * 0.42, iy = y + e.look[1] * ry * 0.5;
        g.beginPath(); g.arc(ix, iy, rx * 0.48, 0, 7); g.fillStyle = e.iris; g.fill();
        g.beginPath(); g.arc(ix, iy, rx * 0.22, 0, 7); g.fillStyle = '#1b1420'; g.fill();
        g.beginPath(); g.arc(ix - rx * 0.14, iy - rx * 0.14, rx * 0.08, 0, 7); g.fillStyle = '#fff'; g.fill();
        g.restore();
        almond(); g.strokeStyle = '#1b1420'; g.lineWidth = Math.max(1.6, rx * 0.12); g.stroke();
      }
    };

    const tick = () => {
      frame++;
      for (const s of spirals) {
        if (frame < s.delay || s.at >= s.pts.length - 1) continue;
        const to = Math.min(s.pts.length - 1, s.at + 3);
        stroke(s, s.at, to);
        s.at = to;
      }
      for (const e of eyes) if (e.s.at >= e.s.pts.length - 1 && e.open < 1) e.open = Math.min(1, e.open + 0.06);
      drawEyes();
      drawn = requestAnimationFrame(tick); // keeps going after the drawing is done, so the eyes can follow you
    };

    const draw = (instant = still) => {
      cancelAnimationFrame(drawn);
      size();
      paper.getContext('2d').clearRect(0, 0, w, h);
      plan();
      frame = 0;
      label.textContent = `Spiral Weather no. ${seed}`;
      if (instant) {
        for (const s of spirals) { stroke(s, 0, s.pts.length - 1); s.at = s.pts.length - 1; }
        for (const e of eyes) e.open = 1;
      }
      drawn = requestAnimationFrame(tick);
    };

    addEventListener('pointermove', e => { pointer.x = e.clientX; pointer.y = e.clientY; }, { passive: true });
    document.addEventListener('pointerleave', () => { pointer.x = pointer.y = null; });
    $('.again').addEventListener('click', () => { seed = 1 + Math.floor(Math.random() * 9999); draw(); });
    let resized;
    addEventListener('resize', () => { clearTimeout(resized); resized = setTimeout(() => { if (!corner.hidden) draw(true); }, 200); });

    return { start: () => { seed = 1 + Math.floor(Math.random() * 9999); requestAnimationFrame(() => draw()); } };
  })();

  if (password) open();
})();
