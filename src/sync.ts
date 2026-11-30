import { BLOCKED_PACKAGES, CURATED_PACKAGES, HIDDEN_PACKAGES, inferCategory } from "./curated.ts";
import type { LocalizedText, RegistryIndex, RegistryPackage, VelocelabManifest } from "./types.ts";

const DEFAULT_NPM_REGISTRY = "https://registry.npmjs.org";

const SEARCH_QUERIES = [
  "scope:velocelab",
  "keywords:velocelab-plugin",
  "velocelab-plugin-",
];

function normalizeLocalized(value: string | LocalizedText | undefined, fallback = ""): LocalizedText {
  if (!value) return fallback ? { en: fallback, zh: fallback } : {};
  if (typeof value === "string") return { en: value, zh: value };
  return {
    ...(value.zh ? { zh: value.zh } : {}),
    ...(value.en ? { en: value.en } : {}),
    ...(value.ja ? { ja: value.ja } : {}),
  };
}

function extractAuthor(raw: unknown): string | undefined {
  if (!raw) return undefined;
  if (typeof raw === "string") return raw.trim() || undefined;
  if (typeof raw === "object" && raw !== null && "name" in raw) {
    const name = String((raw as { name?: unknown }).name ?? "").trim();
    return name || undefined;
  }
  return undefined;
}

function extractRepoUrl(raw: unknown): string | undefined {
  if (!raw) return undefined;
  let url = "";
  if (typeof raw === "string") {
    url = raw;
  } else if (typeof raw === "object" && raw !== null && "url" in raw) {
    url = String((raw as { url?: unknown }).url ?? "");
  }
  url = url.trim().replace(/^git\+/, "").replace(/\.git$/, "");
  if (url.startsWith("git://github.com/")) {
    url = url.replace("git://", "https://");
  }
  return url || undefined;
}

export function isOfficialPackage(name: string): boolean {
  return name.startsWith("@velocelab/");
}

export function isEligiblePluginName(name: string): boolean {
  return (
    name.startsWith("@velocelab/") ||
    name.startsWith("velocelab-plugin-") ||
    /^@[^/]+\/velocelab-plugin-/.test(name)
  );
}

/**
 * Determine whether an npm package manifest represents an installable Veloce Lab
 * (Yumeri) plugin rather than an internal helper library.
 */
export function isInstallablePlugin(pkg: Record<string, unknown>): boolean {
  const name = String(pkg.name ?? "").trim();
  if (!name || BLOCKED_PACKAGES.has(name) || HIDDEN_PACKAGES.has(name)) {
    return false;
  }
  const curated = CURATED_PACKAGES[name];
  if (curated?.hidden) return false;

  const manifest = (pkg.velocelab && typeof pkg.velocelab === "object"
    ? pkg.velocelab
    : undefined) as VelocelabManifest | undefined;
  if (manifest?.hidden) return false;

  const keywords = Array.isArray(pkg.keywords)
    ? pkg.keywords.map((k) => String(k).toLowerCase())
    : [];
  const peers = (pkg.peerDependencies && typeof pkg.peerDependencies === "object"
    ? pkg.peerDependencies
    : {}) as Record<string, string>;
  const deps = (pkg.dependencies && typeof pkg.dependencies === "object"
    ? pkg.dependencies
    : {}) as Record<string, string>;

  const hasYumeri = Boolean(peers.yumeri || deps.yumeri);
  const hasPluginKeyword = keywords.includes("velocelab-plugin") || keywords.includes("yumeri-plugin");
  const hasVelocelabMeta = Boolean(manifest);

  // Official @velocelab/* packages must depend on yumeri (excludes pure utility libs)
  if (isOfficialPackage(name)) {
    return hasYumeri || hasVelocelabMeta || Boolean(curated);
  }

  // Community packages must match naming convention or keyword AND declare yumeri / velocelab metadata
  return (isEligiblePluginName(name) || hasPluginKeyword) && (hasYumeri || hasVelocelabMeta || hasPluginKeyword);
}

export function toRegistryPackage(
  pkg: Record<string, unknown>,
  opts: { publishedAt?: string; downloadsMonthly?: number } = {},
): RegistryPackage {
  const name = String(pkg.name ?? "").trim();
  const version = String(pkg.version ?? "0.0.0").trim();
  const rawDesc = String(pkg.description ?? "").trim();
  const keywords = Array.isArray(pkg.keywords)
    ? pkg.keywords.map((k) => String(k).trim()).filter(Boolean)
    : [];
  const manifest = (pkg.velocelab && typeof pkg.velocelab === "object"
    ? pkg.velocelab
    : {}) as VelocelabManifest;
  const curated = CURATED_PACKAGES[name];
  const official = isOfficialPackage(name);

  const shortName = name.replace(/^@velocelab\//, "").replace(/^@[^/]+\/velocelab-plugin-/, "").replace(/^velocelab-plugin-/, "");
  const title: LocalizedText = {
    ...normalizeLocalized(manifest.title, shortName),
    ...(curated?.title ?? {}),
  };
  const description: LocalizedText = {
    ...normalizeLocalized(manifest.description, rawDesc),
    ...(curated?.description ?? {}),
  };

  const category = manifest.category ?? curated?.category ?? inferCategory(name, keywords);
  const peers = (pkg.peerDependencies && typeof pkg.peerDependencies === "object"
    ? pkg.peerDependencies
    : undefined) as Record<string, string> | undefined;

  return {
    name,
    version,
    title,
    description,
    category,
    icon: manifest.icon ?? curated?.icon,
    official,
    verified: Boolean(curated?.verified || (official && manifest.official !== false)),
    keywords,
    author: extractAuthor(pkg.author),
    license: typeof pkg.license === "string" ? pkg.license : undefined,
    homepage: typeof pkg.homepage === "string" ? pkg.homepage : undefined,
    repository: extractRepoUrl(pkg.repository),
    npmUrl: `https://www.npmjs.com/package/${name}`,
    publishedAt: opts.publishedAt,
    downloadsMonthly: opts.downloadsMonthly,
    peerDependencies: peers,
    depend: Array.isArray(manifest.depend) ? manifest.depend.map(String) : undefined,
  };
}

async function fetchJson<T>(url: string, timeoutMs = 12_000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "veloce-lab-registry/0.1.0 (+https://registry.veloce.flweb.cn)",
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function searchCandidateNames(npmRegistry: string): Promise<Map<string, { publishedAt?: string }>> {
  const candidates = new Map<string, { publishedAt?: string }>();
  const base = npmRegistry.replace(/\/+$/, "");

  await Promise.all(
    SEARCH_QUERIES.map(async (query) => {
      const url = `${base}/-/v1/search?text=${encodeURIComponent(query)}&size=250`;
      const data = await fetchJson<{
        objects?: Array<{ package?: { name?: string; date?: string } }>;
      }>(url);
      for (const obj of data?.objects ?? []) {
        const name = obj?.package?.name?.trim();
        if (!name) continue;
        if (BLOCKED_PACKAGES.has(name) || HIDDEN_PACKAGES.has(name)) continue;
        if (!candidates.has(name)) {
          candidates.set(name, { publishedAt: obj.package?.date });
        }
      }
    }),
  );

  return candidates;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  });
  await Promise.all(runners);
  return results;
}

export async function fetchSinglePackage(
  name: string,
  npmRegistry = DEFAULT_NPM_REGISTRY,
): Promise<RegistryPackage | null> {
  const base = npmRegistry.replace(/\/+$/, "");
  const encoded = encodeURIComponent(name);
  const manifest = await fetchJson<Record<string, unknown>>(`${base}/${encoded}/latest`);
  if (!manifest || !manifest.name) return null;
  if (BLOCKED_PACKAGES.has(String(manifest.name))) return null;
  return toRegistryPackage(manifest);
}

export async function buildRegistryIndex(npmRegistry = DEFAULT_NPM_REGISTRY): Promise<RegistryIndex> {
  const base = npmRegistry.replace(/\/+$/, "");
  const candidates = await searchCandidateNames(base);

  const entries = await mapWithConcurrency(
    [...candidates.entries()],
    6,
    async ([name, meta]): Promise<RegistryPackage | null> => {
      const encoded = encodeURIComponent(name);
      const manifest = await fetchJson<Record<string, unknown>>(`${base}/${encoded}/latest`);
      if (!manifest || !isInstallablePlugin(manifest)) return null;

      const dl = await fetchJson<{ downloads?: number }>(
        `https://api.npmjs.org/downloads/point/last-month/${encoded}`,
        5_000,
      );
      return toRegistryPackage(manifest, {
        publishedAt: meta.publishedAt,
        downloadsMonthly: typeof dl?.downloads === "number" ? dl.downloads : undefined,
      });
    },
  );

  const packages = entries
    .filter((item): item is RegistryPackage => Boolean(item))
    .sort((a, b) => {
      if (a.official !== b.official) return a.official ? -1 : 1;
      if (a.verified !== b.verified) return a.verified ? -1 : 1;
      return (b.downloadsMonthly ?? 0) - (a.downloadsMonthly ?? 0) || a.name.localeCompare(b.name);
    });

  return {
    version: 1,
    registry: "https://registry.veloce.flweb.cn",
    updatedAt: new Date().toISOString(),
    count: packages.length,
    packages,
  };
}
