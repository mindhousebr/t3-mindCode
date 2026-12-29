import { formatCompactRelativeTime } from "@t3tools/client-runtime/relative-time";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT, useMessages } from "gt-react";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { resolveThreadStatusPill } from "../Sidebar.logic";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { SidebarMenuButton } from "../ui/sidebar";
import { SortableSidebarMarker } from "./SidebarListMarkers";

const EXPANDED_KEY = "t3code:sidebar:workflows-expanded";

/** Workflow sessions, which the thread sections leave out. */
export function SidebarWorkflowShelf(props: {
  rows: ReadonlyArray<EnvironmentThreadShell>;
  className?: string;
  routeThreadKey: string | null;
  onOpenThread: (thread: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const now = useNowMinute();
  const [expanded, setExpanded] = useLocalStorage(EXPANDED_KEY, true, Schema.Boolean);
  return (
    <SortableSidebarMarker
      marker="workflows-shelf"
      data-testid="sidebar-workflows-shelf"
      className={cn("relative mx-0.5", props.className)}
    >
      <CollapsibleSectionHeader
        expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        accessory={<span className="font-normal tabular-nums">{props.rows.length}</span>}
      >
        {gt`Workflows`}
      </CollapsibleSectionHeader>
      {expanded ? (
        <ul className="flex flex-col gap-px">
          {props.rows.map((thread) => {
            const pill = resolveThreadStatusPill({ thread });
            const active = props.routeThreadKey === `${thread.environmentId}:${thread.id}`;
            return (
              <li key={`${thread.environmentId}:${thread.id}`}>
                <SidebarMenuButton
                  isActive={active}
                  aria-current={active ? "page" : undefined}
                  onClick={() =>
                    props.onOpenThread({
                      environmentId: thread.environmentId,
                      threadId: thread.id,
                    })
                  }
                >
                  <span className="min-w-0 flex-1 truncate" dir="auto">
                    {thread.title}
                  </span>
                  <span
                    className={cn(
                      "shrink-0 text-xs",
                      pill?.colorClass ?? "text-sidebar-muted-foreground",
                    )}
                  >
                    {pill === null
                      ? formatCompactRelativeTime(
                          thread.updatedAt,
                          messages,
                          Date.parse(`${now}:00Z`),
                        )
                      : messages(pill.label)}
                  </span>
                </SidebarMenuButton>
              </li>
            );
          })}
        </ul>
      ) : null}
    </SortableSidebarMarker>
  );
}
