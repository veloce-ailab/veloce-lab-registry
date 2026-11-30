import { BLOCKED_PACKAGES, CURATED_PACKAGES, HIDDEN_PACKAGES, inferCategory } from "./curated.ts";
import type { LocalizedText, RegistryIndex, RegistryPackage, VelocelabManifest } from "./types.ts";

const DEFAULT_NPM_REGISTRY = "https://registry.npmjs.org";

// Search qualifiers currently return no matches on npm, while hyphenated
// queries also match generic "plugin" packages. Filter these terms locally.
const SEARCH_QUERIES = ["velocelab", "yumeri"];
const SEARCH_PAGE_SIZE = 250;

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

/**
 * Marketplace opt-in using metadata available in npm search results.
 * Official packages retain scope-based discovery for backwards compatibility.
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
    ? pkg.keywords.map((keyword) => String(keyword).trim().toLowerCase())
    : [];
  if (keywords.includes("velocelab-hidden")) return false;
  return isOfficialPackage(name) || keywords.includes("velocelab-plugin") || keywords.includes("yumeri-plugin");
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
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`npm request failed (${res.status}): ${url}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function searchPackages(npmRegistry: string): Promise<Map<string, RegistryPackage>> {
  const packages = new Map<string, RegistryPackage>();
  const base = npmRegistry.replace(/\/+$/, "");

  await Promise.all(
    SEARCH_QUERIES.map(async (query) => {
      let from = 0;
      while (true) {
        const url = `${base}/-/v1/search?text=${encodeURIComponent(query)}&size=${SEARCH_PAGE_SIZE}&from=${from}`;
        const data = await fetchJson<{
          total: number;
          objects: Array<{
            package?: Record<string, unknown> & {
              name?: string;
              date?: string;
              links?: { homepage?: string; repository?: string };
            };
            downloads?: { monthly?: number };
          }>;
        }>(url);
        if (!data || !Array.isArray(data.objects) || !Number.isInteger(data.total) || data.total < 0) {
          throw new Error(`Invalid npm search response: ${query} (from=${from})`);
        }
        if (data.objects.length === 0 && from < data.total) {
          throw new Error(`Incomplete npm search response: ${query} (from=${from})`);
        }
        for (const obj of data.objects) {
          const pkg = obj.package;
          const name = pkg?.name?.trim();
          if (!name || !pkg) continue;
          if (!isInstallablePlugin(pkg)) continue;
          if (!packages.has(name)) {
            packages.set(name, toRegistryPackage({
              ...pkg,
              homepage: pkg.links?.homepage,
              repository: pkg.links?.repository,
            }, {
              publishedAt: pkg.date,
              downloadsMonthly: typeof obj.downloads?.monthly === "number" ? obj.downloads.monthly : undefined,
            }));
          }
        }
        from += data.objects.length;
        if (from >= data.total) break;
      }
    }),
  );

  return packages;
}

export async function fetchSinglePackage(
  name: string,
  npmRegistry = DEFAULT_NPM_REGISTRY,
): Promise<RegistryPackage | null> {
  const base = npmRegistry.replace(/\/+$/, "");
  const encoded = encodeURIComponent(name);
  const manifest = await fetchJson<Record<string, unknown>>(`${base}/${encoded}/latest`);
  if (!manifest || !isInstallablePlugin(manifest)) return null;
  return toRegistryPackage(manifest);
}

export async function buildRegistryIndex(npmRegistry = DEFAULT_NPM_REGISTRY): Promise<RegistryIndex> {
  const entries = await searchPackages(npmRegistry);
  const packages = [...entries.values()]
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
