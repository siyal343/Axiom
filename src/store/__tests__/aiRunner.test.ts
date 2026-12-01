import { beforeEach, describe, expect, it } from "vitest";
import type { EdgeDto, NodeDto } from "../../ipc/types";
import { toastsSignal } from "../../overlays/ToastStack";
import {
  applySummaryUpdate,
  dismissTriageBanner,
  handleLensStreamEvent,
  resetRunTracker,
  streamingNodeIds,
  settingsModalOpen,
  settingsActiveTab,
  triageBanner,
} from "../aiRunner";
import {
  edgesMap,
  graphVersion,
  loadSnapshot,
  nodesMap,
  performRedo,
  performUndo,
} from "../graphStore";
import { canUndoSignal, graphHistory } from "../history";
import { focusId, selectSingle } from "../selection";

function makeNode(
  id: string,
  type: NodeDto["type"],
  status: NodeDto["status"],
  title: string,
): NodeDto {
  return {
    id,
    type,
    status,
    title,
    content: "",
    summary: "",
    content_hash: `hash_${id}`,
    summary_hash: "",
    metadata: {
      severity: type === "loophole" ? "high" : null,
      lens: type === "core" ? "manual" : "red_team",
      created_by: type === "core" ? "user" : "ai",
      model: type === "core" ? null : "gpt-4o",
      token_count: 10,
    },
    context_controls: { pin_global: false, exclude_from_ai: false },
    layout: { x: 0, y: 0, width: 320, height: 180, collapsed: false },
    created_at: 1_700_000_000_000,
    updated_at: 1_700_000_000_000,
  };
}

function makeEdge(id: string, source_id: string, target_id: string, type: EdgeDto["type"]): EdgeDto {
  return {
    id,
    source_id,
    target_id,
    type,
    weight: "summary",
    created_at: 1_700_000_000_000,
  };
}

describe("Slice 4 aiRunner: grouped Undo/Redo, Red-Team triage, PROVIDER_AUTH toast & silent summaries", () => {
  beforeEach(() => {
    loadSnapshot({
      path: "",
      nodes: [
        makeNode("node_root", "core", "active", "Root Spec"),
        makeNode("node_other", "core", "active", "Other Spec"),
      ],
      edges: [],
      camera: { x: 0, y: 0, zoom: 1, last_focus_id: "node_root" },
      token_budget: 6000,
    });
    toastsSignal.value = [];
    settingsModalOpen.value = false;
    dismissTriageBanner();
    resetRunTracker();
  });

  it("groups multi-card AI run into 1 undoable history entry and activates Red-Team triage when focus unchanged", async () => {
    selectSingle("node_root");
    resetRunTracker("red_team", "node_root");

    const lh1 = makeNode("lh_1", "loophole", "draft", "Race Condition");
    const lh2 = makeNode("lh_2", "loophole", "draft", "Memory Leak");
    const e1 = makeEdge("e_1", "lh_1", "node_root", "challenges");
    const e2 = makeEdge("e_2", "lh_2", "node_root", "challenges");

    handleLensStreamEvent({ kind: "skeleton_spawned", node: lh1, edges: [e1] });
    handleLensStreamEvent({ kind: "token_delta", node_id: "lh_1", chunk: "Details..." });
    handleLensStreamEvent({
      kind: "node_finalized",
      node: { ...lh1, status: "active", content: "Details..." },
    });
    handleLensStreamEvent({ kind: "skeleton_spawned", node: lh2, edges: [e2] });
    handleLensStreamEvent({
      kind: "node_finalized",
      node: { ...lh2, status: "active", content: "Leak details" },
    });
    handleLensStreamEvent({
      kind: "run_completed",
      run_id: "run_1",
      spawned_ids: ["lh_1", "lh_2"],
      cancelled: false,
    });

    expect(nodesMap.has("lh_1")).toBe(true);
    expect(nodesMap.has("lh_2")).toBe(true);
    expect(edgesMap.has("e_1")).toBe(true);
    expect(edgesMap.has("e_2")).toBe(true);
    expect(graphHistory.size()).toBe(1);
    expect(canUndoSignal.value).toBe(true);

    // Red-Team triage automatically focused first loophole & showed triage banner
    expect(focusId.value).toBe("lh_1");
    expect(triageBanner.value).toContain("Triage:");

    // Single Undo rolls back all nodes & edges from the AI run
    await performUndo();
    expect(nodesMap.has("lh_1")).toBe(false);
    expect(nodesMap.has("lh_2")).toBe(false);
    expect(edgesMap.has("e_1")).toBe(false);
    expect(edgesMap.has("e_2")).toBe(false);

    // Single Redo restores both spawned nodes & edges
    await performRedo();
    expect(nodesMap.has("lh_1")).toBe(true);
    expect(nodesMap.has("lh_2")).toBe(true);
    expect(edgesMap.has("e_1")).toBe(true);
    expect(edgesMap.has("e_2")).toBe(true);
  });

  it("does not steal focus or show triage banner if user manually moved focus during Red-Team run", () => {
    selectSingle("node_root");
    resetRunTracker("red_team", "node_root");

    const lh1 = makeNode("lh_1", "loophole", "draft", "Finding");
    handleLensStreamEvent({
      kind: "skeleton_spawned",
      node: lh1,
      edges: [makeEdge("e_1", "lh_1", "node_root", "challenges")],
    });

    // User manually navigates away mid-stream
    selectSingle("node_other");

    handleLensStreamEvent({
      kind: "node_finalized",
      node: { ...lh1, status: "active", content: "Text" },
    });
    handleLensStreamEvent({
      kind: "run_completed",
      run_id: "run_2",
      spawned_ids: ["lh_1"],
      cancelled: false,
    });

    expect(focusId.value).toBe("node_other");
    expect(triageBanner.value).toBeNull();
  });

  it("keeps cancelled results draft through Undo/Redo and does not triage them as finished findings", async () => {
    selectSingle("node_root");
    resetRunTracker("red_team", "node_root");
    const partial = { ...makeNode("partial", "loophole", "draft", "Partial finding"), content: "Trade-off: si" };
    handleLensStreamEvent({ kind: "skeleton_spawned", node: partial, edges: [] });
    expect(streamingNodeIds.value.has(partial.id)).toBe(true);
    handleLensStreamEvent({ kind: "node_finalized", node: partial });
    handleLensStreamEvent({ kind: "run_completed", run_id: "cancelled", spawned_ids: [partial.id], cancelled: true });
    expect(streamingNodeIds.value.size).toBe(0);
    expect(nodesMap.get(partial.id)?.status).toBe("draft");
    expect(focusId.value).toBe("node_root");
    expect(triageBanner.value).toBeNull();
    await performUndo();
    expect(nodesMap.has(partial.id)).toBe(false);
    await performRedo();
    expect(nodesMap.get(partial.id)?.status).toBe("draft");
    expect(nodesMap.get(partial.id)?.content).toBe("Trade-off: si");
  });

  it("restores the original text and status when undoing a cancelled in-place response", async () => {
    const root = nodesMap.get("node_root")!;
    resetRunTracker("feynman", root.id, { nodeId: root.id, prevTitle: root.title, prevContent: root.content, prevStatus: root.status });
    const partial = { ...root, status: "draft" as const, content: "Original text plus partial answer" };
    handleLensStreamEvent({ kind: "skeleton_spawned", node: partial, edges: [] });
    handleLensStreamEvent({ kind: "node_finalized", node: partial });
    handleLensStreamEvent({ kind: "run_completed", run_id: "cancelled-in-place", spawned_ids: [root.id], cancelled: true });
    await performUndo();
    expect(nodesMap.get(root.id)?.status).toBe("active");
    expect(nodesMap.get(root.id)?.content).toBe(root.content);
    await performRedo();
    expect(nodesMap.get(root.id)?.status).toBe("draft");
    expect(nodesMap.get(root.id)?.content).toBe(partial.content);
  });

  it("offers Open Settings action toast on PROVIDER_AUTH run_error", () => {
    resetRunTracker("diverge", "node_root");
    handleLensStreamEvent({
      kind: "run_error",
      run_id: "run_auth",
      code: "PROVIDER_AUTH",
      message: "Invalid API key",
    });

    expect(toastsSignal.value.length).toBe(1);
    const toast = toastsSignal.value[0]!;
    expect(toast.action?.label).toBe("Open Settings");
    toast.action?.onClick();
    expect(settingsModalOpen.value).toBe(true);
    expect(settingsActiveTab.value).toBe("providers");
    expect(toast.message).toContain("could not authenticate");
    expect(toast.details).toBe("Invalid API key");
  });

  it("applies background summary updates silently without bumping graphVersion", () => {
    const versionBefore = graphVersion.value;
    applySummaryUpdate({
      node_id: "node_root",
      summary: "Concise two-sentence summary.",
      summary_hash: "hash_node_root",
    });

    expect(graphVersion.value).toBe(versionBefore);
    expect(nodesMap.get("node_root")?.summary).toBe("Concise two-sentence summary.");
    expect(nodesMap.get("node_root")?.summary_hash).toBe("hash_node_root");
  });

  it("streams in-place @tag response into the focused node with single undoable text history", async () => {
    const originalPrompt = "@feynman Explain quantum tunneling";
    const root = nodesMap.get("node_root");
    expect(root).toBeDefined();
    if (!root) return;

    nodesMap.set("node_root", {
      ...root,
      title: "New Concept",
      content: originalPrompt,
    });
    selectSingle("node_root");
    resetRunTracker("feynman", "node_root", {
      nodeId: "node_root",
      prevTitle: "New Concept",
      prevContent: originalPrompt,
    });

    const draftInPlace: NodeDto = {
      ...root,
      status: "draft",
      title: "Explain Quantum Tunneling",
      content: `${originalPrompt}\n\n---\n\n`,
    };
    const finalizedInPlace: NodeDto = {
      ...draftInPlace,
      status: "active",
      content: `${originalPrompt}\n\n---\n\nAnswer body...`,
    };

    handleLensStreamEvent({ kind: "skeleton_spawned", node: draftInPlace, edges: [] });
    handleLensStreamEvent({ kind: "token_delta", node_id: "node_root", chunk: "Answer body..." });
    handleLensStreamEvent({ kind: "node_finalized", node: finalizedInPlace });
    handleLensStreamEvent({
      kind: "run_completed",
      run_id: "run_inplace",
      spawned_ids: ["node_root"],
      cancelled: false,
    });

    expect(nodesMap.size).toBe(2);
    expect(edgesMap.size).toBe(0);
    expect(nodesMap.get("node_root")?.title).toBe("Explain Quantum Tunneling");
    expect(nodesMap.get("node_root")?.content).toBe(`${originalPrompt}\n\n---\n\nAnswer body...`);
    expect(graphHistory.size()).toBe(1);

    await performUndo();
    expect(nodesMap.has("node_root")).toBe(true);
    expect(nodesMap.size).toBe(2);
    expect(nodesMap.get("node_root")?.title).toBe("New Concept");
    expect(nodesMap.get("node_root")?.content).toBe(originalPrompt);

    await performRedo();
    expect(nodesMap.get("node_root")?.title).toBe("Explain Quantum Tunneling");
    expect(nodesMap.get("node_root")?.content).toBe(`${originalPrompt}\n\n---\n\nAnswer body...`);
  });
});
