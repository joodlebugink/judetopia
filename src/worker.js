// judetopia.com's only server code: the Guestbook.
// Everything else on the site is a static file in public/, served before this Worker runs.
// The Worker only sees requests that don't match a file: the API routes below, and real 404s.
//   /api/guestbook          visitors: GET shown notes, POST a new note
//   /admin/api/notes[/:id]  Jude, with the password: GET every note, POST an action on one
//
// Notes are kept in the site's D1 database, judetopia-db (env.DB). It's meant to be shared by
// future features, so every table is prefixed with what owns it: guestbook_…, admin_….
// Notes New notes wait as "pending" until
// Jude approves them on /admin/ (public/admin/index.html), which signs in with the ADMIN_PASSWORD secret.

const MAX_NAME = 40;
const MAX_FROM = 40;
const MAX_MESSAGE = 600;
const MAX_REPLY = 600;
const PAGE_SIZE = 24;
const NOTES_PER_HOUR = 3; // per visitor
const MAX_PENDING = 300; // stop taking notes if this many are waiting, so a flood can't fill the database

// the doodle pad: a 320 by 200 grid, these inks and these pen sizes
const PAD_W = 320;
const PAD_H = 200;
const INKS = 11; // how many inks public/assets/guestbook.js lists (10 colors and the eraser)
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
  ]).catch(err => { ready = null; throw err; });
  return ready;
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
    const isPublic = path === '/api/guestbook';
    const isAdmin = path === '/admin/api/notes' || path.startsWith('/admin/api/notes/');
    if (!isPublic && !isAdmin) return new Response('Not found', { status: 404 });
    if (!env.DB) return oops('The guestbook isn’t set up yet.', 503);

    try {
      await setup(env.DB);
      if (isAdmin) return await admin(request, env, path);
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

async function admin(request, env, path) {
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

// ---------- helpers ----------

// Browsers send Origin with every POST; refuse posts made from other websites.
function sameSite(request) {
  const origin = request.headers.get('origin');
  return !origin || origin === new URL(request.url).origin;
}

async function readJson(request, limit) {
  if (!(request.headers.get('content-type') ?? '').includes('application/json')) return null;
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
// posting over and over, without storing anyone's address.
async function visitorId(request) {
  const ip = request.headers.get('cf-connecting-ip') ?? 'local';
  const day = new Date().toISOString().slice(0, 10);
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`judetopia guestbook ${day} ${ip}`));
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
