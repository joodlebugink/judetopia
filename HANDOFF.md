# Judetopia handoff

Where the redesign stands, what's left, and how to pick it up.

## Status

All work is on branch `claude/review-judetopia-code-pEESo`. **`main` is untouched**; judetopia.com most likely deploys from `main`, so nothing is live until that branch is merged (open a PR when ready).

Private clickable preview (owner-only until shared): https://claude.ai/artifact/GfHTyrueL4XcmnULSPMu3S. It is a copy of the site, not the repo; it does not include the button-eye game yet.

## The site

Plain static HTML in `public/`, one shared stylesheet. No build step. Hosted on Cloudflare Workers static assets (`cloudflare.config.ts` + `wrangler.config.ts`); deploy with `npx cf deploy`. The only server code is `src/worker.js`, the Guestbook (below); it runs only for requests that don't match a file.

| Page | What it is |
|---|---|
| `index.html` | Quiet homepage: one eye in the dark, the JUDETOPIA title and the Menu button, with "Made by Jude Evangeline." and the Instagram link along the bottom. Jude's colored-pencil swirl (`assets/img/swirl.webp`, cut into a circle with the paper knocked out) is hidden around the eye, which sits on the swirl's center, and shows where a light follows the pointer (drifts on its own when idle). For the holidays, Jude's glitter-pen Christmas tree (`assets/img/xmas-tree.webp`, cut out of the paper) stands on the JUDETOPIA title; delete the `.tree` img and rule to take it down. |
| `zines.html` | "Joodlebug Ink" in the nav. Alien Mode vol. 1 (7 pages, no back cover) and Emergence vol. 1 (8 pages) as page-flip readers, with jump links at the top. |
| `records.html` | "Hall of Records" in the nav: the résumé page. Framed cards for Third Eye Charms, Joodlebug Ink, 3rd Interval (with site screenshots), Emerald City Beacon (with a screenshot of its site) and WHEEL. Replaced the old Wares page; `public/_redirects` sends `artifacts.html` here. For the holidays, Jude's glitter-marker snowman (`assets/img/snowman.webp`, cut out of the paper) stands beside the title; delete the `.snowman` img, its `.title-row` wrapper and their rules to take him down. |
| `gallery.html` | "Gallery" in the nav (was "Archive"; `archive.html` and `/archive` 301 here via `_redirects`): Handmade Art first (no big title of its own: the small yellow heading over the buttons reads "Handmade Art"; 15 photos, `button-art-*.webp`, tiled three across in square framed tiles, with the Etsy link; then the Drawings, the old Gallery from the zine page, all floating together in one starry panel, three across on wide screens and two on phones; `zines.html#gallery` forwards here). No carousels: everything shows at once and you scroll. Tiles lift and tilt a little on hover; clicking any piece opens it full size in a viewer (arrows, arrow keys or a swipe for the rest of its group; click the picture to see it at its real size; Escape or a click on the dark closes it). Each piece is a link to its image file, so it still opens without JS. The Portfolio (business cards and logos) was removed. Four button eyes sit here. |
| `tuba.html` | Tuba's Corner: silly hell (flames, embers, pitchfork wallpaper, flaming halo, dangling eyeball) + Job 38:4 thought bubble. A little jukebox under the title plays "Fire" by Sister Irene O'Connor (`assets/audio/`, loads only when played; without JS the browser's own player shows). |
| `bug.html` | Bug of the Week, with "Week of …" in yellow under the title. The week of December 28, 2026 features the Common Buckeye; earlier bugs sit in the "previous bugs" archive, newest first, each with its week. To update: move the featured bug into the top of the archive with its week, shift nothing else, put the new bug in the feature card, and change the yellow week line. |
| `findings.html` | "Findings" in the nav, just before the Guestbook (was "Feed", then "Soapbox", then "Decrees", all on Dec 31, 2026; `/feed`, `/soapbox`, `/decrees` and their `.html` addresses 301 here via `_redirects`). Under the title, in yellow: "Official word from Jude on matters great and small, newest first." Jude's posts, one column, newest at the top, each with Jude's face, the date and time (in the reader's own time zone), the words (web addresses become links) and an optional photo. 20 at a time with an "Older posts" button. Each post's time links to `findings.html#post-<id>`. Posts come from `/api/feed` (below). |
| `guestbook.html` | Guestbook, last in the menu: visitors leave a name, an optional place, a note and an optional doodle (18 inks, 3 pen sizes and a labeled Eraser button that paints in the pad's paper color; the pad always shows the eraser last). Saved doodles store each stroke's ink by its place in the `INKS` list in `assets/guestbook.js`, so never reorder or remove entries: add new inks at the end and raise the `INKS` count in `src/worker.js` to match. Notes wait until Jude shows them; Jude can reply under any note; replies show Jude's face (`assets/img/jude-avatar.webp`) in a little circle beside them. |
| `admin/index.html` | `/admin/`, not linked anywhere (noindex): Jude signs in with the admin password to show, hide, reply to or delete notes. The old `guestbook-admin.html` address 301s here. |
| `admin/posts.html` | `/admin/posts.html` (first card on `/admin/`, same password): Jude writes a post in a rich editor (Quill 2.0.3, its files copied into `public/assets/vendor/quill-2.0.3/` from the npm package, with its license) and it goes on Findings right away. Toolbar: headings, fonts (Fredoka, Lilita, Bungee, Typewriter = Courier Prime), text sizes, bold/italic/underline/strike, text and highlight colors (site inks), sub/superscript, lists, indents, line-up, quote, code, link, picture, divider line, clear formatting, undo/redo. Pictures go anywhere in a post as their own block: a settings box (opens when one is added, or when one in the post is tapped) sets caption, description, size (small/medium/large/full), place (left or right with words beside it, or center) and the pink and purple Gallery frame. A new post in progress is kept in the browser's localStorage (`judetopia.postDraft`) until it's posted. Edit opens a post back in the same editor; it keeps its date. Photos are shrunk in the browser (longest side 1600px, WebP or JPEG, under ~950 KB) before upload. |
| `art.html` | Redirect to `zines.html` so old links work. |

- `public/assets/site.css`: palette (sampled from the zine paper colors), fonts (Courier Prime, Luckiest Guy, Josefin Sans), nav links, paper/sticker styles, footer, button-eye game styles.
- `public/assets/buttons.js`: the button-eye side quest (below).
- `public/assets/img/bugs/`: bug photos from insectimages.org (Bugwood), CC BY-NC 3.0 US, plus two from iNaturalist (Polyphemus Moth, Common Buckeye), CC BY 4.0. Bugwood refuses automated downloads from cloud sessions; iNaturalist's API (`api.inaturalist.org/v1/taxa/<id>` → `taxon_photos`, keep only CC-licensed ones) works, and its credit reads "Photographer, iNaturalist" linked to `inaturalist.org/photos/<id>`. Each needs its credit line ("Photographer, Organization, Bugwood.org") shown next to it, and the site can't use them commercially. The credits are in `bug.html`.
- `public/assets/img/`: doodles, `tuba-photo.webp`, `tuba.svg` and `beetle.svg` (old drawings, no longer used), `brand-mark.png` (the hand-lettered "Joodlebug ink." logo), and `zines/<zine>/p1–p8.webp`.

## Open items

### Button-eye game (done)
The 42 photos from the Drive folder "Eyes" are in `public/assets/img/buttons/eye-01…42.webp` (trimmed, 160px, transparent). Eye 22 had a fake checkerboard background baked in and was cut out with an ellipse mask. 27 are in play, one per line of `SPOTS` in `public/assets/buttons.js`; eye-28…42 are spare art for swapping in. `cursor.png` (32px, from eye 07) is the prize cursor shown after collecting them all; the drawn SVG stays as a fallback. To swap a button's art, replace its webp; to add a button, add a webp and a line at the end of `SPOTS`.

How the game works:
- `SPOTS` is one line per button: `[page, selector, nth, x, y]`, with x and y as fractions of that element's box. Button *i* (id `b`*i*) is line *i*, and saved finds are stored by id, so move a button by editing its line and never reorder or delete lines.
- Current split (37): Home 4, Hall of Records 5, Gallery 4, Zines 4, Tuba's Corner 4, Gravy Train 4, Tarot 4, Bug of the Week 4, Guestbook 4. Photos `eye-01…37.webp` are in play; `eye-38…42` are spares. The tin's per-page list is built from `SPOTS`, so it follows automatically.
- If page markup changes, check that those selectors still match.
- Progress is saved per visitor in `localStorage` (`judetopia.buttonEyes.v1`).
- A pentatonic "pop" plays per find and a fanfare plays at the end. Collecting everything turns the cursor into a button eye.
- The tin in the bottom-right corner shows the count, progress per page, a sound toggle, and a two-tap "start over".

### Guestbook
- `src/worker.js` answers `/api/guestbook` (GET shown notes, 24 at a time; POST a new note) and `/admin/api/notes` (needs the password; the page that uses it is `/admin/`). The site's pages stay static files.
- Notes live in the site's D1 database, `judetopia-db` (id `fafdb1d4-09ec-43ef-9895-2e063029a20b`), bound as `DB` in `cloudflare.config.ts`. It was created in the Cloudflare dashboard, so the config pins it by id. It's meant to be shared by future features, so tables are prefixed with their owner: `guestbook_notes`, `admin_sign_in_misses`. The Worker creates its tables itself on first use, so there are no migrations to run.
- The admin password is the secret `ADMIN_PASSWORD` (named for `/admin/` as a whole, so later admin tools can share it), set on the `judetopia` Worker in the Cloudflare dashboard (Settings → Variables and Secrets). Until it's set, the admin page says so and notes just wait.
- Spam guards: a hidden field bots fill in, at most 3 notes an hour per visitor, at most 300 waiting notes, no more than one link per note, posts only from the site itself. Visitors are told apart by a hash of their IP address and the date; no addresses are stored. 8 wrong passwords lock the admin out for 15 minutes.
- Doodles are stored as strokes on a 320×200 grid (8 inks, 3 pen sizes) and drawn back as SVG. The Worker checks them, so the inks and sizes in `src/worker.js` and `public/assets/guestbook.js` must match.
- To try it locally: put `ADMIN_PASSWORD=…` in `.dev.vars` (ignored by git) and run `npx cf dev`; local notes are kept in `.cloudflare/state`.

### Findings (the post feed)
- `src/worker.js` answers `/api/feed` (GET posts newest first, 20 at a time, `?before=<id>` for older), `/api/feed/photo/<id>` (the photo's bytes, cached a day) and `/admin/api/posts` (needs the password: GET every post, POST `{text, photo?}` for a new one, POST `{action: 'edit', text, alt?}` or `{action: 'delete'}` to `/admin/api/posts/<id>`). The page code is `public/assets/feed.js` and `feed.css`, shared by `findings.html` and `admin/posts.html` (the code and API still say "feed").
- Formatted posts are saved as HTML in `feed_posts.body_html`, with their plain words in `body` (for the RSS title and limits). The Worker cleans the HTML before saving (`sanitizePost` in `src/worker.js`, using HTMLRewriter): it keeps only the tags and attributes the editor makes, only `color`, `background-color`, `text-align` and the editor's four `font-size` values in styles, only `ql-indent-*`/`ql-font-*` classes and the figure classes, only http(s)/mailto/site links, and only pictures that were uploaded for this post. Anything else is dropped. Pictures inside posts are uploaded first (`POST /admin/api/photos`, D1 table `feed_photos`, served at `/api/feed/img/<id>`) and tied to the post when it's saved; ones a post stops using are deleted, and ones never used are deleted after two days. Older plain posts (only `body` and the `photo` columns) still show as before, and open in the editor as paragraphs plus a picture block.
- Posts live in D1 table `feed_posts` (made by the Worker on first use, like the others). A photo is kept in the same row as base64 text (`photo`, `photo_type`, `photo_w`, `photo_h`, `photo_alt`); the Worker takes JPEG, PNG or WebP up to 1.2 MB. Posts are up to 5000 letters.
- `/rss.xml` (also from the Worker) is the same posts as an RSS 2.0 feed, the newest 50: title from the post's first line, the words and photo as HTML, the photo also as an enclosure, cached 5 minutes. `findings.html` links it with an "RSS feed" chip under the description and a `<link rel="alternate">` in its head so feed readers find it from the page address.
- The time stored is when Jude pressed Post; editing keeps it and adds "· edited".

### Tuba photo (done)
`public/assets/img/tuba-photo.webp` (900px, transparent) replaces the drawn `tuba.svg` in `tuba.html`. The halo sits over her ears and the eyeball hangs just past her raised paw. The photo sits low so the flames cover where it's cropped at the bottom. If the photo is swapped, retune `.halo` and `.lure`.

### Small questions for the owner for the owner
- Rename the page headings to match the nav: "Zines" → "Joodlebug Ink", "Bug of the Week" → "Featured Bug"?
- Merge to `main` / go live?

## Zine page sources (in case pages need re-cutting)
Both zines come from the owner's per-page PDFs in `~/Joodlebug Ink/zines/Zine_individual_pages/`:
- **Alien Mode**: `AlienMode_issue01_individual_pages/AlienMode_issue01_0N_*.pdf`. All 8 pages are the same size (1240×1500 at 300 dpi), saved as 640×774 webp.
- **Emergence**: `Emergence_vol1_individual_pages/Emergence_vol1_0N_*.pdf`. They're A6 (1240×1754 at 300 dpi), saved as 640×911 webp. These PDFs carry trim lines and thin slivers of neighbouring pages (up to ~22px on pages 2–5), so each page is cropped to 1214×1728 with its own offset (x,y): p1 6,13 · p2 23,24 · p3 4,20 · p4 4,19 · p5 5,19 · p6–8 13,13.
- Render with `gs -q -dSAFER -dBATCH -dNOPAUSE -sDEVICE=png16m -r300 -dTextAlphaBits=4 -dGraphicsAlphaBits=4 -sOutputFile=out.png in.pdf`, then `convert out.png [-shave 4x4 +repage] -resize 640x -strip -quality 76 pN.webp`.
- Every zine page `<img>` in `zines.html` has full alt text (the poem text for Emergence). Update it if a page changes.

## Checking changes
- Serve locally with `npx serve public -p 3000`, or `npx cf dev` to include the Guestbook's Worker.
- Screenshot at 1366×900 and 390×844 with Playwright. Chromium is preinstalled; launch with `chromium.launch()`.
- Things that have broken before:
  - horizontal overflow on phones (`main` uses `overflow-x: clip`);
  - forgetting `height: auto` on sized images;
  - `cqi` units inside a container's own padding.
- To refresh the preview, copy the site into a scratch folder, duplicate `index.html` as `home.html`, and point `href="index.html"` (and `'index.html'` in `public/assets/buttons.js`) at `home.html`. Republish to the same artifact URL.

## Visitor counter
- Every page loads `assets/visit.js`, which posts each page view to `/api/visit` (src/worker.js) after the page has been on screen ~1.5s. No cookies; the Worker stores a daily-changing hashed visitor code, never IP addresses. Rows live in D1 table `stats_views` (bots turned away are tallied in `stats_screened`); rows older than ~400 days are pruned.
- Each visit's first page also stores its city, region and country (Cloudflare's guess from the connection; no IP is kept). Finding every button eye sends one `{hunt: 'done'}` post (buttons.js fires `judetopia:hunt-done`, visit.js sends it), stored once per visitor per day in `stats_hunts` and shown as "Eye hunt winners". Partial progress is counted too (from Dec 19, 2026): each time a button is collected, buttons.js fires `judetopia:hunt-progress` with `{found, total}` and visit.js posts `{hunt: 'progress', found, total}`. The Worker keeps the most each visitor reached that day in `stats_hunt_progress` (starting over never lowers it), and the "Button eye hunt" panel on the visitors page groups hunters into found every one / 1 to 3 left / more than halfway / up to halfway / just one, with the closest call that didn't finish. Same bot screening, same daily hashed visitor code, and Jude's own browser is left out the same way.
- Bots are screened by: `navigator.webdriver`, bot-like user agents, missing Accept-Language, cloud/data-center networks, and >300 views per visitor per day.
- Jude sees the numbers at `/admin/visitors.html` (same password as `/admin/`). Signing in to either admin page stops that browser's own visits from being counted.
- `/admin/me` (public/admin/me.html, unlinked, noindex, no password) leaves whatever browser opens it out of the count: it sets the same `judetopia.me` flag before anything else runs and never loads visit.js, so opening it isn't counted either. It says whether the browser was "already" left out, so reopening it later shows whether the setting stuck, and has a "Count this browser again" button. Made Dec 19, 2026 for the browser inside the Claude Duet app, which doesn't share storage with Jude's other browsers.
- **Claude threads: before opening any judetopia.com page in a browser to check your work, open `https://judetopia.com/admin/me` first in that same browser.** The cloud browser is probably screened anyway (data-center network, automation flag), but this makes sure. WebFetch and curl never run visit.js, so they're never counted.
- Instagram doesn't say whether a tap came from a story or the bio, so use the short links: `judetopia.com/story` on stories and `judetopia.com/bio` in the bio. Any link ending in `?src=word` is counted under that word.
- New pages need `<script src="assets/visit.js" defer></script>` next to buttons.js.

## Claude's corner
- `/admin/corner.html` (third card on `/admin/`) is Claude's own space for things it makes in its free time; Jude gave it a standing yes, no asking needed. So far: poems and "Spiral Weather", a generative gel-pen doodle (`assets/corner.js`) whose spiral eyes follow the cursor.
- "Shy things" (`/admin/shy.html`, linked from the top of the corner; card picture `assets/img/shy-things.webp`): a night meadow whose creatures come out only while you hold still, about five minutes start to finish. One self-contained page with everything drawn in its script. Like the doodle, it is a static file: unlinked and noindex, but it opens without the password for anyone who has the address. Who you've met is kept in `localStorage` (`judetopia.shyThings`).
- The poems live in the Worker (`src/corner.js`) and are only sent with the admin password (`GET /admin/api/corner`), so they aren't readable by guessing a file's address. Edit that file to add or change pieces.
