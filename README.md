# Where's Megha? Party tracker

Birthday + Santa themed page showing the party's current location.
Asleep until **Dec 12, 2026 3:00pm PT**, asleep again from **11:00pm PT** (enforced server-side by the Worker).

- `docs/`: static frontend (GitHub Pages)
- `worker/`: Cloudflare Worker + KV (location storage, password check, sleep window)

## Deploy

### 1. Worker
```sh
cd worker
npx wrangler login
npx wrangler kv namespace create PARTY_KV     # paste the id into wrangler.toml
npx wrangler secret put PARTY_PASSWORD         # type the party password
npx wrangler deploy                            # note the *.workers.dev URL
```
Set `ALLOWED_ORIGIN` in `wrangler.toml` to your Pages origin (e.g. `https://<user>.github.io`), then redeploy.

### 2. Site
1. Put the Worker URL into `API_BASE` in `docs/app.js`.
2. Push this repo to GitHub, then Settings > Pages > deploy from branch, folder `/docs`.
3. Share the Pages URL with guests, and the password only with people who should post.

## Local testing
```sh
cd worker && npx wrangler dev --var DEV:1 --var PARTY_PASSWORD:test   # http://localhost:8787
cd docs && python3 -m http.server 8000                                  # set API_BASE to http://localhost:8787
```
Simulate time with `?now=` on the page URL (dev mode only), e.g.
`http://localhost:8000/?now=2026-12-12T16:00:00-08:00` (awake),
`?now=2026-12-12T12:00:00-08:00` (before), `?now=2026-12-12T23:30:00-08:00` (after).

## Notes
- Rotate the password anytime: `npx wrangler secret put PARTY_PASSWORD`.
- Only locations stamped inside the 3pm-11pm window are ever served, so test data can't leak.
- GPS is opt-in per update; denying it still lets the typed place go through.
