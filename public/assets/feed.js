// The Feed: reading it (findings.html, "Findings" in the menu) and Jude's page for writing posts (/admin/posts.html).
// Posts are stored by the site's Worker (src/worker.js): /api/feed for everyone, /admin/api/posts for Jude.
(() => {
  const API = '/api/feed';
  const ADMIN_API = '/admin/api/posts';
  const KEY = 'judetopia.admin'; // the same sign-in as /admin/, kept for this browser tab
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
        el('span', { className: 'post-when' }, el('a', { href: `/findings.html#post-${post.id}` }, time), post.edited ? ' · edited' : null))));
    if (post.html) {
      // a formatted post: the Worker cleaned this HTML when it was saved, keeping only safe formatting
      const body = el('div', { className: 'post-body' });
      body.innerHTML = post.html;
      card.append(body);
    } else if (post.text) card.append(postText(post.text)); // an older, plain post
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

  // ---------- findings.html ----------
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
        // a link to one post (findings.html#post-12): scroll to it once it's here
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
  // The editor is Quill (quilljs.com), loaded on this page only. Pictures are their own blocks in the post ("figure"),
  // each with a size, a place, an optional frame and caption. The Worker cleans whatever this sends before saving it.
  function writing() {
    const gate = $('.gate');
    const desk = $('.desk');
    const form = $('.compose');
    const list = $('.posts');
    const gateStatus = $('.status', gate);
    const status = $('.status', form);
    const postBtn = $('.post-btn', form);
    const cancelEdit = $('.cancel-edit', form);
    const fileInput = form.elements.picture;
    const dialog = $('.pic-dialog');
    const picForm = $('.pic-form');
    const DRAFT = 'judetopia.postDraft';
    let password = sessionStorage.getItem(KEY);
    let posts = [];
    let editing = null; // the post being edited, or null for a new post

    const say = (text, kind = '') => { status.textContent = text; status.className = `status ${kind}`; };

    if (!window.Quill) {
      $('.editor-wrap').replaceChildren(el('p', { className: 'status bad', textContent: 'The editor couldn’t load. Check your connection and reload the page.' }));
      postBtn.disabled = true;
    }
    const quill = window.Quill && makeEditor();

    function makeEditor() {
      const Quill = window.Quill;
      // text sizes and line-up are saved as inline styles, so they show the same on Findings and in feed readers
      const Size = Quill.import('attributors/style/size');
      Size.whitelist = ['0.85em', '1.25em', '1.6em', '2.1em'];
      Quill.register(Size, true);
      Quill.register(Quill.import('attributors/style/align'), true);
      const Font = Quill.import('formats/font');
      Font.whitelist = ['lilita', 'bungee', 'typewriter'];
      Quill.register(Font, true);

      const BlockEmbed = Quill.import('blots/block/embed');
      // a picture block: <figure class="post-fig size-… align-… [framed]"><img><figcaption>…</figcaption></figure>
      class Figure extends BlockEmbed {
        static create(v) {
          const node = super.create();
          Figure.draw(node, v);
          return node;
        }
        static draw(node, v) {
          node.className = ['post-fig', `size-${v.size || 'full'}`, `align-${v.align || 'center'}`, v.framed ? 'framed' : ''].filter(Boolean).join(' ');
          node.setAttribute('contenteditable', 'false');
          const img = el('img', { src: v.src, alt: v.alt || '' });
          if (v.w) img.width = v.w;
          if (v.h) img.height = v.h;
          node.replaceChildren(img);
          if (v.caption) node.append(el('figcaption', { textContent: v.caption }));
        }
        static value(node) {
          const img = node.querySelector('img');
          const has = c => node.classList.contains(c);
          return {
            src: img?.getAttribute('src') || '',
            alt: img?.getAttribute('alt') || '',
            w: Number(img?.getAttribute('width')) || null,
            h: Number(img?.getAttribute('height')) || null,
            caption: node.querySelector('figcaption')?.textContent || '',
            size: ['small', 'medium', 'large', 'full'].find(s => has(`size-${s}`)) || 'full',
            align: ['left', 'center', 'right'].find(a => has(`align-${a}`)) || 'center',
            framed: has('framed'),
          };
        }
      }
      Figure.blotName = 'figure';
      Figure.tagName = 'FIGURE';
      Figure.className = 'post-fig';
      class Divider extends BlockEmbed {}
      Divider.blotName = 'divider';
      Divider.tagName = 'HR';
      Quill.register(Figure);
      Quill.register(Divider);

      const icons = Quill.import('ui/icons');
      icons.figure = icons.image;
      icons.divider = '<svg viewBox="0 0 18 18"><line class="ql-stroke" x1="2" x2="16" y1="9" y2="9"/><line class="ql-stroke ql-thin" x1="5" x2="13" y1="5" y2="5" opacity=".5"/><line class="ql-stroke ql-thin" x1="5" x2="13" y1="13" y2="13" opacity=".5"/></svg>';
      icons.undo = '<svg viewBox="0 0 18 18"><polygon class="ql-fill ql-stroke" points="6 10 4 12 2 10 6 10"/><path class="ql-stroke" d="M8.09,13.91A4.6,4.6,0,0,0,9,14,5,5,0,1,0,4,9"/></svg>';
      icons.redo = '<svg viewBox="0 0 18 18"><polygon class="ql-fill ql-stroke" points="12 10 14 12 16 10 12 10"/><path class="ql-stroke" d="M9.91,13.91A4.6,4.6,0,0,1,9,14a5,5,0,1,1,5-5"/></svg>';

      // the site's ink colors first, then a few more
      const COLORS = ['#1b1420', '#b0126f', '#e0258f', '#ff8fc4', '#8b2cff', '#4a1f9a', '#b98cff', '#2b2f8f', '#2f7fe0', '#7cc8ff',
        '#12b5b0', '#1f7a3a', '#3fb34a', '#a6e03c', '#ffd21f', '#ff8a1f', '#d8282c', '#7d1d3f', '#8a5a2b', '#8a8291', '#ffffff'];
      $('#toolbar .ql-color').append(...[false, ...COLORS.slice(1)].map(c => el('option', c ? { value: c } : { selected: true })));
      $('#toolbar .ql-background').append(...[false, '#ffd21f', '#ff8fc4', '#b98cff', '#7cc8ff', '#a6e03c', '#ff8a1f', '#ffffff', '#1b1420'].map(c => el('option', c ? { value: c } : { selected: true })));
      $('#toolbar .ql-align').append(el('option', { selected: true }), ...['center', 'right', 'justify'].map(v => el('option', { value: v })));

      const editor = new Quill('#editor', {
        theme: 'snow',
        placeholder: 'What’s on your mind?',
        formats: ['header', 'font', 'size', 'bold', 'italic', 'underline', 'strike', 'color', 'background', 'script',
          'list', 'indent', 'align', 'blockquote', 'code-block', 'link', 'figure', 'divider'],
        modules: {
          toolbar: {
            container: '#toolbar',
            handlers: {
              figure: () => { savedRange = editor.getSelection(true); fileInput.click(); },
              divider: () => {
                const at = editor.getSelection(true).index;
                editor.insertEmbed(at, 'divider', true, 'user');
                editor.setSelection(at + 1, 0, 'user');
              },
              undo: () => editor.history.undo(),
              redo: () => editor.history.redo(),
            },
          },
          history: { delay: 800, maxStack: 200, userOnly: true },
        },
      });
      // tap a picture in the post to change it
      editor.root.addEventListener('click', e => {
        const node = e.target.closest('figure.post-fig');
        if (!node) return;
        const blot = Quill.find(node);
        if (!blot) return;
        openPicture(Figure.value(node), editor.getIndex(blot));
      });
      editor.on('text-change', (delta, old, source) => { if (source === 'user') saveDraft(); });
      return editor;
    }

    // ---- what the editor holds, as HTML to send ----
    const editorHtml = () => quill.getSemanticHTML().replace(/&nbsp;/g, ' '); // Quill writes every space as &nbsp;
    const isEmpty = () => quill.getText().trim() === '' && !quill.root.querySelector('figure, hr');
    const loadHtml = html => quill.setContents(quill.clipboard.convert({ html }), 'silent');

    // a new post in progress is kept in this browser, so a reload or a dropped connection doesn't lose it
    let draftTimer;
    function saveDraft() {
      if (editing) return;
      clearTimeout(draftTimer);
      draftTimer = setTimeout(() => {
        try { isEmpty() ? localStorage.removeItem(DRAFT) : localStorage.setItem(DRAFT, editorHtml()); } catch {}
      }, 600);
    }
    const clearDraft = () => { clearTimeout(draftTimer); try { localStorage.removeItem(DRAFT); } catch {} };

    // ---- pictures ----
    let savedRange = null;
    let picTarget = null; // { index } of a picture being changed, or null when adding a new one
    let picValue = null;

    fileInput.addEventListener('change', async () => {
      const file = fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      say('Getting the picture ready…');
      try {
        const photo = await shrink(file);
        say('Uploading the picture…');
        const up = await call('/admin/api/photos', { method: 'POST', body: { type: photo.type, data: photo.data, w: photo.w, h: photo.h }, password });
        say('');
        openPicture({ src: up.src, w: up.w, h: up.h, alt: '', caption: '', size: 'large', align: 'center', framed: false }, null);
      } catch (err) {
        if (err.status === 401) return signOut(err.message);
        say(err.status ? err.message : 'That picture couldn’t be opened. Try a JPEG or PNG.', 'bad');
      }
    });

    function openPicture(value, index) {
      picValue = value;
      picTarget = index == null ? null : { index };
      $('.pic-preview').src = value.src;
      picForm.elements.caption.value = value.caption || '';
      picForm.elements.alt.value = value.alt || '';
      picForm.elements.size.value = value.size || 'large';
      picForm.elements.align.value = value.align || 'center';
      picForm.elements.framed.checked = !!value.framed;
      $('.pic-remove').hidden = !picTarget;
      $('[value="save"]', picForm).textContent = picTarget ? 'Save picture' : 'Add picture';
      dialog.showModal();
    }
    dialog.addEventListener('close', () => {
      const choice = dialog.returnValue;
      dialog.returnValue = '';
      if (!picValue || !quill) return;
      const next = {
        ...picValue,
        caption: picForm.elements.caption.value.trim(),
        alt: picForm.elements.alt.value.trim(),
        size: picForm.elements.size.value,
        align: picForm.elements.align.value,
        framed: picForm.elements.framed.checked,
      };
      if (picTarget) {
        if (choice === 'save' || choice === 'remove') quill.deleteText(picTarget.index, 1, 'user');
        if (choice === 'save') quill.insertEmbed(picTarget.index, 'figure', next, 'user');
      } else if (choice === 'save') {
        const at = savedRange ? savedRange.index : quill.getLength() - 1;
        quill.insertEmbed(at, 'figure', next, 'user');
        quill.setSelection(at + 1, 0, 'user');
      }
      picValue = null;
      picTarget = null;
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
            return { type: blob.type, data, w, h };
          }
          if (quality < .6) { side = Math.round(side * .8); quality = .94; }
        }
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    // ---- signing in, the list of posts, editing ----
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
      if (!posts.length) list.append(el('li', { className: 'feed-empty', textContent: 'No posts yet. Your first one will show up here and on Findings.' }));
    };

    // an older plain post, as HTML the editor can open: its words as paragraphs, then its photo as a picture block
    const oldPostHtml = post => {
      const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      let html = (post.text || '').split('\n').map(line => `<p>${esc(line) || '<br>'}</p>`).join('');
      if (post.photo) html += `<figure class="post-fig size-full align-center"><img src="${post.photo.src}" alt="${esc(post.photo.alt || '')}" width="${post.photo.w}" height="${post.photo.h}"></figure>`;
      return html;
    };

    function startEditing(post) {
      if (!quill) return;
      if (!editing && !isEmpty()) saveDraft();
      editing = post;
      loadHtml(post.html || oldPostHtml(post));
      $('.compose-title').textContent = 'Editing a post';
      postBtn.textContent = 'Save changes';
      cancelEdit.hidden = false;
      say(`Editing your post from ${when(post.created)}. It keeps its date.`);
      form.scrollIntoView({ behavior: 'smooth', block: 'start' });
      quill.focus();
    }
    function stopEditing(message = '', kind = '') {
      editing = null;
      $('.compose-title').textContent = 'New post';
      postBtn.textContent = 'Post it';
      cancelEdit.hidden = true;
      let draft = null;
      try { draft = localStorage.getItem(DRAFT); } catch {}
      if (quill) draft ? loadHtml(draft) : quill.setContents([], 'silent');
      say(message, kind);
    }
    cancelEdit.addEventListener('click', () => stopEditing());

    function adminCard(post) {
      const card = postCard(post);
      const acts = el('div', { className: 'post-acts' });
      const edit = el('button', { type: 'button', className: 'chip-btn', textContent: 'Edit' });
      const del = el('button', { type: 'button', className: 'chip-btn delete', textContent: 'Delete' });
      edit.addEventListener('click', () => startEditing(post));
      del.addEventListener('click', async () => {
        if (!confirm('Delete this post for good? It comes off Findings right away, and this can’t be undone.')) return;
        del.disabled = true;
        try {
          await call(`${ADMIN_API}/${post.id}`, { method: 'POST', body: { action: 'delete' }, password });
          posts = posts.filter(p => p.id !== post.id);
          if (editing?.id === post.id) stopEditing();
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
        let draft = null;
        try { draft = localStorage.getItem(DRAFT); } catch {}
        if (quill && draft && isEmpty()) { loadHtml(draft); say('Your unfinished post is back, right where you left it.'); }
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

    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (!quill) return;
      if (isEmpty()) return say('Write something or add a picture first.', 'bad');
      postBtn.disabled = true;
      say(editing ? 'Saving…' : 'Posting…');
      try {
        if (editing) {
          const { post } = await call(`${ADMIN_API}/${editing.id}`, { method: 'POST', body: { action: 'edit', html: editorHtml() }, password });
          posts = posts.map(p => (p.id === post.id ? post : p));
          render();
          stopEditing('Saved! Findings shows the new version now.', 'ok');
        } else {
          const { post } = await call(ADMIN_API, { method: 'POST', body: { html: editorHtml() }, password });
          posts.unshift(post);
          render();
          clearDraft();
          quill.setContents([], 'silent');
          status.replaceChildren('Posted! It’s at the top of ', el('a', { href: `/findings.html#post-${post.id}`, textContent: 'Findings' }), ' now.');
          status.className = 'status ok';
        }
      } catch (err) {
        if (err.status === 401) return signOut(err.message);
        say(err.message, 'bad');
      }
      postBtn.disabled = false;
    });

    if (password) open();
  }
})();
