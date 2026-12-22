# chiavabile working plan

Living document for continuing work on chiavabile.com. Read this first when a
new session starts, then check `git log` and the live site, because both move.

Last updated: 2026-12-12 (build `2186c0f`).

## How to use this

- Sections 1–4 are the map and the rules.
- Sections 5–9 are the tooling you will need to change anything safely.
- Section 10 is the honest gap list.
- Sections 11–12 are the commercial thinking, not committed scope.
- Section 13 is the order to build in. Section 15 is the first hour of a new
  session.

Keep this file current when a decision changes. Prefer appending a dated line
under Decision log over rewriting history.

## 1. Snapshot

| Item | Value |
| --- | --- |
| Product | chiavabile.com, men-seeking-men dating app |
| Status | Live, pre-density, seed profiles as test data |
| Stack | Static PWA, no backend, Nostr kind 30078 profiles, NIP-17 chat, Blossom media |
| Repo | `ArchonGraceland/chiavabile-app`, public, MIT fork of `devwithdave/OpenDate` |
| Local checkout | `/home/dverchere/chiavabile-app` |
| Hosting | Vercel project `chiavabile-app` (`prj_6M2c5LGbrcOI612vGNiAgwvQ6I2I`), team `team_3QGOH2gaQBtEyFzCX7wtsP7X` |
| Domains | apex and `www` are project domains on this project, auto-assigned per deploy; `www` 308s to apex |
| Sibling sites | `v1.chiavabile.com` old app, `old.chiavabile.com` Four Times site, both untouched |
| Tests | 23 unit, 14 Playwright flows, axe scan, overflow sweep 320/1440 |

There is no account server, no email, no password, no central moderation and
no payment processing yet. Identity is an nsec held in IndexedDB, with a forced
backup step.

## 1a. Where we are (2026-12-14)

- Phase 0 and the feed shipped: Not ready / Later shelf, quiet hours, per-chat slow mode, the scale, and a photo feed of progress on body, mind and service. The deed board was tried and removed; deeds now live inside service posts.
- Next: reciprocity and grace, then circles and symposia, then the place map and weekly note.
- Settled questions: Not ready stays silent to the sender; kinds `30084-30086` are accepted.
- Rules that bit us: version every module import (`?v=__BUILD__`); engines that share a page must be modules, never classic scripts, or their top-level `const`s collide; run `npm test`, `npm run test:e2e` and browser-check before each push.

## 2. Product definition

Free, open dating for men who like men, built so that effort rather than money
does the filtering.

The Feed tab is where the practice becomes activity: one photo and one line a
day about body, mind or service. It is a mutual support group, not a market: no
links to services, no shop front, one post a day. Service posts name who ends up
better off and pick a direction: peace and harmony, flourishing, or
transparency. The three directions are nudges, not categories to comply with;
the man invents the activity.

Profiles carry MSM-specific fields: position, build, looking-for,
HIV status, languages, a practice card (body, mind, service, a next step,
and the kind of meeting wanted), the scale (sixteen self-ratings over rizz, vibe,
drip and scene), and two questions a reader can ask about something visible in
the profile. Primary surfaces are Discover, Likes, Chats and Me; settings sit at the
bottom of Me rather than in a tab.

Service lines name a concrete activity with a result, such as a Holy Land
summary or a subway audit. The section stays concrete so the profile does not
turn into a mutual-appraisal society. Six tap-to-fill ideas, labelled text
projects, lean on three quiet themes: peace, flourishing and transparency, so
the app nudges without a slogan; group events to join come later. The card
renders only filled fields and each row opens the like sheet with a practice
reason.

Positioning: privacy and ownership. Photos can stay local, go to public Blossom,
or go to a server the man runs. Discovery works on coarse geohashes, so only a
neighbourhood cell is published, and EXIF is stripped.

The fork keeps upstream MIT credit in `LICENSE`, `NOTICE`, `UPSTREAM.md` and
the footer of `open-source.html`.

## 3. Architecture

- `index.html` shell, `css/style.css`, `js/app.js` controller.
- Engines loaded before the controller: `db.js` (IndexedDB), `crypto.js`,
  `geo.js`, `relay.js`, `media.js`, `dealbreakers.js`, `chat.js`,
  `moderation.js`, `reputation.js`.
- `js/progress.js` is an ES module imported by `app.js`; it carries the feed,
  the three directions and reactions. Classic scripts cannot share a page with
  it, because their top-level `const`s collide with `reputation.js`.
- Every local script tag and every ES module import carries `?v=__BUILD__` so
  the service worker cannot pair a new `app.js` with an old engine. Do not add
  an unversioned local script or import; `tests/unit/sw.test.mjs` enforces it.
- The service worker fetches scripts network-first and other assets
  stale-while-revalidate.
- `sw.js` is versioned per build, network-first for navigation, cache-first
  with background refresh for assets, and pre-caches the shell.
- `media-server/` is a standalone BUD-01 Blossom host with signed uploads,
  delete, Docker, Caddy and systemd units. It is also the basis of the hosting
  product in section 11.
- `scripts/build.mjs` copies to `dist`, stamps `__BUILD__` from
  `VERCEL_GIT_COMMIT_SHA` (falling back to local HEAD) and refuses nothing.
- Discovery uses `#g` geohash tags over nine cells. Kind 30078 with
  `d=opendate-v1-profile`, 30-day expiration.
- Trust events: vouch 30079, meet 30080, jury 30081, invite 30082, appeal
  30083, report 1984, deletion 5. PoW 20/22 bits on reports and appeals.
- Relays in use: `relay.primal.net`, `nos.lol`, `nostr.mom`, plus
  `nostr.wine` and `snort.social` as fallbacks in `js/relay.js`.

## 4. Rules of the codebase

- No backend. Anything that needs a server belongs in `media-server/` or a
  clearly separate optional service.
- Profile publish budget is 55 KB; six photos maximum.
- Seeds bypass the publish gate; normal profiles need a verified selfie, three
  photos, two prompts, a 120-character bio, and two vouches after seven days.
- Deck order: verified 4, vouch ×3, meet ×2, replyRate/50, recency. Re-sort on
  every insert. A deep link pins its target until passed.
- Production domains attach to each deployment automatically; the old projects
  cannot claim the apex. Keep the `www` 308 so identity stays on one origin.
  See `DEPLOY.md`.
- `npm test`, `npm run test:e2e` and `npm run build` must pass before a push.
- Handcrafted e2e profiles must set `window.app.pinnedPubkey` after replacing
  `allCandidates`, or live seeds push them off the card.
- Browser verification runs against production with Playwright and an explicit
  Chromium executable path; module resolution must start inside the repo.

## 5. Test profile system

25 seeds live in `seed/photos`, keys in `seed/keys.json`, public key and event
mapping in `seed/manifest.json`. All are tagged:

- body: `seed: true`, `seedTag: "chiavabile-seed"`, `seedSlug`, `testProfile: true`
- event tag: `["t", "chiavabile-seed"]`
- card badge: bronze `TEST`

All 25 sit in cell `dr5r` with borough labels, so a New York visitor sees them.
They also load in every region through `subscribeTestProfiles` (`#t` filter), so
the demo does not depend on location.

Seed profiles are fictional demo data. They do not answer likes.

Commands:

```sh
node scripts/seed-profiles.mjs           # republish all, about 4 minutes
node scripts/delete-seeds.mjs            # list with pubkeys and deleted state
node scripts/delete-seeds.mjs 23 24 25   # NIP-09 delete by slug
node scripts/delete-seeds.mjs --all
```

Deletion is relay best-effort, keys stay so a profile can be republished, and
photos stay on Blossom. Slug 22 (Frank) was deleted once as a test, then
restored by a republish.

## 6. Diagnostics

- `/#/debug` prints build, user agent, geohash, relays, filters, candidate and
  seed counts, and captured errors, refreshing as events arrive.
- The Discover toolbar shows `<n> nearby · <m> test`; Filter has “Test profiles
  only”. If a device reports `0 test`, the seed stream is broken rather than
  filtered.
- A boot watchdog paints a banner if `window.app` never appears.
- A render exception in the deck shows a message with Try Again and a Debug
  Report link.

## 7. Deploy runbook

1. `npm test`
2. `npm run test:e2e`
3. `npm run build`
4. commit, `git push origin main`
5. wait about 50 seconds, list production deployments, take the READY one for
   the new SHA
6. smoke test apex 200, `www` 308, `v1` 200, `old` 200, and one asset
7. verify the changed flow in a browser against production

The apex and `www` are project domains on `chiavabile-app`, so the deployment
picks them up without an alias call. `DEPLOY.md` records the current topology
and the reverse procedure.

## 8. Verification patterns that work

- Launch Chromium with
  `/home/dverchere/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`.
- Dismiss landing and key modals with `classList.add('hidden')` rather than
  clicking through overlays.
- Set region through `#locationBtn`, `#locInput`, `#saveLocBtn`.
- Like flow: `#likeBtn`, `#likeNoteInput`, `#confirmLikeBtn`, toast `#appToast`.
- Deck walk: read `.card-title`, click `#passBtn`, wait ~350 ms.
- Check `documentElement.scrollWidth - clientWidth` at 390 and 1280.

## 9. Shipped work

| Area | Commits |
| --- | --- |
| Fork and brand | `fa71cd3`, `3b45597`, `4b311cf` |
| Service worker and offline shell | `facc864`, `60a2796`, `afbcaf9`, `45f4bfe`, `12809a0`, `becf98d`, `2896b38`, `d792024` |
| Domain move | `65c95d0`, `DEPLOY.md` |
| Effort hurdles | `9a725a5`, `9b877aa`, `14530f5`, `113869f`, `83ee52b` |
| Club-site link removal | `4ec6a8f` |
| Relay-path latency | `5e378ec`, `96f6f23` |
| Seed deck ordering and deep-link pin | `78ceed7`, `df4026f` |
| Seed tagging and manifest | `4dcf4b7`, `683ac7b` |
| New York seeds and 500-event window | `8e657d9`, `ca80575` |
| Visibility fixes | `4ce488f`, `ff987df`, `b828d29`, `b200b52`, `184e79d`, `4af6106`, `2186c0f` |
| Debug tooling | `2ab37f0`, `dcb08b5`, `ef9b5d8` |
| Reply pressure | `0215459` |
| Deeds board (removed later) | `899fa23` |
| Scale replaces tribes | `f30a2cc` |
| Ask-me-a-question prompts | `4c9fb29` |
| Photo feed replaces deeds | `cf4939d` |
| 20 seed feed posts, deletable by manifest | `30c3d5b` |
| Nine seed posts, three per axis | `5b83b1c` |
| AI images for the seed posts | `5b83b1c` |

Deployments are listed in Vercel; the most recent good build at the time of
writing is `dpl_3kmvmx9fBtyvHyux4TdQUbXkZ5TX` (`2186c0f`).

## 10. Known gaps and sharp edges

- No Web Push. Likes, matches and feed posts are only seen while the app is open.
- Seed feed posts are fixed examples republished by
  `node scripts/seed-profiles.mjs --posts-only`; re-run when they age out.
  `scripts/delete-seed-posts.mjs` withdraws whatever the manifest records and
  keeps any post a relay did not acknowledge. Posts made before the manifest
  tracked them are orphans and cannot be reached by id.
- Kind 20 is young enough that a relay may strip it; the feed degrades to the
  local cache, and primal is the only reliable relay for it.
- No central moderation. Public relays can rate-limit or drop events.
- Reply rate and meet count are self-reported.
- Device cap only warns on a second profile.
- Jury duty is a public vote list, not assigned panels.
- Seed profiles never reply; they are set dressing.
- The deck still shows old Playwright accounts (`Flow Left`, `Own User`,
  `zz accept`) after the 25 seeds. Deleting them needs their keys, which live
  only in past browser profiles.
- Two ProfileIDs/keys exist per person in places: nsec backup is the only
  recovery.
- No analytics. Decisions currently rest on manual observation.
- `seed/keys.json` holds secret keys in the repo. The seeds are public by
  design, so this is acceptable; do not reuse them for real accounts.
- Engine globals still carry the `OpenDate` prefix (`OpenDateDB`, `OpenDateRelay`
  and so on). Renaming them is optional churn, not a correctness issue.
- `verify-bears.mjs` in the root is a scratch script, not a test.

## 11. Monetization

Principle: browsing stays free. Charge for things with a real cost or a direct
line to local demand. A messaging paywall starves a network this thin.

Ranked by fit:

| Idea | Effort | Revenue | Fit |
| --- | --- | --- | --- |
| Managed relay and photo hosting | Medium | $3–8/mo each | High, pays real costs |
| Venue and event sponsorship by city | Medium | $50–300/wk per venue | High, local |
| Paid human verification | Low | $8 one-time | High, cuts catfish |
| Photographer referral | Low | 20% of $75–150 | Medium |
| Affiliate gear, prep, travel | Low | 3–10% | Low, passive |
| Pro conveniences | Medium-high | $3–5/mo | Medium, needs licence check |
| Concierge onboarding and matchmaking | Low | $30 + $100–200/mo | Medium-high ticket |
| City Index reports | Medium | $99 each | Low volume, PR value |
| Extra invite packs | Low | $5 for five | Low |
| White-label and module licensing | High | $2k + $200/mo | Distracting early |
| Grants | Low | $10k–50k | Do this early |
| Lightning tips | Very low | $20–100/mo | Baseline |

Avoid: ad networks, trackers, selling profile data, app-store wrappers before
retention, and a paywall on messaging.

### Hosting, the lead candidate

What is sold: `<name>.host.chiavabile.com` for photos and a relay URL for
profile events, with a quota. 1 GB at $3/mo, 10 GB at $8/mo, custom domain
$5/mo, EU or US region.

Build it shared and multi-tenant first: one relay and one Blossom per region,
per-pubkey ACL, NIP-42 AUTH on writes, public reads.

Provisioning: plan page → Lightning invoice (BTCPay or LNbits) or Stripe
Checkout → webhook writes an account row keyed by npub, allocates a subdomain,
adds an ACL entry with a 30-day expiry → confirmation shows both URLs and a
deep link that prefills them. Wildcard DNS and Caddy on-demand TLS handle
certificates.

Enforcement: kind 24242 verification already exists in `media-server/`; add the
ACL lookup and quota check on that path. Cron expires entitlements, flips to
read-only for 30 days, then archives.

Costs: Hetzner CX22 about €4/mo per region, R2 at $0.015/GB-month with free
egress through Cloudflare, restic backups to B2. Support, roughly 10 minutes
per tenant per month, is the real cost; the model needs 150–200 tenants before
it is interesting. Never offer unlimited storage.

App work needed: a hosting section in Settings, `?relay=` and `?server=` deep
links. Own-server mode already accepts a Blossom URL, so a manual first
version needs no app changes.

### Sponsorship

One sponsored card per city per week, signed kind 30087 (free again now that
deeds are gone) with `g` and expiry, labelled Sponsored, priced $50/wk secondary
and $200–300/wk in New York. Report impressions and taps, bundle a promo code.

### Verification

$8 human review: short live video, name and age checked, 12-month badge, $5
renewal.

### Pro conveniences

Travel mode, undo pass, who-liked-me, height and tribe filters, read receipts.
Needs a small licence signer per npub because MIT code is bypassable.

### Data and licensing

Quarterly City Index, aggregate only. Later, license the reputation module or a
white-label build.

### Payment rails

Lightning for tips, invites and subscriptions; Stripe with Stripe Tax for
hosting and venue invoices. Charge up front, 7-day refund.

## 12. Roadmap

**Phase 0, done.** Fork, brand, hurdles, seed deck, debug tooling, deploy
discipline.

**Phase 1, density.** Feed shipped, deeds removed. Still open: invite men in New York,
watch reply rates, tune the deck, delete the stale e2e accounts, remove the
last OpenDate copy, ship Web Push, fill practice cards on the seeds.

Done in Phase 0: Not ready / Later shelf on likes, quiet hours field, per-chat
slow mode. Done in Phase 1: the scale, the photo feed and its three directions,
one post a day, positive reactions only, nine seed posts.

Next is Phase 1b, reciprocity and grace, then circles and symposia.

**Phase 2, first revenue.** Hosting waitlist and ten hand-provisioned tenants,
one sponsor pilot, verification badge. Ship the licence signer.

**Phase 3, scale.** Second region, custom domains, City Index, grants,
white-label conversations.

## 13. Decision log

- 2026-12-11: fork OpenDate rather than build from scratch; MIT credit kept.
- 2026-12-12: six client-side effort hurdles shipped before any growth work.
- 2026-12-12: three muscle-bear seeds added, later expanded to 25 and moved to
  New York to make the demo legible.
- 2026-12-12: seeds tagged and given a delete script instead of a second app.
- 2026-12-12: engines versioned by build after a stale `relay.js` broke one
  device; the boot watchdog and `#/debug` stay as permanent tools.
- 2026-12-12: hosting chosen as the lead monetization idea because it pays for
  itself and needs no gate on browsing.
- 2026-12-14: apex and `www` moved from the v1 project to `chiavabile-app`;
  `www` keeps a 308. Old repos archived, old sites kept at `v1` and `old`.
- 2026-12-14: practice card added (body, mind, service, next step, intent).
  Service names a group deed rather than a virtue, and the deck filters on
  intent.
- 2026-12-14: the deed board was replaced by the photo feed. It read as
  performative: scheduling seats and marking attendance was overhead for a thin
  network. Deeds now live inside service posts, which name a beneficiary and a
  direction (peace, flourishing, transparency) instead of an address.
- 2026-12-14: feed rules. NIP-68 kind 20, Blossom for bytes, three images, one
  post a day, positive NIP-25 reactions only, no replies in v1. Posting needs a
  camera verification. Copy says mutual support, not marketing.
- 2026-12-14: the service directions were too specific at four: peace, wages,
  debt, records. They are now three, peace, flourishing and transparency, with
  six labelled text-project samples (Holy Land summary, subway audit, AI budget
  read) that the man can overwrite. Group events to join come later.
- 2026-12-14: "Kind of meeting" now offers Training Partner, FWB Buddy and
  Activity Wingman, replacing Training partner, Company and A deed together.
  Values are `training`, `fwb`, `wingman`.
- 2026-12-14: settings moved to the bottom of Me and the Settings tab dropped.
  There are five tabs now, and `#/settings` still routes to Me.
- 2026-12-14: HIV status is two choices, Negative on PrEP and Positive,
  untransmittable, replacing Negative, Positive undetectable, Positive and
  Unknown. Old values still render as stored. Seeds now say Negative on PrEP
  and On PrEP.
- 2026-12-14: Last tested is gone from the editor, the card details and the
  profile schema. HIV status stayed; PrEP went the same day.
- 2026-12-14: PrEP (On PrEP, Not on PrEP, Interested) is gone from the editor,
  the card details and the schema. The HIV options already name PrEP, so the
  separate field repeated itself.
- 2026-12-14: sample profiles lead the Discover deck. Relay traffic is mostly
  stale OpenDate test identities (Own User, Flow Left), so `sortQueue` puts a
  seed first and after every three real profiles. Seeds are demo data; they
  should be the first thing a tester sees.
- 2026-12-15: the feed keeps the nine seed posts only. Earlier e2e runs left
  throwaway "Sorted bags at the river." drafts under keys that no longer exist,
  so `js/hidden-posts.js` hides those ids and any copy with the same opening
  line that a relay has not processed the deletion for yet. The suite now
  withdraws its own posts with a kind 5 at the end of the service-post check,
  scoped to the test identity.
- 2026-12-14: `schema.js` imported `progress.js` without a build query, so a
  browser with a cached older `progress.js` failed to boot with a missing
  `SERVICE_PROJECTS` export. The import is versioned now and a unit test checks
  every local import in `js/`.
- 2026-12-14: "Not ready" stays silent to the sender; the like moves to Later
  with no notice, so a soft pass never reads as a rejection.
- 2026-12-14: prompts became "Ask me a question": free text with eight concrete
  starters, each pointing at visible profile material, so a like can carry a
  real question instead of "hey".
- 2026-12-14: tribes dropped for the scale. Sixteen self-ratings map to rizz
  (openness and extraversion), vibe (warmth and steadiness), drip
  (conscientiousness) and scene (types, new places, effort over polish).
  Scores publish; the card shows a band and a line, never a ranking. A high
  scene band feeds an "open scene" deck filter.

- 2026-12-22: home page added at `#/home`, shown to first-time visitors in
  place of the landing modal. It is a five-chapter walk through the male body,
  drawn from public-domain Wikimedia plates cut to 1200/600 px by
  `scripts/fetch-art.py`. The header logo and a Me link reopen it, and a root
  refresh returns to it; deep links still route past.

## 14. Risks and compliance

- Payments bring VAT, refunds, DMCA and 18+ obligations. Hosting adds an agent
  address and a takedown runbook.
- Public relays are the availability floor; assume events can vanish and never
  promise durability without hosting.
- Seed keys in the repo mean anyone can publish as a seed.
- The v1 and Four Times projects stay deployed as references. They hold only
  `v1` and `old`, so they cannot affect the apex.
- `www` relies on its 308 staying set; serving it directly would split stored
  identities across origins.

## 15. First hour of a new session

```sh
cd /home/dverchere/chiavabile-app
git pull
npm test && npm run test:e2e
curl -sS -o /dev/null -w "%{http_code}\n" https://chiavabile.com/
```

Check the footer build against `git log -1`, then check `/#/debug` on the live
site. Read section 10 before choosing work. Ask before deleting data, keys or
deployments.

## 16. File map

| Path | Purpose |
| --- | --- |
| `js/app.js` | controller, deck, tabs, debug view |
| `js/relay.js` | relay pool, regional and seed subscriptions |
| `js/reputation.js` | vouches, reports, jury, appeals, hidden cache |
| `js/schema.js` | profile shape, normalization, publish budget |
| `seed/` | photos, keys, manifest |
| `scripts/seed-profiles.mjs` | publish seeds and rewrite manifest |
| `scripts/delete-seeds.mjs` | NIP-09 deletion by slug |
| `media-server/` | standalone Blossom host and hosting basis |
| `tests/e2e/run.mjs` | browser suite, local relay fixtures |
| `DEPLOY.md` | domains, deploy and rollback, smoke tests |
