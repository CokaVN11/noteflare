# Save social posts from your iPhone

Share an Instagram, Facebook, TikTok or Threads post to NoteFlare in two taps. An
iOS Shortcut sends the link to your NoteFlare, which reads the post's public
preview and saves a note in the **Posts** folder: the caption, the picture and a
link back to the original.

You need a NoteFlare you can reach from the phone, the Shortcuts app (it comes
with iOS), and about five minutes. The Shortcut calls
[`POST /api/v1/posts`](API.md#saving-social-posts).

## 1. Make a token

1. Open NoteFlare in the browser and go to **Account → Integrations**.
2. Create a token. Name it `iPhone shortcut`, choose **read and write** (saving a note is a write), and pick an expiry you are happy to renew.
3. Copy the token (it starts with `nf_`). NoteFlare shows it once.

The token can read and write all your notes, so treat it like a password. If you
lose the phone, revoke it in the same dialog.

## 2. Let API calls through Cloudflare Access

If your NoteFlare sits behind Cloudflare Access, the Shortcut cannot sign in with
a browser login. Allow `/api/v1` for API clients, as described in
[Set up Cloudflare Access for API clients](API.md#set-up-cloudflare-access-for-api-clients).
With option A (Bypass) nothing else changes. With option B (Service Auth) add two
more headers in step 3, `CF-Access-Client-Id` and `CF-Access-Client-Secret`.

Check it from any computer before you build the Shortcut:

```bash
curl -s -X POST https://notes.example.com/api/v1/posts \
  -H "Authorization: Bearer nf_…" -H "Content-Type: application/json" \
  -d '{"url":"https://www.instagram.com/p/…/"}'
```

A JSON note in the answer means it works. A login page means Access is still in
the way.

## 3. Build the Shortcut

Open **Shortcuts**, tap **+**, and add these actions in order. Names can differ a
little between iOS versions.

1. **Receive input from Share Sheet.** Tap the action and set the types to **URLs** and **Text**. If there is no input, choose **Stop and Respond** or **Continue**.
2. **Get URLs from Input.** Input: *Shortcut Input*. This pulls the link out of the shared text, because some apps share a caption with the link inside it.
3. **Get Item from List.** Choose **First Item** from *URLs*.
4. **Get Contents of URL.** Tap **Show More** and set:
   - URL: `https://notes.example.com/api/v1/posts` (your own address)
   - Method: **POST**
   - Headers: add `Authorization` with the value `Bearer nf_…` (the word `Bearer`, a space, then your token)
   - Request Body: **JSON**, then add two fields of type **Text**:
     - `url`: the *Item from List* variable from step 3
     - `text`: the *Shortcut Input* variable (the caption some apps share; it is used when the page has none)

   Choosing JSON makes Shortcuts send `Content-Type: application/json`, which the API requires.
5. **Get Dictionary Value.** Get the value for `title` in *Contents of URL*.
6. **Show Notification.** Title `Saved to NoteFlare`, body the *Dictionary Value* from step 5.

Then tap the shortcut's name at the top, choose **Rename** (for example `Save to NoteFlare`), open **Details** (the **i** button) and turn on **Show in Share Sheet**. Add it to the Home Screen from there if you like.

Optional: after step 4, **Get Dictionary Value** for `created`, and use **If** to show `Already saved` when it is `0`. When you share a post that is already in your notes, the API returns that note instead of making a copy.

## 4. Use it

In Instagram, Facebook, TikTok or Threads, tap **Share** on a post, scroll the
share sheet to **Save to NoteFlare**, and tap it. A notification shows the note's
title. Open NoteFlare: the **Posts** folder holds the note, labelled with the
platform.

If the app's share sheet has no Shortcuts row, tap **Copy link**, then run the
Shortcut from the Shortcuts app and replace step 1 with **Get Clipboard**.

## What to expect

- **Instagram, Threads and TikTok** usually give a caption, author and picture.
- **Facebook** often shows a login page to servers, so the note may hold only the link. Shortcuts sends the shared text along, and NoteFlare uses it as the caption when the page has none.
- A link that is not on one of these four platforms is refused (`400 unsupported_url`) and nothing is fetched.
- If the preview cannot be read at all, the link is still saved.
- The picture is the platform's own image address. Platforms can change or expire these addresses, so an old note may show a broken image while its link still works.

## When it fails

| You see | Cause |
|---|---|
| A login page, or `access_redirect` | `/api/v1` is not open to API clients yet (step 2) |
| `401 invalid_token` | The token is wrong, revoked or expired. Make a new one |
| `403 forbidden` | The token is read-only. Make a read and write token |
| `400 unsupported_url` | The link is not an Instagram, Facebook, TikTok or Threads post |
| `415 unsupported_media_type` | The body was not sent as JSON. Use **Request Body: JSON** in step 4 |
