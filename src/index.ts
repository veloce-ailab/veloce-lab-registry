import { buildRegistryIndex, fetchSinglePackage } from "./sync.ts";
import type { Env, RegistryIndex, RegistryPackage } from "./types.ts";

const KV_INDEX_KEY = "registry:index:v1";
const CACHE_KEY_URL = "https://registry.veloce.flweb.cn/__internal/index.v1.json";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, If-None-Match",
};

function jsonResponse(
  body: unknown,
  init: { status?: number; cacheControl?: string; etag?: string } = {},
): Response {
  const headers = new Headers(CORS_HEADERS);
  headers.set("Content-Type", "application/json; charset=utf-8");
  if (init.cacheControl) headers.set("Cache-Control", init.cacheControl);
  if (init.etag) headers.set("ETag", init.etag);
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers,
  });
}

async function computeEtag(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  const hex = [...new Uint8Array(buf)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
  return `"${hex}"`;
}

async function persistIndex(env: Env, index: RegistryIndex): Promise<void> {
  const serialized = JSON.stringify(index);
  if (env.REGISTRY_KV) {
    await env.REGISTRY_KV.put(KV_INDEX_KEY, serialized);
  }
  const cache = (caches as unknown as { default?: Cache }).default;
  if (cache) {
    const ttl = Math.max(60, Number(env.INDEX_CACHE_TTL) || 300);
    await cache.put(
      new Request(CACHE_KEY_URL),
      new Response(serialized, {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": `public, max-age=${ttl}`,
        },
      }),
    );
  }
}

async function loadIndex(env: Env, ctx?: ExecutionContext): Promise<RegistryIndex> {
  if (env.REGISTRY_KV) {
    const raw = await env.REGISTRY_KV.get(KV_INDEX_KEY);
    if (raw) {
      try {
        return JSON.parse(raw) as RegistryIndex;
      } catch {
        // fall through to rebuild
      }
    }
  }

  const cache = (caches as unknown as { default?: Cache }).default;
  if (cache) {
    const cached = await cache.match(new Request(CACHE_KEY_URL));
    if (cached) {
      try {
        return (await cached.json()) as RegistryIndex;
      } catch {
        // fall through to rebuild
      }
    }
  }

  // Cold start: build index on demand and persist in background
  const fresh = await buildRegistryIndex(env.NPM_REGISTRY || undefined);
  if (ctx) {
    ctx.waitUntil(persistIndex(env, fresh));
  } else {
    await persistIndex(env, fresh);
  }
  return fresh;
}

function filterPackages(packages: RegistryPackage[], params: URLSearchParams): RegistryPackage[] {
  const q = (params.get("q") || "").trim().toLowerCase();
  const category = (params.get("category") || "").trim().toLowerCase();
  const officialOnly = params.get("official") === "true";

  return packages.filter((pkg) => {
    if (officialOnly && !pkg.official) return false;
    if (category && category !== "all" && pkg.category.toLowerCase() !== category) return false;
    if (!q) return true;
    const haystack = [
      pkg.name,
      pkg.title.zh,
      pkg.title.en,
      pkg.description.zh,
      pkg.description.en,
      pkg.author,
      ...pkg.keywords,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const ttl = Math.max(60, Number(env.INDEX_CACHE_TTL) || 300);
    const cacheControl = `public, max-age=${ttl}, stale-while-revalidate=${ttl * 2}`;

    // Health check
    if (request.method === "GET" && pathname === "/health") {
      const index = await loadIndex(env, ctx);
      return jsonResponse({
        ok: true,
        updatedAt: index.updatedAt,
        count: index.count,
        kvBound: Boolean(env.REGISTRY_KV),
      });
    }

    // Manual refresh trigger (protected by REFRESH_TOKEN secret)
    if (request.method === "POST" && pathname === "/admin/refresh") {
      if (!env.REFRESH_TOKEN) {
        return jsonResponse({ error: "REFRESH_TOKEN secret is not configured" }, { status: 503 });
      }
      const auth = request.headers.get("Authorization") || "";
      if (auth !== `Bearer ${env.REFRESH_TOKEN}`) {
        return jsonResponse({ error: "unauthorized" }, { status: 401 });
      }
      const fresh = await buildRegistryIndex(env.NPM_REGISTRY || undefined);
      await persistIndex(env, fresh);
      return jsonResponse({ refreshed: true, updatedAt: fresh.updatedAt, count: fresh.count });
    }

    // Main index endpoints: GET / or GET /index.json or GET /v1/packages
    if (request.method === "GET" && (pathname === "/" || pathname === "/index.json" || pathname === "/v1/packages")) {
      const index = await loadIndex(env, ctx);
      const hasFilters = url.searchParams.has("q") || url.searchParams.has("category") || url.searchParams.has("official");
      const payload: RegistryIndex = hasFilters
        ? (() => {
            const filtered = filterPackages(index.packages, url.searchParams);
            return { ...index, count: filtered.length, packages: filtered };
          })()
        : index;

      const text = JSON.stringify(payload);
      const etag = await computeEtag(text);
      if (request.headers.get("If-None-Match") === etag) {
        return new Response(null, {
          status: 304,
          headers: { ...CORS_HEADERS, ETag: etag, "Cache-Control": cacheControl },
        });
      }
      return new Response(text, {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": cacheControl,
          ETag: etag,
        },
      });
    }

    // Single package lookup: GET /v1/packages/@scope/name or GET /v1/packages/name
    if (request.method === "GET" && pathname.startsWith("/v1/packages/")) {
      const rawName = decodeURIComponent(pathname.slice("/v1/packages/".length)).trim();
      if (!rawName) {
        return jsonResponse({ error: "package name required" }, { status: 400 });
      }
      const index = await loadIndex(env, ctx);
      const found = index.packages.find((p) => p.name === rawName);
      if (found) {
        return jsonResponse(found, { cacheControl });
      }
      // Fallback: live lookup from npm for newly published packages not yet in index
      const live = await fetchSinglePackage(rawName, env.NPM_REGISTRY || undefined);
      if (!live) {
        return jsonResponse({ error: "package not found" }, { status: 404 });
      }
      return jsonResponse(live, { cacheControl: "public, max-age=60" });
    }

    return jsonResponse({ error: "not found" }, { status: 404 });
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      buildRegistryIndex(env.NPM_REGISTRY || undefined).then((fresh) => persistIndex(env, fresh)),
    );
  },
};
