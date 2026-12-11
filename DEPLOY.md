# Deploy and domains

## Topology

| host | project |
| --- | --- |
| chiavabile.com | chiavabile-app (apex) |
| www.chiavabile.com | chiavabile-app, 308 to apex |
| app.chiavabile.com | chiavabile-app, project domain |
| old.chiavabile.com | chiavabile-party, project domain |
| v1.chiavabile.com | chiavabile (v1), project domain |

The apex and `www` are still project domains on the **v1** project, with
deployment aliases on **chiavabile-app** taking precedence. That is why every
app deploy needs the aliases reassigned. A v1 deploy can otherwise steal them.

## Finish the domain move

There is no MCP tool for this, so use the Vercel dashboard:

1. Project `chiavabile` → Settings → Domains: remove `chiavabile.com` and
   `www.chiavabile.com`.
2. Project `chiavabile-app` → Settings → Domains: add `chiavabile.com`, then
   add `www.chiavabile.com` as a 308 redirect to `chiavabile.com`.
3. Verify apex 200, www 308, app 200, old 200, v1 200.

Project domains on `chiavabile-app` then assign new production deployments
automatically.

## Deploy

1. `npm test`
2. `npm run test:e2e`
3. `npm run build`
4. commit and `git push origin main`
5. wait about 40 seconds, list deployments, find the READY deployment for the
   new SHA
6. `vercel__assign_alias` for `chiavabile.com` and `www.chiavabile.com`
   (redirect `chiavabile.com`)
7. smoke test apex, www 308, app, old, v1 and one asset

## Rollback

Assign both aliases to the last READY deployment. The app stays available on
`app.chiavabile.com` throughout.

## Seed profiles

`node scripts/seed-profiles.mjs` republishes the 22 demo profiles. Keys are in
`seed/keys.json`. Delete a slug from `PEOPLE` to stop updating it.
