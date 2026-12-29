import { plannerKeyboardCommands, plannerPaletteCommand } from "@t3tools/client-runtime/planner";
import { describe, expect, it } from "@effect/vitest";

import { filterCommandPaletteItems, type CommandPaletteItem } from "./commandPaletteItems.ts";
import {
  dispatchHardwareKeyboardCommand,
  getRegisteredHardwareKeyboardCommands,
  nextEnvironmentId,
  registerHardwareKeyboardCommand,
  subscribeToHardwareKeyboardCommandRegistrations,
} from "./hardwareKeyboardCommands.logic.ts";
import { pickTriageEnvironment } from "@t3tools/client-runtime/state/triage-target";

describe("commandPaletteItems & hardwareKeyboardCommands & triageTarget", () => {
  it("planner shortcut honors the environment binding and yields to indent, menus and unfocused editors", () => {
    const editor = {
      focused: true,
      menuOpen: false,
      busy: false,
      editingIndent: false,
      empty: false,
      draft: false,
    };
    expect(plannerKeyboardCommands([], editor)).toEqual(["togglePlanner"]);
    const binding = {
      command: "composer.togglePlanner",
      shortcut: {
        key: "p",
        ctrlKey: false,
        modKey: true,
        metaKey: false,
        shiftKey: true,
        altKey: false,
      },
    } as const;
    expect(plannerKeyboardCommands([binding], editor)).toEqual(["togglePlanner:ms:p"]);
    for (const platform of ["isDesktop", "isMac"]) {
      const whenAst = {
        type: "and",
        left: { type: "identifier", name: "composerFocus" },
        right: { type: "identifier", name: platform },
      } as const;
      expect(plannerKeyboardCommands([{ ...binding, whenAst }], editor)).toEqual([]);
      expect(
        plannerKeyboardCommands(
          [{ ...binding, whenAst: { type: "not", node: whenAst.right } }],
          editor,
        ),
      ).toEqual(["togglePlanner:ms:p"]);
    }
    for (const blocked of [
      { menuOpen: true },
      { busy: true },
      { editingIndent: true },
      { focused: false },
    ])
      expect(plannerKeyboardCommands([binding], { ...editor, ...blocked })).toEqual([]);
  });
  const noop = () => {};
  it("tracks changes of planning mode while the palette stays open", () => {
    const current = () => plannerPaletteCommand(getRegisteredHardwareKeyboardCommands());
    const enter = registerHardwareKeyboardCommand(["planIdea"], noop);
    const seen = [current()];
    const unsubscribe = subscribeToHardwareKeyboardCommandRegistrations(() => seen.push(current()));
    enter();
    const leave = registerHardwareKeyboardCommand(["exitPlanning"], noop);
    leave();
    unsubscribe();
    expect(seen).toEqual(["planIdea", null, "exitPlanning", null]);
  });
  const items: CommandPaletteItem[] = [
    { key: "settings", kind: "action", title: "Open settings", searchTerms: ["prefs"], run: noop },
    { key: "project:1", kind: "project", title: "t3code", searchTerms: ["/repo"], run: noop },
    { key: "thread:1", kind: "thread", title: "Fix voice input", searchTerms: [], run: noop },
  ];

  it("filters actions-only with > prefix and hides projects on empty query", () => {
    expect(filterCommandPaletteItems(items, "", []).map((item) => item.key)).toEqual([
      "settings",
      "thread:1",
    ]);
    expect(filterCommandPaletteItems(items, ">set", []).map((item) => item.key)).toEqual([
      "settings",
    ]);
    expect(filterCommandPaletteItems(items, "t3code", []).map((item) => item.key)).toEqual([
      "project:1",
    ]);
  });

  it("cycles hosts and picks triage environments", () => {
    const envs = [{ environmentId: "a" }, { environmentId: "b" }];
    expect(nextEnvironmentId(envs, "a")).toBe("b");
    expect(nextEnvironmentId(envs, "b")).toBe("a");
    expect(nextEnvironmentId([{ environmentId: "a" }], "a")).toBeNull();

    expect(
      pickTriageEnvironment({
        onScreen: null,
        connected: ["env-1", "env-2"],
        supportsTriage: (id) => id === "env-2",
      }),
    ).toBe("env-2");
    expect(
      pickTriageEnvironment({
        onScreen: "env-1",
        connected: ["env-1", "env-2"],
        supportsTriage: () => true,
      }),
    ).toBe("env-1");

    const seen: string[] = [];
    const unregister = registerHardwareKeyboardCommand(["cycleHost"], (cmd) => {
      seen.push(cmd);
      return true;
    });
    expect(dispatchHardwareKeyboardCommand("cycleHost")).toBe(true);
    expect(seen).toEqual(["cycleHost"]);
    unregister();
    expect(dispatchHardwareKeyboardCommand("cycleHost")).toBe(false);
  });
});
