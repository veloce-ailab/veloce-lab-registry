import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

test("package endpoint fetches full metadata without loading or rebuilding the index", async (t) => {
  let requests = 0;
  t.mock.method(globalThis, "fetch", async (input) => {
    requests++;
    assert.equal(input, "https://npm.example/%40velocelab%2Fexample/latest");
    return Response.json({
      name: "@velocelab/example",
      version: "1.2.3",
      peerDependencies: { yumeri: "^3.0.0" },
      velocelab: { title: "Full metadata", depend: ["@velocelab/tools"] },
    });
  });
  const response = await worker.fetch(new Request("https://registry.example/v1/packages/@velocelab/example"), {
    NPM_REGISTRY: "https://npm.example",
    REGISTRY_KV: { get() { assert.fail("Single-package lookup must not load the index"); } },
  }, {});
  assert.equal(response.status, 200);
  const pkg = await response.json();
  assert.equal(pkg.title.en, "Full metadata");
  assert.deepEqual(pkg.peerDependencies, { yumeri: "^3.0.0" });
  assert.deepEqual(pkg.depend, ["@velocelab/tools"]);
  assert.equal(requests, 1);
});

test("a failed scheduled refresh never writes a partial index", async (t) => {
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    if (url.searchParams.get("text") === "velocelab") {
      return Response.json({ total: 1, objects: [{ package: { name: "@velocelab/sidebar" } }] });
    }
    return new Response("rate limited", { status: 429 });
  });
  let refresh;
  await worker.scheduled({}, {
    REGISTRY_KV: { put() { assert.fail("Failed refresh must preserve the previous index"); } },
  }, { waitUntil(promise) { refresh = promise; } });
  await assert.rejects(refresh, /429/);
});
