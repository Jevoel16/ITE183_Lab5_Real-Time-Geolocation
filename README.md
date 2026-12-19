<a id="top"></a>

<h1 align="center">Live Map</h1>
<p align="center">ITE183 Lab 5: share where you are and watch everyone signed in move on one map.</p>

<p align="center">
  <a href="https://github.com/Jevoel16/ITE183_Lab5_Real-Time-Geolocation/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Jevoel16/ITE183_Lab5_Real-Time-Geolocation/ci.yml?branch=main&label=CI&style=flat" alt="CI"></a>
  <img src="https://img.shields.io/badge/version-1.0.0-blue?style=flat" alt="Version 1.0.0">
  <img src="https://img.shields.io/badge/platform-Windows-lightgrey?style=flat" alt="Platform: Windows">
  <img src="https://img.shields.io/badge/Bonezegei-http.dll-orange?style=flat" alt="Bonezegei">
</p>

<p align="center">
  <a href="#about">About</a> · <a href="#features">Features</a> · <a href="#tech-stack">Tech Stack</a> · <a href="#architecture">Architecture</a> · <a href="#getting-started">Getting Started</a> · <a href="#usage">Usage</a>
</p>

---

## About

Live Map is my ITE183 Lab 5 exercise on real-time geolocation. You sign in with Google or GitHub, press Share, and your browser's location goes to a Bonezegei server over a WebSocket. The server relays it to everyone else who is signed in, and their maps move your pin within a second. The backend is Bonezegei like Labs 3 and 4, and one command puts it online through a Cloudflare tunnel so phones can join.

## Features

- Sign in with Google or GitHub
- Share or stop sharing your location with one button
- Everyone's pin moves live on an OpenStreetMap map
- People list sorted by distance from you, with coordinates, GPS accuracy and last update
- Click a person to fly the map to them
- Reconnects on its own after a dropped connection
- Works on phones through `npm run online`

## Tech Stack

| Layer | Tools |
|---|---|
| Server | Bonezegei (BSL) with the `http` package (`http.dll`) |
| Client | Plain JavaScript, Leaflet 1.9.4, OpenStreetMap tiles |
| Online mode | cloudflared quick tunnel, Node.js 26 header-fix proxy |
| Tests | `node:test` |

## Architecture

```mermaid
flowchart LR
  Phone[Browser + Geolocation API] -- HTTPS / WSS --> CF[Cloudflare quick tunnel]
  CF --> Proxy[tunnel-proxy.js :3501]
  Proxy --> App[app.bzg :3500]
  App --> Auth[Google / GitHub OAuth]
  App -- person:moved --> Phone
```

`npm run local` skips the tunnel and proxy: the browser talks to `app.bzg` on `http://localhost:3500` directly. The state machines for sharing and the socket are in [docs/state-machines.md](docs/state-machines.md).

## Getting Started

Prerequisites: Windows with Bonezegei (`bonezegei` and `bzg` on PATH), Node.js 26, and cloudflared for online mode.

```powershell
git clone https://github.com/Jevoel16/ITE183_Lab5_Real-Time-Geolocation.git
cd ITE183_Lab5_Real-Time-Geolocation
npm run local     # http://localhost:3500
npm run online    # public https://<random>.trycloudflare.com address
```

The first run creates `config.bzg` from `config.example.bzg` and runs `bzg install`. Put your OAuth client IDs and secrets in `config.bzg` (gitignored); a provider left as `YOUR_...` is hidden on the sign-in screen. On Linux or macOS use `npm run local:linux` and `npm run online:linux`.

## Usage

1. Run `npm run online`. It prints the address and the two callback URLs, and copies the Google one.
2. Paste the Google URL under Authorized redirect URIs in the [Google Cloud console](https://console.cloud.google.com/apis/credentials), and the GitHub one as the Authorization callback URL in [GitHub's OAuth apps](https://github.com/settings/developers). Press G, H or U in the terminal to copy a URL again.
3. Open the address on two devices, sign in on both and press Share my location. Allow location access when the browser asks.
4. Walk around: the other device's map moves your pin. Ctrl+C stops the server, proxy and tunnel.

The tunnel address changes every run, so step 2 repeats each time. Browsers only allow geolocation on HTTPS or localhost, which is why phones need online mode.

<details>
<summary><b>Project structure</b></summary>

```
app.bzg              routes, sign-in and the live socket
server/              auth.bzg, live.bzg, util.bzg
public/              index.html, style.css, app.js, live-core.js
scripts/             local.ps1, online.ps1, run.sh, tunnel-proxy.js
test/                node:test unit tests
docs/                state machines
```
</details>

<details>
<summary><b>Scripts</b></summary>

| Script | What it does |
|---|---|
| `npm run local` | Points `config.bzg` at localhost:3500 and starts the server |
| `npm run online` | Starts the proxy and a Cloudflare tunnel, points `config.bzg` at it and starts the server |
| `npm start` | `bonezegei app.bzg` with `config.bzg` as it is |
| `npm test` | Syntax checks and unit tests |
</details>

<p align="right"><a href="#top">Back to top</a></p>
