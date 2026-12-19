<a id="top"></a>

<h1 align="center">Geocache Hunt</h1>
<p align="center">ITE183 Lab 5: hide items at stations on a map and race to find them in order.</p>

<p align="center">
  <a href="https://github.com/Jevoel16/ITE183_Lab5_Real-Time-Geolocation/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Jevoel16/ITE183_Lab5_Real-Time-Geolocation/ci.yml?branch=main&label=CI&style=flat" alt="CI"></a>
  <img src="https://img.shields.io/badge/version-1.0.0-blue?style=flat" alt="Version 1.0.0">
  <img src="https://img.shields.io/badge/platform-Windows-lightgrey?style=flat" alt="Platform: Windows">
  <img src="https://img.shields.io/badge/Bonezegei-http.dll-orange?style=flat" alt="Bonezegei">
</p>

<p align="center">
  <img src="docs/images/hero.webp" width="100%" alt="Host view during a hunt: three stations and three players on the map, with the leaderboard and join code in the side panel">
</p>

<p align="center">
  <a href="#about">About</a> · <a href="#screenshots">Screenshots</a> · <a href="#features">Features</a> · <a href="#tech-stack">Tech Stack</a> · <a href="#architecture">Architecture</a> · <a href="#getting-started">Getting Started</a> · <a href="#usage">Usage</a>
</p>

---

## About

Geocache Hunt is my ITE183 Lab 5 exercise on real-time geolocation, built as a game. A host places stations on the map, each with a hint for a hidden item and a code written on that item. Players join with the event code once the host lets them in, then go station by station. An item only counts when the player types its code while standing inside the station's circle, which the server checks against their live location. The backend is Bonezegei like Labs 3 and 4, and one command puts it online through a Cloudflare tunnel so phones can join.

## Screenshots

<details>
<summary><b>Screenshots</b></summary>

<table>
  <tr>
    <td width="50%" align="center"><b>Sign in</b><br><a href="docs/images/sign-in.webp"><img src="docs/images/sign-in.webp" width="100%" alt="Sign-in page with Google and GitHub buttons"></a></td>
    <td width="50%" align="center"><b>New event</b><br><a href="docs/images/new-event.webp"><img src="docs/images/new-event.webp" width="100%" alt="Host placing three stations on the map, each with a hint, item code and search circle"></a></td>
  </tr>
  <tr>
    <td width="50%" align="center"><b>Host lobby</b><br><a href="docs/images/host-lobby.webp"><img src="docs/images/host-lobby.webp" width="100%" alt="Lobby with the join code, one player asking to join and three players let in"></a></td>
    <td width="50%" align="center"><b>Player at a station</b><br><a href="docs/images/player-station.webp"><img src="docs/images/player-station.webp" width="100%" alt="Player view with the station hint, a code field, the search circle on the map and the leaderboard"></a></td>
  </tr>
  <tr>
    <td width="50%" align="center"><b>Phone (light and dark)</b><br><a href="docs/images/phone.webp"><img src="docs/images/phone.webp" width="100%" alt="The player station screen on a phone in light and dark mode"></a></td>
    <td width="50%" align="center"><b>Dark mode</b><br><a href="docs/images/dark-mode.webp"><img src="docs/images/dark-mode.webp" width="100%" alt="Host view during a hunt in dark mode"></a></td>
  </tr>
</table>
</details>

## Features

- Sign in with Google or GitHub
- Host an event with 2 to 10 stations, placed by tapping the map or where you're standing
- Players ask to join with a 5-letter code, and the host lets them in or declines
- Players see one station at a time: its hint and a circle that hides the exact spot
- An item counts only with the right code, typed inside the station's circle
- Live leaderboard by stations found, then finish time
- The host sees every player's pin move live; players see the host
- Works on phones through `npm run online`

## Tech Stack

| Layer | Tools |
|---|---|
| Server | Bonezegei (BSL) with the `http` package (`http.dll`) |
| Client | Plain JavaScript, Leaflet 1.9.4, OpenStreetMap tiles |
| Online mode | cloudflared quick tunnel, Node.js 26.13.1 header-fix proxy |
| Tests | `node:test` for the browser logic, a Bonezegei script for the game server |

## Architecture

```mermaid
flowchart LR
  Phone[Browser + Geolocation API] -- HTTPS / WSS --> CF[Cloudflare quick tunnel]
  CF --> Proxy[tunnel-proxy.js :3501]
  Proxy --> App[app.bzg :3500]
  App --> Auth[Google / GitHub OAuth]
  App --> Game[game.bzg: events in memory]
  App -- game:state, person:moved --> Phone
```

`npm run local` skips the tunnel and proxy: the browser talks to `app.bzg` on `http://localhost:3500` directly. Events live in the server's memory, so a restart clears them. The event, player, sharing and socket state machines are in [docs/state-machines.md](docs/state-machines.md).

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
3. **Host:** sign in, press Host an event, name it and add stations. Write the same code on each hidden item, then press Create event and give players the join code.
4. **Players:** sign in, type the join code and wait to be let in. Press Share my location and allow it when the browser asks.
5. The host presses Start the hunt. Each player follows the hint to the circle, finds the item and types its code. The first to clear the final station wins.
6. The host ends and closes the event. Ctrl+C stops the server, proxy and tunnel.

The tunnel address changes every run, so step 2 repeats each time. Browsers only allow geolocation on HTTPS or localhost, which is why phones need online mode.

<details>
<summary><b>Project structure</b></summary>

```
app.bzg              routes, sign-in and the live socket
server/              auth.bzg, live.bzg, game.bzg, util.bzg
public/              index.html, style.css, app.js, game.js, live-core.js, game-core.js
scripts/             local.ps1, online.ps1, run.sh, tunnel-proxy.js
test/                node:test unit tests and the Bonezegei game test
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
| `npm run test:server` | Game server tests in Bonezegei (Windows only, not run in CI) |
</details>

<p align="right"><a href="#top">Back to top</a></p>
