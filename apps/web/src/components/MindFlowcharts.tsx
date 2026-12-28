import type { MindDiagrams } from "@t3tools/contracts/mindBrain";
import { useState } from "react";
import { T } from "gt-react";

import { MermaidFilePreview } from "./files/MermaidFilePreview";
import { Button } from "./ui/button";

export function MindFlowcharts({ diagrams }: { diagrams: MindDiagrams }) {
  const [view, setView] = useState<keyof MindDiagrams>(diagrams.modules ? "modules" : "request");
  const [source, setSource] = useState(false);
  const selected = diagrams[view] ? view : diagrams.modules ? "modules" : "request";
  const text = diagrams[selected];
  if (!text) return null;
  return (
    <section className="my-3 min-w-0 overflow-hidden rounded-xl border bg-background [&>:last-child]:max-h-[58vh]">
      <div className="flex flex-wrap items-center gap-1 border-b p-2">
        {diagrams.modules && (
          <Button
            size="xs"
            variant={selected === "modules" ? "default" : "ghost"}
            aria-pressed={selected === "modules"}
            onClick={() => setView("modules")}
          >
            <T>Modules</T>
          </Button>
        )}
        {diagrams.request && (
          <Button
            size="xs"
            variant={selected === "request" ? "default" : "ghost"}
            aria-pressed={selected === "request"}
            onClick={() => setView("request")}
          >
            <T>Request flow</T>
          </Button>
        )}
        <Button
          size="xs"
          variant="outline"
          aria-pressed={source}
          onClick={() => setSource(!source)}
        >
          {source ? <T>Show diagram</T> : <T>Mermaid source</T>}
        </Button>
      </div>
      {source ? (
        <pre className="overflow-auto p-3 text-xs select-text">{text}</pre>
      ) : (
        <MermaidFilePreview text={text} />
      )}
    </section>
  );
}
