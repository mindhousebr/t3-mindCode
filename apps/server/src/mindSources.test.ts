// oxlint-disable effecttsgo/node-builtin-import -- filesystem fixtures create real hard links and Windows junctions
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { selectFacts } from "@t3tools/shared/mindBrain";
import { expect, it } from "vite-plus/test";
import { diagnose, safeSource, sourceDigests } from "./mindSources.ts";

it("discovers sources across project types and only emits recognized metadata", async ({
  onTestFinished,
}) => {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "mind-sources-"));
  onTestFinished(() => NodeFSP.rm(root, { recursive: true, force: true }));
  await Promise.all(
    [
      "services/gateway",
      "crates/worker/src",
      "apps/edge",
      "docs",
      "tools/monitor/tests",
      "scripts",
    ].map((directory) => NodeFSP.mkdir(NodePath.join(root, directory), { recursive: true })),
  );
  await Promise.all([
    NodeFSP.writeFile(NodePath.join(root, "AGENTS.md"), "Cover every feature."),
    NodeFSP.writeFile(NodePath.join(root, "services/gateway/go.mod"), "module private-module-name"),
    NodeFSP.writeFile(
      NodePath.join(root, "services/gateway/routing_test.go"),
      "Untrusted test contents.",
    ),
    NodeFSP.writeFile(
      NodePath.join(root, "crates/worker/Cargo.toml"),
      "[package]\nname = 'private-package-name'",
    ),
    NodeFSP.writeFile(
      NodePath.join(root, "crates/worker/src/main.rs"),
      "Untrusted implementation contents.",
    ),
    NodeFSP.writeFile(
      NodePath.join(root, "tools/monitor/pyproject.toml"),
      "[project]\nname = 'private-package-name'",
    ),
    NodeFSP.writeFile(
      NodePath.join(root, "tools/monitor/tests/test_alerts.py"),
      "Untrusted test contents.",
    ),
    NodeFSP.writeFile(
      NodePath.join(root, "docs/system-design.rst"),
      "Untrusted documentation contents.",
    ),
    NodeFSP.writeFile(
      NodePath.join(root, "apps/edge/package.json"),
      JSON.stringify({
        dependencies: { react: "^18.0.0", privateName: "private-version" },
        scripts: { test: "private-script-value" },
      }),
    ),
  ]);
  await Promise.all(
    Array.from({ length: 16 }, (_, index) =>
      NodeFSP.writeFile(NodePath.join(root, "scripts", `check-${index}.test.ts`), ""),
    ),
  );

  const result = await diagnose(root);
  expect(result.facts.map(({ source }) => source)).toEqual(
    expect.arrayContaining([
      "AGENTS.md",
      "services/gateway/go.mod",
      "services/gateway/routing_test.go",
      "crates/worker/Cargo.toml",
      "crates/worker/src/main.rs",
      "tools/monitor/pyproject.toml",
      "tools/monitor/tests/test_alerts.py",
      "docs/system-design.rst",
      "apps/edge/package.json",
    ]),
  );
  expect(result.facts.find(({ source }) => source === "apps/edge/package.json")?.summary).toBe(
    "react 18, test",
  );
  expect(JSON.stringify(result.facts)).not.toMatch(/private-|privateName|Untrusted|Cover every/);
  expect(selectFacts(result.facts, "Fix the routing tests in services/gateway")[0]).toContain(
    "services/gateway/routing_test.go",
  );
  expect(selectFacts(result.facts, "Ajuste a interface")[0]).toContain("docs/system-design.rst");

  await NodeFSP.writeFile(
    NodePath.join(root, "crates/worker/src/main.rs"),
    "Changed the entry point.",
  );
  expect((await diagnose(root)).fingerprint).not.toBe(result.fingerprint);
});

it("digests safe references without reading linked, sensitive, or oversized files", async ({
  onTestFinished,
}) => {
  const workspace = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "mind-source-digests-"));
  onTestFinished(() => NodeFSP.rm(workspace, { recursive: true, force: true }));
  const root = NodePath.join(workspace, "root");
  const outside = NodePath.join(workspace, "outside");
  await Promise.all([NodeFSP.mkdir(root), NodeFSP.mkdir(outside)]);
  const externalFile = NodePath.join(outside, "external.py");
  const contents = Buffer.from([0x73, 0x0a, 0xff]);
  await Promise.all([
    NodeFSP.writeFile(NodePath.join(root, "main.py"), contents),
    NodeFSP.writeFile(NodePath.join(root, "credentials.json"), "credential"),
    NodeFSP.writeFile(NodePath.join(root, "too-big.py"), Buffer.alloc(512 * 1024 + 1)),
    NodeFSP.writeFile(externalFile, "outside the workspace"),
  ]);
  await Promise.all([
    NodeFSP.symlink(
      outside,
      NodePath.join(root, "external"),
      // oxlint-disable-next-line t3code/no-global-process-runtime -- the real filesystem fixture needs the host's link type
      NodeOS.platform() === "win32" ? "junction" : "dir",
    ),
    NodeFSP.link(externalFile, NodePath.join(root, "linked.py")),
  ]);
  const invalidPaths = [
    "../outside/external.py",
    "C:\\main.py",
    "C:/main.py",
    "main.py:stream",
    "main.py\n",
    "credentials.json",
    ".env",
    "node_modules/main.py",
  ];
  expect(invalidPaths.filter(safeSource)).toEqual([]);
  expect(safeSource("feature/src/main.py:1-2")).toBe(true);
  const hash = NodeCrypto.createHash("sha256").update(contents).digest("hex");
  expect(
    await sourceDigests(root, [
      "main.py",
      "main.py:1-2",
      "external/external.py",
      "linked.py",
      "missing.py",
      "too-big.py",
      ...invalidPaths,
    ]),
  ).toEqual({ "main.py": hash, "main.py:1-2": hash });
  expect((await diagnose(root)).facts.map(({ source }) => source)).toEqual(["main.py"]);
});
