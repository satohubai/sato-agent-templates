// The latest lane when npm refuses the first request. A stand-in `npm` on PATH
// plays the registry and the refusal, so nothing is installed and no network is used.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./resolve-latest.mjs", import.meta.url));

// FAKE_REGISTRY: { name: { version: { dependencies, peerDependencies } } }, newest
// version last. Ranges are exact ("1.0.0") or a major ("^5"). `npm install`
// refuses (ERESOLVE) a tree where one direct dependency breaks another's range,
// or a request naming a spec in FAKE_REFUSE. FAKE_NEW_LOCK adds entries to the lockfile
// it writes; `npm view` of a spec in FAKE_VIEW_FAIL errors.
const FAKE_NPM = `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
const [cmd, ...rest] = args;
const registry = JSON.parse(process.env.FAKE_REGISTRY);
const split = (s) => { const at = s.lastIndexOf("@"); return at > 0 ? [s.slice(0, at), s.slice(at + 1)] : [s, "latest"]; };
const ok = (v, range) => (range[0] === "^" ? v.split(".")[0] === range.slice(1) : v === range);
const latest = (name) => Object.keys(registry[name]).at(-1);
if (cmd === "view") {
  if (JSON.parse(process.env.FAKE_VIEW_FAIL).includes(rest[0])) process.exit(1);
  const [name, range] = split(rest[0]);
  const field = rest[1];
  const version = range === "latest" ? latest(name) : range;
  if (field === "versions") console.log(JSON.stringify(Object.keys(registry[name])));
  else if (field === "version") console.log(JSON.stringify(range === "latest" ? version : Object.keys(registry[name]).filter((v) => ok(v, range))));
  else if (registry[name][version]?.[field]) console.log(JSON.stringify(registry[name][version][field]));
  process.exit(0);
}
fs.appendFileSync("npm-calls.log", JSON.stringify(args) + "\\n");
const refuse = () => { console.error("npm error code ERESOLVE"); process.exit(1); };
const specs = rest.filter((a) => !a.startsWith("--"));
if (specs.some((s) => JSON.parse(process.env.FAKE_REFUSE).includes(s))) refuse();
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const group = args.includes("--save-dev") ? "devDependencies" : "dependencies";
for (const s of specs) { const [name, v] = split(s); pkg[group][name] = v === "latest" ? latest(name) : v; }
const all = { ...pkg.dependencies, ...pkg.devDependencies };
const packages = {};
for (const [name, version] of Object.entries(all)) {
  const meta = registry[name][version];
  for (const [other, range] of Object.entries({ ...meta.dependencies, ...meta.peerDependencies })) if (all[other] && !ok(all[other], range)) refuse();
  packages["node_modules/" + name] = { version, ...meta };
}
fs.writeFileSync("package.json", JSON.stringify(pkg));
fs.writeFileSync("package-lock.json", JSON.stringify({ packages: { ...packages, ...JSON.parse(process.env.FAKE_NEW_LOCK) } }));
`;

function run({ registry, dependencies, devDependencies = {}, lock = {}, newLock = {}, refuse = [], viewFail = [] }) {
  const dir = mkdtempSync(join(tmpdir(), "latest-"));
  writeFileSync(join(dir, "npm"), FAKE_NPM);
  chmodSync(join(dir, "npm"), 0o755);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t", dependencies, devDependencies }));
  writeFileSync(join(dir, "package-lock.json"), JSON.stringify({ packages: lock }));
  const r = spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: "utf8", env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, FAKE_REGISTRY: JSON.stringify(registry), FAKE_REFUSE: JSON.stringify(refuse), FAKE_NEW_LOCK: JSON.stringify(newLock), FAKE_VIEW_FAIL: JSON.stringify(viewFail), INJECT_DRIFT: "" } });
  const calls = readFileSync(join(dir, "npm-calls.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  // Every install, the first try and the retry alike, keeps install scripts off.
  for (const call of calls) assert.ok(call.includes("--ignore-scripts"), `npm ${call.join(" ")}`);
  return {
    r,
    installs: calls.map((c) => c.slice(1).filter((a) => !a.startsWith("--")).join(" ")),
    pkg: JSON.parse(readFileSync(join(dir, "package.json"), "utf8")),
  };
}

const posix = { skip: process.platform === "win32" };

// chain-lib@latest is 2.58.0; framework@1.0.0 may or may not declare the older one.
const chain = (wants) => ({
  framework: { "1.0.0": wants ? { dependencies: { "chain-lib": wants } } : {} },
  "chain-lib": { "2.38.3": {}, "2.58.0": {} },
});
const CHAIN_DEPS = { "chain-lib": "2.38.3", framework: "1.0.0" };

test("a refused request is retried with the framework rule applied to it", posix, () => {
  const { r, installs, pkg } = run({ registry: chain("2.38.3"), dependencies: CHAIN_DEPS });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /framework rule: holding chain-lib at 2\.38\.3 instead of 2\.58\.0 \(framework wants 2\.38\.3\)/);
  assert.deepEqual(installs, ["chain-lib@latest framework@latest", "chain-lib@2.38.3 framework@latest"]);
  assert.deepEqual(pkg.dependencies, CHAIN_DEPS);
});

test("a refused request that no declared range explains still fails", posix, () => {
  const { r, installs } = run({ registry: chain(null), dependencies: CHAIN_DEPS, refuse: ["chain-lib@latest"] });
  assert.notEqual(r.status, 0);
  assert.deepEqual(installs, ["chain-lib@latest framework@latest"]);
});

test("a hold that only a range in the old lockfile asked for fails with the first error", posix, () => {
  const lock = { "node_modules/helper": { version: "1.0.0", peerDependencies: { "chain-lib": "2.38.3" } } };
  const { r, installs } = run({ registry: chain(null), dependencies: CHAIN_DEPS, lock, refuse: ["chain-lib@latest"] });
  assert.notEqual(r.status, 0, r.stdout);
  assert.match(r.stderr, /Command failed: npm install chain-lib@latest framework@latest/);
  assert.match(r.stdout, /could not confirm that the new tree holds chain-lib below 2\.58\.0/);
  assert.deepEqual(installs, ["chain-lib@latest framework@latest", "chain-lib@2.38.3 framework@latest"]);
});

test("a version lookup that fails after the retry does not count as a hold", posix, () => {
  const lock = { "node_modules/helper": { version: "1.0.0", peerDependencies: { "chain-lib": "2.38.3" } } };
  const newLock = { "node_modules/helper": { version: "2.0.0", peerDependencies: { "chain-lib": "^2" } } };
  const { r, installs } = run({ registry: chain(null), dependencies: CHAIN_DEPS, lock, newLock, refuse: ["chain-lib@latest"], viewFail: ["chain-lib@^2"] });
  assert.notEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /could not confirm that the new tree holds chain-lib below 2\.58\.0/);
  assert.equal(installs.length, 2);
});

test("the devDependencies retry reads the versions the dependencies retry installed", posix, () => {
  // host keeps framework at 1.0.0 (typescript ^5); framework@latest would take ^6.
  const registry = {
    framework: { "1.0.0": { peerDependencies: { typescript: "^5" } }, "2.0.0": { peerDependencies: { typescript: "^6" } } },
    host: { "1.0.0": { dependencies: { framework: "1.0.0" } } },
    typescript: { "5.9.3": {}, "6.0.0": {}, "7.0.0": {} },
  };
  const { r, installs, pkg } = run({ registry, dependencies: { framework: "1.0.0", host: "1.0.0" }, devDependencies: { typescript: "5.9.3" } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(installs, ["framework@latest host@latest", "framework@1.0.0 host@latest", "typescript@latest", "typescript@5.9.3"]);
  assert.deepEqual(pkg.devDependencies, { typescript: "5.9.3" });
});
