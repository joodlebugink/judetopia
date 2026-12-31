// judetopia.com's only server code: the Guestbook and the visitor counter.
// Everything else on the site is a static file in public/, served before this Worker runs.
// The Worker only sees requests that don't match a file: the routes below, and real 404s.
//   /api/guestbook          visitors: GET shown notes, POST a new note
//   /api/visit              every page: POST one page view (sent by assets/visit.js)
//   /bio, /story            short links for Instagram: they open the homepage tagged with where the tap came from
//   /admin/api/notes[/:id]  Jude, with the password: GET every note, POST an action on one
//   /admin/api/visits       Jude, with the password: GET visitor numbers (shown on /admin/visitors.html)
//   /admin/api/corner       Jude, with the password: GET Claude's corner (src/corner.js, shown on /admin/corner.html)
//   /api/feed               everyone: GET Jude's posts, newest first (shown on feed.html)
//   /api/feed/photo/:id     everyone: GET an older post's single photo
//   /api/feed/img/:id       everyone: GET a picture placed inside a post
//   /rss.xml                everyone: the same posts as an RSS feed (linked from findings.html)
//   /admin/api/posts[/:id]  Jude, with the password: GET every post, POST a new one, POST an edit or delete on one (/admin/posts.html)
//   /admin/api/photos       Jude, with the password: POST a picture to place in a post
//
// Notes are kept in the site's D1 database, judetopia-db (env.DB). It's meant to be shared by
// future features, so every table is prefixed with what owns it: guestbook_…, admin_…, stats_….
// New notes wait as "pending" until
// Jude approves them on /admin/ (public/admin/index.html), which signs in with the ADMIN_PASSWORD secret.

import { CORNER } from './corner.js';

const MAX_NAME = 40;
const MAX_FROM = 40;
const MAX_MESSAGE = 600;
const MAX_REPLY = 600;
const PAGE_SIZE = 24;
const NOTES_PER_HOUR = 3; // per visitor
const MAX_PENDING = 300; // stop taking notes if this many are waiting, so a flood can't fill the database

// the Feed: Jude's posts
const MAX_POST = 20000; // letters in one post
const MAX_POST_HTML = 200_000; // characters of formatted post, tags and all
const MAX_ALT = 400; // the photo's description
const MAX_PHOTO = 1_200_000; // bytes; assets/feed.js shrinks photos well under this before sending
const POSTS_PAGE = 20;
const PHOTO_TYPES = ['image/webp', 'image/jpeg', 'image/png'];

// the doodle pad: a 320 by 200 grid, these inks and these pen sizes
const PAD_W = 320;
const PAD_H = 200;
const INKS = 19; // how many inks public/assets/guestbook.js lists (18 colors and the eraser)
const PENS = [3, 6, 12];
const MAX_STROKES = 300;
const MAX_POINTS = 6000;

let ready = null;
function setup(db) {
  ready ??= db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS guestbook_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      place TEXT,
      message TEXT NOT NULL,
      doodle TEXT,
      created_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      reply TEXT,
      replied_at INTEGER,
      visitor TEXT
    )`),
    db.prepare('CREATE INDEX IF NOT EXISTS guestbook_notes_by_status ON guestbook_notes (status, id)'),
    db.prepare('CREATE INDEX IF NOT EXISTS guestbook_notes_by_visitor ON guestbook_notes (visitor, created_at)'),
    db.prepare('CREATE TABLE IF NOT EXISTS admin_sign_in_misses (visitor TEXT PRIMARY KEY, misses INTEGER NOT NULL, since INTEGER NOT NULL)'),
    // the visitor counter: one row per page view. No IP addresses: "visitor" is a code that changes every day.
    db.prepare(`CREATE TABLE IF NOT EXISTS stats_views (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      day TEXT NOT NULL,
      at INTEGER NOT NULL,
      visitor TEXT NOT NULL,
      path TEXT NOT NULL,
      entry INTEGER NOT NULL,
      source TEXT,
      ref_host TEXT,
      device TEXT
    )`),
    db.prepare('CREATE INDEX IF NOT EXISTS stats_views_by_day ON stats_views (day)'),
    db.prepare('CREATE INDEX IF NOT EXISTS stats_views_by_visitor ON stats_views (visitor, day)'),
    // views the counter turned away as bots, counted by day and reason
    db.prepare('CREATE TABLE IF NOT EXISTS stats_screened (day TEXT NOT NULL, reason TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, reason))'),
    // people who found every button eye: one row per visitor per day
    db.prepare('CREATE TABLE IF NOT EXISTS stats_hunts (day TEXT NOT NULL, visitor TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (day, visitor))'),
    // how far people get in the button-eye hunt: the most each visitor had found that day (counted from Dec 19, 2026)
    db.prepare('CREATE TABLE IF NOT EXISTS stats_hunt_progress (day TEXT NOT NULL, visitor TEXT NOT NULL, found INTEGER NOT NULL, total INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (day, visitor))'),
    // the Feed: one row per post. The photo, if there is one, is kept as base64 text beside it.
    db.prepare(`CREATE TABLE IF NOT EXISTS feed_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      edited_at INTEGER,
      photo TEXT,
      photo_type TEXT,
      photo_w INTEGER,
      photo_h INTEGER,
      photo_alt TEXT
    )`),
    // pictures placed inside posts (the formatted editor): uploaded first, tied to their post when it's saved
    db.prepare(`CREATE TABLE IF NOT EXISTS feed_photos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER,
      data TEXT NOT NULL,
      type TEXT NOT NULL,
      w INTEGER NOT NULL,
      h INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    )`),
    db.prepare('CREATE INDEX IF NOT EXISTS feed_photos_by_post ON feed_photos (post_id)'),
  ])
    // added after stats_views was first made: the city each visit came from (Cloudflare's guess from the connection)
    .then(() => addColumns(db, 'stats_views', ['city TEXT', 'region TEXT', 'country TEXT']))
    // added when posts got formatting: the post as cleaned HTML (older posts have only plain words in body)
    .then(() => addColumns(db, 'feed_posts', ['body_html TEXT']))
    .catch(err => { ready = null; throw err; });
  return ready;
}

// Adds any columns a table is missing (tables made before the column existed)
async function addColumns(db, table, columns) {
  const { results } = await db.prepare(`PRAGMA table_info(${table})`).all();
  const have = new Set(results.map(c => c.name));
  for (const col of columns) {
    if (have.has(col.split(' ')[0])) continue;
    try {
      await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${col}`).run();
    } catch (err) {
      if (!/duplicate column/i.test(String(err?.message))) throw err; // another request added it first
    }
  }
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});
const oops = (message, status) => json({ error: message }, status);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');
    if (SHORT_LINKS[path]) return Response.redirect(`${url.origin}/?src=${SHORT_LINKS[path]}`, 302);
    const isPublic = path === '/api/guestbook';
    const isVisit = path === '/api/visit';
    const isFeed = path === '/api/feed' || path.startsWith('/api/feed/photo/') || path.startsWith('/api/feed/img/') || path === '/rss.xml';
    const isAdmin = path === '/admin/api/notes' || path.startsWith('/admin/api/notes/') || path === '/admin/api/visits' || path === '/admin/api/corner'
      || path === '/admin/api/posts' || path.startsWith('/admin/api/posts/') || path === '/admin/api/photos';
    if (!isPublic && !isVisit && !isFeed && !isAdmin) return new Response('Not found', { status: 404 });
    if (!env.DB) return oops('The guestbook isn’t set up yet.', 503);

    try {
      await setup(env.DB);
      if (isVisit) return await countVisit(request, env);
      if (isFeed) return await feed(request, env, path, url);
      if (isAdmin) return await admin(request, env, path, url);
      if (request.method === 'GET') return await listApproved(env, url);
      if (request.method === 'POST') return await addNote(request, env);
      return oops('Method not allowed', 405);
    } catch (err) {
      console.error(err);
      return oops('Something went wrong. Please try again in a bit.', 500);
    }
  },
};

// ---------- the public side ----------

async function listApproved(env, url) {
  const before = Number.parseInt(url.searchParams.get('before') ?? '', 10);
  const { results } = await env.DB.prepare(
    `SELECT id, name, place, message, doodle, created_at, reply, replied_at FROM guestbook_notes
     WHERE status = 'approved' AND id < ?1 ORDER BY id DESC LIMIT ?2`
  ).bind(Number.isFinite(before) ? before : Number.MAX_SAFE_INTEGER, PAGE_SIZE + 1).all();
  const more = results.length > PAGE_SIZE;
  return json({ notes: results.slice(0, PAGE_SIZE).map(publicNote), more });
}

function publicNote(n) {
  return {
    id: n.id,
    name: n.name,
    place: n.place || null,
    message: n.message,
    doodle: n.doodle ? JSON.parse(n.doodle) : null,
    created: n.created_at,
    reply: n.reply || null,
    replied: n.replied_at || null,
  };
}

async function addNote(request, env) {
  if (!sameSite(request)) return oops('Notes can only be left from judetopia.com.', 403);
  const body = await readJson(request, 64 * 1024);
  if (!body) return oops('That note didn’t come through. Please try again.', 400);

  // a field people never see: only bots fill it in. Pretend it worked.
  if (clean(body.website, 200)) return json({ ok: true });

  const name = clean(body.name, MAX_NAME, true);
  const place = clean(body.place, MAX_FROM, true);
  const message = clean(body.message, MAX_MESSAGE);
  if (!name) return oops('Please add your name (a nickname is fine).', 400);
  if (!message) return oops('Please write a little note.', 400);
  if ((message.match(/https?:\/\/|www\./gi) ?? []).length > 1) return oops('Please leave out the links.', 400);

  let doodle = null;
  if (body.doodle != null) {
    doodle = cleanDoodle(body.doodle);
    if (doodle === undefined) return oops('That doodle didn’t come through. Try clearing it and drawing again.', 400);
  }

  const now = Date.now();
  const visitor = await visitorId(request);
  const db = env.DB;
  const [{ recent }, { waiting }] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS recent FROM guestbook_notes WHERE visitor = ?1 AND created_at > ?2').bind(visitor, now - 3600e3).first(),
    db.prepare("SELECT COUNT(*) AS waiting FROM guestbook_notes WHERE status = 'pending'").first(),
  ]);
  if (recent >= NOTES_PER_HOUR) return oops('Thank you for all the notes! Please wait a little while before leaving another.', 429);
  if (waiting >= MAX_PENDING) return oops('The guestbook is very full right now. Please try again in a few days.', 503);

  await db.prepare(
    'INSERT INTO guestbook_notes (name, place, message, doodle, created_at, visitor) VALUES (?1, ?2, ?3, ?4, ?5, ?6)'
  ).bind(name, place || null, message, doodle ? JSON.stringify(doodle) : null, now, visitor).run();
  return json({ ok: true }, 201);
}

// ---------- Jude's side ----------

async function admin(request, env, path, url) {
  if (!env.ADMIN_PASSWORD) return oops('The admin password hasn’t been set yet.', 503);
  if (request.method !== 'GET' && !sameSite(request)) return oops('Forbidden', 403);

  const db = env.DB;
  const visitor = await visitorId(request);
  const now = Date.now();
  const miss = await db.prepare('SELECT misses, since FROM admin_sign_in_misses WHERE visitor = ?1').bind(visitor).first();
  const recentMisses = miss && now - miss.since < 15 * 60e3 ? miss.misses : 0;
  if (recentMisses >= 8) return oops('Too many wrong passwords. Try again in 15 minutes.', 429);

  const given = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!(await samePassword(given, env.ADMIN_PASSWORD))) {
    await db.prepare(
      `INSERT INTO admin_sign_in_misses (visitor, misses, since) VALUES (?1, 1, ?2)
       ON CONFLICT (visitor) DO UPDATE SET
         misses = CASE WHEN ?2 - since < 900000 THEN misses + 1 ELSE 1 END,
         since = CASE WHEN ?2 - since < 900000 THEN since ELSE ?2 END`
    ).bind(visitor, now).run();
    return oops('Wrong password.', 401);
  }
  if (miss) await db.prepare('DELETE FROM admin_sign_in_misses WHERE visitor = ?1').bind(visitor).run();

  if (path === '/admin/api/corner') {
    if (request.method !== 'GET') return oops('Method not allowed', 405);
    return json(CORNER);
  }

  if (path === '/admin/api/photos') return await uploadPhoto(request, db, now);
  if (path === '/admin/api/posts' || path.startsWith('/admin/api/posts/')) return await adminPosts(request, db, path, now);

  if (path === '/admin/api/visits') {
    if (request.method !== 'GET') return oops('Method not allowed', 405);
    return json(await visitNumbers(db, url));
  }

  if (path === '/admin/api/notes' && request.method === 'GET') {
    const { results } = await db.prepare(
      `SELECT id, name, place, message, doodle, created_at, status, reply, replied_at FROM guestbook_notes
       ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, id DESC LIMIT 500`
    ).all();
    return json({ notes: results.map(n => ({ ...publicNote(n), status: n.status })) });
  }

  const match = path.match(/^\/admin\/api\/notes\/(\d+)$/);
  if (!match || request.method !== 'POST') return oops('Not found', 404);
  const id = Number(match[1]);
  const body = await readJson(request, 8 * 1024);
  if (!body) return oops('Bad request', 400);

  let result;
  switch (body.action) {
    case 'approve':
      result = await db.prepare("UPDATE guestbook_notes SET status = 'approved' WHERE id = ?1").bind(id).run();
      break;
    case 'hide':
      result = await db.prepare("UPDATE guestbook_notes SET status = 'hidden' WHERE id = ?1").bind(id).run();
      break;
    case 'reply': {
      const reply = clean(body.reply, MAX_REPLY);
      result = await db.prepare('UPDATE guestbook_notes SET reply = ?2, replied_at = ?3 WHERE id = ?1')
        .bind(id, reply || null, reply ? now : null).run();
      break;
    }
    case 'delete':
      result = await db.prepare('DELETE FROM guestbook_notes WHERE id = ?1').bind(id).run();
      break;
    default:
      return oops('Unknown action', 400);
  }
  if (!result.meta.changes) return oops('That note is gone.', 404);
  return json({ ok: true });
}

// ---------- the Feed ----------
// Jude writes posts on /admin/posts.html; everyone reads them on findings.html, newest first.
// New posts are formatted HTML (body_html), written in a rich editor and cleaned here before saving.
// Posts from before the editor have plain words in body and maybe one photo in the photo columns.

const POST_COLUMNS = 'id, body, body_html, created_at, edited_at, photo_type, photo_w, photo_h, photo_alt';

function publicPost(p) {
  return {
    id: p.id,
    text: p.body,
    html: p.body_html || null,
    created: p.created_at,
    edited: p.edited_at || null,
    photo: !p.body_html && p.photo_type ? { src: `/api/feed/photo/${p.id}`, w: p.photo_w, h: p.photo_h, alt: p.photo_alt || '' } : null,
  };
}

async function feed(request, env, path, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return oops('Method not allowed', 405);
  const photo = path.match(/^\/api\/feed\/photo\/(\d+)$/);
  if (photo) {
    const row = await env.DB.prepare('SELECT photo, photo_type FROM feed_posts WHERE id = ?1').bind(Number(photo[1])).first();
    if (!row?.photo) return new Response('Not found', { status: 404 });
    return picture(row.photo, row.photo_type);
  }
  const img = path.match(/^\/api\/feed\/img\/(\d+)$/);
  if (img) {
    const row = await env.DB.prepare('SELECT data, type FROM feed_photos WHERE id = ?1').bind(Number(img[1])).first();
    if (!row) return new Response('Not found', { status: 404 });
    return picture(row.data, row.type);
  }
  if (path === '/rss.xml') return await rss(env, url);
  if (path !== '/api/feed') return oops('Not found', 404);
  const before = Number.parseInt(url.searchParams.get('before') ?? '', 10);
  const { results } = await env.DB.prepare(
    `SELECT ${POST_COLUMNS} FROM feed_posts WHERE id < ?1 ORDER BY id DESC LIMIT ?2`
  ).bind(Number.isFinite(before) ? before : Number.MAX_SAFE_INTEGER, POSTS_PAGE + 1).all();
  return json({ posts: results.slice(0, POSTS_PAGE).map(publicPost), more: results.length > POSTS_PAGE });
}

const picture = (base64, type) => new Response(fromBase64(base64), {
  headers: { 'content-type': type, 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' },
});

// The posts as an RSS 2.0 feed, newest first: /rss.xml (feed readers find it from the <link rel="alternate"> on findings.html)
const RSS_ITEMS = 50;
async function rss(env, url) {
  const site = url.origin;
  const page = `${site}/findings.html`;
  const { results } = await env.DB.prepare(
    `SELECT ${POST_COLUMNS}, CASE WHEN photo IS NULL THEN 0 ELSE LENGTH(photo) END AS photo_chars,
       CASE WHEN photo IS NULL THEN 0 WHEN photo LIKE '%==' THEN 2 WHEN photo LIKE '%=' THEN 1 ELSE 0 END AS photo_pad
     FROM feed_posts ORDER BY id DESC LIMIT ?1`
  ).bind(RSS_ITEMS).all();
  const x = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const date = ms => new Date(ms).toUTCString();
  const items = results.map(p => {
    const link = `${page}#post-${p.id}`;
    const firstLine = (p.body.split('\n').find(l => l.trim()) ?? '').trim();
    const hasPicture = p.body_html ? /<img\b/.test(p.body_html) : !!p.photo_type;
    const title = firstLine ? ([...firstLine].length > 80 ? `${[...firstLine].slice(0, 79).join('')}…` : firstLine) : (hasPicture ? 'A photo from Jude' : 'A post from Jude');
    let html, enclosure = '';
    if (p.body_html) {
      // the cleaned post, with the site's own addresses made whole so feed readers can follow them
      html = p.body_html.replace(/(src|href)="\//g, `$1="${site}/`);
    } else {
      // an older post: words with line breaks and links, then the photo
      html = p.body ? `<p>${x(p.body).replace(/https?:\/\/[^\s<>"]+/g, u => `<a href="${u}">${u}</a>`).replace(/\n/g, '<br>')}</p>` : '';
      const photoUrl = `${site}/api/feed/photo/${p.id}`;
      if (p.photo_type) {
        html += `<p><img src="${photoUrl}" width="${p.photo_w}" height="${p.photo_h}" alt="${x(p.photo_alt || 'A photo Jude posted.')}"></p>`;
        enclosure = `
      <enclosure url="${x(photoUrl)}" length="${Math.floor(p.photo_chars * 3 / 4) - p.photo_pad}" type="${x(p.photo_type)}" />`;
      }
    }
    return `    <item>
      <title>${x(title)}</title>
      <link>${x(link)}</link>
      <guid isPermaLink="false">judetopia-post-${p.id}</guid>
      <pubDate>${date(p.created_at)}</pubDate>
      <description>${x(html)}</description>${enclosure}
    </item>`;
  });
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Findings — Judetopia</title>
    <link>${x(page)}</link>
    <description>Official word from Jude on matters great and small, newest first.</description>
    <language>en-us</language>
    <atom:link href="${x(`${site}/rss.xml`)}" rel="self" type="application/rss+xml" />${results.length ? `
    <lastBuildDate>${date(Math.max(...results.map(p => p.edited_at || p.created_at)))}</lastBuildDate>` : ''}
${items.join('\n')}
  </channel>
</rss>
`;
  return new Response(xml, { headers: { 'content-type': 'application/rss+xml; charset=utf-8', 'cache-control': 'public, max-age=300' } });
}

// Jude's side, after the password: a picture to place in a post. It waits, unattached, until a post that uses it is saved.
async function uploadPhoto(request, db, now) {
  if (request.method !== 'POST') return oops('Method not allowed', 405);
  const body = await readJson(request, 2 * 1024 * 1024);
  if (!body) return oops('That picture didn’t come through. Try a smaller one.', 400);
  const photo = cleanPhoto(body);
  if (typeof photo === 'string') return oops(photo, 400);
  // pictures uploaded but never used in a saved post are let go after two days
  await db.prepare('DELETE FROM feed_photos WHERE post_id IS NULL AND created_at < ?1').bind(now - 2 * 864e5).run();
  const result = await db.prepare('INSERT INTO feed_photos (data, type, w, h, created_at) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(photo.data, photo.type, photo.w, photo.h, now).run();
  const id = result.meta.last_row_id;
  return json({ id, src: `/api/feed/img/${id}`, w: photo.w, h: photo.h }, 201);
}

// Jude's side, after the password: GET every post, POST { html } for a new one, POST { action: 'edit', html } or { action: 'delete' } on one
async function adminPosts(request, db, path, now) {
  if (path === '/admin/api/posts' && request.method === 'GET') {
    const { results } = await db.prepare(`SELECT ${POST_COLUMNS} FROM feed_posts ORDER BY id DESC LIMIT 1000`).all();
    return json({ posts: results.map(publicPost) });
  }
  if (request.method !== 'POST') return oops('Method not allowed', 405);
  const byId = id => db.prepare(`SELECT ${POST_COLUMNS} FROM feed_posts WHERE id = ?1`).bind(id).first();

  if (path === '/admin/api/posts') {
    const body = await readJson(request, 512 * 1024);
    if (!body) return oops('That post didn’t come through. Please try again.', 400);
    const made = await cleanPost(db, body.html, null);
    if (typeof made === 'string') return oops(made, 400);
    const result = await db.prepare('INSERT INTO feed_posts (body, body_html, created_at) VALUES (?1, ?2, ?3)').bind(made.text, made.html, now).run();
    const id = result.meta.last_row_id;
    await attachPhotos(db, id, made.photos);
    return json({ post: publicPost(await byId(id)) }, 201);
  }

  const match = path.match(/^\/admin\/api\/posts\/(\d+)$/);
  if (!match) return oops('Not found', 404);
  const id = Number(match[1]);
  const body = await readJson(request, 512 * 1024);
  if (!body) return oops('Bad request', 400);
  if (body.action === 'edit') {
    if (!(await db.prepare('SELECT id FROM feed_posts WHERE id = ?1').bind(id).first())) return oops('That post is gone.', 404);
    const made = await cleanPost(db, body.html, id);
    if (typeof made === 'string') return oops(made, 400);
    // an older post's single photo stays only if the edited post still shows it
    const keepsOldPhoto = made.html.includes(`/api/feed/photo/${id}"`);
    await db.prepare(`UPDATE feed_posts SET body = ?2, body_html = ?3, edited_at = ?4${keepsOldPhoto ? '' : ', photo = NULL, photo_type = NULL, photo_w = NULL, photo_h = NULL, photo_alt = NULL'} WHERE id = ?1`)
      .bind(id, made.text, made.html, now).run();
    await attachPhotos(db, id, made.photos);
    return json({ ok: true, post: publicPost(await byId(id)) });
  }
  if (body.action === 'delete') {
    const result = await db.prepare('DELETE FROM feed_posts WHERE id = ?1').bind(id).run();
    if (!result.meta.changes) return oops('That post is gone.', 404);
    await db.prepare('DELETE FROM feed_photos WHERE post_id = ?1').bind(id).run();
    return json({ ok: true });
  }
  return oops('Unknown action', 400);
}

// The post's pictures belong to it from now on; pictures it no longer uses are let go.
async function attachPhotos(db, postId, ids) {
  const list = ids.length ? ids.join(',') : '-1'; // ids are whole numbers we pulled out ourselves
  await db.batch([
    db.prepare(`UPDATE feed_photos SET post_id = ?1 WHERE id IN (${list})`).bind(postId),
    db.prepare(`DELETE FROM feed_photos WHERE post_id = ?1 AND id NOT IN (${list})`).bind(postId),
  ]);
}

// Cleans a post from the editor. Returns { html, text, photos } or a message saying what's wrong.
async function cleanPost(db, raw, postId) {
  if (typeof raw !== 'string' || !raw.trim()) return 'Write something or add a picture first.';
  if (raw.length > MAX_POST_HTML) return 'That post is too long to save. Try splitting it in two.';
  // pictures it may show: ones uploaded and not yet used, or ones already in this post
  const wanted = [...new Set([...raw.matchAll(/\/api\/feed\/img\/(\d+)/g)].map(m => Number(m[1])))].slice(0, 60);
  let usable = new Set();
  if (wanted.length) {
    const { results } = await db.prepare(
      `SELECT id FROM feed_photos WHERE id IN (${wanted.join(',')}) AND (post_id IS NULL OR post_id = ?1)`
    ).bind(postId ?? -1).all();
    usable = new Set(results.map(r => r.id));
  }
  const { html, photos } = await sanitizePost(raw, usable, postId);
  const text = htmlToText(html);
  if ([...text].length > MAX_POST) return `Posts can be up to ${MAX_POST} letters long.`;
  if (!text && !/<img\b/.test(html) && !/<hr\b/.test(html)) return 'Write something or add a picture first.';
  return { html, text, photos };
}

// ---- the cleaner: keeps only the formatting the editor makes, so nothing harmful reaches the page ----
// Elements thrown away along with everything inside them
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'option', 'template',
  'noscript', 'svg', 'math', 'link', 'meta', 'base', 'title', 'head', 'video', 'audio', 'source', 'track', 'canvas', 'frame', 'frameset', 'applet']);
// Elements kept (with only the attributes below); anything else is unwrapped, keeping its words
const KEEP = new Set(['p', 'br', 'h2', 'h3', 'h4', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'strike', 'sub', 'sup', 'a', 'ul', 'ol', 'li',
  'blockquote', 'pre', 'code', 'hr', 'span', 'figure', 'figcaption', 'img']);
const FONT_SIZES = new Set(['0.85em', '1.25em', '1.6em', '2.1em']);
const STYLE_COLOR = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\))$/i;
const FIG_CLASSES = /^(post-fig|size-(small|medium|large|full)|align-(left|center|right)|framed)$/;

function cleanStyle(style) {
  const keep = [];
  for (const part of String(style).split(';')) {
    const at = part.indexOf(':');
    if (at < 0) continue;
    const prop = part.slice(0, at).trim().toLowerCase();
    const value = part.slice(at + 1).trim().toLowerCase();
    if ((prop === 'color' || prop === 'background-color') && STYLE_COLOR.test(value)) keep.push(`${prop}: ${value}`);
    else if (prop === 'text-align' && ['left', 'center', 'right', 'justify'].includes(value)) keep.push(`${prop}: ${value}`);
    else if (prop === 'font-size' && FONT_SIZES.has(value)) keep.push(`${prop}: ${value}`);
  }
  return keep.join('; ');
}

function cleanHref(href) {
  const h = String(href).trim();
  if (/^(https?:|mailto:)/i.test(h)) return h;
  if (/^\/(?!\/)/.test(h) || /^#/.test(h)) return h;
  return null;
}

async function sanitizePost(raw, usable, postId) {
  const photos = new Set();
  const rewriter = new HTMLRewriter()
    .onDocument({ comments: c => c.remove(), doctype: () => {} })
    .on('*', {
      element(el) {
        const tag = el.tagName.toLowerCase();
        if (DROP.has(tag)) { el.remove(); return; }
        if (!KEEP.has(tag)) { el.removeAndKeepContent(); return; }
        const attrs = [...el.attributes];
        for (const [name] of attrs) el.removeAttribute(name);
        const get = n => attrs.find(([k]) => k.toLowerCase() === n)?.[1];
        const style = get('style') && cleanStyle(get('style'));
        if (style && tag !== 'img' && tag !== 'figure') el.setAttribute('style', style);
        const cls = (get('class') ?? '').split(/\s+/).filter(Boolean);
        if (tag === 'figure') {
          const keep = cls.filter(c => FIG_CLASSES.test(c));
          el.setAttribute('class', ['post-fig', ...keep.filter(c => c !== 'post-fig')].join(' '));
        } else {
          const indent = cls.find(c => /^ql-indent-[1-8]$/.test(c));
          const font = cls.find(c => /^ql-font-(lilita|bungee|typewriter)$/.test(c));
          const keep = [indent, font].filter(Boolean);
          if (keep.length) el.setAttribute('class', keep.join(' '));
        }
        if (tag === 'a') {
          const href = cleanHref(get('href') ?? '');
          if (!href) { el.removeAndKeepContent(); return; }
          el.setAttribute('href', href);
          if (!href.startsWith('/') && !href.startsWith('#')) { el.setAttribute('rel', 'noopener nofollow'); el.setAttribute('target', '_blank'); }
        }
        if (tag === 'img') {
          const src = get('src') ?? '';
          const inline = src.match(/^\/api\/feed\/img\/(\d+)$/);
          const legacy = src.match(/^\/api\/feed\/photo\/(\d+)$/);
          if (inline && usable.has(Number(inline[1]))) photos.add(Number(inline[1]));
          else if (!(legacy && postId != null && Number(legacy[1]) === postId)) { el.remove(); return; }
          el.setAttribute('src', src);
          el.setAttribute('alt', String(get('alt') ?? '').slice(0, MAX_ALT));
          for (const d of ['width', 'height']) {
            const n = Number(get(d));
            if (Number.isInteger(n) && n > 0 && n <= 4000) el.setAttribute(d, String(n));
          }
          el.setAttribute('loading', 'lazy');
        }
      },
    });
  let html = await rewriter.transform(new Response(raw, { headers: { 'content-type': 'text/html; charset=utf-8' } })).text();
  // a figure whose picture was taken out is let go too, and empty paragraphs at the ends are trimmed
  html = html.replace(/<figure class="[^"]*">(\s*<figcaption>[\s\S]*?<\/figcaption>)?\s*<\/figure>/g, '')
    .replace(/^(\s*<p>(<br>|\s)*<\/p>)+|(<p>(<br>|\s)*<\/p>\s*)+$/g, '').trim();
  return { html, photos: [...photos] };
}

// The post's words without the formatting: used for the RSS title, length limits and the admin list
function htmlToText(html) {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h[2-4]|li|blockquote|pre|figcaption)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// A picture is { type, data (base64), w, h }. Returns the cleaned picture, or a message saying what's wrong.
function cleanPhoto(p) {
  if (!p || typeof p !== 'object') return 'That picture didn’t come through.';
  if (!PHOTO_TYPES.includes(p.type)) return 'Pictures need to be JPEG, PNG or WebP.';
  if (typeof p.data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(p.data)) return 'That picture didn’t come through.';
  const bytes = fromBase64(p.data);
  if (bytes.length > MAX_PHOTO) return 'That picture is too big. Try a smaller one.';
  const magic = { 'image/jpeg': [0xff, 0xd8, 0xff], 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/webp': [0x52, 0x49, 0x46, 0x46] }[p.type];
  if (!magic.every((b, i) => bytes[i] === b)) return 'That picture didn’t come through.';
  const w = Number(p.w), h = Number(p.h);
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > 4000 || h > 4000) return 'That picture didn’t come through.';
  return { type: p.type, data: p.data, w, h };
}

function fromBase64(s) {
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// ---------- the visitor counter ----------
// assets/visit.js, on every page, posts each page view here once the page has been open a moment.
// Most bots never run scripts, so they never get this far; the checks below turn away most of the rest.

// Short links to put on Instagram, so the counter can tell a story tap from a bio tap
// (Instagram doesn't say which). Any link ending in ?src=word is counted under that word too.
const SHORT_LINKS = { '/bio': 'bio', '/story': 'story' };
const VIEWS_PER_DAY = 300; // per visitor; past this, views are counted as a flood and turned away
const KEEP_DAYS = 400;

// Cloud hosting networks (by ASN): people browse from homes and phones, not from these.
// (Not Akamai, Cloudflare or Fastly: iCloud Private Relay users come through those.)
const DATA_CENTERS = new Set([16509, 14618, 8987, 396982, 8075, 14061, 16276, 24940, 63949, 20473, 45102, 132203, 51167, 212238, 9009, 60068, 136787, 202425, 199524]);
const BOT_AGENT = /bot|crawl|spider|slurp|scrape|fetch|preview|headless|phantom|puppeteer|playwright|selenium|lighthouse|pagespeed|gtmetrix|pingdom|uptime|monitor|facebookexternalhit|embedly|quora link|whatsapp|python|curl|wget|httpclient|okhttp|java\/|go-http|axios|node-fetch|libwww|perl|ruby|scrapy/i;

const SEARCH = { google: 'google', bing: 'bing', duckduckgo: 'duckduckgo', 'search.yahoo': 'yahoo', ecosia: 'ecosia', 'search.brave': 'brave', yandex: 'yandex', baidu: 'baidu', startpage: 'startpage', 'kagi.com': 'kagi' };
const SOCIAL = {
  'instagram.com': 'instagram', 'facebook.com': 'facebook', 'fb.com': 'facebook', 'messenger.com': 'facebook',
  'threads.net': 'threads', 'threads.com': 'threads', 'tiktok.com': 'tiktok', 't.co': 'x', 'x.com': 'x', 'twitter.com': 'x',
  'reddit.com': 'reddit', 'pinterest.com': 'pinterest', 'pin.it': 'pinterest', 'linktr.ee': 'linktree', 'bsky.app': 'bluesky',
  'youtube.com': 'youtube', 'etsy.com': 'etsy', 'tumblr.com': 'tumblr', 'discord.com': 'discord', 'linkedin.com': 'linkedin', 'lnkd.in': 'linkedin',
};

async function countVisit(request, env) {
  if (request.method !== 'POST') return oops('Method not allowed', 405);
  // only from the site's own pages (browsers always say where a post comes from)
  const fromHere = request.headers.get('origin') === new URL(request.url).origin
    || (!request.headers.get('origin') && request.headers.get('sec-fetch-site') === 'same-origin');
  if (!fromHere) return new Response(null, { status: 204 });
  const body = await readJson(request, 4 * 1024, true);
  if (!body) return new Response(null, { status: 204 });

  const db = env.DB;
  const now = Date.now();
  const day = baltimoreDay(now);
  const agent = request.headers.get('user-agent') ?? '';
  const asn = Number(request.cf?.asn ?? 0);
  let reason = null;
  if (!agent || BOT_AGENT.test(agent)) reason = 'says it’s a bot';
  else if (!request.headers.get('accept-language')) reason = 'no browser language';
  else if (DATA_CENTERS.has(asn)) reason = 'from a data center';
  else if (request.cf?.botManagement?.verifiedBot) reason = 'says it’s a bot';

  const visitor = await visitorId(request, 'visits', agent);
  if (!reason) {
    const seen = await db.prepare('SELECT COUNT(*) AS n FROM stats_views WHERE visitor = ?1 AND day = ?2').bind(visitor, day).first();
    if (seen.n >= VIEWS_PER_DAY) reason = 'too many views';
  }
  if (reason) {
    await db.prepare(
      `INSERT INTO stats_screened (day, reason, n) VALUES (?1, ?2, 1)
       ON CONFLICT (day, reason) DO UPDATE SET n = n + 1`
    ).bind(day, reason).run();
    return new Response(null, { status: 204 });
  }

  // someone found every button eye (sent once, by assets/visit.js, when the hunt is finished)
  if (body.hunt === 'done') {
    await db.prepare('INSERT OR IGNORE INTO stats_hunts (day, visitor, at) VALUES (?1, ?2, ?3)').bind(day, visitor, now).run();
    return new Response(null, { status: 204 });
  }
  // how many button eyes they've found so far (sent by assets/visit.js each time one is collected);
  // keeps the most they reached today, so starting over doesn't lower it
  if (body.hunt === 'progress') {
    const total = Number(body.total), found = Number(body.found);
    if (Number.isInteger(total) && Number.isInteger(found) && total >= 1 && total <= 200 && found >= 1 && found <= total) {
      await db.prepare(
        `INSERT INTO stats_hunt_progress (day, visitor, found, total, at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (day, visitor) DO UPDATE SET total = excluded.total, at = excluded.at, found = excluded.found
         WHERE excluded.found > stats_hunt_progress.found`
      ).bind(day, visitor, found, total, now).run();
    }
    return new Response(null, { status: 204 });
  }

  const path = clean(body.path, 120, true) || '/';
  const entry = body.first === true ? 1 : 0;
  let source = null, refHost = null;
  if (entry) ({ source, refHost } = whereFrom(body.ref, body.tag, agent, new URL(request.url).hostname));
  const device = /iPad|Tablet/i.test(agent) ? 'tablet' : /Mobi|Android|iPhone/i.test(agent) ? 'phone' : 'computer';
  // the city, for the first page of a visit: Cloudflare's guess from the connection (a VPN or iCloud Private Relay moves it)
  const cf = request.cf ?? {};
  const place = text => (typeof text === 'string' && text.trim() ? text.trim().slice(0, 60) : null);
  const [city, region, country] = entry ? [place(cf.city), place(cf.regionCode ?? cf.region), place(cf.country)] : [null, null, null];
  await db.prepare(
    'INSERT INTO stats_views (day, at, visitor, path, entry, source, ref_host, device, city, region, country) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)'
  ).bind(day, now, visitor, path.slice(0, 120), entry, source, refHost, device, city, region, country).run();

  // now and then, let go of views older than a little over a year
  if (Math.random() < 0.01) {
    const old = baltimoreDay(now - KEEP_DAYS * 864e5);
    await db.batch([
      db.prepare('DELETE FROM stats_views WHERE day < ?1').bind(old),
      db.prepare('DELETE FROM stats_screened WHERE day < ?1').bind(old),
      db.prepare('DELETE FROM stats_hunts WHERE day < ?1').bind(old),
      db.prepare('DELETE FROM stats_hunt_progress WHERE day < ?1').bind(old),
    ]);
  }
  return new Response(null, { status: 204 });
}

// Where a visit came from: a tagged link (?src=bio and so on), Instagram, a search engine,
// another social site, some other website, or nowhere (typed in, a bookmark, a text message).
function whereFrom(ref, tag, agent, ownHost) {
  const t = typeof tag === 'string' ? tag.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24) : '';
  let host = null;
  try { host = new URL(String(ref)).hostname.replace(/^(www|m|l|lm|mobile)\./, ''); } catch {}
  if (host === ownHost || host === ownHost.replace(/^www\./, '')) host = null;
  if (t) return { source: `tag:${t}`, refHost: host };
  if (host) {
    for (const [k, v] of Object.entries(SEARCH)) if (host.includes(k)) return { source: `search:${v}`, refHost: host };
    for (const [k, v] of Object.entries(SOCIAL)) if (host === k || host.endsWith(`.${k}`)) return { source: `social:${v}`, refHost: host };
    if (/android-app:\/\/com\.google/.test(String(ref))) return { source: 'search:google', refHost: host };
    return { source: 'site', refHost: host.slice(0, 80) };
  }
  // in-app browsers often send no referrer, but say who they are
  if (/Instagram/.test(agent)) return { source: 'social:instagram', refHost: null };
  if (/FBAN|FBAV|FB_IAB/.test(agent)) return { source: 'social:facebook', refHost: null };
  if (/musical_ly|BytedanceWebview|TikTok/i.test(agent)) return { source: 'social:tiktok', refHost: null };
  if (/Threads/.test(agent)) return { source: 'social:threads', refHost: null };
  return { source: 'direct', refHost: null };
}

// The numbers for /admin/visitors.html: the last `days` days (Baltimore time), today included.
async function visitNumbers(db, url) {
  const days = Math.min(400, Math.max(1, Number.parseInt(url.searchParams.get('days') ?? '30', 10) || 30));
  const now = Date.now();
  const from = baltimoreDay(now - (days - 1) * 864e5);
  const today = baltimoreDay(now);
  const q = (sql, ...args) => db.prepare(sql).bind(from, ...args);
  const [daily, sources, sites, pages, devices, screened, todayRow, places, hunts, progress] = await db.batch([
    q(`SELECT day, COUNT(DISTINCT visitor) AS visitors, SUM(entry) AS visits, COUNT(*) AS views
       FROM stats_views WHERE day >= ?1 GROUP BY day ORDER BY day`),
    q(`SELECT source, COUNT(*) AS visits FROM stats_views WHERE day >= ?1 AND entry = 1 GROUP BY source ORDER BY visits DESC`),
    q(`SELECT ref_host AS host, COUNT(*) AS visits FROM stats_views WHERE day >= ?1 AND entry = 1 AND source = 'site'
       GROUP BY ref_host ORDER BY visits DESC LIMIT 15`),
    q(`SELECT path, COUNT(*) AS views FROM stats_views WHERE day >= ?1 GROUP BY path ORDER BY views DESC LIMIT 15`),
    q(`SELECT device, COUNT(*) AS visits FROM stats_views WHERE day >= ?1 AND entry = 1 GROUP BY device ORDER BY visits DESC`),
    q(`SELECT reason, SUM(n) AS n FROM stats_screened WHERE day >= ?1 GROUP BY reason ORDER BY n DESC`),
    db.prepare(`SELECT COUNT(DISTINCT visitor) AS visitors, SUM(entry) AS visits, COUNT(*) AS views FROM stats_views WHERE day = ?1`).bind(today),
    q(`SELECT city, region, country, COUNT(*) AS visits FROM stats_views WHERE day >= ?1 AND entry = 1 AND country IS NOT NULL
       GROUP BY city, region, country ORDER BY visits DESC LIMIT 25`),
    q(`SELECT COUNT(*) AS n FROM stats_hunts WHERE day >= ?1`),
    // one row per visitor per day: how many they found, and how many there were to find
    q(`SELECT found, total, COUNT(*) AS people FROM stats_hunt_progress WHERE day >= ?1 GROUP BY found, total ORDER BY found DESC`),
  ]);
  return {
    days, from, today,
    todayTotals: todayRow.results[0],
    daily: daily.results,
    sources: sources.results,
    sites: sites.results,
    pages: pages.results,
    devices: devices.results,
    screened: screened.results,
    places: places.results,
    hunts: hunts.results[0]?.n ?? 0,
    progress: progress.results,
  };
}

// The date in Baltimore, as 2026-12-09
function baltimoreDay(ms) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
}

// ---------- helpers ----------

// Browsers send Origin with every POST; refuse posts made from other websites.
function sameSite(request) {
  const origin = request.headers.get('origin');
  return !origin || origin === new URL(request.url).origin;
}

async function readJson(request, limit, anyType = false) {
  if (!anyType && !(request.headers.get('content-type') ?? '').includes('application/json')) return null;
  const text = await request.text();
  if (text.length > limit) return null;
  try {
    const body = JSON.parse(text);
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

// Trim, drop control characters (keeping line breaks unless oneLine), squeeze blank lines, cap the length.
function clean(value, max, oneLine = false) {
  if (typeof value !== 'string') return '';
  let s = value.normalize('NFC').replace(/\r\n?/g, '\n');
  s = s.replace(oneLine ? /[\u0000-\u001f\u007f]/g : /[\u0000-\u0009\u000b-\u001f\u007f]/g, oneLine ? ' ' : '');
  s = s.replace(/[​-‏‪-‮⁦-⁩]/g, '');
  s = oneLine ? s.replace(/\s+/g, ' ') : s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  s = s.trim();
  return [...s].length > max ? null : s;
}

// A doodle is { s: [[ink, pen, x, y, x, y, …], …] } on the 320 by 200 pad.
// Returns the cleaned doodle, null for an empty one, or undefined if it isn't a doodle at all.
function cleanDoodle(d) {
  if (!d || typeof d !== 'object' || !Array.isArray(d.s) || d.s.length > MAX_STROKES) return undefined;
  const strokes = [];
  let points = 0;
  for (const stroke of d.s) {
    if (!Array.isArray(stroke) || stroke.length < 4 || stroke.length % 2) return undefined;
    const [ink, pen, ...xy] = stroke;
    if (!Number.isInteger(ink) || ink < 0 || ink >= INKS) return undefined;
    if (!PENS.includes(pen)) return undefined;
    for (let i = 0; i < xy.length; i += 2) {
      if (!Number.isInteger(xy[i]) || !Number.isInteger(xy[i + 1])) return undefined;
      if (xy[i] < 0 || xy[i] > PAD_W || xy[i + 1] < 0 || xy[i + 1] > PAD_H) return undefined;
    }
    points += xy.length / 2;
    if (points > MAX_POINTS) return undefined;
    strokes.push([ink, pen, ...xy]);
  }
  return strokes.length ? { s: strokes } : null;
}

// A visitor is a hash of their IP address and today's date: enough to slow down someone
// posting over and over, or to count a person once a day, without storing anyone's address.
// The counter mixes in the browser too, so two people at one address count as two.
async function visitorId(request, what = 'guestbook', extra = '') {
  const ip = request.headers.get('cf-connecting-ip') ?? 'local';
  const day = new Date().toISOString().slice(0, 10);
  const key = what === 'guestbook' ? `judetopia guestbook ${day} ${ip}` : `judetopia ${what} ${day} ${ip} ${extra}`;
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return [...new Uint8Array(bytes).slice(0, 12)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function samePassword(given, real) {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(given)),
    crypto.subtle.digest('SHA-256', enc.encode(real)),
  ]);
  return given.length > 0 && crypto.subtle.timingSafeEqual(a, b);
}
