# Prática

Practise dance moves from your saved videos. Prática ("practice session" in Portuguese) keeps a library of clips from your Instagram saved collections and from folders on this computer, and plays them in a player built for drilling: loop a part, slow it down, mirror it, and watch yourself next to it.

## Two ways to run it

### 1. Zero-backend web app (browser only + Instagram extension)

Build a static site you can deploy anywhere (Cloudflare Pages, GitHub Pages, Netlify):

```
pnpm install
pnpm build:static
```

Open it in any browser and pick videos, pick a folder, or drop files onto the page. Everything stays in your browser (IndexedDB and Cache Storage) with nothing uploaded.

To pull clips from your own Instagram saved collections or reels with no server:

1. Open `chrome://extensions` (Chrome, Chromium, Brave, or Edge), turn on Developer mode, and load the `extension/` folder.
2. Open any saved collection or reel on `instagram.com` while signed in.
3. Click the Prática extension icon, set your Prática address if needed, and press **Send to Prática**.

### 2. Local server (PC + phone remote + smooth practice copies)

```
pnpm install
pnpm build
pnpm start
```

Then open http://localhost:4747.

While working on the code, `pnpm dev` runs the server and a live-reloading page at http://localhost:5747.
The dev page also listens on this computer only. For a phone, use `tailscale serve --bg http://127.0.0.1:5747`.

## What you need

- Node 26, pnpm, ffmpeg.
- `gallery-dl` for Instagram collections. Folders work without it.

## Adding videos

Press Sources in the library.

- Instagram collection: open the collection on instagram.com, copy the address, paste it. Prática signs in with the cookies of the browser you pick, so stay logged in to Instagram there.
- Folder: paste the path. Files in it are never changed or deleted. Prática's own data folder cannot be a source.

Sync is manual. Instagram syncs are paced slowly and stop at the first sign of a login check or rate limit. After a rate limit or a refused request, Instagram syncs are paused for 15 minutes. Restarting Prática clears the pause.

A sync removes clips that left a collection or folder, but not when the result looks wrong:

- Instagram lists none of the clips from before, or far fewer. This usually means another account is open in the browser. If you really took that many out, delete them in Prática, or remove the source and add it again.
- Part of a folder could not be read, for example a drive that is not connected.

## In the player

Press the keyboard button, or `?`, for every shortcut. The main ones: Space plays, `[` and `]` mark a loop, `S` saves it as a section, up and down change speed, `M` mirrors, `C` turns on the camera.

A bluetooth foot pedal or remote works as a keyboard. A phone works as a remote too: open Remote in the library on the phone.

## Using it from a phone or tablet

The server only listens on this computer. To reach it from other devices, with the camera working, share it over Tailscale:

```
tailscale serve --bg --https=4747 http://127.0.0.1:4747
```

### Install and practise offline

Open the address on the phone and use the browser's Add to Home Screen or Install. In a clip's Sections panel, Keep on device saves the video on the phone, or use Keep all on device in the library toolbar to save a whole collection at once. Saved clips play with the computer off, and edits made with no connection wait on the phone and are sent when Prática can be reached again.

### Start on demand

`pratica.socket` (a systemd user unit, kept in the dotfiles) holds port 4747 and starts the server when something opens it, so opening the address on the phone is all it takes. The server stops itself after 20 minutes with no requests, unless a sync or practice copy is still running. The computer has to be on and awake.

## Settings

Environment variables, all optional:

| Name | Default | What it does |
| --- | --- | --- |
| `PRATICA_PORT` | `4747` | Port |
| `PRATICA_HOST` | `127.0.0.1` | Address to listen on |
| `PRATICA_DATA` | `~/.local/share/pratica` | Library, downloads and practice copies |
| `PRATICA_ALLOWED_HOSTS` | none | Extra host names allowed to reach the server |
| `PRATICA_IDLE_MINUTES` | 20 | When started on demand, stop after this many minutes with no requests. 0 keeps it running |
| `PRATICA_SHARE_URL` | none | The https address shown for phones |

## Checks

```
pnpm test
pnpm lint
node tests/player-check.mjs   # needs: pnpm exec vite --port 5799
node tests/e2e-check.mjs http://localhost:4747
node tests/offline-check.mjs     # after pnpm build; starts its own server
node tests/standalone-check.mjs  # after pnpm build; tests zero-backend static mode
```
