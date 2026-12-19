# Security Policy

## Supported versions

Only the latest release on `main` gets security fixes.

| Version | Supported |
|---|---|
| Latest release | Yes |
| Older releases | No |

## Reporting a vulnerability

Please report it privately by email, not in a public issue: send it to [sprucetrap16@gmail.com](mailto:sprucetrap16@gmail.com) with the subject "Security: Geocache Hunt". Only I read that inbox.

Include:

- the page, endpoint or file affected
- the steps to reproduce it
- what an attacker could do with it

## What happens next

1. You get a reply within 7 days confirming the report.
2. I check the issue and tell you whether it's accepted, with an expected fix date.
3. Once it's fixed and released, the advisory is published. You're credited by name or handle unless you ask not to be.

## Scope

In scope: the code in this repository.

Out of scope:

- The temporary `trycloudflare.com` address that `npm run online` prints; it changes on every run and isn't a hosted service
- Faking a phone's location with browser dev tools; the server checks distance and codes, but it can't prove a GPS reading is real
- Reports from automated scanners with no working proof
- Social engineering, physical attacks and denial of service

## Good-faith research

If you follow this policy, stay in scope, avoid accessing or changing other people's data and give me time to fix the problem before telling anyone, I won't take any action against you and will treat your research as authorized.

## How the project is secured

- Sign-in only through Google or GitHub OAuth, with the OAuth state checked on the way back
- The session cookie is `HttpOnly` and `SameSite=Lax`, and `Secure` whenever the app runs over https
- The live socket and logout only accept requests whose `Origin` is the app's own address
- OAuth keys live only in `config.bzg`, which is gitignored
- The server decides every game move: item codes never reach players, and a station is cleared only when the code matches and the player's last location is inside its circle
- Location updates and wrong guesses are rate-limited
