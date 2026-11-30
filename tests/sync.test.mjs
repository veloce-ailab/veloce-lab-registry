import test from "node:test";
import assert from "node:assert/strict";
import { buildRegistryIndex, fetchSinglePackage, isInstallablePlugin, toRegistryPackage } from "../src/sync.ts";

test("marketplace metadata accepts official packages and community opt-ins, with exclusions taking precedence", () => {
  assert.equal(
    isInstallablePlugin({
      name: "@velocelab/device-ssh",
      peerDependencies: { yumeri: "^3.0.0" },
    }),
    true,
  );
  assert.equal(
    isInstallablePlugin({
      name: "@velocelab/database-core",
      peerDependencies: { yumeri: "^3.0.0" },
    }),
    false,
  );
  assert.equal(isInstallablePlugin({ name: "@velocelab/new-plugin" }), true);
  assert.equal(isInstallablePlugin({ name: "custom-integration", keywords: ["VELOcELAB-PLUGIN"] }), true);
  assert.equal(isInstallablePlugin({ name: "custom-integration", keywords: ["yumeri-plugin"] }), true);
  assert.equal(isInstallablePlugin({ name: "velocelab-plugin-unregistered" }), false);
  assert.equal(isInstallablePlugin({ name: "@someone/velocelab-plugin-unregistered", peerDependencies: { yumeri: "*" } }), false);
  assert.equal(isInstallablePlugin({ name: "@velocelab/hidden", keywords: ["velocelab-plugin", "velocelab-hidden"] }), false);
  assert.equal(isInstallablePlugin({ name: "custom-integration", keywords: ["velocelab-plugin"], velocelab: { hidden: true } }), false);
  assert.equal(
    isInstallablePlugin({
      name: "velocelab-plugin-notion",
      keywords: ["velocelab-plugin"],
      peerDependencies: { yumeri: "^3.0.0" },
    }),
    true,
  );
  assert.equal(
    isInstallablePlugin({
      name: "random-unrelated-lib",
      keywords: ["utils"],
    }),
    false,
  );
});

test("toRegistryPackage merges curated metadata and package.json manifest", () => {
  const pkg = toRegistryPackage(
    {
      name: "@velocelab/device-ssh",
      version: "0.1.0",
      description: "SSH remote device",
      author: { name: "Veloce Lab" },
      license: "MIT",
      peerDependencies: { yumeri: "^3.0.0" },
    },
    { downloadsMonthly: 120 },
  );

  assert.equal(pkg.name, "@velocelab/device-ssh");
  assert.equal(pkg.official, true);
  assert.equal(pkg.verified, true);
  assert.equal(pkg.category, "device");
  assert.equal(pkg.title.zh, "SSH 远程设备");
  assert.equal(pkg.downloadsMonthly, 120);
});

test("discovery paginates, deduplicates, and builds cards using only search metadata", async (t) => {
  const official = { package: { name: "@velocelab/sidebar", version: "0.1.4", description: "Sidebar plugin", date: "2026-11-29T00:00:00Z", links: { homepage: "https://example.com", repository: "git+https://github.com/example/sidebar.git" } }, downloads: { monthly: 330 } };
  const community = { package: { name: "@community/velocelab-plugin-example", keywords: ["velocelab-plugin"] } };
  const keywordOnly = { package: { name: "custom-integration", keywords: ["yumeri-plugin"] } };
  const firstPage = [official, ...Array.from({ length: 249 }, (_, i) => ({ package: { name: `unrelated-${i}` } }))];
  const searches = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    assert.equal(url.origin, "https://npm.example");
    if (url.pathname === "/-/v1/search") {
      const query = url.searchParams.get("text");
      const from = Number(url.searchParams.get("from"));
      assert.equal(url.searchParams.get("size"), "250");
      searches.push([query, from]);
      if (query === "velocelab") {
        return Response.json({ total: 253, objects: from === 0 ? firstPage : [community, official, { package: { name: "@velocelab/database-core" } }] });
      }
      assert.equal(query, "yumeri");
      return Response.json({ total: 2, objects: [keywordOnly, official] });
    }
    assert.fail(`Index builds must not fetch individual packages: ${url}`);
  });

  const index = await buildRegistryIndex("https://npm.example/");
  assert.equal(index.count, 3);
  assert.deepEqual(new Set(index.packages.map((p) => p.name)), new Set([official.package.name, community.package.name, keywordOnly.package.name]));
  assert.equal(searches.length, 3);
  assert.deepEqual(searches.filter(([q]) => q === "velocelab"), [["velocelab", 0], ["velocelab", 250]]);
  assert.equal(index.packages[0].name, official.package.name);
  assert.equal(index.packages[0].downloadsMonthly, 330);
  assert.equal(index.packages[0].publishedAt, official.package.date);
  assert.equal(index.packages[0].version, "0.1.4");
  assert.equal(index.packages[0].description.en, "Sidebar plugin");
  assert.equal(index.packages[0].homepage, "https://example.com");
  assert.equal(index.packages[0].repository, "https://github.com/example/sidebar");
  assert.equal(index.packages.find((p) => p.name === community.package.name).downloadsMonthly, undefined);
});

test("failed or truncated search pages reject the rebuild instead of publishing a partial index", async (t) => {
  for (const response of [
    () => new Response("rate limited", { status: 429 }),
    () => new Response("not found", { status: 404 }),
    () => Response.json({ total: 1, objects: [] }),
    () => Response.json({ error: "invalid search payload" }),
    () => new Response("invalid json"),
  ]) {
    t.mock.method(globalThis, "fetch", async () => response());
    await assert.rejects(buildRegistryIndex("https://npm.example"));
    t.mock.restoreAll();
  }
});

test("a registry larger than the free Worker subrequest limit needs only search requests", async (t) => {
  let requests = 0;
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    requests++;
    assert.equal(url.pathname, "/-/v1/search");
    const objects = url.searchParams.get("text") === "velocelab"
      ? Array.from({ length: 75 }, (_, i) => ({ package: { name: `@velocelab/plugin-${i}`, version: "1.0.0" } }))
      : [];
    return Response.json({ total: objects.length, objects });
  });
  const index = await buildRegistryIndex("https://npm.example");
  assert.equal(index.count, 75);
  assert.equal(requests, 2);
});

test("single-package lookup provides full metadata and enforces opt-in and hiding", async (t) => {
  let manifest = { name: "custom-plugin", version: "1.0.0", keywords: ["velocelab-plugin"], peerDependencies: { yumeri: "^3.0.0" }, velocelab: { title: "Custom title", category: "tool", depend: ["@velocelab/tools"] } };
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    assert.equal(url.pathname, "/custom-plugin/latest");
    return manifest ? Response.json(manifest) : new Response("not found", { status: 404 });
  });
  const pkg = await fetchSinglePackage("custom-plugin", "https://npm.example");
  assert.equal(pkg.title.en, "Custom title");
  assert.deepEqual(pkg.peerDependencies, { yumeri: "^3.0.0" });
  assert.deepEqual(pkg.depend, ["@velocelab/tools"]);
  manifest.velocelab.hidden = true;
  assert.equal(await fetchSinglePackage("custom-plugin", "https://npm.example"), null);
  manifest = { name: "custom-plugin" };
  assert.equal(await fetchSinglePackage("custom-plugin", "https://npm.example"), null);
  manifest = null;
  assert.equal(await fetchSinglePackage("custom-plugin", "https://npm.example"), null);
});
