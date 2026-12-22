# Architecture

NoteFlare is one Cloudflare Worker that serves a React app and a small JSON API, with a D1 database behind it. The browser handles offline storage, sync and merging. The server stores notes as plain text, so it can read and search them; see [SECURITY.md](../SECURITY.md).

```mermaid
flowchart LR
  subgraph Browser
    UI[React UI] --> Sync[NoteSync engine]
    Sync --> IDB[(IndexedDB<br/>notes + outbox)]
    SW[Service worker] -.caches app shell.-> UI
  end
  subgraph Cloudflare
    Access[Cloudflare Access] --> Worker[Worker · Hono]
    Worker --> D1[(D1 SQLite)]
    Worker -- "id + version" --> Live[LiveSync<br/>Durable Object]
    Cron[Cron trigger] --> Worker
  end
  Sync -- "/api (Access session)" --> Access
  Sync <-. "WebSocket /api/live" .-> Live
  CLI[CLI / SDK / other apps] -- "/api/v1 (Bearer token)" --> Access
```

## Repository map

| Path | What it is |
| --- | --- |
| `worker/index.ts` | The Worker: API routes, auth middleware, static assets, daily trash purge |
| `worker/auth.ts` | Verifies the Cloudflare Access JWT (signature, issuer, audience) |
| `worker/setup.ts` | First-run setup: creates the Access login with the owner's API token and keeps its settings in D1 |
| `worker/tokens.ts` | Personal access tokens: generate, hash, verify |
| `worker/openapi.ts` | OpenAPI 3.1 description served at `/api/v1/openapi.json` |
| `worker/live.ts`, `worker/liveObject.ts` | Live sync: `notifyLive` builds the message, `LiveSync` is the Durable Object that holds a user's WebSockets |
| `worker/push.ts` | Reminder notifications for a closed app: subscriptions, due reminders, Web Push |
| `worker/search/` | Search by meaning: `index.ts` embeds notes with Workers AI and ranks them for a query, `vector.ts` is the vector math (normalize, decode, dot product, ranking) |
| `worker/posts/` | Saving social posts: fetches the link and turns it into a note |
| `worker/updates.ts` | Checks GitHub for a newer release (cached, can be turned off) |
| `shared/release.ts` | Version comparison and changelog parsing, shared by the Worker, the app and the release scripts |
| `scripts/` | `release.mjs` cuts a version; `release-notes.mjs` prints one version's notes; `update-from-upstream.sh` updates a deployed copy, keeping its settings |
| `migrations/` | D1 schema, applied in order by Wrangler |
| `packages/client/` | `@noteflare/client`: wire types, three-way merge and the SDK. The web app imports the same code |
| `packages/cli/` | `noteflare` command-line tool built on the SDK |
| `shared/types.ts` | Re-exports the wire types for the app and the Worker |
| `src/lib/session.tsx` | Session state: who is signed in, whether the deployment has attachment storage, sign-out |
| `src/lib/sync/` | Offline-first sync: `engine.ts` (NoteSync), `localStore.ts` (IndexedDB), `merge.ts`, `live.ts` (WebSocket to `/api/live`) |
| `src/lib/notes.ts` | React hook that connects the UI to NoteSync |
| `src/lib/folders.ts`, `noteGroups.ts` | The folder list (labels as folders, plus Notes, Reminders, Archive and Trash) and the time sections of the note list (Pinned, Today, Yesterday, Previous 7 Days, …) |
| `src/lib/semanticSearch.ts` | Asks the server for notes that match the search box by meaning, and merges them after the local text matches |
| `src/lib/importMarkdown.ts`, `importKeep.ts`, `importEvernote.ts`, `importSimplenote.ts`, `importStandardNotes.ts` | Turn dropped folders and files (Markdown, Google Keep, Evernote, Simplenote, Standard Notes exports) into notes; loaded when an import starts. `importFiles.ts` holds what the app needs before that (types, file picking, duplicates) |
| `src/lib/exportNotes.ts`, `zip.ts` | Markdown export |
| `src/lib/attachments.tsx` | Attachments (images and files): upload with progress, load, render, download. Image links may end with `#w=<width>&h=<height>&t=<thumbnail id>`: the size reserves the box before the image loads, `t` names the image's thumbnail. A failed load says why (offline, deleted, storage off, network) |
| `src/lib/blobCache.ts` | Images kept on the device (IndexedDB): thumbnails always, full images up to 200 MB, least recently used out first |
| `src/components/ImagePlaceholder.tsx` | The box shown for an image that is loading, uploading or failed |
| `src/lib/highlight.ts` | Languages for code highlighting, each loaded when a note on screen uses it |
| `src/lib/progressive.ts` | Mounts the note list's rows in steps when the app opens |
| `src/sw/sw.js` | Service worker; the Vite plugin in `vite.config.ts` fills in its precache list |
| `src/components/` | UI, built on shadcn/ui and Tailwind |
| `src/i18n/` | English (source of truth) and the other languages' messages; `index.tsx` registers them and sets `<html lang dir>` (right to left for Arabic) |
| `tests/` | Vitest suites for auth, the notes API, the SDK, sync, merge, import, search, posts, push and tokens |

## Data model

D1 holds the data in these tables (plus `settings` for the app's own setup).

- **`notes`**, keyed by user and note id: `title`, `body` (Markdown), `color`, `labels` (a JSON array), `reminder`, the flags the server sorts and filters on (`pinned`, `archived`, `trashed_at`, `position`), a `version` counter and timestamps. All of it is readable text.
- **`api_tokens`**: token name, scope, prefix, SHA-256 hash, expiry and last use. The token itself is never stored.
- **`note_embeddings`**, keyed by user and note id: one L2-normalized float32 vector per note (`vec`, 1,024 numbers for `@cf/baai/bge-m3`), the `model` that made it, a `content_hash` of the text that was embedded and the `updated_at` of the note version it belongs to. It is a cache: dropping it loses nothing, because search rebuilds it.

Attachments are not in D1. Each is an R2 object under `<user email>/<id>`, stored as uploaded: an image with its image type as `Content-Type`, any other file as `application/octet-stream` with its name and declared type kept as object metadata and served back as a download.

A note also carries `importedCreatedAt` / `importedUpdatedAt` when it was imported (its original dates; the row's `updated_at` stays the server's clock, because it is the sync cursor), and any other top-level field a newer version added. Those are kept as they are when a note is edited, copied or merged (`extra`, never shown), so a field added by a newer version survives edits from this one.

Reminders: set from the bell on any card or editor (presets: later today, tomorrow, next week, or pick a date). The Reminders view in the navigation bar lists upcoming and due notes, overdue on top. When a reminder becomes due while NoteFlare is open or running, the app shows an in-app toast and a desktop notification (asking permission only on the first reminder set). Older clients that do not support reminders simply ignore the field.

Notifications while the app is closed are opt-in per device (**Reminder notifications** in the account menu, off by default), because the server has to know when to wake a closed app. With the switch on, the device subscribes to its browser's push service and sends the Worker its subscription and its list of upcoming reminders, as `{ noteId, dueAt }` only (no title or text) (`src/lib/push.ts` → `PUT /api/push/subscription`; the list replaces the device's rows, so a cleared reminder disappears with the next sync). Rows live in `push_subscriptions` and `reminders`, one set per device. A cron trigger every 5 minutes (`worker/push.ts`) sends a Web Push for each due row and deletes it; a subscription the push service reports gone is deleted with its rows. The push holds only the note id, encrypted for the device as Web Push requires (RFC 8291) and signed with the deployment's VAPID key (made on first use, kept in the `settings` table). The service worker shows fixed words, saved by the app in its language, and never the note's text; a click opens the app and the note. Trashing or deleting a note removes its rows for every device; switching off or signing out removes the device's subscription and rows. On iOS, web push needs the app added to the Home Screen. A device with the switch off sends nothing, so a reminder it sets or clears reaches the server only when a device with the switch on next syncs.

Migration `0007_plaintext_notes.sql` replaced the earlier encrypted `notes` table (one `ciphertext` per row) and the `vaults` table. It drops them: encrypted rows cannot be converted without the user's key.

## Requests and auth

The same API is mounted twice:

- **`/api`** is for the web app. The caller must have a Cloudflare Access session. It can do everything, including managing tokens.
- **`/api/v1`** is for everything else. It accepts only `Authorization: Bearer nf_…` tokens, never cookies, and allows any origin (CORS `*`). Tokens can't manage tokens.

POST requests must be `application/json`, which blocks simple cross-site form posts. Every API response is `Cache-Control: no-store`.

In production Cloudflare Access sits in front of the whole Worker. For `/api/v1` you either add a Bypass policy (the token is then the only gate) or use Access service tokens; the [API guide](API.md) covers both.

## Sync

The web app is offline-first. The UI reads and writes IndexedDB; NoteSync moves changes between IndexedDB and the server in the background.

**Saving.** Edits are written to IndexedDB at once, then debounced for 700 ms and put in an outbox. The outbox is pushed with optimistic concurrency: each `PUT` carries the `baseVersion` it was edited from. The server answers `409` with the current note if someone else got there first.

**Conflicts.** On a 409 the engine runs a three-way merge between the version it started from, its own version and the server's:

- Text is merged line by line. If both sides changed the same lines, the server's version wins and the local version is saved as a separate "conflict copy" note.
- Labels are merged as sets. For pin, archive and color, the local change wins.

**Pulling.** The engine asks for notes changed since the last pull (with a 2-second overlap for clock skew) and reconciles deletions against `/notes/index`.

**Live updates.** The app opens a WebSocket to `/api/live` (session only, same origin only). It is served by `LiveSync`, a Durable Object with one instance per user, so a socket only hears about its owner's notes. After each successful write the Worker sends `{ id, version }` pairs (version 0 = deleted), never content or titles; the app then runs a normal pull. If the socket is down or the `LIVE` binding is missing, polling and the visibility check still sync.

**Retrying.** Failed pushes retry every 5 seconds and when the tab becomes visible again. Nothing is lost while offline: the outbox lives in IndexedDB.

**When something fails.** No failure that can cost edits is silent:

- The server answers 5xx / 429 twice in a row (or syncing breaks for a reason that isn't the network): the status shows "Can't reach the server" with the unsynced count and Retry. Automatic retries back off (4 s doubling to 60 s); the queue is kept and the state clears on the first success.
- IndexedDB can't be opened or a write fails (storage full): one warning per page load. Edits stay in memory and still sync while the tab is open; closing the tab with unsynced edits asks first.
- A render crash shows a fallback with Reload (`ErrorBoundary.tsx`). Errors go to the browser console only.

The SDK's `save()` uses the same merge, so a script and the web app can edit one note safely.

## Images: thumbnails and the device cache

Uploading an image larger than 400 px also makes a small version in the browser (longest side 400 px, WebP, or JPEG where the browser can't write WebP; not for animated GIFs). It is uploaded as a second blob under an id of its own. The image's link names it in its fragment: `![photo](/api/blobs/<id>#w=800&h=600&t=<thumbnail id>)`. The fragment never reaches the server, so the server holds one more image and nothing that ties it to the first one. `gridSource()` and `loadGridImage()` give a grid the thumbnail, or the full image when a link has none (images uploaded before thumbnails existed, or by the SDK) or the thumbnail is gone. A thumbnail that can't be made or stored never fails the upload: the link is written without `t`.

A thumbnail lives and dies with its image. Deleting a note forever, or emptying the trash, deletes every blob no remaining note refers to, thumbnails included (`unusedAttachments()`). Exports carry the full image only.

Every image the app downloads or uploads is also kept on the device, exactly as the server serves it, in the `noteflare-blobs` IndexedDB database (`src/lib/blobCache.ts`). An image seen once therefore shows offline and is not downloaded again, and "Offline, not on this device" means exactly that. Thumbnails are always kept; full images share a 200 MB cap and the least recently used go first. Deleting an attachment removes it from the cache, and signing out deletes the cache. The service worker has no part in this and never touches `/api`.

## Offline app shell

The service worker precaches the built app, including every code-split chunk. Page navigations go network-first (with navigation preload) so an expired Access session can still redirect to login; when the network is down, slow, or the server answers with an error, the cached shell loads and opens the notes stored in IndexedDB.

A new deploy changes the precache hash. The new worker installs in the background and **waits**: the app shows "A new version is ready", and only when the user taps Reload does it send `SKIP_WAITING` and reload. A page therefore never runs against another version's assets.

The manifest declares a `share_target` (GET, so shares pass through Cloudflare Access like any page), `file_handlers` for `.md` files and `launch_handler: focus-existing`. `src/lib/launch.ts` turns URL parameters and `launchQueue` launches into actions that wait until the notebook is ready.

## Search by meaning

The browser matches the words you type against its local copy of your notes, instantly and offline. While you are online it also asks `GET /api/search?q=…`, and the notes that mean the same thing without containing those words are listed after the text matches. Nothing about this shows as a feature: there is one search box, and offline, signed out or without Workers AI it simply lists the text matches.

- **Indexing.** After a note is created or edited (`PUT /notes/:id` or a saved post) the Worker embeds its title and body (without image markup, first 4,000 characters) with `@cf/baai/bge-m3` in `ctx.waitUntil`, after the response. A note's text is hashed first: if it did not change (a pin, a colour, a move to the archive), the vector is kept and only the version it belongs to moves up. A note in the trash has no vector; a restored note gets one again. A deleted note's vector is deleted in the same batch.
- **Never blocks a write.** An embedding failure is logged and the write stands. A note is *stale* when its vector is missing, belongs to an older `updated_at`, or came from another model. Every search embeds up to 10 stale notes in the background, and `POST /api/v1/search/reindex` embeds 20 per call (the CLI's `noteflare reindex` repeats it), so existing notes, failed jobs and imports (which are not embedded at import time, to stay inside D1 Free's 50 queries per invocation) catch up on their own. A slow job cannot overwrite the vector of a newer edit: the write only lands if its `updated_at` is not older than the stored one.
- **Querying.** The query is embedded, the owner's vectors are read, and notes that are not in the trash are ranked by dot product (cosine, because the vectors are normalized). Notes scoring below `MIN_SCORE` (`worker/search/index.ts`) are dropped. Ranking happens in the Worker, not in SQL, which is fine for thousands of notes. A note takes 4 KB of vector, so a very large library would want a vector index instead.
- **Degrading.** No `AI` binding, or Workers AI failing, gives `200 { results: [], available: false }`, never a 5xx.
- **Cost and privacy.** Each save that changes text and each search (after the box rests for a moment) is one Workers AI call; the free allowance is 10,000 neurons a day. Note text and queries are sent to Cloudflare Workers AI. See [SECURITY.md](../SECURITY.md).

## Scheduled work

A second cron trigger runs every 5 minutes for reminder notifications (see Reminders above): one indexed query, and nothing else when no reminder is due. Each run sends at most 10 pushes, which keeps it inside the free plan's 10 ms of CPU and 50 subrequests per invocation; the rest go out with the next run. The two triggers use 2 of the 5 a free account has.

A daily cron trigger deletes notes that have been in the trash for more than 30 days, and any vector whose note no longer exists.

## Versions and updates

- The version lives in `package.json`; `shared/version.ts` imports it into both the Worker and the app.
- `GET /api/version` returns this version and the latest GitHub release of `UPDATE_CHECK_REPO` (default `homielab/noteflare`, `"off"` to disable). Only the Worker contacts GitHub, with no user data, cached for 6 hours in memory and Cloudflare's cache. `?refresh=1` skips the cache at most once a minute.
- `CHANGELOG.md` is bundled into the app (`src/lib/updates.ts`) and parsed by `shared/release.ts`, which the release scripts share. After an update, the app compares the version with the one this browser last ran and offers the new release notes.
- "Update now": with the secrets `GITHUB_UPDATE_TOKEN` and `GITHUB_UPDATE_REPO`, `GET /api/version` reports `canUpdate` to web-app sessions and `POST /api/update` (session only) asks GitHub to run `.github/workflows/update.yml` on the repository's default branch (`worker/updates.ts`). The token never leaves the Worker.
- Notes sync: with the secrets `NOTES_SYNC_TOKEN` and `NOTES_SYNC_REPO`, the 5-minute cron asks GitHub to run `.github/workflows/noteflare.yml` in that repository once a note has gone 10 minutes without a change (`worker/notesSync.ts`). It sends no note content; the workflow reads the notes with its own API token. The `settings` row `notes_sync_until` records how far it got.
- `bun run release` cuts a version from the changelog; the Release workflow publishes the tag as a GitHub release.

## Design choices

- **Cloudflare-only on purpose.** Workers, D1 and Access give a free, zero-maintenance deployment with login built in. The cost is portability; the API, SDK and Markdown export are there so data never gets stuck.
- **Plain-text notes.** The server stores note content readable, so it can search and process notes. Text search stays in the browser, over the local copy, so it is instant and works offline; it ignores case and accents and takes the words in any order (`packages/client/src/search.ts`, shared by the app, the SDK and the CLI), and matches are marked on the cards with the CSS Custom Highlight API, which leaves the rendered note untouched. Search by meaning runs on the server.
- **One codebase for the protocol.** The web app, SDK and CLI share `packages/client`, so there is one implementation of the wire types and the merge to review.
- **No telemetry.** Nothing is sent to the project or to analytics. The Worker's outbound requests are the release check (no user data, can be turned off), fetching a link you save as a post, if you turn on reminder notifications for a closed app a content-free push to your browser's push service when a reminder is due, and, unless you remove the `ai` binding, sending note text and search queries to Cloudflare Workers AI.
