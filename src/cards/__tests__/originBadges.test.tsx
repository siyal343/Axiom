// @vitest-environment jsdom
import { render } from "preact";
import { afterEach, expect, it } from "vitest";
import { NodeCard } from "../NodeCard";
import { loadSnapshot } from "../../store/graphStore";
import type { NodeDto } from "../../ipc/types";

let container: HTMLDivElement | null = null;
afterEach(() => { if (container) { render(null, container); container.remove(); container = null; } });

it.each(["user", "ai"] as const)("shows Branch purpose separately from %s creation origin", async createdBy => {
  const node: NodeDto = {
    id: `branch-${createdBy}`, type: "branch", status: "active", title: "Alternative",
    content: "@diverge Compare the same options", summary: "", content_hash: `origin-${createdBy}`, summary_hash: "",
    metadata: { created_by: createdBy, lens: createdBy === "ai" ? "diverge" : "manual", model: createdBy === "ai" ? "fixture-model" : null, token_count: 8, severity: null },
    context_controls: { pin_global: false, exclude_from_ai: false }, layout: { x: 0, y: 0, width: 320, height: 180, collapsed: false }, created_at: 1, updated_at: 1,
  };
  loadSnapshot({ path: "", nodes: [node], edges: [], camera: { x: 0, y: 0, zoom: 1, last_focus_id: node.id }, token_budget: 6000 });
  container = document.createElement("div"); document.body.appendChild(container);
  render(<NodeCard node={node} />, container);
  await new Promise(resolve => setTimeout(resolve, 40));
  expect(container.querySelector('[title="Card purpose"]')?.textContent).toBe("Branch");
  const origin = container.querySelector<HTMLElement>(".badge--origin");
  expect(origin?.textContent).toBe(createdBy === "ai" ? "AI" : "You");
  expect(origin?.title).toContain(createdBy === "ai" ? "created by AI · @Diverge · fixture-model" : "created by you");
});
