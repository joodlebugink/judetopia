// The Feed: reading it (soapbox.html, "Soapbox" in the menu) and Jude's page for writing posts (/admin/posts.html).
// Posts are stored by the site's Worker (src/worker.js): /api/feed for everyone, /admin/api/posts for Jude.
(() => {
  const API = '/api/feed';
  const ADMIN_API = '/admin/api/posts';
  const KEY = 'judetopia.admin'; // the same sign-in as /admin/, kept for this browser tab
  const MAX_POST = 5000;
  const PHOTO_SIDE = 1600; // photos are shrunk so their longest side is at most this many pixels
  const PHOTO_BYTES = 950_000; // and to under this size (the Worker takes up to 1.2 MB)
  const STOCKS = ['lilac', 'sky', 'mint', 'peach', 'pink', 'aqua', 'butter', 'salmon', 'leaf', 'powder'];

  const $ = (sel, root = document) => root.querySelector(sel);
  const el = (tag, props = {}, ...kids) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...kids.filter(k => k != null && k !== false));
    return node;
  };
  // "Dec 30, 2026 · 7:04 PM", in the reader's own time zone
  const when = ms => {
    const d = new Date(ms);
    return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} · ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
  };

  // A post's words, with web addresses turned into links. Everything goes in as text, never as HTML.
  function postText(text) {
    const p = el('p', { className: 'post-text' });
    const parts = text.split(/(https?:\/\/[^\s<>"]+)/g);
    parts.forEach((part, i) => {
      if (i % 2 === 0) { if (part) p.append(part); return; }
      const trail = part.match(/[.,;:!?)\]'"]+$/)?.[0] ?? ''; // leave a full stop or bracket after an address out of the link
      const href = trail ? part.slice(0, -trail.length) : part;
      p.append(el('a', { href, textContent: href, rel: 'noopener nofollow', target: '_blank' }));
      if (trail) p.append(trail);
    });
    return p;
  }

  function postCard(post) {
    const card = el('li', { className: 'post paper boxed', id: `post-${post.id}` });
    card.style.setProperty('--stock', `var(--${STOCKS[post.id % STOCKS.length]})`);
    const time = el('time', { dateTime: new Date(post.created).toISOString(), textContent: when(post.created) });
    if (post.edited) time.title = `Edited ${when(post.edited)}`;
    card.append(el('header', { className: 'post-head' },
      el('img', { className: 'post-face', src: '/assets/img/jude-avatar.webp', alt: '', width: 46, height: 46, loading: 'lazy' }),
      el('span', { className: 'post-who' },
        el('b', { textContent: 'Jude' }),
        el('span', { className: 'post-when' }, el('a', { href: `/soapbox.html#post-${post.id}` }, time), post.edited ? ' · edited' : null))));
    if (post.text) card.append(postText(post.text));
    if (post.photo) {
      card.append(el('img', {
        className: 'post-photo', src: post.photo.src, alt: post.photo.alt || 'A photo Jude posted.',
        width: post.photo.w, height: post.photo.h, loading: 'lazy', decoding: 'async',
      }));
    }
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
      throw Object.assign(new Error('The feed couldn’t be reached. Check your connection and try again.'), { status: 0 });
    }
    if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Please try again.'), { status: res.status });
    return data;
  }

  const page = document.body.dataset.page;
  if (page === 'feed') reading();
  if (page === 'posts') writing();

  // ---------- soapbox.html ----------
  function reading() {
    const list = $('.posts');
    const empty = $('.feed-empty');
    const more = $('.more');
    let oldest = null;

    async function load() {
      more.disabled = true;
      try {
        const { posts, more: hasMore } = await call(oldest ? `${API}?before=${oldest}` : API);
        list.append(...posts.map(postCard));
        if (posts.length) oldest = posts[posts.length - 1].id;
        empty.textContent = list.children.length ? '' : 'No posts yet. Check back soon!';
        more.hidden = !hasMore;
        // a link to one post (soapbox.html#post-12): scroll to it once it's here
        if (location.hash.startsWith('#post-')) document.getElementById(location.hash.slice(1))?.scrollIntoView();
      } catch (err) {
        empty.textContent = err.message;
      }
      more.disabled = false;
    }
    more.addEventListener('click', load);
    load();
  }

  // ---------- /admin/posts.html ----------
  function writing() {
    const gate = $('.gate');
    const desk = $('.desk');
    const form = $('.compose');
    const list = $('.posts');
    const gateStatus = $('.status', gate);
    const status = $('.status', form);
    const text = form.elements.text;
    const fileInput = form.elements.photo;
    const preview = $('.photo-preview');
    const altBox = $('.photo-alt');
    const removePhoto = $('.photo-remove');
    const left = $('.count-left');
    let password = sessionStorage.getItem(KEY);
    let posts = [];
    let photo = null; // { type, data, w, h } once a photo is picked and shrunk

    const signOut = (why = '') => {
      sessionStorage.removeItem(KEY);
      password = null;
      desk.hidden = true;
      gate.hidden = false;
      gateStatus.textContent = why;
      gateStatus.className = 'status bad';
      gate.elements.password.focus();
    };

    const render = () => {
      list.replaceChildren(...posts.map(adminCard));
      if (!posts.length) list.append(el('li', { className: 'feed-empty', textContent: 'No posts yet. Your first one will show up here and on the Soapbox.' }));
    };

    function adminCard(post) {
      const card = postCard(post);
      const acts = el('div', { className: 'post-acts' });
      const edit = el('button', { type: 'button', className: 'chip-btn', textContent: 'Edit' });
      const del = el('button', { type: 'button', className: 'chip-btn delete', textContent: 'Delete' });
      edit.addEventListener('click', () => {
        const box = el('textarea', { rows: 5, maxLength: MAX_POST, value: post.text });
        const alt = post.photo ? el('input', { type: 'text', maxLength: 400, value: post.photo.alt }) : null;
        const save = el('button', { type: 'button', className: 'chip-btn', textContent: 'Save changes' });
        const cancel = el('button', { type: 'button', className: 'chip-btn', textContent: 'Cancel' });
        $('.post-text', card)?.remove();
        card.querySelector('.post-head').after(
          el('label', { className: 'field' }, el('span', { textContent: 'Your post' }), box),
          alt && el('label', { className: 'field' }, el('span', { textContent: 'What’s in the photo (for people who can’t see it)' }), alt));
        acts.replaceChildren(save, cancel);
        box.focus();
        cancel.addEventListener('click', render);
        save.addEventListener('click', async () => {
          save.disabled = true;
          try {
            const body = { action: 'edit', text: box.value };
            if (alt) body.alt = alt.value;
            const { post: saved } = await call(`${ADMIN_API}/${post.id}`, { method: 'POST', body, password });
            posts = posts.map(p => (p.id === post.id ? saved : p));
            render();
          } catch (err) {
            if (err.status === 401) return signOut(err.message);
            alert(err.message);
            save.disabled = false;
          }
        });
      });
      del.addEventListener('click', async () => {
        if (!confirm('Delete this post for good? It comes off the Soapbox right away, and this can’t be undone.')) return;
        del.disabled = true;
        try {
          await call(`${ADMIN_API}/${post.id}`, { method: 'POST', body: { action: 'delete' }, password });
          posts = posts.filter(p => p.id !== post.id);
          render();
        } catch (err) {
          if (err.status === 401) return signOut(err.message);
          alert(err.message);
          del.disabled = false;
        }
      });
      acts.append(edit, del);
      card.append(acts);
      return card;
    }

    const open = async () => {
      try {
        ({ posts } = await call(ADMIN_API, { password }));
        sessionStorage.setItem(KEY, password);
        try { localStorage.setItem('judetopia.me', '1'); } catch {} // the visitor counter skips Jude's own visits from this browser
        gate.hidden = true;
        desk.hidden = false;
        render();
        text.focus();
      } catch (err) {
        signOut(err.message);
      }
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

    const count = () => { left.textContent = `${MAX_POST - [...text.value].length} letters left`; };
    text.addEventListener('input', count);
    count();

    // ---- the photo: shrunk in the browser before it's sent ----
    const clearPhoto = () => {
      photo = null;
      fileInput.value = '';
      if (preview.src) URL.revokeObjectURL(preview.src);
      preview.removeAttribute('src');
      preview.hidden = altBox.hidden = removePhoto.hidden = true;
      form.elements.alt.value = '';
    };
    removePhoto.addEventListener('click', clearPhoto);
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files[0];
      if (!file) return;
      status.textContent = 'Getting the photo ready…';
      status.className = 'status';
      try {
        photo = await shrink(file);
        if (preview.src) URL.revokeObjectURL(preview.src);
        preview.src = URL.createObjectURL(photo.blob);
        preview.hidden = altBox.hidden = removePhoto.hidden = false;
        status.textContent = '';
      } catch {
        clearPhoto();
        status.textContent = 'That photo couldn’t be opened. Try a JPEG or PNG.';
        status.className = 'status bad';
      }
    });

    async function shrink(file) {
      const url = URL.createObjectURL(file);
      try {
        const img = await new Promise((resolve, reject) => {
          const i = new Image();
          i.onload = () => resolve(i);
          i.onerror = reject;
          i.src = url;
        });
        let side = PHOTO_SIDE;
        for (let quality = .86; ; quality -= .08) {
          const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
          const w = Math.max(1, Math.round(img.naturalWidth * scale));
          const h = Math.max(1, Math.round(img.naturalHeight * scale));
          const canvas = el('canvas', { width: w, height: h });
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          let blob = await new Promise(r => canvas.toBlob(r, 'image/webp', quality));
          if (!blob || blob.type !== 'image/webp') { // this browser can't make WebP: JPEG, on white
            ctx.globalCompositeOperation = 'destination-over';
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, w, h);
            blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', quality));
          }
          if (!blob) throw new Error('no photo');
          if (blob.size <= PHOTO_BYTES || side < 400) {
            if (blob.size > PHOTO_BYTES) throw new Error('too big');
            const data = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result).split(',')[1]);
              reader.onerror = reject;
              reader.readAsDataURL(blob);
            });
            return { blob, type: blob.type, data, w, h };
          }
          if (quality < .6) { side = Math.round(side * .8); quality = .94; }
        }
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (!text.value.trim() && !photo) {
        status.textContent = 'Write something or add a photo first.';
        status.className = 'status bad';
        return;
      }
      const button = $('.post-btn', form);
      button.disabled = true;
      status.textContent = 'Posting…';
      status.className = 'status';
      try {
        const body = { text: text.value };
        if (photo) body.photo = { type: photo.type, data: photo.data, w: photo.w, h: photo.h, alt: form.elements.alt.value };
        const { post } = await call(ADMIN_API, { method: 'POST', body, password });
        posts.unshift(post);
        render();
        text.value = '';
        count();
        clearPhoto();
        status.replaceChildren('Posted! It’s at the top of the ', el('a', { href: `/soapbox.html#post-${post.id}`, textContent: 'Soapbox' }), ' now.');
        status.className = 'status ok';
      } catch (err) {
        if (err.status === 401) return signOut(err.message);
        status.textContent = err.message;
        status.className = 'status bad';
      }
      button.disabled = false;
    });

    if (password) open();
  }
})();
