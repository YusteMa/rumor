# Rumor web engine

Rumor's panel and audio engine (compiled to WebAssembly), for the demo on
[marioyuste.com](https://marioyuste.com/proyectos/rumor/).

`src/lib.rs` has no DSP of its own: it includes the app's own
`src-tauri/src/audio/{noise,smoothing,bell,analysis}.rs` and exposes a few C
functions for an AudioWorklet. Improve the sound in the app, rebuild, and the
demo gets it too.

## Build

One-time setup on any machine with Rust:

```sh
rustup target add wasm32-unknown-unknown
```

Then, from the repo root:

```sh
npm run build:web
```

It compiles the engine to WebAssembly and builds the panel alone, in Vite
mode `web`, into `web/dist/`. In that mode `src/api.ts` plays through
`src/web-engine.ts`; the Tauri app never includes it. On the web page the
panel is always dark, and the Windows-only parts (footer, Statistics, mini
clock) are hidden.

Copy `web/dist/` to the website as `public/rumor/panel/` and update the
version noted in `src/components/DemoRuido.astro`.

## The Rumor website

`web/site/` is the website at rumor.marioyuste.com (SPEC §10.2). `npm run build:site`
builds the panel demo above, then the site into `web/site-dist/`, with the panel
copied into `panel/`. The site embeds that real panel in an `<iframe>` at `/panel/`;
it plays through `src/web-engine.ts` (output via `<audio>`, the AudioWorklet in its
own file, `src/rumor-worklet.js`) and tells the page what it plays with
`postMessage`, so the homepage light beams follow it (`web/site/hero.ts`). The Windows
button links to the installer of the version in the `updater` branch's
`latest.json`. `npm run dev:site` serves it live on port 5177.

Each page is written once, in Spanish, and built in both languages by
`web/site-pages.ts` from the texts in `web/site/i18n.ts`:

| Source | Spanish | English |
|---|---|---|
| `index.html` | `/` | `/en/` |
| `descargar/index.html` | `/descargar/` | `/en/download/` |
| `404.html` | `/404.html` | `/en/404.html` |

It also writes what search engines and social networks read, and `sitemap.xml`.
Pieces shared by several pages are in `web/site/parts/`. The share image is a
screenshot of the real light: `node scripts/gen-og-image.mjs` regenerates it.

`web/site/public/_headers` holds the security headers. To try the built site
with them, as Cloudflare serves it:

```sh
npm run build:site
npx vite preview --config vite.site.config.ts --port 5176
```

### Publishing

It publishes itself: `.github/workflows/deploy-site.yml` builds `main` and
uploads it to Cloudflare Pages (project `rumor-site`) when something the site
is built from lands on `main`, after a release (the download button reads the
version from the `updater` branch) and, by hand, from the Actions tab (Deploy
site → Run workflow). It then waits until rumor.marioyuste.com serves the new
build, so a red run means the site did not update.

One-time setup, on GitHub and Cloudflare:

1. Cloudflare → My Profile → API Tokens → Create Token → Create Custom Token,
   with the permission *Account → Cloudflare Pages → Edit* and nothing else.
2. GitHub → Settings → Environments → New environment `site`, with *Deployment
   branches and tags* set to `main` only (so no other branch can read the token).
3. In that environment, two secrets: `CLOUDFLARE_API_TOKEN` (the token) and
   `CLOUDFLARE_ACCOUNT_ID` (Cloudflare → any domain → right column, or the
   output of `npx wrangler whoami`).

To publish from your own machine (for example, to try a change before it is
on `main`), the old way still works, and needs `wrangler login` once:

```sh
npm run build:site
npx wrangler pages deploy web/site-dist --project-name rumor-site --branch main
```

## API

| Function | What it does |
|---|---|
| `rumor_init(sample_rate, seed)` | Builds and calibrates the engine (~10 ms) |
| `rumor_set_playing(0/1)` | Starts or stops, with the app's fades |
| `rumor_set_color(0/1/2)` | Pink, brown, white (150 ms crossfade) |
| `rumor_set_volume(0..1)` | Slider position; the engine applies its curve |
| `rumor_render(frames)` | Renders up to `rumor_max_frames()`; returns a planar buffer (L, then R at `+max_frames`) |
| `rumor_bands()` | 64 spectrum bands in dB when a frame is due (~30 fps), else null |
