// oxlint-disable effecttsgo/node-builtin-import -- bounded source reads need O_NOFOLLOW and O_NONBLOCK
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

const maxFileBytes = 512 * 1024;
const maxDirectories = 72;
const maxDepth = 6;
const maxDigestSources = 400;
const readConcurrency = 6;

const skippedNames =
  /^(?:node_modules|vendor|dist|out|build|target|coverage|__pycache__|obj|pods|bower_components|storage|logs?|uploads?|private|backups?)$/i;
const sensitiveName =
  /(?:^|[._ -])(?:secrets?|credentials?|passwords?|passwds?|private[-_. ]?keys?|api[-_. ]?keys?|service[-_. ]?accounts?|tokens?|id[-_. ]?(?:rsa|dsa|ecdsa|ed25519))(?:$|[._ -])/i;
const windowsDevice = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
const unsafeFile =
  /(?:^|\/)(?:auth\.json|local\.settings\.json|kubeconfig|dockerconfigjson)$|\.(?:pem|key|p12|pfx|jks|keystore|kdbx|tfstate|tfvars|sqlite[\d-]*|db|dump|bak|lock|exe|dll|wasm|class|jar|zip|gz|7z|rar|png|jpe?g|webp|gif|svg|mp[34]|mov|wav|pdf)$/i;
const lineSuffix = /:[1-9]\d{0,8}(?:-[1-9]\d{0,8})?$/;

function safeSegment(segment: string) {
  return (
    /^[\p{L}\p{N}_@()[\]-][\p{L}\p{N}\p{M}_@()[\]. -]*$/u.test(segment) &&
    !/[. ]$/.test(segment) &&
    !skippedNames.test(segment) &&
    !sensitiveName.test(segment) &&
    !windowsDevice.test(segment)
  );
}

export function safeSource(relative: string): boolean {
  if (relative.length > 240 || /\p{C}/u.test(relative)) return false;
  const file = relative.replace(lineSuffix, "");
  return !unsafeFile.test(file) && file.split("/").every(safeSegment);
}

async function canonicalRoot(workspaceRoot: string) {
  try {
    const root = NodePath.resolve(workspaceRoot);
    if ((await NodeFSP.lstat(root)).isDirectory()) return await NodeFSP.realpath(root);
  } catch {
    return undefined;
  }
}

async function readSource(root: string, relative: string) {
  let file = root;
  const segments = relative.split("/");
  const name = segments.pop()!;
  try {
    for (const segment of segments) {
      file = NodePath.join(file, segment);
      if (!(await NodeFSP.lstat(file)).isDirectory()) return;
    }
    file = NodePath.join(file, name);
    const before = await NodeFSP.lstat(file);
    if (
      !before.isFile() ||
      before.nlink !== 1 ||
      before.size > maxFileBytes ||
      (await NodeFSP.realpath(file)) !== file
    ) {
      return;
    }
    // The handle identity guards systems without O_NOFOLLOW and catches replaced parent paths.
    const handle = await NodeFSP.open(
      file,
      NodeFS.constants.O_RDONLY |
        (NodeFS.constants.O_NOFOLLOW ?? 0) |
        (NodeFS.constants.O_NONBLOCK ?? 0),
    );
    try {
      const opened = await handle.stat();
      if (
        !opened.isFile() ||
        opened.nlink !== 1 ||
        opened.dev !== before.dev ||
        opened.ino !== before.ino ||
        opened.size > maxFileBytes ||
        (await NodeFSP.realpath(file)) !== file
      ) {
        return;
      }
      const buffer = Buffer.alloc(opened.size + 1);
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
        if (bytesRead === 0) break;
        offset += bytesRead;
      }
      const after = await handle.stat();
      if (
        offset !== opened.size ||
        after.mtimeMs !== opened.mtimeMs ||
        after.ctimeMs !== opened.ctimeMs
      ) {
        return;
      }
      return buffer.subarray(0, offset);
    } finally {
      await handle.close();
    }
  } catch {
    return undefined;
  }
}

const digest = (data: Buffer | string) =>
  NodeCrypto.createHash("sha256").update(data).digest("hex");

export async function sourceDigests(
  rootPath: string,
  sources: readonly string[],
): Promise<Record<string, string>> {
  const root = await canonicalRoot(rootPath);
  if (!root) return {};
  const requested = new Map<string, string[]>();
  for (const source of new Set(sources.slice(0, maxDigestSources))) {
    if (!safeSource(source)) continue;
    const file = source.replace(lineSuffix, "");
    const references = requested.get(file);
    if (references) references.push(source);
    else requested.set(file, [source]);
  }

  const files = [...requested];
  const results: Array<[string, string]> = [];
  for (let offset = 0; offset < files.length; offset += readConcurrency) {
    const batch = await Promise.all(
      files.slice(offset, offset + readConcurrency).map(async ([file, references]) => {
        const data = await readSource(root, file);
        if (!data) return [];
        const hash = digest(data);
        return references.map((ref): [string, string] => [ref, hash]);
      }),
    );
    for (const matches of batch) results.push(...matches);
  }
  return Object.fromEntries(results);
}

const manifestTopics = new Map([
  ["package.json", "javascript typescript node"],
  ["pnpm-workspace.yaml", "javascript typescript pnpm monorepo"],
  ["lerna.json", "javascript typescript monorepo"],
  ["nx.json", "javascript typescript nx monorepo"],
  ["turbo.json", "javascript typescript turborepo monorepo"],
  ["deno.json", "javascript typescript deno"],
  ["deno.jsonc", "javascript typescript deno"],
  ["pyproject.toml", "python"],
  ["requirements.txt", "python"],
  ["pipfile", "python"],
  ["setup.py", "python"],
  ["setup.cfg", "python"],
  ["go.mod", "go"],
  ["go.work", "go monorepo"],
  ["cargo.toml", "rust"],
  ["pom.xml", "java maven"],
  ["build.gradle", "java kotlin gradle"],
  ["build.gradle.kts", "java kotlin gradle"],
  ["settings.gradle", "java kotlin gradle monorepo"],
  ["settings.gradle.kts", "java kotlin gradle monorepo"],
  ["build.sbt", "scala sbt"],
  ["gemfile", "ruby"],
  ["composer.json", "php"],
  ["package.swift", "swift"],
  ["pubspec.yaml", "dart flutter"],
  ["mix.exs", "elixir"],
  ["cmakelists.txt", "c cpp cmake"],
  ["meson.build", "c cpp meson"],
  ["makefile", "build"],
  ["justfile", "build"],
  ["dockerfile", "docker build"],
  ["docker-compose.yml", "docker deploy"],
  ["docker-compose.yaml", "docker deploy"],
  ["compose.yml", "docker deploy"],
  ["compose.yaml", "docker deploy"],
]);

const knownDependencies = [
  "@angular/core",
  "@nestjs/core",
  "@playwright/test",
  "@prisma/client",
  "@sveltejs/kit",
  "@tanstack/react-query",
  "astro",
  "electron",
  "expo",
  "express",
  "fastify",
  "hono",
  "jest",
  "knex",
  "next",
  "nuxt",
  "react",
  "react-native",
  "svelte",
  "typescript",
  "vite",
  "vitest",
  "vue",
];

function packageDetails(data: Buffer) {
  try {
    const value: unknown = JSON.parse(data.toString("utf8"));
    if (!value || typeof value !== "object") return [];
    const pkg = value as Record<string, unknown>;
    const details = knownDependencies.flatMap((name) => {
      for (const group of [pkg.dependencies, pkg.devDependencies, pkg.peerDependencies]) {
        if (!group || typeof group !== "object") continue;
        const version = (group as Record<string, unknown>)[name];
        if (typeof version !== "string") continue;
        const major = /^[~^]?(\d{1,3})(?:\.|$)/.exec(version)?.[1];
        return [major ? `${name} ${major}` : name];
      }
      return [];
    });
    if (pkg.scripts && typeof pkg.scripts === "object") {
      const scripts = pkg.scripts as Record<string, unknown>;
      for (const name of ["test", "test:contract", "test:ci", "test:integration", "test:e2e"]) {
        if (typeof scripts[name] === "string") details.push(name);
      }
    }
    return details;
  } catch {
    return [];
  }
}

const sourceExtension =
  /\.(?:[cm]?[jt]sx?|vue|svelte|py|go|rs|java|kt|kts|cs|fs|swift|c|cc|cpp|h|hpp|rb|php|exs?|scala|dart|lua|sh|sql)$/i;
const documentationExtension = /\.(?:mdx?|rst|adoc|asciidoc|org)$/;
const testDirectory = /^(?:tests?|__tests__|specs?|e2e)$/i;
const docDirectory = /^(?:docs?|documentation|adr|rfcs?|guides?|handbook)$/i;
const workspaceDirectory = /^(?:apps|packages|services|libs|modules|components|crates|projects)$/i;
const preferredDirectory = /^(?:app|cmd|src|api|backend|front(?:end)?|web|mobile|server|client)$/i;
const guideName = /^(?:agents|claude|gemini|contributors?|contributing)\./;
const exampleTestName = /(?:^|[._-])(?:test|spec)[._-]|(?:Tests?|Specs?)\.(?:cs|fs|java|kt|swift)$/;
const entryName =
  /^(?:main|index|app|application|server|router|routes|program|startup|manage|wsgi|asgi|lib|mod)\./;
const docTopics = [
  [/^(?:systemdesign|system[-_. ]design|design[-_. ]system)$/, "interface design"],
  [/(?:^|[-_. ])(?:archit(?:ecture|etura)|adr)(?:$|[-_. ])/, "architecture"],
  [/(?:^|[-_. ])(?:migration|migracao|progress|progresso)(?:$|[-_. ])/, "migration"],
  [/(?:^|[-_. ])(?:security|seguranca|permissions?|permissoes)(?:$|[-_. ])/, "security"],
  [
    /(?:^|[-_. ])(?:deploy(?:ment)?|operations?|runbook|setup|install(?:ation)?)(?:$|[-_. ])/,
    "operations",
  ],
] as const;

const categoryLimits = { manifest: 16, guide: 8, docs: 14, test: 16, entry: 10 };
type Category = keyof typeof categoryLimits;
type Candidate = {
  source: string;
  category: Category;
  priority: number;
  summary: string;
  topics: string;
};

function classify(source: string, originalName: string): Candidate | undefined {
  const name = originalName.toLowerCase();
  const parents = source.split("/").slice(0, -1);
  const atRoot = parents.length === 0;
  const candidate = (category: Category, priority: number, summary: string, topics: string) => ({
    source,
    category,
    priority,
    summary,
    topics,
  });
  const manifest =
    manifestTopics.get(name) ?? (/\.(?:slnx?|[cf]sproj|vbproj)$/.test(name) ? "dotnet" : undefined);
  if (manifest)
    return candidate(
      "manifest",
      atRoot ? 0 : 1,
      `Manifesto de projeto (${manifest.split(" ")[0]})`,
      `stack ${manifest}`,
    );
  if (documentationExtension.test(name)) {
    if (guideName.test(name))
      return candidate("guide", atRoot ? 0 : 1, "Guia de trabalho do projeto", "guide");
    if (/^readme\./.test(name))
      return candidate("guide", atRoot ? 0 : 2, "Visão geral do projeto ou módulo", "guide");
    const stem = name.replace(documentationExtension, "");
    const theme = docTopics.find(([pattern]) => pattern.test(stem))?.[1];
    const design = /(?:system[-_. ]?design|design[-_. ]system)/.test(stem);
    const summary = design ? "Guia de design da interface" : "Documentação do projeto";
    return candidate(
      "docs",
      theme || design || parents.some((part) => docDirectory.test(part)) ? 0 : 1,
      summary,
      theme ? `docs ${theme}` : "docs",
    );
  }
  if (/^(?:openapi|swagger)\.(?:ya?ml|json)$/.test(name)) {
    return candidate("docs", 0, "Especificação da API", "docs api contract");
  }
  if (!sourceExtension.test(name)) return;
  if (
    exampleTestName.test(name) ||
    exampleTestName.test(originalName) ||
    parents.some((part) => testDirectory.test(part))
  ) {
    return candidate(
      "test",
      exampleTestName.test(name) || exampleTestName.test(originalName) ? 0 : 1,
      "Teste do projeto",
      "test",
    );
  }
  if (entryName.test(name) || /application\.(?:java|kt)$/.test(name)) {
    return candidate(
      "entry",
      /^(?:index|lib|mod)\./.test(name) ? 1 : 0,
      "Ponto de entrada do código",
      "code",
    );
  }
  if (/\.(?:service|controller|routes?)\.[cm]?[jt]sx?$/.test(name)) {
    return candidate("entry", 2, "Implementação do projeto", "code");
  }
}

function comparePaths(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

async function directoryEntries(root: string, directory: string) {
  const full = NodePath.join(root, directory);
  const entries: NodeFS.Dirent[] = [];
  try {
    if (!(await NodeFSP.lstat(full)).isDirectory() || (await NodeFSP.realpath(full)) !== full)
      return entries;
    const handle = await NodeFSP.opendir(full);
    for await (const entry of handle) {
      entries.push(entry);
      if (entries.length === (directory ? 160 : 512)) break;
    }
  } catch {
    return entries;
  }
  return entries;
}

async function discover(root: string) {
  const candidates: Candidate[] = [];
  const directories = [{ source: "", depth: 0, priority: 0 }];
  for (let visited = 0; visited < maxDirectories && directories.length; visited++) {
    const directory = directories.shift()!;
    for (const entry of await directoryEntries(root, directory.source)) {
      const source = directory.source ? `${directory.source}/${entry.name}` : entry.name;
      if (!safeSource(source)) continue;
      if (entry.isDirectory() && directory.depth < maxDepth) {
        const preferred =
          preferredDirectory.test(entry.name) ||
          workspaceDirectory.test(entry.name) ||
          docDirectory.test(entry.name) ||
          testDirectory.test(entry.name);
        directories.push({
          source,
          depth: directory.depth + 1,
          priority: directory.priority + (preferred ? 1 : 3),
        });
      } else if (entry.isFile()) {
        const candidate = classify(source, entry.name);
        if (candidate) candidates.push(candidate);
      }
    }
    directories.sort(
      (left, right) => left.priority - right.priority || comparePaths(left.source, right.source),
    );
    directories.length = Math.min(directories.length, maxDirectories - visited - 1);
  }

  candidates.sort(
    (left, right) =>
      left.priority - right.priority ||
      left.source.split("/").length - right.source.split("/").length ||
      comparePaths(left.source, right.source),
  );
  const perModule = new Map<string, number>();
  const ranked = candidates.map((candidate) => {
    const parts = candidate.source.split("/");
    const top = parts[0]!;
    if (parts.length === 1) return { candidate, rank: 0 };
    const module =
      parts.length > 2 && (workspaceDirectory.test(top) || docDirectory.test(top))
        ? `${top}/${parts[1]}`
        : top;
    const key = `${candidate.category}:${module}`;
    const rank = perModule.get(key) ?? 0;
    perModule.set(key, rank + 1);
    return { candidate, rank };
  });
  const remaining = { ...categoryLimits };
  return ranked
    .sort((left, right) => left.rank - right.rank)
    .flatMap(({ candidate }) => (remaining[candidate.category]-- > 0 ? [candidate] : []));
}

export async function diagnose(workspaceRoot: string) {
  const root = await canonicalRoot(workspaceRoot);
  const rows: Array<{ source: string; summary: string; topics: string; digest: string }> = [];
  if (root) {
    const sources = await discover(root);
    for (let offset = 0; offset < sources.length; offset += readConcurrency) {
      const batch = await Promise.all(
        sources.slice(offset, offset + readConcurrency).map(async (candidate) => {
          const data = await readSource(root, candidate.source);
          if (!data) return undefined;
          const details =
            NodePath.basename(candidate.source).toLowerCase() === "package.json"
              ? packageDetails(data)
              : [];
          return {
            source: candidate.source,
            summary: details.length ? details.join(", ").slice(0, 200) : candidate.summary,
            topics: details.length ? `${candidate.topics} ${details.join(" ")}` : candidate.topics,
            digest: digest(data),
          };
        }),
      );
      for (const row of batch) if (row) rows.push(row);
    }
  }
  return {
    fingerprint: digest(JSON.stringify([root ?? NodePath.resolve(workspaceRoot), rows])),
    facts: rows.map(({ source, summary, topics }) => ({ source, summary, topics })),
  };
}
