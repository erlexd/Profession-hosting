# Upload server (Cloudflare Worker + R2)

This small Worker lets visitors upload their profession export on the website's **Upload** tab.
Each character is stored as one JSON file in an R2 bucket (`characters/<realm>/<name>.json`), and the
site reads them all back from `GET /characters`.

Cloudflare's free plan covers this: Workers get 100,000 requests a day, and R2 gets 10 GB of storage
with free reads and writes up to generous monthly limits.

## Setup (once)

You need a free Cloudflare account and Node.js 18 or newer.

```bash
cd worker
```

```bash
npm install
```

```bash
npx wrangler login
```

```bash
npx wrangler r2 bucket create profession-hosting
```

Open `wrangler.toml` and set `ALLOWED_ORIGINS` to your GitHub Pages address, e.g.
`https://erlexd.github.io`. The origin is only the scheme and host, with no path.

Optionally, set an admin key. With it you can update or remove any character, for example when someone
loses their edit key:

```bash
npx wrangler secret put ADMIN_KEY
```

Deploy:

```bash
npx wrangler deploy
```

Wrangler prints the Worker's address, something like
`https://profession-hosting-upload.<your-subdomain>.workers.dev`. Put it in `docs/config.json`:

```json
"uploadApi": "https://profession-hosting-upload.<your-subdomain>.workers.dev"
```

Commit and push. The site now shows an **Upload** tab, and uploaded characters appear on both the
Recipes and Characters & realms tabs.

To show only uploaded characters and hide the sample data, also set `"dataFiles": []`.

## How edit keys work

- The first upload of a character creates a random **edit key**. The page shows it once, and the
  uploader's browser remembers it.
- Only a SHA-256 hash of the key is stored, in the object's metadata.
- Updating or removing that character needs the key. Without it, nobody can overwrite someone else's data.
- With the admin key you can manage any character:

```bash
curl -X DELETE -H "Authorization: Bearer YOUR_ADMIN_KEY" "https://<worker>/characters/Spirit%20Bound/Leafy"
```

## Limits and checks

- Uploads must come from a site listed in `ALLOWED_ORIGINS`, and are limited to 1 MB.
- The character name and realm must match a character inside the export.
- The Worker keeps only known profession fields, with length and count limits. Anything else in the
  upload is dropped before it's stored.

There's no per-visitor rate limit. If someone abuses the upload form, add a
[rate limiting rule](https://developers.cloudflare.com/waf/rate-limiting-rules/) in the Cloudflare
dashboard, or remove the entries with the admin key.

## API

| Method | Path | Body / headers | Result |
| --- | --- | --- | --- |
| `GET` | `/characters` | | All characters, in the addon's export format |
| `POST` | `/characters` | `{ "name", "realm", "data": <export>, "editKey"? }` | `201` with `editKey` on first upload, `200` on update |
| `DELETE` | `/characters/<realm>/<name>` | `X-Edit-Key: <key>` or `Authorization: Bearer <ADMIN_KEY>` | `200` |

## Development

```bash
npm test
```

```bash
npx wrangler dev
```

`npm test` runs the Worker against an in-memory bucket. `wrangler dev` serves it locally at
`http://localhost:8787` with a local R2 bucket. To test the site against it, add
`http://localhost:8000` (or wherever you serve `docs/`) to `ALLOWED_ORIGINS`, and set
`uploadApi` to `http://localhost:8787`.
