# Prática

A local-first video player for drilling dance moves from your own clips and saved Instagram collections.

**Try it now (no server, nothing uploaded):** https://pratica.farzadhayat.dev

![Prática library](docs/library.png)

![Prática player with section loop](docs/player.png)

## What it does

- **Loop and slow down**: mark any move with `[` and `]`, save named sections with notes, add a pause between repeats, or step up speed by +5% each repeat.
- **Mirror and compare**: flip clips horizontally, zoom and pan onto footwork, and place your own front camera beside or floating over the video.
- **Hide controls on mobile**: tap the expand button (or press `H`) for a full-display view with only a thin loop progress bar.
- **Offline and private**: videos stay on your device (browser Cache Storage + IndexedDB in standalone mode, or your own machine with the optional local server).

## Option 1: Zero-backend web app (recommended)

Open https://pratica.farzadhayat.dev in any browser and pick videos, pick a folder, or drop video files onto the page. Everything stays in your browser with nothing uploaded.

### Pulling your own Instagram collections (companion extension)

Because Instagram blocks direct browser requests from other sites, Prática includes a small Manifest V3 browser extension in [`extension/`](extension/) that uses your own signed-in Instagram session locally:

1. On [Prática](https://pratica.farzadhayat.dev/), click **Get Instagram extension**, then **Download extension (ZIP)**. Unzip the download.
2. On the Extensions page in desktop Chrome, Chromium, Brave, or Edge, turn on **Developer mode**, click **Load unpacked**, and select the unzipped `pratica-extension` folder.
3. Open any saved collection or reel on `instagram.com` while signed in.
4. Click the Prática extension icon and press **Send to Prática** (already points to `https://pratica.farzadhayat.dev/`, or change it to your own deployment).

You can also deploy your own static copy anywhere (GitHub Pages, Cloudflare Pages, Netlify):

```sh
pnpm install
pnpm build:static
```

Deploy the contents of `dist-static/`.

Set `VITE_BASE=/your-subpath/` if hosting under a subpath.

## Option 2: Local server (PC + phone remote + smooth practice copies)

Run Prática on your own computer to sync folders or Instagram collections automatically, transcode smooth scrubbing copies with `ffmpeg`, and control the big screen from your phone.

Requires Node 26, `pnpm`, `ffmpeg`, and optionally `gallery-dl` for Instagram syncs.

```sh
pnpm install
pnpm build
pnpm start
```

Open `http://localhost:4747`. For development with live reload: `pnpm dev` (`http://localhost:5747`).

### Reaching it from a phone or tablet

The server listens on `127.0.0.1` only. To open it on your phone (with camera and offline saving enabled over HTTPS), share it over Tailscale:

```sh
tailscale serve --bg --https=4747 http://127.0.0.1:4747
```

Open the HTTPS address on your phone and add it to your Home Screen. Use **Keep on device** on a clip or **Keep all on device** on a collection to practise offline; edits made offline sync back automatically when your computer is reachable again.

### Server settings

All environment variables are optional:

| Name | Default | What it does |
| --- | --- | --- |
| `PRATICA_PORT` | `4747` | Port |
| `PRATICA_HOST` | `127.0.0.1` | Address to listen on |
| `PRATICA_DATA` | `~/.local/share/pratica` | Library database, downloads, and practice copies |
| `PRATICA_ALLOWED_HOSTS` | none | Extra host names allowed to reach the server |
| `PRATICA_IDLE_MINUTES` | `20` | When socket-activated, stop after this many idle minutes (`0` keeps it running) |
| `PRATICA_SHARE_URL` | none | HTTPS address shown for phones |

## Player shortcuts

Press `?` in the player for the full list. The main keys:

- `Space`: play or pause
- `[` / `]`: set loop start or end
- `L`: toggle loop, `S`: save loop as a section, `\` : whole clip
- `,` / `.`: step one frame back or forward
- `Up` / `Down`: faster or slower (`1` for 100%, `5` for 50%, `7` for 75%)
- `M`: mirror, `C`: cycle camera, `H`: hide or show controls, `F`: full screen

Bluetooth foot pedals and media remotes that send keyboard events work directly.

## Uninstall

- **Web app**: clear site data for the Prática origin in your browser settings.
- **Browser extension**: remove it from `chrome://extensions`.
- **Local server**: stop the server and remove the cloned repository and data folder:

```sh
rm -rf ~/.local/share/pratica
```

Original video folders you added as sources are never modified or deleted.

## Development checks

```sh
pnpm lint
pnpm test
pnpm build:static
pnpm build
node tests/standalone-check.mjs
node tests/offline-check.mjs
```

## License

[MIT](LICENSE)
