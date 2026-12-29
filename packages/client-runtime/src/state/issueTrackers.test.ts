import { IssueTrackerAccountId, IssueTrackerKind } from "@t3tools/contracts/issue";
import { describe, expect, it } from "vite-plus/test";

import {
  boundIssueTrackerScopes,
  issueTrackerBindingFor,
  matchingIssueTrackerScopes,
} from "./issueTrackers.ts";

describe("boundIssueTrackerScopes", () => {
  it("keeps each account's teams apart, and binds new picks with that account", () => {
    const tracker = IssueTrackerKind.make("linear");
    const second = { tracker, accountId: IssueTrackerAccountId.make("second") };
    const binding = issueTrackerBindingFor(second, [], ["ENG", "OPS"]) ?? undefined;
    expect(binding).toEqual({ ...second, scope: "ENG", additionalScopes: ["OPS"] });
    expect(boundIssueTrackerScopes(second, binding)).toEqual(["ENG", "OPS"]);
    expect(boundIssueTrackerScopes({ tracker }, binding)).toEqual([]);
  });
});

describe("matchingIssueTrackerScopes", () => {
  it("finds a scope by unaccented name or by a readable key, never by an opaque id", () => {
    const health = { key: "750e746d-0000-4000-8000-000000000001", name: "Rede portal de saúde" };
    const team = { key: "ENG", name: "Engineering" };
    const found = (query: string) => matchingIssueTrackerScopes([health, team], query);
    expect(found(" SAUDE ")).toEqual([health]);
    expect(found("eng")).toEqual([team]);
    expect(found("750e")).toEqual([]);
    expect(found("")).toEqual([health, team]);
  });
});
