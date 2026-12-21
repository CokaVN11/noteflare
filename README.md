> [!WARNING]
> **Your notes are stored as plain text.** The server, and Cloudflare as the platform it runs on, can read every note, label and image. This fork has no end-to-end encryption, so the server can search notes and work with their content. To find notes by meaning, the text of each note is also sent to Cloudflare Workers AI (you can turn that off). Do not store anything here that Cloudflare or whoever can open your Cloudflare account must not see.
>
> **Upgrading from the encrypted version deletes your notes.** Encrypted notes cannot be converted without your key, so migration `0007_plaintext_notes.sql` drops the old `notes` and `vaults` tables. Export what you need as Markdown first, and empty the R2 attachments bucket afterwards (its old objects are unreadable).

<div align="center">

<img src="public/favicon.svg" width="80" height="80" alt="NoteFlare logo" />

# NoteFlare

**Keep your notes on Cloudflare.**

A simple, serverless notes app — completely free to run, readable by your own server, and yours to customize.

[English](README.md) · [Tiếng Việt](README.vi.md)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/homielab/noteflare)

![License: MIT](https://img.shields.io/badge/license-MIT-f6821f)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1-f38020?logo=cloudflare&logoColor=white)
![React](https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white)
![shadcn/ui](https://img.shields.io/badge/shadcn%2Fui-000?logo=shadcnui&logoColor=white)
![Cost](https://img.shields.io/badge/cost-%240%2Fmonth-1c1b1a)
[![Ko-fi](https://img.shields.io/badge/Ko--fi-support-f6821f?logo=kofi&logoColor=white)](https://ko-fi.com/homielab)

<img src="docs/demo.gif" width="880" alt="NoteFlare: a label filter, a search, a checklist tick, a note opening, list view, the account menu, two Markdown files dropped in to import, and the dark theme" />

</div>

## ✨ Features

- 📖 **Plain-text notes**: notes are stored as readable text in D1, so the server can search them and other tools can use them. There is no end-to-end encryption; see [SECURITY.md](SECURITY.md).
- 🔎 **Find notes by meaning**: one search box. It matches the words you type instantly and offline, and when you are online it also finds notes that mean the same thing in other words, in English, Vietnamese and other languages ("caffeine và giấc ngủ" finds a note about coffee and sleep). Each note's title and body are turned into a vector by Cloudflare Workers AI (`@cf/baai/bge-m3`) after you save it and kept in D1; **that sends note text to Cloudflare Workers AI**. Remove the `ai` binding from `wrangler.jsonc` to turn it off and search matches text only. Notes you had before turning it on become searchable as you search, or all at once with `noteflare reindex`. Typed words ignore accents and case, match several words in any order, and are highlighted in the results.
- 🗂️ **Folders and a time-grouped list**, like iPhone Notes: labels become folders, and notes are listed under Pinned, Today, Yesterday, Previous 7 Days and so on.
- 💸 **Completely free to run**: one Worker, one D1 database, Cloudflare Access — all on the free plan.
- 🎨 **Yours to customize**: plain React, Tailwind and shadcn/ui, a small Hono API and plain SQL migrations.
- 📝 **Markdown notes**: headings, tables, quotes, syntax-highlighted code and `- [ ]` checklists you can tick right on the card.
- 📌 **Organize your way**: pin, labels, reminders with a due view and notifications while open (and, if you switch it on for a device, while the app is closed), archive, and a trash that empties itself after 30 days. Select several notes, or all of them, and label them or move them to the trash in one go; rename or delete a label everywhere, or make a copy of a note.
- 📥 **Drag-and-drop import**: drop a folder of Markdown (an Obsidian vault works), a Google Keep export (with its images), or an Evernote, Simplenote or Standard Notes export, and every note is imported.
- 📤 **Export**: download your notes and their images as Markdown.
- 🖼️ **Images and files** (optional): attach images, PDFs or any other file, stored in your own R2 bucket. Browse every image in one gallery, with a Files tab for the rest.
- 📱 **Install it, use it offline**: add NoteFlare to your home screen like an app. Read and write without a connection; changes sync when you're back.
- 🔀 **Smart multi-device sync**: edits from two devices to the same note are merged line by line, like `git merge`. Only a true clash (same line, different text) becomes a separate copy.
- ⚡ **Instant updates**: an edit on one device shows up on your other open devices right away, without reloading.
- ✍️ **A Markdown editor that helps**: lists and checklists continue when you press Enter, Tab indents, one tap turns lines into a checklist or a code block, and pasted code lands in a code block with its indentation.
- 🌗 **Light and dark, grid or list, mobile-ready**, keyboard shortcuts (press `?` to see them) and reduced-motion support.
- 🔄 **Update notices and release notes in the app**, checked by your own Worker, with no tracking.
- 🌐 **Nine languages out of the box** — English, Español, Français, Deutsch, Português (Brasil), Tiếng Việt, 简体中文, 日本語, العربية (right to left) — it follows your browser's language the first time, and adding another is one file.
- 🔖 **Save posts from your phone**: share an Instagram, Facebook, TikTok or Threads post to NoteFlare from the iPhone share sheet and it lands in a **Posts** folder ([setup](docs/SHORTCUT.md)).
- 🔌 **Build your own clients**: personal access tokens, a stable `/api/v1` with an OpenAPI spec, a TypeScript SDK, a CLI and an MCP server for AI tools.

> [!TIP]
> **Who is NoteFlare for?** People who want the simplicity of Google Keep on infrastructure they own, and who are fine with
> that infrastructure reading their notes. It's built for individuals and small groups (Cloudflare Access is free for up to 50 users).

## 🪧 Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/notes-light.png" alt="Notes grid, light theme" /></td>
    <td width="50%"><img src="docs/notes-dark.png" alt="Notes grid, dark theme" /></td>
  </tr>
  <tr>
    <td><img src="docs/editor.png" alt="Editing a note" /></td>
    <td><img src="docs/import.png" alt="Dropping a folder of Markdown files to import" /></td>
  </tr>
</table>

<p align="center">
  <img src="docs/mobile.png" width="280" alt="NoteFlare on a phone" />
  &nbsp;
  <img src="docs/offline-mobile.png" width="280" alt="Editing offline on a phone: the header shows one unsynced change" />
</p>

## 🚀 Get started

You need a free Cloudflare account and a free GitHub account. No coding, about 10 minutes.

1. **[Deploy in one click](https://noteflare.homielab.com/start/deploy/)**: click **Deploy to Cloudflare** above, type your email, and wait for the build.
2. **[Set up the login](https://noteflare.homielab.com/start/access/)**: open your new NoteFlare link and paste a one-time Cloudflare API token. NoteFlare adds a Cloudflare Access login so only your email can open it.
3. **Open your notes**: sign in with the code Cloudflare emails you. There is no passphrase to set; your notes open right away.

Prefer a terminal, or want an AI agent to do it? See [Deploy from the command line](https://noteflare.homielab.com/start/command-line/):

```bash
bun install
bunx wrangler login
bun run deploy   # build → deploy the Worker (creates D1) → apply migrations
```

Updating later takes one click: [Update to a new version](https://noteflare.homielab.com/start/update/). Your notes and settings stay untouched, but read the [changelog](CHANGELOG.md) for anything marked **Breaking** first, and see the warning at the top if you are upgrading from the encrypted version. Something went wrong? Check the [FAQ](https://noteflare.homielab.com/reference/faq/).

## 📖 Guides

The **[NoteFlare docs](https://noteflare.homielab.com)** were written for the original, end-to-end encrypted NoteFlare. In this fork there is no passphrase, lock screen, recovery code, passkey unlock, encrypted backup or shared link, so ignore those parts. These guides still apply:

| Guide | What it covers |
| --- | --- |
| [Import your notes](https://noteflare.homielab.com/guides/import/) | Markdown folders, Obsidian vaults, Google Keep, Evernote, Simplenote, Standard Notes |
| [Install on your phone, use offline](https://noteflare.homielab.com/guides/install-offline/) | Install the app, what works offline, Access tips for phones |
| [Sync between devices](https://noteflare.homielab.com/guides/sync/) | How edits from two devices are merged |
| [Customize](https://noteflare.homielab.com/guides/customize/) | Which file to edit for languages, timings and more |
| [Free-tier budget](https://noteflare.homielab.com/reference/free-tier/) | How NoteFlare stays within Cloudflare's free plan |
| [Hardening checklist](SECURITY.md#hardening-checklist-for-your-deployment) | Lock down your deployment |

## 📤 Export

**Account → Export…** downloads a Markdown `.zip`: one readable `.md` file per note, with frontmatter, plus any attached images. It imports back into NoteFlare or opens in any Markdown editor. It is not protected by a password, so keep it somewhere safe.

## 🖼️ Images and files

Notes can carry images and other files. This is off by default because it needs an R2 bucket, and R2 asks for a payment method even on its free 10 GB.

To turn it on, uncomment the `r2_buckets` line in `wrangler.jsonc` and deploy; the bucket is created for you. Then **Add image** appears in the editor, and you can also paste or drop an image into a note.

- Attachments are stored as plain objects in your R2 bucket, next to the Worker that serves them. They are only served to their owner.
- PNG, JPEG, GIF, WebP and AVIF show in the note; any other file is a download. Up to 10 MB each.
- Deleting a note forever also deletes the attachments only it used. Notes purged from the trash after 30 days leave their attachments in the bucket.
- Attachments need a connection the first time each device shows them.

## 🔌 Integrations and API

Connect scripts, editor plugins, browser extensions or your own apps. Create a token under **Account → Integrations** (read-only or read-and-write, with an expiry), then:

```ts
import { NoteFlareClient } from '@noteflare/client'

const nf = new NoteFlareClient({ url: 'https://notes.example.com', token: 'nf_…' })
await nf.create({ title: 'From my script', body: '- [ ] it works' })
```

```bash
echo "- [ ] Pack a jacket" | noteflare append "trip"     # the CLI in packages/cli
noteflare search "coffee and sleep"                       # find notes by meaning
noteflare export ./backup                                 # Markdown you can re-import
noteflare mcp                                             # an MCP server for Claude, Cursor and other AI tools
```

A token reads and writes your notes directly, so treat it like a password. The **[API guide](docs/API.md)** covers the endpoints, syncing, conflict handling and Cloudflare Access setup for `/api/v1`, with plain JSON examples — so clients can be written in any language. The OpenAPI spec is served at `/api/v1/openapi.json`.

**Save Instagram, Facebook, TikTok and Threads posts from your iPhone** with an iOS Shortcut: see the **[Shortcut guide](docs/SHORTCUT.md)**.

## 🔐 How your notes are protected

Not by encryption: the server stores them as plain text.

- Sign-in is Cloudflare Access. The Worker verifies the Access JWT itself (signature, issuer, audience) instead of trusting headers, and every query is scoped to the signed-in email.
- API tokens are stored only as SHA-256 hashes, and work only on `/api/v1`.
- Images are served with a fixed image type, `nosniff` and a locked-down CSP; other files are served as downloads.
- Search by meaning sends each note's title and body (first 4,000 characters) to Cloudflare Workers AI and stores the resulting vector in D1. Remove the `ai` binding from `wrangler.jsonc` to turn it off.
- The offline copy on your device is plain text. Signing out deletes it. There is no lock screen or idle lock.
- A strict CSP ships in `public/_headers`; TanStack Markdown escapes raw HTML and drops executable URLs by default.

[SECURITY.md](SECURITY.md) lists what the server and Cloudflare can see and what a token can do.

## 🧱 Tech stack

- **Runtime**: [Cloudflare Workers](https://workers.cloudflare.com/) with [Static Assets](https://developers.cloudflare.com/workers/static-assets/), Cron Triggers and Durable Objects for live sync
- **Database**: [Cloudflare D1](https://developers.cloudflare.com/d1/) (SQLite)
- **Search by meaning**: [Workers AI](https://developers.cloudflare.com/workers-ai/) (`@cf/baai/bge-m3`), with the vectors kept in D1
- **Auth**: [Cloudflare Access](https://www.cloudflare.com/zero-trust/products/access/), verified with [jose](https://github.com/panva/jose)
- **API**: [Hono](https://hono.dev/)
- **UI**: [React 19](https://react.dev/), [Tailwind CSS 4](https://tailwindcss.com/), [shadcn/ui](https://ui.shadcn.com/), [lucide](https://lucide.dev/), View Transitions API
- **Markdown**: [TanStack Markdown](https://github.com/TanStack/markdown), with [TanStack Highlight](https://github.com/TanStack/highlight) for code
- **Attachments** (optional): [Cloudflare R2](https://developers.cloudflare.com/r2/)
- **Offline**: a Service Worker for the app shell, IndexedDB via [idb](https://github.com/jakearchibald/idb) for the notes cache and the sync queue

## 🚗 Roadmap

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md), and open an issue to talk through bigger changes first.

- [x] Markdown with tickable checklists
- [x] Labels, pin, archive, trash with auto-purge
- [x] View Transitions
- [x] UI in English, Spanish, French, German, Brazilian Portuguese, Vietnamese, Chinese, Japanese and Arabic
- [x] Drag-and-drop Markdown import
- [x] Installable app that works offline
- [x] Automatic three-way merge across devices
- [x] Public API, access tokens, TypeScript SDK and CLI
- [x] Export from the web app
- [x] Image and file attachments on R2
- [x] Google Keep, Evernote, Simplenote and Standard Notes import
- [x] Code highlighting via TanStack Highlight
- [x] iPhone Notes style folders and time-grouped list
- [x] Save social posts from an iOS Shortcut
- [x] Search by meaning with Workers AI

## 🙋 FAQ

**Can Cloudflare read my notes?** Yes. Notes are stored as plain text in D1 and attachments as plain objects in R2, so Cloudflare, your Worker and anyone with access to your Cloudflare account can read them. That is what lets the server search them. For search by meaning, the text of each note is also sent to Cloudflare Workers AI to be embedded; without the `ai` binding in `wrangler.jsonc`, nothing is sent.

**Can I script it or build my own app?** Yes. See [Integrations and API](#-integrations-and-api): tokens, a TypeScript SDK, a CLI, and a documented JSON API for other languages.

**Is it really free?** On Cloudflare's free plan, yes. There's no paid service in the stack. See the [free-tier budget](https://noteflare.homielab.com/reference/free-tier/).

**Is there a mobile app?** NoteFlare installs from the browser as an app and works offline. There's no App Store build.

**What if I edit the same note on my phone and laptop?** Changes to different lines are merged automatically. If both devices changed the same line differently, you get both versions: the other device's in the note, yours in a "conflict copy" next to it.

**Why Cloudflare Access instead of a password login?** Access handles sign-in, MFA and sessions at Cloudflare's edge for free, so the app ships no auth code to get wrong.

**Can I bring my Obsidian vault?** Yes — drop the vault folder. Frontmatter tags become labels, sub-folders become labels, and `.obsidian/` is ignored. Wiki-links and embeds are kept as plain text.

More answers, including setup errors, in the [full FAQ](https://noteflare.homielab.com/reference/faq/).

## 📚 Documentation

| Doc | For |
| --- | --- |
| [NoteFlare docs](https://noteflare.homielab.com) | Deploying, using, updating and customizing the original NoteFlare |
| [API guide](docs/API.md) | Building scripts and apps on `/api/v1`, the SDK and the CLI |
| [iPhone Shortcut](docs/SHORTCUT.md) | Saving social posts to NoteFlare from the iOS share sheet |
| [Architecture](docs/ARCHITECTURE.md) | How the Worker, D1, search and offline sync fit together |
| [Security](SECURITY.md) | Threat model, what the server can see, reporting vulnerabilities |
| [Contributing](CONTRIBUTING.md) | Local setup, tests and pull request checklist |
| [Changelog](CHANGELOG.md) | What changed in each release |

## 💖 Credits

[Cloudflare](https://www.cloudflare.com/) · [TanStack Markdown](https://github.com/TanStack/markdown) · [shadcn/ui](https://ui.shadcn.com/) · [Hono](https://hono.dev/) · [Be Vietnam Pro](https://fonts.google.com/specimen/Be+Vietnam+Pro)

NoteFlare is an independent project and is not affiliated with Cloudflare or Google. Its orange palette is a nod to the platform it runs on; the logo is original and doesn't use Cloudflare's trademarks.

## 📄 License

[MIT](LICENSE)

## ⭐ Support

NoteFlare is free, with no ads and no tracking, and it stays that way. If it keeps your notes safe:

- **Star the repo** so others can find it.
- **[Buy me a coffee on Ko-fi](https://ko-fi.com/homielab)** to fund the time that goes into it.
- **Tell us you deployed it** in [Discussions](https://github.com/homielab/noteflare/discussions). There's no telemetry, so that's how we know it works.

[![Support NoteFlare on Ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/homielab)

[![Star History Chart](https://api.star-history.com/svg?repos=homielab/noteflare&type=Date)](https://star-history.com/#homielab/noteflare&Date)
