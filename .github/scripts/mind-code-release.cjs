const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const { createRequire } = require("node:module");
const path = require("node:path");
const { gunzipSync } = require("node:zlib");

function versionParts(version) {
  assert.match(version, /^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/);
  const parts = version.split(".").map(Number);
  assert.ok(
    parts.every((part) => part <= 65535),
    "Version exceeds Windows version limits",
  );
  return parts;
}

function updateFiles(version) {
  versionParts(version);
  const installer = `Mind-Code-${version}-x64.exe`;
  return [installer, installer + ".blockmap", "latest.yml"];
}

async function verifyUpdate(directory, version) {
  const [installer, map, metadata] = updateFiles(version);
  const yaml = createRequire(path.resolve(__dirname, "../../apps/server/package.json"))("yaml");
  const manifest = yaml.parse(fs.readFileSync(path.join(directory, metadata), "utf8"));
  const file = path.join(directory, installer);
  const size = fs.statSync(file).size;
  const hash = crypto.createHash("sha512");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  const sha512 = hash.digest("base64");
  assert.ok(size > 0);
  assert.equal(manifest.version, version);
  assert.equal(manifest.path, installer);
  assert.equal(manifest.sha512, sha512);
  assert.equal(manifest.files.length, 1);
  const entry = manifest.files[0];
  assert.equal(entry.url, installer);
  assert.equal(entry.size, size);
  assert.equal(entry.sha512, sha512);
  const blockmap = JSON.parse(gunzipSync(fs.readFileSync(path.join(directory, map))));
  assert.equal(blockmap.files.length, 1);
  const blocks = blockmap.files[0];
  assert.equal(blocks.checksums.length, blocks.sizes.length);
  assert.equal(
    blocks.sizes.reduce((sum, bytes) => sum + bytes, 0),
    size,
  );
}

async function latestParts(github, repo) {
  const latest = await github.rest.repos.getLatestRelease(repo).catch((error) => {
    if (error.status !== 404) throw error;
  });
  return latest ? versionParts(latest.data.tag_name.replace(/^v/, "")) : undefined;
}

function higher(parts, prior) {
  const index = parts.findIndex((part, i) => part !== prior[i]);
  return index >= 0 && parts[index] > prior[index];
}

async function nextVersion(github, repo, base) {
  const source = versionParts(base);
  const prior = await latestParts(github, repo);
  const parts = prior && higher(prior, source) ? prior : source;
  for (let i = 2; i >= 0; i--) {
    if (parts[i] < 65535) {
      parts[i]++;
      return parts.join(".");
    }
    parts[i] = 0;
  }
  throw new Error("No higher Windows version is available");
}

async function publishUpdate({ github, context, core, token, version }) {
  const parts = versionParts(version);
  const tag = "v" + version;
  const repo = context.repo;
  const prior = await latestParts(github, repo);
  if (prior) {
    assert.ok(higher(parts, prior), `Choose a version higher than v${prior.join(".")}`);
  }
  const existing = await github.rest.git.getRef({ ...repo, ref: "tags/" + tag }).catch((error) => {
    if (error.status !== 404) throw error;
  });
  assert.ok(!existing, `Tag ${tag} already exists`);
  await require("./publish-release.cjs").publishRelease({
    github,
    context,
    core,
    token,
    release: {
      channel: "stable",
      tag,
      target: context.sha,
      name: "Mind Code " + version,
      notesFile: "release-notes.md",
      isPrerelease: false,
      files: updateFiles(version).map((file) => "release/" + file),
    },
  });
}

module.exports = { nextVersion, updateFiles, verifyUpdate, publishUpdate };
