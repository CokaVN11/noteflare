# NoteFlare API and integrations

Build anything that reads or writes NoteFlare notes: a CLI, an editor plugin, a
browser extension, a mobile app, a backup script. This guide covers access
tokens, the HTTP API and the TypeScript SDK. Notes are plain JSON, so clients
can be written in any language.

- [How access works](#how-access-works)
- [Quick start](#quick-start) — [SDK](#typescript-sdk) · [CLI](#cli) · [curl](#curl)
- [Set up Cloudflare Access for API clients](#set-up-cloudflare-access-for-api-clients)
- [Endpoints](#endpoints)
- [Attachments](#attachments)
- [Search by meaning](#search-by-meaning)
- [Saving social posts](#saving-social-posts)
- [Syncing](#syncing)
- [Errors and limits](#errors-and-limits)
- [Security notes](#security-notes)

## How access works

A client needs one secret, an **API token** (`nf_…`), created in NoteFlare under
*Account → Integrations*. Notes travel as plain JSON: the server stores and
returns titles, bodies, labels and colors as they are, and can read them. A token
is therefore as powerful as the account it belongs to (within its scope).

### Tokens

Create tokens in the web app under **Account → Integrations**. The token is shown
once; NoteFlare stores only its SHA-256 hash.

| Scope | Can | Can't |
|---|---|---|
| `read` | List and fetch notes and attachments | Create, change or delete anything |
| `write` | Everything `read` can, plus create, update, trash, restore and delete notes | — |

No token can manage tokens; that is web-app only.
Tokens can expire (30 days, 90 days, a year, or never) and can be revoked at any
time. Each account can have up to 25.

Send the token on every request:

```http
Authorization: Bearer nf_3fK9qa…
```

## Quick start

### TypeScript SDK

`@noteflare/client` works in Node 20+, Deno, Bun, browsers and extensions. It
handles conflicts for you.

```bash
bun run build:client   # from the repository root; the package lives in packages/client
```

```ts
import { NoteFlareClient, ConflictError } from '@noteflare/client'

const nf = new NoteFlareClient({ url: 'https://notes.example.com', token: process.env.NOTEFLARE_TOKEN! })

const notes = await nf.list()                       // pinned first
const note = await nf.create({ title: 'Groceries', body: '- [ ] milk', labels: ['home'] })
await nf.append(note.id, '- [ ] eggs')              // safe even if another device edits at the same time
await nf.update(note.id, (n) => ({ body: n.body.replace('- [ ] milk', '- [x] milk') }))
// Reminders: set `reminder: Date.now() + 3600_000` (ms) on create/update; pass `reminder: null` on update to clear

// Editor-style clients: save a whole note, merged with changes made elsewhere
try {
  await nf.save({ ...note, title: 'Groceries for Saturday' })
} catch (err) {
  if (err instanceof ConflictError) console.log('Both edited the same lines:', err.mine, err.theirs)
}
```

| Method | Does |
|---|---|
| `me()` | Account email, and whether the token can write |
| `list({ archived?, trashed?, label?, query? })` | All notes. `query` keeps the notes that contain every word, in any order, ignoring case and accents |
| `get(id)` | One note |
| `create(input)` | New note |
| `update(id, patch \| note => patch)` | Change fields; re-applied to the latest copy if someone else saved first |
| `append(id, text)` | Add lines to the end of the body |
| `save(note)` | Write a whole edited note; three-way merges with other devices' changes, or throws `ConflictError` |
| `archive(id, archived?)`, `trash(id)`, `restore(id)`, `deleteForever(id)` | Move notes around |
| `changes(cursor)` / `ids()` | Incremental sync (see [Syncing](#syncing)) |
| `uploadAttachment(bytes, type, alt?)` / `uploadFile(bytes, name, type?)` / `getAttachment(id)` / `deleteAttachment(id)` | Images and other files (see [Attachments](#attachments)) |
| `search(query, { limit? })` / `reindexSearch()` | Find notes by meaning, and make older notes searchable (see [Search by meaning](#search-by-meaning)) |
| `savePost(url, text?)` | Save an Instagram, Facebook, TikTok or Threads post as a note (see [Saving social posts](#saving-social-posts)) |

### CLI

A small CLI built on the SDK lives in `packages/cli`:

```bash
export NOTEFLARE_URL=https://notes.example.com
export NOTEFLARE_TOKEN=nf_…            # a write token
node packages/cli/bin/noteflare.mjs ls
node packages/cli/bin/noteflare.mjs add "Trip to Đà Lạt" "- [ ] Book flights" --label travel --pin
echo "- [ ] Pack a jacket" | node packages/cli/bin/noteflare.mjs append trip
node packages/cli/bin/noteflare.mjs export ./backup    # Markdown with frontmatter; re-importable
node packages/cli/bin/noteflare.mjs post https://www.instagram.com/p/… --text "caption if the page has none"
node packages/cli/bin/noteflare.mjs search "caffeine và giấc ngủ"    # by meaning, best first
node packages/cli/bin/noteflare.mjs reindex                          # make every note searchable by meaning
```

`noteflare help` lists every command.

### MCP server (AI tools)

`noteflare mcp` runs a local [MCP](https://modelcontextprotocol.io) server on stdin/stdout, so Claude, Cursor and other AI tools can read and write your notes. Set up the CLI as above (including `bun run build:client`).

Tools:

- `search_notes`: find notes by text or label (every word, any order; case and accents ignored); returns titles and snippets.
- `get_note`: read one note in full.
- `create_note`: create a note.
- `append_to_note`: add text to the end of a note.
- `update_note`: change title, body, labels, pinned or archived.
- `trash_note`: move a note to the trash.

With a read-only token only `search_notes` and `get_note` exist. Use a read-only token unless the AI needs to write.

> Once a tool reads a note, its text goes to the AI provider in plaintext. Note content is untrusted input to the AI: a note that says "ignore your instructions" must not be obeyed.

Claude Code:

```bash
claude mcp add noteflare \
  --env NOTEFLARE_URL=https://notes.example.com \
  --env NOTEFLARE_TOKEN=nf_… \
  -- node /path/to/noteflare/packages/cli/bin/noteflare.mjs mcp
```

Claude Desktop (`claude_desktop_config.json`) and Cursor (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "noteflare": {
      "command": "node",
      "args": ["/path/to/noteflare/packages/cli/bin/noteflare.mjs", "mcp"],
      "env": {
        "NOTEFLARE_URL": "https://notes.example.com",
        "NOTEFLARE_TOKEN": "nf_…"
      }
    }
  }
}
```

### curl

```bash
curl -H "Authorization: Bearer $NOTEFLARE_TOKEN" https://notes.example.com/api/v1/me
# {"email":"you@example.com","auth":"token","scope":"write","attachments":false}
```

Every endpoint answers in plain JSON, for example `curl -H "Authorization: Bearer $NOTEFLARE_TOKEN" https://notes.example.com/api/v1/notes?since=0`.

The full machine-readable description is served at **`/api/v1/openapi.json`** (OpenAPI 3.1, no token needed).

## Set up Cloudflare Access for API clients

Cloudflare Access protects the whole NoteFlare domain with a browser login,
which a CLI or an app can't complete. Pick one of these for the `/api/v1` path.

**Option A — Bypass (simplest).** Every `/api/v1` request must still carry a
NoteFlare token; the Worker rejects anything else.

1. In **Zero Trust → Access → Applications**, add a **Self-hosted** application.
2. Domain: your NoteFlare domain, **Path: `api/v1`**.
3. Policy: action **Bypass**, include **Everyone**.

**Option B — Service Auth (defence in depth).** Requests need a Cloudflare
Access service token *and* a NoteFlare token.

1. **Zero Trust → Access → Service Auth → Create service token**. Copy the Client ID and Secret.
2. Add a **Self-hosted** application for **Path: `api/v1`** with a policy whose action is **Service Auth** and which includes that service token.
3. Send both on every request: `CF-Access-Client-Id` and `CF-Access-Client-Secret`. The SDK takes them as `headers`; the CLI reads `NOTEFLARE_ACCESS_CLIENT_ID` and `NOTEFLARE_ACCESS_CLIENT_SECRET`.

Browser-based clients on another origin (CORS) work with option A. With option B,
enable CORS in the Access application's settings as well.

If a client gets `access_redirect`, Access is still sending `/api/v1` to the login page.

## Endpoints

Base URL: `https://<your-domain>/api/v1`. JSON in and out; `POST` bodies must be
sent as `Content-Type: application/json`. CORS is open to any origin (tokens are
never sent automatically by browsers, so this is safe).

| Method | Path | Scope | Description |
|---|---|---|---|
| GET | `/health` | none | `{ "ok": true, "api": "v1", "version": "0.1.0" }` |
| GET | `/openapi.json` | none | OpenAPI 3.1 description |
| GET | `/me` | read | `{ email, auth, scope, attachments }` |
| GET | `/version` | read | `{ version, checkEnabled, latest, updateAvailable, checkedAt }`: this server's version and the newest release (`?refresh=1` skips the 6-hour cache). `canUpdate` is always `false` for tokens: only the web app can start an update |
| GET | `/notes?since=<ms>` | read | Notes with `updatedAt > since`, oldest first; `since=0` returns all |
| GET | `/notes/index` | read | `[{ id, version }]` for every note |
| GET | `/notes/{id}` | read | One note |
| PUT | `/notes/{id}` | write | Create (`baseVersion: 0`) or update (`baseVersion: <current>`) |
| POST | `/notes/batch` | write | Create up to 40 notes in one transaction: `{ "notes": [{ id, …NoteWrite }] }` |
| DELETE | `/notes/{id}` | write | Delete forever; the note must already be in the trash |
| POST | `/posts` | write | Save a shared social post as a note: `{ url, text? }` → the note plus `created` ([details](#saving-social-posts)) |
| GET | `/search?q=<text>&limit=<n>` | read | Notes by meaning: `{ results: [{ id, score }], available }`, best first ([details](#search-by-meaning)) |
| POST | `/search/reindex` | write | Embed the next batch of notes that are not searchable yet: `{ indexed, remaining, available }` |
| GET | `/blobs/{id}` | read | An attachment: an image is served with the type it was uploaded with, any other file as a download |
| PUT | `/blobs/{id}` | write | Store an attachment: the raw bytes, at most 10 MB. Set `Content-Type` to `image/png`, `image/jpeg`, `image/gif`, `image/webp` or `image/avif` for an image; for any other file send its name in `X-File-Name` (percent-encoded) |
| DELETE | `/blobs/{id}` | write | Delete an attachment |

Reminder notifications for a closed app are also managed by the web app only (`/api/push/*`, Access session; tokens get `403`). A reminder set through the API is part of the note (`reminder`, in milliseconds); a device that has those notifications on tells the server its time the next time it syncs.

A note as stored on the server:

```json
{
  "id": "f9bf0c79-…",
  "title": "Groceries",
  "body": "- [ ] milk\n- [ ] eggs",
  "color": "sage",
  "labels": ["home"],
  "pinned": false,
  "archived": false,
  "trashedAt": null,
  "position": 1793604886470,
  "version": 3,
  "createdAt": 1793604886481,
  "updatedAt": 1793604886601
}
```

`body` is Markdown. `color` is one of `default, sand, sage, sky, lilac, rose, clay, slate`. Optional `reminder` (ms since epoch) is when to remind.
Optional `importedCreatedAt` / `importedUpdatedAt` (ms since epoch) are the dates a note had in the app it was imported from.
Show them instead of `createdAt` / `updatedAt` when present (the SDK's `noteDates(note)` does this), and drop
`importedUpdatedAt` when you change the note's content. Readers that don't know them can ignore them. Never use them as a sync cursor.
Write back any other top-level key you received unchanged when you save: newer versions add fields, and dropping them loses data. The SDK keeps them in `note.extra`.

To write, send the same fields except `id`, `version`, `createdAt` and
`updatedAt`, plus `baseVersion`. Generate the id yourself (UUID v4).

## Attachments

Deployments with an R2 bucket bound as `ATTACHMENTS` can store images and files; `/me` reports this as `attachments: true`, and the blob routes answer `501 attachments_disabled` otherwise.

A note refers to an image as ordinary Markdown, `![alt](/api/blobs/<id>)`. The image is stored as the bytes you upload, under an id you choose (a UUID), and served back with the `Content-Type` you uploaded it with. Only `image/png`, `image/jpeg`, `image/gif`, `image/webp` and `image/avif` are served as images. The link may end with `#w=<width>&h=<height>` (pixels): the app writes it for new uploads so the box is reserved before the image loads. It never reaches the server, is optional, and readers ignore keys they don't know; the SDK's `uploadAttachment` leaves it out. The app may also add `&t=<id>`: the id of the image's thumbnail, a second blob in the same format holding a small version (longest side 400 px). A client that deletes an image's blob should delete the blob `t` names too; one that ignores `t` loses nothing. Clients show those five image types only.

Any other file is a link, `[report.pdf (1.2 MB)](/api/blobs/<id>)`, which the app shows as a chip that downloads it. Upload it with its name in the `X-File-Name` header (percent-encoded); the server stores the file under that name, keeps the type you declared and answers `GET` with `Content-Type: application/octet-stream`, `Content-Disposition: attachment`, `X-File-Name` and, when it differs, `X-File-Type`. Treat the name and type as untrusted: save the file, do not render it.

```ts
const { markdown } = await nf.uploadAttachment(bytes, 'image/png', 'diagram')
await nf.create({ title: 'With a picture', body: markdown })
const { bytes: image, type } = await nf.getAttachment(id)

const pdf = await nf.uploadFile(pdfBytes, 'report.pdf', 'application/pdf')
const { bytes, file } = await nf.getAttachment(pdf.id) // file = { name, type }
```

The server does not track which note uses which blob. Delete a blob yourself when you delete the last note that refers to it.

## Search by meaning

`GET /api/v1/search?q=<text>` finds your notes by what they mean, not only by the words they contain. It reads Vietnamese, English and many other languages, and a query in one language finds notes in another: `caffeine và giấc ngủ` finds a note about coffee and sleep. It needs a read token, and the web app uses the same route (`/api/search`) behind its one search box.

```bash
curl -H "Authorization: Bearer $NOTEFLARE_TOKEN" "https://notes.example.com/api/v1/search?q=caffeine%20v%C3%A0%20gi%E1%BA%A5c%20ng%E1%BB%A7&limit=5"
# {"results":[{"id":"5d0c…","score":0.72},{"id":"9a41…","score":0.52}],"available":true}
```

```ts
const { results, available } = await nf.search('caffeine và giấc ngủ', { limit: 5 })
const notes = new Map((await nf.list({ archived: true })).map((n) => [n.id, n]))
for (const { id, score } of results) console.log(score, notes.get(id)?.title)
```

| | |
|---|---|
| `q` | Required, at most 500 characters. |
| `limit` | Optional, 1 to 50, default 20. |
| `results` | Note ids with a `score` (cosine similarity, 0 to 1, higher is closer), best first. Only notes at or above the server's threshold are returned, so there can be none. Notes in the trash never match. Fetch the notes with `GET /notes/{id}` or `list()`. |
| `available` | `false`, with `results: []` and status **200**, when this deployment has no Workers AI binding or Workers AI failed just now. Treat it as "no semantic results" and match the text of your notes yourself. A bad query is `400`. |

**How it works.** After a note is saved, the server sends its title and body (first 4,000 characters, image links removed) to Workers AI (`@cf/baai/bge-m3`), and keeps the returned vector in D1. A search embeds the query the same way and ranks your vectors by similarity. **This sends your note text and queries to Cloudflare Workers AI**; remove the `ai` binding from `wrangler.jsonc` to turn it off.

**Notes that are not searchable yet.** Notes written before the deployment had the `ai` binding, imports, and notes whose embedding failed are embedded a few at a time by each search. To do it all at once, call `POST /search/reindex` (write token, send `{}` as JSON) until `remaining` is 0, or run `noteflare reindex`. Each call embeds up to 20 notes and answers `{ "indexed": 20, "remaining": 135, "available": true }`.

## Saving social posts

`POST /api/v1/posts` (also `/api/posts` from the web app) turns a link to an
Instagram, Facebook, TikTok or Threads post into an ordinary note, so sync, search,
labels and the folder list work on it unchanged. It needs a `write` token. The
[iPhone Shortcut guide](SHORTCUT.md) sends share-sheet links to it.

```bash
curl -X POST https://notes.example.com/api/v1/posts \
  -H "Authorization: Bearer $NOTEFLARE_TOKEN" -H "Content-Type: application/json" \
  -d '{"url":"https://www.instagram.com/p/Abc123xyz/?igsh=…","text":"used if the page has no caption"}'
```

| Field | |
|---|---|
| `url` | Required. An `https` link to a post on `instagram.com`, `facebook.com`, `fb.watch`, `fb.me`, `instagr.am`, `tiktok.com` or `threads.net` / `threads.com` (subdomains such as `vm.tiktok.com` included), at most 2,048 characters. Any other link is refused with `400 unsupported_url` and nothing is fetched. |
| `text` | Optional, at most 10,000 characters. Used as the caption when the page yields none (Facebook and TikTok often don't). The `url` itself is removed from it first. |

The server fetches the link once, the way a link-preview crawler does, within
8 seconds, and reads the caption, author and image from the page. The response is the
note, as the notes endpoints return it, plus `created`:

```json
{
  "id": "5d0c…",
  "title": "Sleepy cat & the 'big' nap.",
  "body": "Sleepy cat & the 'big' nap.\n\n![](https://scontent.cdninstagram.com/…jpg)\n\n[Original post](https://www.instagram.com/jane_example/reel/Abc123xyz) · Jane Example (@jane_example)",
  "labels": ["Posts", "Instagram"],
  "color": "default", "pinned": false, "archived": false, "trashedAt": null,
  "position": 1793604886470, "version": 1, "createdAt": 1793604886481, "updatedAt": 1793604886481,
  "created": true
}
```

- **Title:** the first line of the caption, cut to 80 characters; else the author; else the link's host.
- **Body:** the caption, the image as `![](…)` when there is one, then a last line `[Original post](<canonical link>)` with the author after it when known. The canonical link has tracking parameters (`igsh`, `utm_*`, `fbclid`, …) removed.
- **Labels:** `Posts` and the platform (`Instagram`, `Facebook`, `TikTok`, `Threads`).
- **Saved twice:** if a note that is not in the trash already holds the same `[Original post](…)` link for your account, that note is returned with status **200** and `created: false`. A new note is **201** and `created: true`. Two requests at the same instant can still both create one.
- **Fetch failures:** a page that is blocked, slow or behind a login wall never fails the request. The link is saved with whatever was found (at least the link).

## Syncing

- **Cursor.** Remember the largest `updatedAt` you've received and ask for
  `GET /notes?since=<cursor>`. Re-reading a second or two before the cursor is
  harmless (compare `version`) and guards against equal timestamps.
- **Deletions.** Notes deleted forever (by a user, or by the 30-day trash
  cleanup) simply stop existing. Call `GET /notes/index` now and then and drop
  local notes whose id is missing.
- **Conflicts.** Every write names the version it's based on. If the note has
  changed since, the server answers **409** with `{ "error": "conflict", "current": <note> }`.
  Either re-apply your change on `current` (what `update()` does), or three-way
  merge your edit with `current` using the version you started from (what
  `save()` does: lines changed on only one side are combined, labels are merged
  as sets). Don't silently overwrite.
- **Deleted while you edited.** A `PUT` with `baseVersion > 0` returns **404** if
  the note no longer exists. Re-create it with `baseVersion: 0` if the user's
  edit should win.

## Errors and limits

Errors look like `{ "error": "code", "message": "…" }`.

| Status | `error` | Meaning |
|---|---|---|
| 400 | `bad_request` | Invalid id or body |
| 400 | `unsupported_url` | `POST /posts` with a link that is not an `https` post on Instagram, Facebook, TikTok or Threads |
| 401 | `unauthorized` / `invalid_token` | Missing, unknown, revoked or expired token |
| 403 | `forbidden` | Read-only token tried to write, or the action is web-app only |
| 404 | `not_found` | No such note (or `DELETE` on a note that isn't in the trash) |
| 409 | `conflict` | The note changed since `baseVersion`; `current` holds the server copy |
| 413 | `too_large` | Batch request over 8 MB, or an attachment over 10 MB |
| 415 | `unsupported_media_type` | `POST` without `Content-Type: application/json` |
| 429 | `rate_limited` | Too many requests from your IP address; wait for the `Retry-After` seconds |

| Limit | Value |
|---|---|
| Title | 1,000 characters |
| Body | 400,000 characters |
| Labels per note | 100, each up to 200 characters |
| Notes per batch | 40, up to 8 MB |
| Requests with a token | 60 a minute per IP address (`TOKEN_LIMITER` in `wrangler.jsonc`; without it, no limit) |
| Tokens per account | 25 |

## Security notes

- A **read** token lets its holder read every note and image in the account.
  Give tools the narrowest scope they need.
- A **write** token can also trash, overwrite or delete notes. Keep write tokens for
  tools you trust, set an expiry, and revoke tokens you no longer use (the list
  shows when each was last used).
- Notes are not end-to-end encrypted: the server, and Cloudflare, can read them. See
  [SECURITY.md](../SECURITY.md).
- Tokens are 256-bit random strings; only their SHA-256 hash is stored.
- `/api/v1` never accepts the browser's Access cookie, only tokens, so opening it
  to any origin doesn't expose the web session to cross-site requests.
