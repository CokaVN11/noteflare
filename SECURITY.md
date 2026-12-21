# Security

**NoteFlare stores your notes as plain text. The server, and Cloudflare as the platform it runs on, can read every note, label and image.** This fork dropped the end-to-end encryption the original project had, so the server can search notes and read them for automation. If you find a way for anyone other than you to read your notes, or any other vulnerability, we want to hear about it.

## Reporting a vulnerability

**Please don't open a public issue.** Report privately through GitHub:
[Security → Report a vulnerability](https://github.com/homielab/noteflare/security/advisories/new).

Include what you found, how to reproduce it and the impact you expect. We aim to:

| Step | Target |
| --- | --- |
| Acknowledge your report | 3 days |
| Confirm or decline it, with reasoning | 10 days |
| Ship a fix for a confirmed issue | 30 days, sooner for anything that exposes note content |

We credit reporters in the advisory and the changelog unless you'd rather stay anonymous. There is no bug bounty.

## Supported versions

NoteFlare is pre-1.0. Only the latest release on `main` gets security fixes, so keep your deployment up to date (re-run `bun run deploy` after pulling).

## Threat model

### What we protect against

- **Other people reading your notes.** The Worker only answers a verified Cloudflare Access session or one of your API tokens, and each user sees only their own notes and images.
- **Forged identity headers and Access misconfiguration.** The Worker verifies the Cloudflare Access JWT's signature, issuer and audience itself, so a Bypass policy or a missing Access app never opens `/api`. The optional `ALLOWED_EMAILS` list is checked on top of the Access policy, for sessions and tokens alike.
- **Guessing tokens or flooding the setup.** Requests that carry an API token are limited to 60 a minute per IP address, and the first-run setup to 10 a minute (Workers rate-limit bindings in `wrangler.jsonc`; over the limit → `429`). Tokens are random 256-bit values, so the limit mainly stops wasted requests and noisy scans.
- **A local-development setting left on in production.** `DEV_USER_EMAIL` only works for requests to `localhost`; anywhere else the app stays locked.
- **Cross-site requests.** Writes need `Content-Type: application/json` (so browsers preflight them), `/api` sends no CORS headers, and `/api/v1` ignores cookies.
- **Attachments run as code.** PNG, JPEG, GIF, WebP and AVIF are served with the type they were uploaded with; any other file is served as a download (`application/octet-stream`). Every response carries `X-Content-Type-Options: nosniff` and a `Content-Security-Policy` that allows nothing, so an uploaded file is never treated as a page or script.
- **Third-party requests from the app.** The app itself contacts no one but your own origin. The CSP limits connections to your own origin, and release notes are shown without images, so viewing them doesn't contact another server.

### What we don't protect against

- **The server operator and Cloudflare reading your notes.** They can. Notes are plain text in D1, images are plain objects in R2, and anyone with access to your Cloudflare account, the D1 database or the R2 bucket can read them. Backups and logs on Cloudflare's side hold the same plain text. If that is not acceptable for a note, do not put it here.
- **A leaked API token.** A token reads (and, with write scope, changes) your notes directly. Treat it like a password.
- **A compromised device or browser.** Malware, a malicious extension or someone with your laptop can read what you can read. The offline copy NoteFlare keeps in the browser (IndexedDB) is plain text, and **there is no lock screen or idle lock any more**: anyone who can open the app on a signed-in device sees your notes. Sign out (it wipes the device copy) on shared computers, and use disk encryption and a device lock.
- **A malicious build of the front end.** If whoever controls your deployment ships modified JavaScript, it can read your notes. You run your own deployment, so this is you, but review changes you pull.
- **A malicious server rolling notes back or hiding them.** The server can serve an older version of a note, withhold or delete notes. Keep exports (`noteflare export`) of anything you can't lose.
- **Remote images in your own notes.** `![](https://…)` in a note loads that image when the note is shown, which tells the image's host your IP address. Images are fetched without a referrer, but avoid remote images in sensitive notes.
- **Exports you download.** A Markdown export is plain text and plain images, with no protection at all.
- **Reminder times, on devices where you turn on notifications for a closed app.** A closed app can't count down, so the server has to know when to wake it. On each device where you switch on **Notify me when the app is closed**, the server stores that browser's push subscription and, for every upcoming reminder, its due time and note id, and at that time it sends a push through the browser vendor's push service (Google, Apple, Mozilla or Microsoft). Like every note, the reminded note's title and text sit in D1 in plain text, but the push itself carries only the note id, encrypted for that device by the Web Push standard, and the notification's words are fixed ("A reminder is due"). The switch is off by default; turning it off, signing out, clearing the reminder or trashing the note deletes the rows.
- **Someone else finishing a new deployment's setup.** Until its login exists, NoteFlare's first screen accepts a Cloudflare API token to create it. The token is accepted only if it can read a random code kept in this deployment's D1 database; the code never leaves the Worker, so a token for another account can't finish the setup. The token is used once and never stored.
- **A stolen "Update now" token.** If you set `GITHUB_UPDATE_TOKEN`, it is kept as a Worker secret and never sent to the browser; only a signed-in Access session can use it, never an API token. Anyone who gets it can run your repository's workflows, which deploy whatever the workflow pulls. Scope it to that one repository with Actions access only, give it an expiry, and delete it on GitHub if you suspect a leak.
- **Abuse by people you let in.** NoteFlare has no per-user quotas. Anyone your Access policy (and `ALLOWED_EMAILS`) admits can store notes until the D1 free tier runs out, so keep the policy narrow.

### What the server can see

Everything, except your Cloudflare Access credentials.

| Visible to the server (and Cloudflare) |
| --- |
| Your Cloudflare Access email |
| Note titles, bodies, labels and colors |
| Attached images and their file types |
| Created/updated timestamps, version numbers, pinned/archived/trashed flags, sort position |
| Only on devices where you turned on reminder notifications for a closed app: that browser's push subscription (an address at its push service and two public keys) and, for each upcoming reminder, the due time and the note id |
| API token names, scopes, prefixes and last-used times (token values are stored only as SHA-256 hashes) |
| Request IPs and times, as for any Cloudflare Worker |

The Worker's outbound requests are these. **Workers AI:** unless you remove the `ai` binding from `wrangler.jsonc`, the title and first 4,000 characters of each note, and each search query, are sent to Cloudflare Workers AI (`@cf/baai/bge-m3`) to make the vectors behind search by meaning; the vectors are stored in D1 (`note_embeddings`). **Link previews:** saving a social post fetches that public link. **Updates:** every few hours it asks the GitHub API for the latest NoteFlare release, so the app can show an update notice. The request contains no user data. Set `UPDATE_CHECK_REPO` to `"off"` to disable it.

**Web Push:** only if a device turned on reminder notifications for a closed app, when one of its reminders is due the Worker sends a Web Push request to that browser's push service (`fcm.googleapis.com`, `*.push.apple.com`, `updates.push.services.mozilla.com` or `*.notify.windows.com`; the Worker refuses any other address). The push service learns that your deployment notified that browser at that moment, and nothing else: the message holds only the note id, encrypted so that only the device can read it, and the sender is identified by a key made for your deployment, not by your email. With the switch off everywhere, this request is never made.

### What a token can do

| | Read token | Write token | Web session |
| --- | --- | --- | --- |
| Read notes and images | ✓ | ✓ | ✓ |
| Create, update, trash or delete notes and images | | ✓ | ✓ |
| Create or revoke tokens | | | ✓ |
| Turn reminder notifications for a closed app on or off | | | ✓ |

Tokens are accepted only on `/api/v1`, never as cookies, so they can't be used for CSRF. The web app's `/api` routes accept only a Cloudflare Access session.

## Hardening checklist for your deployment

- [ ] Cloudflare Access protects the whole Worker, with a policy that names your email(s), not "everyone".
- [ ] `ALLOWED_EMAILS` lists the same email(s) as a second lock.
- [ ] `DEV_USER_EMAIL` is not set in production (it's ignored there, but there's no reason to set it).
- [ ] If `/api/v1` uses a Bypass policy, add a Cloudflare rate-limiting rule for `/api/v1/*` (one rule is available on the free plan).
- [ ] Tokens have an expiry and the narrowest scope that works; revoke the ones you no longer use.
- [ ] Your devices use disk encryption and a screen lock: the browser keeps a plain-text copy of your notes for offline use.
- [ ] You pull releases regularly; **About and updates** in the app tells you when one is out.

## Encryption that remains

Your notes are not encrypted by NoteFlare. What is still encrypted or hashed:

- Traffic between your browser, the CLI or an API client and Cloudflare uses HTTPS.
- API tokens are random 256-bit values stored only as SHA-256 hashes.
- Reminder pushes: Web Push with a VAPID key pair (ECDSA P-256) made on first use and kept in D1; the payload (a note id) is encrypted for the device with ECDH P-256, HKDF-SHA256 and AES-128-GCM (RFC 8291) in [`worker/push.ts`](worker/push.ts).
