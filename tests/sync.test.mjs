import test from "node:test";
import assert from "node:assert/strict";
import { isInstallablePlugin, toRegistryPackage } from "../src/sync.ts";

test("isInstallablePlugin accepts official yumeri plugins and excludes internal libs", () => {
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
