// @vitest-environment jsdom
import { render } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NodeDto } from "../../ipc/types";
import { CustomPromptBar } from "../../overlays/CustomPromptBar";
import { activeRunStatus, closeCustomPromptBar, executeActionTag, handleLensStreamEvent, resetRunTracker } from "../../store/aiRunner";
import { edgesMap, loadSnapshot, nodesMap, performUndo } from "../../store/graphStore";
import { extractStudyCandidatesLocal } from "../../store/studyStore";
import { NodeCard } from "../NodeCard";

vi.mock("../../store/aiRunner", async () => ({
  ...await vi.importActual<typeof import("../../store/aiRunner")>("../../store/aiRunner"),
  executeActionTag: vi.fn(async () => {}),
}));

const partial: NodeDto = {
  id: "partial", type: "probe", status: "draft", title: "Study result",
  content: "Q: What is the trade-off?\nA: si", summary: "", content_hash: "partial", summary_hash: "",
  metadata: { severity: null, lens: "study", created_by: "ai", model: "fixture", token_count: 12 },
  context_controls: { pin_global: false, exclude_from_ai: false },
  layout: { x: 100, y: 160, width: 320, height: 240, collapsed: false }, created_at: 1, updated_at: 1,
};
const snapshot = { path: "", nodes: [partial], edges: [], camera: { x: 0, y: 0, zoom: 1, last_focus_id: partial.id }, token_budget: 6000 };
const flush = () => new Promise(resolve => setTimeout(resolve, 40));

function Harness() { return <><NodeCard node={nodesMap.get(partial.id)!} /><CustomPromptBar /></>; }

describe("incomplete AI response controls", () => {
  let container: HTMLDivElement;
  beforeEach(() => {
    vi.clearAllMocks();
    resetRunTracker();
    activeRunStatus.value = "idle";
    closeCustomPromptBar();
    loadSnapshot(snapshot);
    container = document.createElement("div");
    document.body.appendChild(container);
  });
  afterEach(() => {
    render(null, container);
    container.remove();
    closeCustomPromptBar();
    resetRunTracker();
    activeRunStatus.value = "idle";
  });

  it("distinguishes a live draft from an incomplete response even while another run starts", async () => {
    handleLensStreamEvent({ kind: "skeleton_spawned", node: partial, edges: [] });
    render(<NodeCard node={partial} />, container);
    await flush();
    expect(container.querySelector(".badge--incomplete")).toBeNull();
    expect(container.textContent).toContain("Esc to stop");
    handleLensStreamEvent({ kind: "node_finalized", node: partial });
    handleLensStreamEvent({ kind: "run_completed", run_id: "cancelled", spawned_ids: [partial.id], cancelled: true });
    await flush();
    expect(container.querySelector(".badge--incomplete")?.textContent).toBe("Incomplete");
    expect(container.querySelector(".node-card__streaming-dot")).toBeNull();
    handleLensStreamEvent({ kind: "skeleton_spawned", node: { ...partial, id: "other" }, edges: [] });
    await flush();
    expect(container.querySelector(".badge--incomplete")).not.toBeNull();
  });

  it("retains the badge after reloading persisted draft data and excludes it from Study", async () => {
    render(<NodeCard node={partial} />, container);
    await flush();
    expect(container.querySelector(".badge--incomplete")).not.toBeNull();
    expect(container.textContent).toContain("A: si");
    expect(extractStudyCandidatesLocal(nodesMap, edgesMap)).toHaveLength(0);
    expect(extractStudyCandidatesLocal(new Map([[partial.id, { ...partial, status: "active" }]]), edgesMap).length).toBeGreaterThan(0);
  });

  it("starts a new prompt without overwriting the partial response, including @tag requests", async () => {
    render(<Harness />, container);
    await flush();
    Array.from(container.querySelectorAll("button")).find(button => button.textContent?.includes("Retry with new prompt"))!.click();
    await flush();
    const input = container.querySelector<HTMLInputElement>(".custom-prompt-bar__input")!;
    input.value = "@study Explain the concept again";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(executeActionTag).toHaveBeenCalledWith(expect.objectContaining({ lens: "study" }), "Explain the concept again", { inPlace: false });
    expect(nodesMap.get(partial.id)?.content).toBe(partial.content);
    expect(nodesMap.get(partial.id)?.status).toBe("draft");
  });

  it("discards an AI partial card with Undo support", async () => {
    render(<NodeCard node={partial} />, container);
    await flush();
    Array.from(container.querySelectorAll("button")).find(button => button.textContent === "Discard")!.click();
    await vi.waitFor(() => expect(nodesMap.has(partial.id)).toBe(false));
    await performUndo();
    expect(nodesMap.get(partial.id)?.content).toBe(partial.content);
    expect(nodesMap.get(partial.id)?.status).toBe("draft");
  });

  it("does not offer to discard the original user card after an in-place interruption", async () => {
    const userPartial = { ...partial, metadata: { ...partial.metadata, created_by: "user" as const } };
    loadSnapshot({ ...snapshot, nodes: [userPartial] });
    render(<NodeCard node={userPartial} />, container);
    await flush();
    expect(Array.from(container.querySelectorAll("button")).some(button => button.textContent === "Discard")).toBe(false);
    expect(Array.from(container.querySelectorAll("button")).some(button => button.textContent === "Edit")).toBe(true);
  });
});
