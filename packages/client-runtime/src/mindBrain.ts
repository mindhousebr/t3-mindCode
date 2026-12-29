import type { MindSnapshot, MindWrite } from "@t3tools/contracts/mindBrain";

export function mindInbox(data: MindSnapshot) {
  const items = data.items ?? [];
  return {
    pending: items.filter((item) => item.status === "pending"),
    saved: items.filter((item) => item.status !== "pending"),
  };
}

export function eligibleMindIds(data: MindSnapshot) {
  if (data.batchIds) return data.batchIds;
  return mindInbox(data)
    .pending.filter((item) => !item.blocked && !item.stale && !item.conflict)
    .map((item) => item.id);
}

export function mindSections(data: MindSnapshot) {
  return (data.profile.entries ?? []).map((entry) => ({
    ...entry,
    id: "section:" + entry.topic,
    stale: data.staleTopics?.includes(entry.topic) ?? false,
    status: data.obsoleteTopics?.includes(entry.topic)
      ? ("obsolete" as const)
      : ("approved" as const),
  }));
}

export function mindConflict(data: MindSnapshot, ids: readonly string[]) {
  const entries = [...(data.items ?? []), ...mindSections(data)];
  return entries
    .filter((entry) => ids.includes(entry.id))
    .map((entry) => entry.text)
    .join("\n\n");
}

export function mindProfileChange(
  data: MindSnapshot,
  enabled: boolean,
  note?: string,
): MindWrite["change"] {
  return {
    type: "profile",
    profile: { enabled, note: note ?? data.profile.note, fingerprint: data.fingerprint },
    ...(note !== undefined && data.learning !== undefined ? { revalidateNote: true } : {}),
  };
}
