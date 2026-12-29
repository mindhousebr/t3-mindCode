// oxlint-disable effecttsgo/node-builtin-import -- local fixtures exercise atomic persistence and Windows junctions
import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { completedDiagnosis } from "./mindAnalysis.ts";
import { RunId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { mindDiagnosisPrefix, practices, type MindWrite } from "@t3tools/contracts/mindBrain";
import * as DateTime from "effect/DateTime";
import {
  snapshot,
  changeMemory,
  memoryContext,
  folders,
  propose,
  learnFromTurn,
} from "./mindBrain.ts";
import { activityFromTurn } from "./mindLearning.ts";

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
  expect(
    completedDiagnosis(
      {
        ...p,
        messages: p.messages.map((m) =>
          m.role === "user" ? { ...m, text: mindDiagnosisPrefix + ", somente leitura." } : m,
        ),
      },
      scope().projectId,
      runId,
    ),
  ).toContain("Interface");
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
  workspaceRoot: NodePath.join(dir, "app"),
  createdAt: "2026-01-01",
});
beforeEach(async () => {
  dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "mind-test-"));
  const root = scope().workspaceRoot;
  await NodeFSP.mkdir(NodePath.join(root, "front", ".git"), { recursive: true });
  await NodeFSP.writeFile(
    NodePath.join(root, "package.json"),
    JSON.stringify({
      dependencies: { react: "^18.0.0", privateName: "sensitive" },
      scripts: { test: "sensitive" },
    }),
  );
  await NodeFSP.writeFile(NodePath.join(root, "front", "systemdesign.md"), "sensitive");
  await NodeFSP.writeFile(NodePath.join(root, "front", "portal-systemdesign.md"), "sensitive");
});
afterEach(async () => {
  await NodeFSP.rm(dir, { recursive: true, force: true });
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
  const info = await enable("a", "approved package.json");
  expect(await memoryContext(dir, scope(), dir, "test")).toBe("");
  await NodeFSP.writeFile(NodePath.join(scope().workspaceRoot, "package.json"), "{}");
  expect(await context("a")).not.toContain("approved package.json");
  expect((await snapshot(dir, scope())).noteStale).toBe(true);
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
  await NodeFSP.mkdir(NodePath.join(root, "node_modules"));
  await NodeFSP.symlink(
    dir,
    NodePath.join(root, "external"),
    NodePath.sep === "\\" ? "junction" : "dir",
  );
  expect((await folders(root, [])).folders).toEqual([{ name: "front", repository: true }]);
  for (const segment of ["..", "external", "front/..", "node_modules", ".git"])
    await expect(folders(root, [segment])).rejects.toThrow();
});

const learn = (run: string, user: string, files: string[] = [], worktree?: string, reply = "") =>
  learnFromTurn(dir, scope(), worktree ?? scope().workspaceRoot, worktree ?? null, {
    activity: {
      threadId: ThreadId.make("thread-" + run),
      runId: RunId.make(run),
      files,
      tests: [],
      at: DateTime.formatIso(DateTime.nowUnsafe()),
      worktree: !!worktree,
    },
    user,
    reply,
  });
async function write(change: MindWrite["change"]) {
  const current = await snapshot(dir, scope());
  return changeMemory(dir, scope(), {
    projectId: scope().projectId,
    revision: current.revision,
    change,
  });
}

it("collects parallel tasks once, keeps the manual diagnosis and reviews only selected evidence", async () => {
  const rule = "Decisão: usamos Prisma para consultas.";
  await Promise.all([
    learn("one", rule, ["package.json"]),
    learn("one", rule, ["package.json"]),
    learn(
      "two",
      "",
      ["front/systemdesign.md"],
      undefined,
      "O painel deve usar o serviço de modais de front/systemdesign.md.",
    ),
    propose(dir, scope(), "## Documentação\nGuia de estilo"),
  ]);
  const pending = await snapshot(dir, scope());
  expect(pending.items).toHaveLength(2);
  expect(pending.recent).toHaveLength(2);
  expect(pending.suggestion?.entries?.[0]?.text).toBe("Guia de estilo");
  expect(await context("a")).toBe("");
  const item = pending.items!.find((i) => i.kind === "decision")!;
  const inferred = pending.items!.find((i) => i.kind === "inference")!;
  const approved = await write({ type: "review", ids: [item.id], action: "approve" });
  expect(await context("a")).toContain(rule);
  expect(await context("a")).not.toMatch(/modais|Guia de estilo/);
  expect(approved.items?.find((i) => i.id === inferred.id)?.status).toBe("pending");
  await write({ type: "review", ids: [inferred.id], action: "dismiss" });
  await learn("again", "", ["front/systemdesign.md"], undefined, inferred.text);
  expect((await snapshot(dir, scope())).items).toHaveLength(1);
  await NodeFSP.writeFile(
    NodePath.join(scope().workspaceRoot, "front/systemdesign.md"),
    "new evidence",
  );
  await learn("new", "", ["front/systemdesign.md"], undefined, inferred.text);
  expect((await snapshot(dir, scope())).items).toHaveLength(1);
  expect(item.sources).toEqual([]);
  expect(await context("a")).toContain(rule);
  expect((await snapshot(dir, scope("other"))).items).toHaveLength(0);
});

it("suspends only changed citations, flags corrections and restores approved versions without reviving forgotten facts", async () => {
  const root = scope().workspaceRoot;
  await NodeFSP.writeFile(NodePath.join(root, "store.ts"), "db");
  await propose(
    dir,
    scope(),
    "## Arquitetura\nUsamos Prisma em store.ts\n## Interface\nTemas de front/systemdesign.md",
  );
  await write({ type: "approve" });
  await NodeFSP.writeFile(NodePath.join(root, "store.ts"), "drizzle");
  expect((await snapshot(dir, scope())).staleTopics).toEqual(["Arquitetura"]);
  expect(await context("a")).not.toContain("Prisma");
  expect(await context("a")).toContain("Temas");
  await learn("migrate", "Não usamos mais Prisma. Migramos para Drizzle.", ["store.ts"]);
  const pending = (await snapshot(dir, scope())).items![0]!;
  expect(pending.conflict).toEqual(["section:Arquitetura"]);
  const reviewed = await write({
    type: "review",
    action: "approve",
    ids: [pending.id],
    text: "Não usamos mais Prisma. Usamos Drizzle.",
  });
  expect(reviewed.obsoleteTopics).toContain("Arquitetura");
  const edited = await write({
    type: "knowledge",
    id: pending.id,
    action: "edit",
    text: "Regra alterada.",
  });
  expect(await context("a")).toContain("Regra alterada");
  await write({ type: "restore", id: edited.history![0]!.id });
  expect(await context("a")).toContain("Drizzle");
  await write({ type: "knowledge", id: pending.id, action: "obsolete" });
  expect(await context("a")).not.toContain("Drizzle");
  const forgotten = await write({ type: "knowledge", id: pending.id, action: "forget" });
  expect(forgotten.items).toEqual([]);
  expect(forgotten.history?.some((h) => h.summary.includes("Drizzle"))).toBe(false);
  const restored = await write({ type: "restore", id: edited.history![0]!.id });
  expect(restored.items).toEqual([]);
  expect(await context("a")).not.toContain("Drizzle");
});

it("verifies Git membership and withholds worktree-specific evidence until the root matches", async () => {
  const root = scope().workspaceRoot;
  const branch = NodePath.join(dir, "branch");
  const marker = NodePath.join(root, ".git", "worktrees", "branch");
  await NodeFSP.mkdir(marker, { recursive: true });
  await NodeFSP.mkdir(branch);
  await NodeFSP.writeFile(NodePath.join(branch, ".git"), "gitdir: " + marker);
  await NodeFSP.writeFile(NodePath.join(marker, "commondir"), "../..");
  await NodeFSP.writeFile(NodePath.join(marker, "gitdir"), NodePath.join(branch, ".git"));
  await NodeFSP.writeFile(NodePath.join(branch, "db.ts"), "new");
  await enable("a", "shared guidance");
  const local = () => memoryContext(dir, scope(), branch, "database", false, branch);
  expect(await local()).toContain("shared guidance");
  expect(await local()).toContain("Worktree");
  await learn("branch", "Decisão: usar transações atômicas em db.ts.", ["db.ts"], branch);
  const [item] = (await snapshot(dir, scope())).items!;
  expect(item!.blocked).toBe(true);
  await expect(write({ type: "review", action: "approve", ids: [item!.id] })).rejects.toThrow();
  expect(await context("a")).not.toContain("db.ts");
  await NodeFSP.writeFile(NodePath.join(root, "db.ts"), "new");
  await write({ type: "review", action: "approve", ids: [item!.id] });
  expect(await local()).toContain("transações");
  await NodeFSP.writeFile(NodePath.join(branch, "db.ts"), "different");
  expect(await local()).not.toContain("transações");
  expect(await context("a")).toContain("transações");
  await NodeFSP.writeFile(NodePath.join(marker, "gitdir"), NodePath.join(root, ".git"));
  expect(await local()).toBe("");
});

it("only shares explicit preferences, excludes private inputs and respects pause and forget", async () => {
  await enable("a", "local context");
  await enable("b", "second");
  await learn("secrets", "Decisão: api_key=EXAMPLE\nRegra: contato person@example.com");
  expect((await snapshot(dir, scope())).items).toEqual([]);
  const text = "Responder em português.";
  await write({ type: "preference", approved: true, text });
  expect(await context("b")).toContain(text);
  expect(await context("b")).not.toContain("local context");
  await write({ type: "preference", approved: false, text });
  expect(await context("b")).not.toContain(text);
  await write({ type: "learning", enabled: false });
  await learn("ignored", "Regra: usar transações.");
  expect((await snapshot(dir, scope())).items).toEqual([]);
  await write({ type: "learning", enabled: true });
  await learn("new", "Regra: usar transações.");
  expect((await snapshot(dir, scope())).items).toHaveLength(1);
  const cleared = await write({ type: "forget" });
  expect(cleared).toMatchObject({
    learning: false,
    items: [],
    history: [],
    recent: [],
    suggestion: null,
  });
});

it("limits temporary activity to the run, safe filenames and test results without arguments", () => {
  const origin = {
    threadId: ThreadId.make("t"),
    runId: RunId.make("r"),
    at: "2026-01-01",
    worktree: false,
  };
  const turn = activityFromTurn(
    origin,
    [
      {
        ...origin,
        type: "checkpoint",
        files: [
          { path: ".env" },
          { path: "src/main.ts" },
          { path: "../escape" },
          { path: "credentials.json" },
        ],
      },
      { ...origin, type: "command_execution", input: "npm test --token=private", exitCode: 0 },
      { ...origin, type: "assistant_message", phase: "commentary", text: "intermediate" },
      { ...origin, type: "assistant_message", phase: "final_answer", text: "finished" },
      {
        ...origin,
        type: "file_change",
        fileName: "foreign.ts",
        status: "completed",
        runId: RunId.make("foreign"),
      },
    ] as unknown as OrchestrationV2ThreadProjection["turnItems"],
    scope().workspaceRoot,
  );
  expect(turn).toEqual({
    activity: { ...origin, files: ["src/main.ts"], tests: ["npm test ✓"] },
    reply: "finished",
  });
});

it("refreshes a pending fact in place and never attaches an uncited decision to unrelated edits", async () => {
  const root = scope().workspaceRoot;
  const files = ["foo.ts", "foo.test.ts"];
  for (const file of files) await NodeFSP.writeFile(NodePath.join(root, file), "initial");
  await learn("v1", "Regra: valores monetários usam centavos.", files);
  const first = await snapshot(dir, scope());
  expect(first.items?.find((i) => i.kind === "decision")?.sources).toEqual([]);
  await NodeFSP.writeFile(NodePath.join(root, "foo.ts"), "changed");
  await learn("v2", "Regra: valores monetários usam centavos.", files);
  const latest = await snapshot(dir, scope());
  expect(latest.items).toHaveLength(2);
  expect(latest.batchIds).toHaveLength(2);
  await expect(
    write({ type: "review", action: "approve", ids: first.batchIds! }),
  ).rejects.toThrow();
  await learn("additional", "", ["foo.ts"]);
  const approved = await changeMemory(dir, scope(), {
    projectId: scope().projectId,
    revision: latest.revision,
    change: { type: "review", action: "approve", ids: latest.batchIds! },
  });
  expect(approved.items?.every((item) => item.status === "approved")).toBe(true);
  await NodeFSP.writeFile(NodePath.join(root, "foo.ts"), "updated again");
  await learn("v3", "", files);
  expect((await snapshot(dir, scope())).items).toHaveLength(2);
  expect(await context("a")).toContain("centavos");
  expect(await context("a")).not.toContain("Teste associado");
});

it("tracks proposal citations independently and leaves provider sharing disabled on restore", async () => {
  const root = scope().workspaceRoot;
  await NodeFSP.writeFile(NodePath.join(root, "reset-password.tsx"), "not a source");
  await NodeFSP.writeFile(NodePath.join(root, "checkout.ts"), "v1");
  await enable("a", "Editorial guidance");
  await propose(dir, scope(), "## Segurança\nVer checkout.ts e reset-password.tsx");
  await NodeFSP.writeFile(NodePath.join(root, "package.json"), "{}");
  const data = await write({ type: "approve" });
  expect(data.profile.entries?.[0]?.sources).toEqual(["checkout.ts"]);
  expect(data.noteStale).toBe(false);
  await propose(dir, scope(), "## Segurança\nVer checkout.ts");
  await NodeFSP.writeFile(NodePath.join(root, "checkout.ts"), "v2");
  await expect(write({ type: "approve" })).rejects.toThrow();
  const disabled = await write({
    type: "profile",
    profile: { enabled: false, note: data.profile.note, fingerprint: data.fingerprint },
  });
  const restored = await write({ type: "restore", id: disabled.history![0]!.id });
  expect(restored.profile.enabled).toBe(false);
  expect(await context("a")).toBe("");
});

it("follows corrected citations through review and later edits", async () => {
  const root = scope().workspaceRoot;
  await learn("original", "Regra: o valor é calculado em package.json.");
  const data = await snapshot(dir, scope());
  const id = data.items![0]!.id;
  const accepted = await write({
    type: "review",
    action: "approve",
    ids: [id],
    text: "Regra: confira as cores em front/systemdesign.md.",
  });
  expect(accepted.items?.[0]?.sources).toEqual(["front/systemdesign.md"]);
  await NodeFSP.writeFile(NodePath.join(root, "package.json"), "{}");
  expect(await context("a")).toContain("confira as cores");
  await NodeFSP.rename(
    NodePath.join(root, "front/systemdesign.md"),
    NodePath.join(root, "colors.md"),
  );
  expect(await context("a")).not.toContain("confira as cores");
  const edited = await write({
    type: "knowledge",
    action: "edit",
    id,
    text: "Regra: confira as cores em colors.md.",
  });
  expect(edited.items?.[0]?.sources).toEqual(["colors.md"]);
  expect(await context("a")).toContain("confira as cores em colors.md");
});

it("keeps legacy sections and notes suspended through unrelated approvals and memory toggles", async () => {
  await enable("a", "Legacy note");
  const folder = NodePath.join(dir, "mind-brain");
  const [name] = await NodeFSP.readdir(folder);
  const profile = {
    enabled: true,
    note: "Legacy note",
    fingerprint: "old-scan",
    entries: [{ topic: "Arquitetura", text: "Legacy architecture", sources: ["package.json"] }],
  };
  await NodeFSP.writeFile(NodePath.join(folder, name!), JSON.stringify(profile));
  const pending = NodePath.join(folder, name!.replace(/\.json$/, ".pending.json"));
  await NodeFSP.writeFile(pending, JSON.stringify({ note: "Old draft", fingerprint: "old-scan" }));
  expect((await snapshot(dir, scope())).staleTopics).toEqual(["Arquitetura"]);
  await learn("new", "Regra: validar o total do pedido.");
  const data = await snapshot(dir, scope());
  expect(data.suggestion?.note).toBe("Old draft");
  await write({ type: "review", action: "approve", ids: data.batchIds! });
  expect(await context("a")).not.toContain("Legacy");
  await write({ type: "discard" });
  await propose(dir, scope(), "## Interface\nNovo tema");
  const approved = await write({ type: "approve" });
  expect(approved.staleTopics).toEqual(["Arquitetura"]);
  const active = { ...approved.profile, fingerprint: approved.fingerprint };
  await write({ type: "profile", profile: { ...active, enabled: false } });
  const enabled = await write({ type: "profile", profile: active });
  expect(enabled.noteStale).toBe(true);
  expect(await context("a")).not.toContain("Legacy");
  const saved = await write({ type: "profile", profile: active, revalidateNote: true });
  expect(saved.staleTopics).toEqual(["Arquitetura"]);
  expect(await context("a")).toContain("Legacy note");
  await write({ type: "knowledge", id: "section:Arquitetura", action: "revalidate" });
  expect(await context("a")).toContain("Legacy architecture");
});

it("allows an explicit exception when more than one approved statement contradicts a correction", async () => {
  await propose(
    dir,
    scope(),
    "## Arquitetura\nUsamos Prisma para leitura.\n## Testes\nPrisma fornece os dados de teste.",
  );
  await write({ type: "approve" });
  await learn("correction", "Não usamos mais Prisma em produção.");
  const data = await snapshot(dir, scope());
  expect(data.batchIds).toEqual([]);
  const item = data.items![0]!;
  expect(item.conflict).toEqual(["section:Arquitetura", "section:Testes"]);
  const saved = await write({ type: "review", ids: [item.id], action: "approve", keepBoth: true });
  expect(saved.obsoleteTopics).toEqual([]);
  expect(await context("a")).toContain("dados de teste");
});
