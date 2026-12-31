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

// framework@1.0.0 declares chain-lib 2.38.3 exactly; chain-lib@latest is 2.58.0.
// `npm install` refuses (ERESOLVE) while chain-lib@latest is in the request.
const FAKE_NPM = `#!/usr/bin/env node
const fs = require("fs");
const [cmd, ...rest] = process.argv.slice(2);
const versions = { "framework": ["1.0.0"], "chain-lib": ["2.38.3", "2.58.0"] };
const split = (s) => { const at = s.lastIndexOf("@"); return at > 0 ? [s.slice(0, at), s.slice(at + 1)] : [s, "latest"]; };
if (cmd === "view") {
  const [name, range] = split(rest[0]);
  const field = rest[1];
  if (field === "versions") console.log(JSON.stringify(versions[name]));
  else if (field === "version") console.log(JSON.stringify(range === "latest" ? versions[name].at(-1) : range));
  else if (field === "dependencies" && name === "framework") console.log(JSON.stringify({ "chain-lib": process.env.FRAMEWORK_WANTS }));
  process.exit(0);
}
const specs = rest.filter((a) => !a.startsWith("--"));
fs.appendFileSync("npm-calls.log", specs.join(" ") + "\\n");
if (specs.includes("chain-lib@latest")) { console.error("npm error code ERESOLVE"); process.exit(1); }
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
for (const s of specs) { const [name, v] = split(s); pkg.dependencies[name] = v === "latest" ? versions[name].at(-1) : v; }
fs.writeFileSync("package.json", JSON.stringify(pkg));
const packages = {};
for (const [name, version] of Object.entries(pkg.dependencies)) packages["node_modules/" + name] = { version, ...(name === "framework" ? { dependencies: { "chain-lib": process.env.FRAMEWORK_WANTS } } : {}) };
fs.writeFileSync("package-lock.json", JSON.stringify({ packages }));
`;

function run(frameworkWants) {
  const dir = mkdtempSync(join(tmpdir(), "latest-"));
  writeFileSync(join(dir, "npm"), FAKE_NPM);
  chmodSync(join(dir, "npm"), 0o755);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t", dependencies: { "chain-lib": "2.38.3", framework: "1.0.0" } }));
  writeFileSync(join(dir, "package-lock.json"), JSON.stringify({ packages: {} }));
  const r = spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: "utf8", env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, FRAMEWORK_WANTS: frameworkWants, INJECT_DRIFT: "" } });
  return { r, dir };
}

test("a refused request is retried with the framework rule applied to it", { skip: process.platform === "win32" }, () => {
  const { r, dir } = run("2.38.3");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /framework rule: holding chain-lib at 2\.38\.3 instead of 2\.58\.0 \(framework wants 2\.38\.3\)/);
  assert.equal(readFileSync(join(dir, "npm-calls.log"), "utf8"), "chain-lib@latest framework@latest\nchain-lib@2.38.3 framework@latest\n");
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).dependencies, { "chain-lib": "2.38.3", framework: "1.0.0" });
});

test("a refused request that no declared range explains still fails", { skip: process.platform === "win32" }, () => {
  const { r, dir } = run("*");
  assert.notEqual(r.status, 0);
  assert.equal(readFileSync(join(dir, "npm-calls.log"), "utf8"), "chain-lib@latest framework@latest\n");
});
