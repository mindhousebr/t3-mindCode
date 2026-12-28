import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import { mkdir, mkdtemp, rm, writeFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { completedDiagnosis } from "./mindAnalysis.ts";
import { RunId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { practices } from "@t3tools/contracts/mindBrain";
import { snapshot, changeMemory, memoryContext, folders, propose } from "./mindBrain.ts";

it("fills separate sections, checks references, and preserves other approved topics", async () => {
  const a = scope();
  const review = async (note: string) => {
    await propose(dir, a, note);
    const pending = await snapshot(dir, a);
    expect(pending.suggestion?.entries?.length).toBeGreaterThan(0);
    return changeMemory(dir, a, {
      projectId: a.projectId,
      revision: pending.revision,
      change: { type: "approve" },
    });
  };
  const info = await review(
    "## Interface\nReferência front/systemdesign.md:12 e missing.ts\n## Testes\nExecutar testes unitários.",
  );
  expect(info.profile.entries?.[0]?.sources).toEqual(["front/systemdesign.md:12"]);
  expect(info.profile.entries?.[1]?.topic).toBe("Testes");
  await review("## Interface\nNova regra local");
  expect(await context("a")).toContain("Nova regra local");
  expect(await context("a")).toContain("Executar testes unitários.");
  expect(await context("b")).toBe("");
});
it("only collects final replies for a dedicated analysis in the correct project", () => {
  const runId = RunId.make("run-a");
  const p = {
    thread: { projectId: scope().projectId, lineage: {} },
    runs: [{ id: runId, status: "completed" }],
    messages: [
      { role: "user", text: "Mind Brain — diagnóstico do projeto atual, somente leitura." },
      { role: "assistant", runId, text: "[FICHA_MIND]## Interface\\nTela[/FICHA_MIND]" },
    ],
    turnItems: [],
  } as unknown as OrchestrationV2ThreadProjection;
  expect(completedDiagnosis(p, scope().projectId, runId)).toContain("Interface");
  expect(completedDiagnosis(p, scope("b").projectId, runId)).toBeNull();
  expect(
    completedDiagnosis(
      {
        ...p,
        messages: p.messages.map((m) =>
          m.role === "assistant" ? { ...m, text: "Qual interface?" } : m,
        ),
      },
      scope().projectId,
      runId,
    ),
  ).toBeNull();
});
const diagramNote = [
  "## Fluxograma",
  "Origem package.json:1",
  "```mermaid",
  "flowchart TD",
  "  Client --> API",
  "  API --> Store",
  "```",
  "```mermaid",
  "sequenceDiagram",
  "  Client->>API: GET /items",
  "  API-->>Client: 200",
  "```",
].join("\n");

it("reviews both visualizations separately from the model context and retains older memory", async () => {
  const a = scope();
  const change = async (type: "approve" | "discard" | "remove") =>
    changeMemory(dir, a, {
      projectId: a.projectId,
      revision: (await snapshot(dir, a)).revision,
      change: type === "remove" ? { type, topic: "Fluxograma" } : { type },
    });
  await propose(dir, a, "## Arquitetura\nCamadas\n## Interface\nTema local");
  const original = await change("approve");
  await propose(dir, a, diagramNote);
  const pending = await snapshot(dir, a);
  expect(pending.profile).toEqual(original.profile);
  expect(pending.suggestion?.entries).toHaveLength(1);
  const entry = pending.suggestion?.entries?.[0];
  expect(entry?.topic).toBe("Fluxograma");
  expect(entry?.text).toBe("Origem package.json:1");
  expect(entry?.sources).toEqual(["package.json:1"]);
  expect(entry?.diagrams?.modules).toContain("Client --> API");
  expect(entry?.diagrams?.request).toContain("GET /items");
  expect((await snapshot(dir, scope("b"))).suggestion).toBeNull();
  expect((await change("approve")).profile.entries).toEqual([...original.profile.entries!, entry]);
  const text = await context("a");
  expect(text).toContain("Origem package.json:1");
  expect(text).not.toMatch(/sequenceDiagram|Client --> API|GET \/items/);
  await propose(
    dir,
    a,
    diagramNote.replace("Store", "OtherStore").replace("Origem", "### Módulos\nOrigem"),
  );
  expect((await snapshot(dir, a)).suggestion?.entries?.map((e) => e.topic)).toEqual(["Fluxograma"]);
  expect((await change("discard")).profile.entries?.at(-1)).toEqual(entry);
  expect((await change("remove")).profile).toEqual(original.profile);
});

it("keeps long complete and focused replies intact and rejects incomplete diagrams", async () => {
  const runId = RunId.make("visual");
  const a = scope();
  const longNote =
    [
      "Arquitetura",
      "Interface",
      "Negócio",
      "Segurança",
      "Reaproveitamento",
      "Testes",
      "Documentação",
    ]
      .map((topic) => "## " + topic + "\n" + "x".repeat(980))
      .join("\n") +
    "\n" +
    diagramNote.replace("  Client --> API", "  Client --> API\n" + "  %% line\n".repeat(280));
  const capture = (focused: boolean, reply: string) =>
    completedDiagnosis(
      {
        thread: { projectId: a.projectId, lineage: {} },
        runs: [{ id: runId, status: "completed" }],
        messages: [
          {
            role: "user",
            text:
              "Mind Brain — diagnóstico do projeto atual\n" +
              (focused ? "Foco solicitado: Fluxograma" : ""),
          },
          { role: "assistant", runId, text: reply },
        ],
        turnItems: [],
      } as unknown as OrchestrationV2ThreadProjection,
      a.projectId,
      runId,
    );
  const response = "[FICHA_MIND]\n" + longNote + "\n[/FICHA_MIND]";
  expect(capture(false, response)).toBe(longNote);
  expect(capture(true, response)).toBe(longNote.slice(longNote.indexOf("## Fluxograma")));
  expect(capture(false, response.slice(0, -15))).toBeNull();
  await expect(propose(dir, a, diagramNote.slice(0, -3))).rejects.toThrow();
  expect((await snapshot(dir, a)).suggestion).toBeNull();
  await propose(dir, a, longNote);
  const entries = (await snapshot(dir, a)).suggestion?.entries;
  expect(entries).toHaveLength(8);
  expect(entries?.at(-1)?.diagrams?.modules?.length).toBeGreaterThan(2700);
});

let dir: string;
const scope = (id = "a") => ({
  projectId: ProjectId.make(id),
  workspaceRoot: path.join(dir, "app"),
  createdAt: "2026-01-01",
});
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "mind-test-"));
  const root = scope().workspaceRoot;
  await mkdir(path.join(root, "front", ".git"), { recursive: true });
  await writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      dependencies: { react: "^18.0.0", privateName: "sensitive" },
      scripts: { test: "sensitive" },
    }),
  );
  await writeFile(path.join(root, "front", "systemdesign.md"), "sensitive");
  await writeFile(path.join(root, "front", "portal-systemdesign.md"), "sensitive");
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});
async function enable(id: string, note: string) {
  const s = scope(id);
  const info = await snapshot(dir, s);
  return changeMemory(dir, s, {
    projectId: s.projectId,
    revision: info.revision,
    change: { type: "profile", profile: { enabled: true, note, fingerprint: info.fingerprint } },
  });
}
const context = (id: string, task = "painel administrativo") =>
  memoryContext(dir, scope(id), scope().workspaceRoot, task);
it("keeps projects separate even with the same root and shares only approved catalog IDs", async () => {
  const a = await enable("a", "private-A");
  expect(await context("b")).toBe("");
  await enable("b", "private-B");
  expect(await context("b")).not.toContain("private-A");
  expect(await context("b")).not.toContain(practices.forms);
  const approved = await changeMemory(dir, scope(), {
    projectId: scope().projectId,
    revision: a.revision,
    change: { type: "practice", key: "forms", approved: true },
  });
  expect(await context("b")).toContain(practices.forms);
  await changeMemory(dir, scope(), {
    projectId: scope().projectId,
    revision: approved.revision,
    change: { type: "practice", key: "forms", approved: false },
  });
  expect(await context("b")).not.toContain(practices.forms);
});
it("separates UI areas and ignores raw contents and arbitrary packages", async () => {
  await enable("a", "local");
  expect(await context("a")).toContain("react 18");
  expect(await context("a")).toContain("front/systemdesign.md");
  expect(await context("a")).not.toMatch(/sensitive|privateName|portal-systemdesign/);
  expect(await context("a", "portal público")).not.toContain("front/systemdesign.md");
  expect(await context("a", "portal público")).toContain("portal-systemdesign");
});
it("stops on stale sources and denies stale approvals and other working directories", async () => {
  const info = await enable("a", "approved");
  expect(await memoryContext(dir, scope(), dir, "test")).toBe("");
  await writeFile(path.join(scope().workspaceRoot, "package.json"), "{}");
  expect(await context("a")).toBe("");
  await expect(
    changeMemory(dir, scope(), {
      projectId: scope().projectId,
      revision: info.revision,
      change: { type: "forget" },
    }),
  ).rejects.toThrow();
});
it("keeps suggestions out of the model until reviewed and supports forgetting", async () => {
  await propose(dir, scope(), "proposal");
  expect((await snapshot(dir, scope())).suggestion?.note).toBe("proposal");
  expect(await context("a")).toBe("");
  expect((await snapshot(dir, scope("b"))).suggestion).toBeNull();
  await expect(propose(dir, scope(), "replacement")).rejects.toThrow();
  const saved = await enable("a", "proposal");
  expect(saved.suggestion).toBeNull();
  expect(await context("a")).toContain("proposal");
  await changeMemory(dir, scope(), {
    projectId: scope().projectId,
    revision: saved.revision,
    change: { type: "forget" },
  });
  expect(await context("a")).toBe("");
});
it("rejects common credential patterns", async () => {
  await expect(enable("a", "senha=example")).rejects.toThrow();
  await expect(propose(dir, scope(), "api_key=example")).rejects.toThrow();
});
it("lists only local directories and blocks path escape and junctions", async () => {
  const root = scope().workspaceRoot;
  await mkdir(path.join(root, "node_modules"));
  await symlink(
    dir,
    path.join(root, "external"),
    process.platform === "win32" ? "junction" : "dir",
  );
  expect((await folders(root, [])).folders).toEqual([{ name: "front", repository: true }]);
  for (const segment of ["..", "external", "front/..", "node_modules", ".git"])
    await expect(folders(root, [segment])).rejects.toThrow();
});
