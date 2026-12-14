# chiavabile

Free, open, men-seeking-men dating. A fork of [OpenDate](https://github.com/devwithdave/OpenDate) (MIT) turned into the app at [chiavabile.com](https://chiavabile.com).

No account server. No paywall. No email or password. Identity is a Nostr keypair; messages are NIP-17 gift wraps; discovery uses coarse geohashes. Photos are scrubbed on the device and can stay on the device, go to public Blossom servers, or go to a server you run yourself.

Working plan, decisions and the monetization backlog live in [PLAN.md](PLAN.md). Read it before changing scope.

## Run

```sh
npm install
npm run dev
```

Open `http://127.0.0.1:5173`. There is no build step at runtime.

Run the media server separately:

```sh
cd media-server
npm install
PUBLIC_BASE_URL=http://127.0.0.1:8787 npm start
```

Then Me → Settings → Photo hosting → My own server → `http://127.0.0.1:8787`.

## Test

```sh
npm test
npm run test:e2e
```

Unit tests cover sanitizing, schema, the feed, geohash, budget trimming and media URL rules. Playwright covers onboarding, all three photo modes, discovery, likes, chat, the feed, blocking and the service worker.

## Build

```sh
npm run build
```

Copies the app to `dist/`, stamps the commit into HTML, JS and the service worker cache name. Vercel runs the same command and serves `dist/`.

## Layout

```
index.html, privacy.html, rules.html, host.html, open-source.html
css/style.css
js/app.js          screens and flows
js/sanitize.js     escaping and URL guards
js/schema.js       profile v2, publish budget
js/media.js        scrub, upload, local blobs
js/media-settings.js
js/progress.js     photo feed, three directions, reactions
js/db.js, crypto.js, geo.js, relay.js, chat.js, moderation.js
media-server/      Blossom BUD-01 host, Docker, Caddy, systemd
tests/
```

## Photo modes

1. **Public defaults**: `blossom.primal.net` and `blossom.nostr.build`.
2. **Own server**: only the URL you set, with optional public mirrors.
3. **Local**: small thumbnails published, originals on the device.

Every mode keeps the original locally first. Profiles are capped at 55 KB because `nos.lol` and `nostr.mom` reject larger events.

## Small hurdles

The app is deliberately effort-priced, never cash-priced:

- camera verification with a random gesture before a profile enters the deck;
- three photos, two prompts and a 120-character bio to publish;
- one like per profile with a required note, a daily budget, and a block when more than five incoming likes are unanswered;
- matches expire after seven days of silence;
- first messages need 15 characters, two unanswered messages in a row are capped, and new accounts get 10 messages a day;
- reports need a category, 40 characters and proof-of-work; three independent reports hide a profile; appeals and a five-member jury reverse it;
- vouches, meet confirmations and reply rate rank the deck;
- three invites a month, with a lost slot when an invitee collects three reports.

## The scale

Tribes are gone. The profile carries sixteen self-ratings, five points each, over four axes: rizz (openness and extraversion), vibe (warmth and steadiness), drip (conscientiousness) and scene (types, new places, effort over polish). Eight items are reverse-keyed. Each axis shows a band and one line on the card, with the score beside it; a high scene band feeds the "open scene" filter. The scale is a sketch, not a verdict, and never gates anything.

## Questions

Profiles carry two "Ask me a question" entries. The owner writes a question that points at something in the profile, then a line of context; eight starters are one tap away and everything can be typed over. The card labels them "Ask about", and tapping one opens the like sheet with "What do you want to know?".

## Feed

The Feed tab is the point of the app: one photo and one line a day about body, mind or service. It is a mutual support group for getting better, not a market. No links to sell, no shop front.

Service posts name who ends up better off and pick one of three directions: peace and harmony, flourishing, or transparency. The directions are nudges; the activity is the man's own. The tap-to-fill samples are labelled text projects (a Holy Land summary, a subway audit, an AI budget read) and he can type his own. Posting needs a camera verification, allows three images and one post a day, and reactions are positive only.

The demo feed is nine seed posts, three per axis, tagged `chiavabile-progress-seed`; their photos are AI-generated, kept in `seed/photos/post-*.jpg`. Their ids are recorded in `seed/manifest.json`; `node scripts/delete-seed-posts.mjs --dry` lists them and the same command without `--dry` withdraws them with NIP-09 deletions. `scripts/clear-seed-posts.mjs` finds every seed-tagged post on the relays, including orphans from older runs, and withdraws them in one pass.

Clients honour NIP-09: the feed loader fetches recent kind 5 deletions and hides withdrawn ids.

## Nostr

- Profiles are kind 30078 with the `opendate-v1-profile` d-tag, so chiavabile and OpenDate users see each other.
- Likes and messages are NIP-17 gift wraps (kind 1059).
- Feed posts are NIP-68 kind 20 with `imeta` images, a `t` tag per direction and a `beneficiary` tag on service posts; reactions are NIP-25 kind 7.
- Blocks are kind 10000; reports are kind 1984 with NIP-13 proof of work.
- Relays are editable in Settings at the bottom of Me. The default pool is `relay.primal.net`, `nostr.wine`, `relay.snort.social`, `nos.lol` and `nostr.mom`.

## Licence

MIT. See `LICENSE`, `NOTICE` and `UPSTREAM.md`.
