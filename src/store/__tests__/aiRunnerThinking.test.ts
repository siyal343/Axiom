import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GraphOp, LensStreamEvent, NodeDto } from "../../ipc/types";

let capturedCallback: ((evt: LensStreamEvent) => void) | null = null;
let resolveRunLens: ((runId: string) => void) | null = null;

vi.mock("../../ipc/client", async () => {
  const actual = await vi.importActual<typeof import("../../ipc/client")>("../../ipc/client");
  return {
    ...actual,
    isTauriRuntime: () => true,
    runLens: vi.fn(
      (
        _lens: string,
        _focusIds: string[],
        onEvent: (evt: LensStreamEvent) => void,
      ): Promise<string> => {
        capturedCallback = onEvent;
        return new Promise<string>((resolve) => {
          resolveRunLens = resolve;
        });
      },
    ),
    cancelRun: vi.fn(async () => {}),
    applyOps: vi.fn(async (ops: GraphOp[]) => ({
      updated_nodes: [],
      deleted_node_ids: ops.flatMap(op => op.op === "delete_nodes" ? op.ids : []),
      deleted_edge_ids: [],
    })),
    resolveOverlaps: vi.fn(async () => []),
  };
});

import {
  activeRunId,
  activeRunFocusIds,
  activeRunSpawnedCount,
  activeRunStatus,
  cancelActiveRun,
  resetRunTracker,
  triggerLens,
} from "../aiRunner";
import { cancelRun, runLens } from "../../ipc/client";
import { loadSnapshot, nodesMap, performUndo } from "../graphStore";
import { graphHistory } from "../history";
import { toastsSignal } from "../../overlays/ToastStack";
import { selectSingle } from "../selection";

function makeRootNode(): NodeDto {
  return {
    id: "node_root",
    type: "core",
    status: "active",
    title: "Root",
    content: "Spec body",
    summary: "",
    content_hash: "h_root",
    summary_hash: "",
    metadata: {
      severity: null,
      lens: "manual",
      created_by: "user",
      model: null,
      token_count: 4,
    },
    context_controls: { pin_global: false, exclude_from_ai: false },
    layout: { x: 0, y: 0, width: 320, height: 180, collapsed: false },
    created_at: 1_700_000_000_000,
    updated_at: 1_700_000_000_000,
  };
}

describe("aiRunner thinking -> streaming -> idle lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(cancelRun).mockResolvedValue(undefined);
    capturedCallback = null;
    resolveRunLens = null;
    activeRunId.value = null;
    activeRunStatus.value = "idle";
    activeRunFocusIds.value = [];
    activeRunSpawnedCount.value = 0;
    resetRunTracker();
    toastsSignal.value = [];
    loadSnapshot({
      path: "",
      nodes: [makeRootNode()],
      edges: [],
      camera: { x: 0, y: 0, zoom: 1, last_focus_id: "node_root" },
      token_budget: 6000,
    });
    selectSingle("node_root");
  });

  function emit(evt: LensStreamEvent): void {
    if (!capturedCallback) throw new Error("No active stream callback");
    capturedCallback(evt);
  }

  async function startStudy(runId = "run_study"): Promise<void> {
    const started = triggerLens("study");
    resolveRunLens?.(runId);
    await started;
  }

  const study: NodeDto = {
    ...makeRootNode(),
    id: "node_study",
    type: "probe",
    status: "active",
    title: "Docker Study",
    content: "Generated explanation and worked example",
    content_hash: "study_content",
    metadata: { ...makeRootNode().metadata, lens: "study", created_by: "ai", model: "test-model" },
  };

  it("recovers a finalized Study result from missing completion and RUN_NOT_FOUND while preserving Undo", async () => {
    await startStudy();
    emit({ kind: "skeleton_spawned", node: { ...study, status: "draft" }, edges: [] });
    emit({ kind: "node_finalized", node: study });
    vi.mocked(cancelRun).mockRejectedValue({ code: "RUN_NOT_FOUND", message: "Already completed" });

    expect(cancelActiveRun()).toBe(true);
    await vi.waitFor(() => expect(activeRunStatus.value).toBe("idle"));
    expect(activeRunId.value).toBeNull();
    expect(activeRunFocusIds.value).toEqual([]);
    expect(activeRunSpawnedCount.value).toBe(0);
    expect(nodesMap.get(study.id)?.content).toBe(study.content);
    expect(graphHistory.size()).toBe(1);
    expect(toastsSignal.value).toHaveLength(0);

    await performUndo();
    expect(nodesMap.has(study.id)).toBe(false);
    await startStudy("run_next");
    expect(activeRunId.value).toBe("run_next");
  });

  it.each(["run_completed", "run_error"] as const)("does not resurrect a run when %s precedes its initial reply", async (kind) => {
    const started = triggerLens("study");
    if (kind === "run_completed") {
      emit({ kind, run_id: "run_early", spawned_ids: [], cancelled: false });
    } else {
      emit({ kind, run_id: "run_early", code: "PROVIDER_NETWORK", message: "Connection lost" });
    }
    resolveRunLens?.("run_early");
    await started;
    expect(activeRunStatus.value).toBe("idle");
    expect(activeRunId.value).toBeNull();
    await startStudy("run_next");
    expect(activeRunId.value).toBe("run_next");
  });

  it("remembers Cancel before the initial reply and blocks a second run while starting", async () => {
    const started = triggerLens("study");
    expect(cancelActiveRun()).toBe(true);
    await triggerLens("study");
    expect(runLens).toHaveBeenCalledTimes(1);
    expect(cancelRun).not.toHaveBeenCalled();
    expect(activeRunStatus.value).toBe("thinking");

    resolveRunLens?.("run_pending");
    await started;
    expect(cancelRun).toHaveBeenCalledWith("run_pending");
    emit({ kind: "run_completed", run_id: "run_pending", spawned_ids: [], cancelled: true });
    expect(activeRunStatus.value).toBe("idle");
    expect(activeRunId.value).toBeNull();
  });

  it("ignores late stream events and the initial reply from an older run", async () => {
    const oldStarted = triggerLens("study");
    const oldReply = resolveRunLens;
    const oldCallback = capturedCallback;
    emit({ kind: "run_completed", run_id: "run_old", spawned_ids: [], cancelled: false });
    await startStudy("run_new");
    oldReply?.("run_old");
    await oldStarted;
    oldCallback?.({ kind: "skeleton_spawned", node: study, edges: [] });
    oldCallback?.({ kind: "run_error", run_id: "run_old", code: "PROVIDER_NETWORK", message: "Old error" });
    expect(activeRunId.value).toBe("run_new");
    expect(activeRunStatus.value).toBe("thinking");
    expect(nodesMap.has(study.id)).toBe(false);
    expect(toastsSignal.value).toHaveLength(0);
  });

  it("does not let an old Cancel rejection clear a newer run", async () => {
    await startStudy("run_old");
    let rejectCancel: (error: unknown) => void = () => {};
    vi.mocked(cancelRun).mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { rejectCancel = reject; }));
    cancelActiveRun();
    emit({ kind: "run_completed", run_id: "run_old", spawned_ids: [], cancelled: true });
    await startStudy("run_new");
    rejectCancel({ code: "RUN_NOT_FOUND", message: "Old run is gone" });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(activeRunId.value).toBe("run_new");
    expect(activeRunStatus.value).toBe("thinking");
  });

  it("retains streamed text until cancellation finalizes and records only one undo entry", async () => {
    await startStudy();
    emit({ kind: "skeleton_spawned", node: { ...study, status: "draft", content: "" }, edges: [] });
    emit({ kind: "token_delta", node_id: study.id, chunk: study.content });
    cancelActiveRun();
    expect(activeRunStatus.value).toBe("streaming");
    emit({ kind: "node_finalized", node: study });
    emit({ kind: "run_completed", run_id: "run_study", spawned_ids: [study.id], cancelled: true });
    expect(activeRunStatus.value).toBe("idle");
    expect(nodesMap.get(study.id)?.content).toBe(study.content);
    expect(graphHistory.size()).toBe(1);
  });

  it("shows cancellation failures and allows another attempt", async () => {
    await startStudy();
    vi.mocked(cancelRun).mockRejectedValueOnce({ code: "PROVIDER_NETWORK", message: "Cancel failed" });
    cancelActiveRun();
    await vi.waitFor(() => expect(toastsSignal.value.some(toast => toast.message === "Cancel failed")).toBe(true));
    expect(activeRunId.value).toBe("run_study");
    vi.mocked(cancelRun).mockRejectedValueOnce({ code: "RUN_NOT_FOUND", message: "Already gone" });
    cancelActiveRun();
    await vi.waitFor(() => expect(activeRunStatus.value).toBe("idle"));
    expect(cancelRun).toHaveBeenCalledTimes(2);
  });

  it("transitions activeRunStatus from thinking to streaming to idle across lens events", async () => {
    expect(activeRunStatus.value).toBe("idle");

    const triggerPromise = triggerLens("red_team");
    expect(activeRunStatus.value).toBe("thinking");
    expect(activeRunFocusIds.value).toEqual(["node_root"]);
    expect(activeRunSpawnedCount.value).toBe(0);

    resolveRunLens?.("run_abc");
    await triggerPromise;
    expect(capturedCallback).not.toBeNull();

    const spawned: NodeDto = {
      ...makeRootNode(),
      id: "lh_spawned",
      type: "loophole",
      status: "draft",
      title: "Edge failure",
      layout: { x: 420, y: 0, width: 320, height: 180, collapsed: false },
    };

    capturedCallback?.({
      kind: "skeleton_spawned",
      node: spawned,
      edges: [
        {
          id: "e_spawned",
          source_id: "lh_spawned",
          target_id: "node_root",
          type: "challenges",
          weight: "summary",
          created_at: 1_700_000_000_001,
        },
      ],
    });
    expect(activeRunStatus.value).toBe("streaming");
    expect(activeRunSpawnedCount.value).toBe(1);

    capturedCallback?.({
      kind: "run_completed",
      run_id: "run_abc",
      spawned_ids: ["lh_spawned"],
      cancelled: false,
    });
    expect(activeRunStatus.value).toBe("idle");
    expect(activeRunFocusIds.value).toEqual([]);
    expect(activeRunSpawnedCount.value).toBe(0);
  });
});
