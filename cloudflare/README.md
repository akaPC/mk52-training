# mk52 cloud sync on Cloudflare

A single Worker (`worker.js`) in front of a D1 database replaces the old Supabase
table + RPCs. The app encrypts every blob with your PIN before upload; the server
only stores ciphertext and enforces that writes carry the row's PIN hash.

## Routes

| Method | Path                        | Purpose                                   |
|--------|-----------------------------|-------------------------------------------|
| GET    | `/api/data`                 | all rows `[{profile, state_blob, updated_at}]` |
| GET    | `/api/data/:profile/meta`   | `{updated_at}` for the push guard          |
| PUT    | `/api/data/:profile`        | upsert; **409** if `pin_hash` doesn't match |
| POST   | `/api/data/:profile/pin`    | rotate PIN; **409** if old hash doesn't match |

Every request needs `X-App-Key: <APP_KEY>`.

## Deploy (one time, ~5 minutes)

```bash
cd cloudflare
npx wrangler login
npx wrangler d1 create mk52-sync          # copy the database_id it prints into wrangler.toml
npx wrangler d1 execute mk52-sync --remote --file=schema.sql
openssl rand -base64 24                   # make up an app key, then:
npx wrangler secret put APP_KEY           # paste the key when prompted
npx wrangler deploy                       # prints https://mk52-sync.<subdomain>.workers.dev
```

Then in the app: sidebar → **Cloud Sync → server** → enter the Worker URL and the
app key → Save. Or bake them into `SYNC_URL_DEFAULT` / `SYNC_KEY_DEFAULT` near the
top of the sync section in `index.html` so other devices need no setup (the repo is
private; this is equivalent to the old Supabase publishable key).

## Moving your data off Supabase

Nothing to export. Open the app on the device that has your most recent data,
configure the server, and unlock with your PIN. The cloud is empty, so the app
pushes every profile it holds locally (active profile first, then the others).
Other devices then pull as usual. Delete the Supabase project whenever you like.

## Testing locally without deploying

```bash
node cloudflare/dev-server.mjs            # http://127.0.0.1:8787, app key "dev-key"
```

Runs the real `worker.js` on Node with the built-in SQLite module standing in for
D1 (no install). Point the app's server settings at that URL with key `dev-key`.
Set `MK52_DB=sync.db` to keep data between runs.

## Limits worth knowing

- D1 caps a single value at about 1 MB; the Worker refuses blobs over 900 KB with a
  413. A year of logs is well under that.
- Free tier: 100k Worker requests/day and 5 M D1 row reads/day — orders of
  magnitude more than one household's syncing.
