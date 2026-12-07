# Pi Studio landing page

The public landing page for Pi Studio. It is a plain static site — no framework, no build
step, no dependencies — served by GitHub Pages directly from this folder.

- `index.html` — the page
- `site.css` — all styles (dark theme, responsive down to 390 px)
- `icon.png` — app icon used as the favicon and in the header/footer
- `screenshots/app.png` — the real app screenshot (optional; see below)

## How it is published

`.github/workflows/pages.yml` uploads this folder as the Pages artifact and deploys it on
every push to `main`. The published URL is:

**https://itsaxon.github.io/pi-studio/**

One-time setup in the repository: **Settings → Pages → Build and deployment → Source:
GitHub Actions**. Without that setting the workflow has no Pages site to deploy to.

## Preview locally

From the repository root:

```sh
node scripts/serve-site.mjs
# → http://127.0.0.1:8080/
```

Pass `--port 3000` to use a different port. Any static file server works too; opening
`index.html` directly as a `file://` URL also renders, but absolute-path behaviour is closer
to production over HTTP.

## Screenshot slot

Drop a PNG at `site/screenshots/app.png` (1600×1000 or larger, 16:10-ish). It is displayed
inside the app frame in the hero. If the file is missing the CSS-only UI preview is shown
instead, with a small “Screenshot coming soon” badge, so the page never looks broken.

The repository root `.gitignore` ignores PNGs in this folder to keep local captures out of
git. `site/.gitignore` re-includes `screenshots/*.png` so a curated screenshot *can* be
committed for deployment. Remove that negation if screenshots should never be committed.

## Notes

- Both download buttons point at `https://github.com/itsaxon/pi-studio/releases/latest`.
  GitHub forwards that URL to the newest release; the Release workflow uploads
  `Pi-Studio-Setup-*.exe`, `Pi-Studio-Portable-*.exe` and `latest*.yml` there.
- The only JavaScript in the page is a one-line `onerror` on the screenshot that reveals
  the placeholder. Everything else is HTML and CSS.
- Keep the accent colour in `site.css` (`--accent`) in sync with the app if the UI accent
  ever changes.