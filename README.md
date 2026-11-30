# Veloce Lab Plugin Registry (`registry.veloce.flweb.cn`)

Cloudflare Worker service that aggregates Veloce Lab (Yumeri) plugins from npm into a fast, edge-cached JSON index for the Veloce Lab Plugin Marketplace.

## Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/` or `/index.json` | Full plugin registry index (`RegistryIndex` JSON with ETag & CORS) |
| `GET` | `/v1/packages?q=&category=&official=true` | Filtered plugin list |
| `GET` | `/v1/packages/<pkg>` | Single package metadata (falls back to live npm lookup for brand-new packages) |
| `GET` | `/health` | Health status (`updatedAt`, `count`, `kvBound`) |
| `POST` | `/admin/refresh` | Immediate index rebuild (`Authorization: Bearer <REFRESH_TOKEN>`) |

## How Plugins Are Discovered

A Cron Trigger runs every 15 minutes (`*/15 * * * *`) and scans `https://registry.npmjs.org` for:

- Official packages: `@velocelab/*` (automatically excludes internal helper libraries like `@velocelab/database-core`)
- Community packages: `velocelab-plugin-*`, `@scope/velocelab-plugin-*`, or packages with `"keywords": ["velocelab-plugin"]`

Plugin authors can enrich their marketplace card by adding a `velocelab` block to `package.json`:

```json
{
  "name": "velocelab-plugin-example",
  "keywords": ["velocelab-plugin"],
  "peerDependencies": {
    "yumeri": "^3.0.0"
  },
  "velocelab": {
    "title": { "zh": "示例插件", "en": "Example Plugin" },
    "description": { "zh": "插件简介", "en": "Short description" },
    "category": "tool",
    "icon": "sparkles"
  }
}
```

## Deploy to Cloudflare Workers

1. Push this directory to a Git repository and import it in **Cloudflare Dashboard → Workers & Pages → Create Worker**, or deploy via Wrangler CLI:
   ```bash
   npm install
   npx wrangler deploy
   ```
2. **Bind custom domain**: in Cloudflare Worker Settings → **Domains & Routes** → add Custom Domain `registry.veloce.flweb.cn` (or uncomment `routes` in `wrangler.toml`).
3. **(Recommended) Bind KV Namespace** for persistent storage across all edge PoPs:
   ```bash
   npx wrangler kv namespace create REGISTRY_KV
   ```
   Copy the returned `id` into `wrangler.toml` under `[[kv_namespaces]]`. *(Works even without KV using Cloudflare Cache API + on-demand sync.)*
4. **(Optional) Set `REFRESH_TOKEN`** secret to enable `POST /admin/refresh`:
   ```bash
   npx wrangler secret put REFRESH_TOKEN
   ```
