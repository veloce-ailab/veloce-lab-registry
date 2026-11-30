# Veloce Lab Plugin Registry (`registry.veloce.flweb.cn`)

Cloudflare Worker service that aggregates Veloce Lab (Yumeri) plugins from npm into a fast, edge-cached JSON index for the Veloce Lab Plugin Marketplace.

## Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/` or `/index.json` | Full plugin registry index (`RegistryIndex` JSON with ETag & CORS) |
| `GET` | `/v1/packages?q=&category=&official=true` | Filtered plugin list |
| `GET` | `/v1/packages/<pkg>` | Full metadata from the latest npm manifest, including custom fields and dependencies |
| `GET` | `/health` | Health status (`updatedAt`, `count`, `kvBound`) |
| `POST` | `/admin/refresh` | Immediate index rebuild (`Authorization: Bearer <REFRESH_TOKEN>`) |

## How Plugins Are Discovered

A Cron Trigger runs every 15 minutes (`*/15 * * * *`) and searches `https://registry.npmjs.org` for `velocelab` and `yumeri`. All pages are read using `size=250` and `from`; results are deduplicated and filtered locally:

- Official packages: `@velocelab/*`, retained for compatibility with existing packages that have no keywords. Internal libraries in `HIDDEN_PACKAGES`, such as `@velocelab/database-core`, are excluded. Add new official helper libraries to that set or publish them with `velocelab-hidden`.
- Community packages: must include `"velocelab-plugin"` in `package.json.keywords` (`"yumeri-plugin"` is also supported). The name alone or a dependency on `yumeri` is no longer sufficient; existing community plugins must add the keyword and publish a new version.
- `"velocelab-hidden"` in keywords, the blocklist, and curated hidden overrides take precedence over inclusion.

### Package metadata

Publish the discovery keyword in **every plugin's** `package.json`, including official plugins. Normal npm metadata (`description`, `homepage`, `repository`, and keywords such as `device` or `chat`) supplies the marketplace card. For example:

```json
{
  "name": "velocelab-plugin-example",
  "description": "Example Veloce Lab plugin",
  "keywords": ["velocelab-plugin", "tool"],
  "homepage": "https://github.com/example/velocelab-plugin-example",
  "repository": {
    "type": "git",
    "url": "https://github.com/example/velocelab-plugin-example.git"
  },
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

The index is built **only from search metadata**: name, version, description, keywords, links, publication date, and monthly downloads when npm provides them. Curated localized titles and categories remain supported. There is no per-package manifest or download request during a rebuild; the 75 eligible official packages observed on 2026-11-30 require only two search requests, below Workers Free's 50 external subrequests per invocation. Request usage grows with search pages, not package count; it is not unlimited.

npm search does not expose `peerDependencies` or the custom `velocelab` object. Those fields, including custom titles, categories, icons, and `depend`, are available through `GET /v1/packages/<pkg>`, which fetches just that package's latest manifest. Listing is an explicit discovery opt-in, not a compatibility check. To hide a package from the index, publish the `velocelab-hidden` keyword; `velocelab.hidden` alone is only visible to the full-metadata endpoint.

New metadata becomes discoverable after npm updates its search index. A successful empty search is accepted, but HTTP errors, invalid JSON, and truncated pagination reject the rebuild so a failed refresh does not replace the last persisted index.

### Why the previous discovery missed packages

On 2026-11-30, the deployed index contained only `@velocelab/sidebar`. The `scope:velocelab` and `keywords:velocelab-plugin` queries returned zero results, while `velocelab-plugin-` returned over 310,000 broadly matching packages. The previous implementation read only the first 250 results and fetched every candidate's manifest. Plain `velocelab` search returned 76 official packages; excluding `@velocelab/database-core` leaves 75 marketplace entries. The new implementation uses plain search terms, explicit metadata filtering, and pagination instead of relying on those qualifiers or prefix-search behavior.

References: [npm search API](https://github.com/npm/registry/blob/main/docs/REGISTRY-API.md#get-v1search), [Cloudflare Worker limits](https://developers.cloudflare.com/workers/platform/limits/).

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
