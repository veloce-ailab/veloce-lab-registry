export type PluginCategory =
  | "device"
  | "adapter"
  | "chat"
  | "channel"
  | "tool"
  | "ui"
  | "auth"
  | "storage"
  | "other";

export interface LocalizedText {
  zh?: string;
  en?: string;
  ja?: string;
}

/** Optional `velocelab` metadata block inside a plugin's package.json */
export interface VelocelabManifest {
  title?: string | LocalizedText;
  description?: string | LocalizedText;
  category?: PluginCategory;
  icon?: string;
  official?: boolean;
  hidden?: boolean;
  depend?: string[];
  minYumeri?: string;
  minDashboard?: string;
}

export interface RegistryPackage {
  name: string;
  version: string;
  title: LocalizedText;
  description: LocalizedText;
  category: PluginCategory;
  icon?: string;
  official: boolean;
  verified: boolean;
  keywords: string[];
  author?: string;
  license?: string;
  homepage?: string;
  repository?: string;
  npmUrl: string;
  publishedAt?: string;
  downloadsMonthly?: number;
  peerDependencies?: Record<string, string>;
  depend?: string[];
}

export interface RegistryIndex {
  version: 1;
  registry: string;
  updatedAt: string;
  count: number;
  packages: RegistryPackage[];
}

export interface Env {
  REGISTRY_KV?: KVNamespace;
  NPM_REGISTRY?: string;
  INDEX_CACHE_TTL?: string;
  REFRESH_TOKEN?: string;
}
