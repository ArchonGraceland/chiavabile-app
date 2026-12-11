# chiavabile media server

A small Blossom BUD-01 host for chiavabile photos. It accepts signed uploads, serves the files back and deletes them on request. Files are named by SHA-256 and stored flat.

Use it when you want your photos on hardware you control instead of a public Blossom server.

## Run it

```sh
cd media-server
npm install
PUBLIC_BASE_URL=https://media.example.com npm start
```

Then put `https://media.example.com` in chiavabile under Settings → Photo hosting → My own server and press Test.

Defaults:

| variable | meaning |
| --- | --- |
| `PORT` | listen port, default 8787 |
| `MEDIA_DIR` | storage directory, default `./media-data` |
| `PUBLIC_BASE_URL` | public origin used in returned URLs, required in production |
| `ALLOWED_ORIGINS` | comma list of browser origins, default `*` |
| `MAX_BYTES` | upload cap, default 8 MB |
| `ALLOWED_PUBKEYS` | optional comma list of Nostr pubkeys allowed to upload |
| `RATE_LIMIT_PER_HOUR` | uploads per IP per hour, default 120 |

## Docker

```sh
docker compose up -d --build
```

Edit `compose.yml` first: set the real origin and put Caddy or nginx in front for TLS. Mount the data volume somewhere you back up.

## systemd

Copy `chiavabile-media.service` to `/etc/systemd/system/`, adjust paths and user, then:

```sh
systemctl daemon-reload
systemctl enable --now chiavabile-media
```

## TLS

Run behind Caddy, nginx or a tunnel that terminates TLS. Use the included `Caddyfile` as a starting point. Do not expose plain HTTP to the app: uploads carry authorization headers.

## Backup

The whole state is the files in `MEDIA_DIR`. A nightly `rsync` or restic job to another machine is enough. There is no database.

## Security notes

- The server verifies the kind 24242 signature, the `x` hash, the size and the expiration on every upload and delete.
- It sniffs the image type from magic bytes and ignores the declared content type.
- Set `ALLOWED_ORIGINS` to your app origin once you are live.
- Set `ALLOWED_PUBKEYS` if you want to keep the server private to a set of keys.
- A public server with `*` origins can be filled by anyone. The rate limit helps but is not a quota.
- Files are served immutable. Deleting a file is permanent.

## Limits

There is no image transformation, no dedupe by content other than the hash name, no directory hierarchy and no garbage collection. That keeps the code small enough to audit.
