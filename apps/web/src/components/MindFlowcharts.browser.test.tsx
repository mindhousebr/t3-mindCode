import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../test/render";
import { MindFlowcharts } from "./MindFlowcharts";

it("switches between the module map and request, expands the SVG and exposes Mermaid source", async () => {
  const modules = "flowchart TD\nClient --> API\nAPI --> Store";
  const request = "sequenceDiagram\nClient->>API: GET /items\nAPI-->>Client: 200";
  await using screen = await render(<MindFlowcharts diagrams={{ modules, request }} />);
  const svg = () => screen.container.querySelector("[data-markdown-mermaid] svg");
  await vi.waitFor(() => expect(svg()?.textContent).toContain("Store"), { timeout: 15000 });
  await screen.getByRole("button", { name: "Request flow" }).click();
  await vi.waitFor(() => expect(svg()?.textContent).toContain("GET /items"), { timeout: 15000 });
  await screen.getByRole("button", { name: "Expand diagram" }).click();
  await vi.waitFor(() =>
    expect(
      document.querySelector<HTMLImageElement>('[role="dialog"] img')?.naturalWidth,
    ).toBeGreaterThan(0),
  );
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  await screen.getByRole("button", { name: "Mermaid source" }).click();
  expect(screen.container.querySelector("pre")?.textContent).toBe(request);
  await screen.getByRole("button", { name: "Modules" }).click();
  expect(screen.container.querySelector("pre")?.textContent).toBe(modules);
});
