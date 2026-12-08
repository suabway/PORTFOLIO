# PORTFOLIO
A space where art lives and people connect.

Static photography portfolio built from the "Section 3" iPhone frames of the
Figma file. No build step: plain HTML, CSS and JavaScript.

## Preview locally

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Edit content

Everything editable lives in `js/galleries.js`:

- `contact`: email, Instagram handle and phone number used by every booking link.
- `pages`: the headline on each page and its galleries.

Each gallery is a folder in `photos/`. Full images are `01.jpg`, `02.jpg`, ...
and the square grid crops sit in `thumbs/` under the same names. To add a
gallery, create a new folder and add another `{ title, label, folder, count }`
entry.

## Hosting

Any static host works (GitHub Pages, Netlify, Vercel, Cloudflare Pages).
Publish the repository root; `index.html` is the entry point.

## Inspo library (`/inspo/`)

A separate, unlisted mobile app for saved Instagram posts and reels. It is not
linked from the portfolio and is marked `noindex`. Your saves never touch this
repo: they live in the browser's IndexedDB on your phone, with a backup export
under **More**.

- **Import:** Instagram data download (Messages, JSON) as a ZIP or the
  `message_N.json` files. It pulls every shared post/reel from the
  flatlineaccount chat, with captions and creator names.
- **Add one:** paste links, or on Android share a reel straight to the
  installed app.
- **Search:** type an idea (`trending`, `quotes`, `color grading`, `poses`,
  `lighting`, ...), a creator, a hashtag or any word. Tags are assigned
  automatically from captions and notes, and you can fix them by hand.
- **Offline:** a service worker caches the app. Bump `VERSION` in
  `inspo/sw.js` whenever a file in `inspo/` changes.
