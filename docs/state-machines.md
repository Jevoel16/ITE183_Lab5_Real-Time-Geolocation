# State machines

The browser's two live machines are in `public/live-core.js`, tested in `test/live-core.test.js`. `public/app.js` changes them only through `shareTransition` and `linkTransition`, and renders each with an exhaustive `switch`. An event that isn't in the table returns the same state object, so nothing changes.

The game's two record lifecycles are owned by the server in `server/game.bzg` (`Game.EVENT_TABLE`, `Game.PLAYER_TABLE`, read through `Game.next`) and tested in `test/game.test.bzg` (`npm run test:server`, Windows only). The browser never changes them: it sends a request and renders the `game:state` it gets back.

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

## Event (server)

States: `lobby`, `running`, `finished`. `gone` means the event is removed and everyone in it goes back to the start screen.

| From | start | end | cancel | close | abandon |
|---|---|---|---|---|---|
| lobby | running | | gone | | gone |
| running | | finished | | | gone |
| finished | | | | gone | gone |

Only the host can send the first four. `start` also moves every `approved` player to `playing`. `abandon` comes from the server: once the host has had no open socket for 30 minutes, `Game.sweep` removes the event on the next incoming message (the server has no timers). The wait is long because a host's phone can drop its socket while it sits locked.

## Player in an event (server)

States: `requested`, `approved`, `declined`, `playing` (holds `found`, the number of stations cleared), `finished` (holds `elapsedMs`), `left` (keeps `found`).

| From | approve | decline | start | find | finish | leave | rejoin |
|---|---|---|---|---|---|---|---|
| requested | approved | declined | | | | gone | |
| approved | | | playing | | | gone | |
| playing | | | | playing | finished | left | |
| declined | | | | | | gone | |
| finished | | | | | | gone | |
| left | | | | | | | playing |

`approve` and `decline` come from the host. A player who leaves mid-hunt becomes `left`: off both boards, unseen on the map, and free to join other events. Joining this event again with its code sends `rejoin`, which puts them back at the station they reached without asking the host again (the clock keeps running while they're away). A player let in while the event is `running` goes straight to `playing`. `find` and `finish` happen only when the code matches the current station and the player's last fix (under 30 s old) is inside the station radius plus up to 25 m of GPS error. A wrong guess blocks the next one for 3 seconds. Wrong place and wrong code get the same message, so a bogus code can't be used to find the spot.

## Game request (browser)

Lives in `public/game-core.js`, tested in `test/game-core.test.js`. Each form (create, join, found) has its own copy in `public/game.js`.

States: `idle`, `sending`, `failed` (holds `message`).

| From | send | done | fail | edit |
|---|---|---|---|---|
| idle | sending | | | |
| sending | | idle | failed | |
| failed | sending | | | idle |

`done` and `fail` come from the server's `game:done` and `game:error`. A dropped socket fails every request in flight.
