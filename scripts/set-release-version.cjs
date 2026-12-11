#!/usr/bin/env node

const fs = require("node:fs");
const path = require("node:path");

const version = String(process.argv[2] || "").trim();
if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) {
  console.error("Usage: node scripts/set-release-version.cjs <semver>");
  process.exit(1);
}

const root = path.resolve(__dirname, "..");
const manifestPath = path.join(root, "custom_components", "guest_access", "manifest.json");

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
manifest.version = version;
fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
