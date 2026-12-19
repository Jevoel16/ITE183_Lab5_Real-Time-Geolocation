# State machines

Both live in `public/live-core.js` and are tested in `test/live-core.test.js`. `public/app.js` changes them only through `shareTransition` and `linkTransition`, and renders each with an exhaustive `switch`. An event that isn't in the table returns the same state object, so nothing changes.

## Sharing my location

States: `off`, `locating`, `sharing` (holds `fix`), `blocked`, `failed` (holds `message`).

| From | start | fix | stop | deny | fail |
|---|---|---|---|---|---|
| off | locating | | | | |
| locating | | sharing | off | blocked | failed |
| sharing | | sharing | off | blocked | failed |
| blocked | locating | | | | |
| failed | locating | | | | |

`deny` comes from the browser's permission error, `fail` from "position unavailable", a timeout or a browser with no geolocation. Leaving `locating` or `sharing` stops the watch and sends `location:stop`, so the pin leaves everyone's map.

## Live socket

States: `connecting` (holds `attempt`), `open`, `retrying` (holds `attempt`), `offline`.

| From | opened | dropped | retry |
|---|---|---|---|
| connecting | open | retrying, or offline after 5 drops | |
| open | | retrying (attempt 1) | |
| retrying | | | connecting |
| offline | | | connecting (attempt 0) |

`opened` fires on the server's `live:hello`, not on the socket's open event, because the server closes sockets with no session right after the handshake. Retries wait 1, 2, 4, 8 and 16 seconds. On `offline` the page checks `/api/me` and sends the user back to sign-in if the session expired.
