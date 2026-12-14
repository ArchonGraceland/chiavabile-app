# Deploy and domains

## Topology

| host | project |
| --- | --- |
| chiavabile.com | chiavabile-app (apex) |
| www.chiavabile.com | chiavabile-app, 308 to apex |
| app.chiavabile.com | chiavabile-app, project domain |
| old.chiavabile.com | chiavabile-party, project domain |
| v1.chiavabile.com | chiavabile (v1), project domain |

The apex and `www` are project domains on **chiavabile-app**, so each new
production deployment receives them automatically. No alias step is needed.

The old projects keep only their own hostnames. `v1` and `old` exist for
reference and have no routing influence on the apex.

## Domains

Both apex domains are verified on `chiavabile-app`, with `www` set to a 308
redirect to the apex. Keep the redirect: identity lives per origin, so serving
`www` directly would split a man's key from his apex profile.

If a domain ever lands on the wrong project, remove it there and add it to
`chiavabile-app` from that project's Settings → Domains, with the redirect for
`www`. There is no MCP removal tool, so use the dashboard.

## Deploy

1. `npm test`
2. `npm run test:e2e`
3. `npm run build`
4. commit and `git push origin main`
5. wait about 40 seconds, list deployments, find the READY deployment for the
   new SHA
6. smoke test apex, www 308, app, old, v1 and one asset

## Rollback

Promote the last READY deployment; the production domains move with it, since
they are project domains. The app stays available on `app.chiavabile.com`
throughout.

## Seed profiles

`node scripts/seed-profiles.mjs` republishes the 22 demo profiles. Keys are in
`seed/keys.json`. Delete a slug from `PEOPLE` to stop updating it.
