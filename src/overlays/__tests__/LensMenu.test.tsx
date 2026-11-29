// @vitest-environment jsdom
import { render } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILTIN_LENS_PRESETS, setCustomLenses } from "../../input/actionTags";
import { attachKeymap } from "../../input/keymap";
import { executeActionTag } from "../../store/aiRunner";
import { loadSnapshot } from "../../store/graphStore";
import { modalState, selectedIds } from "../../store/selection";
import { LensMenu } from "../LensMenu";
import type { NodeDto } from "../../ipc/types";

vi.mock("../../store/aiRunner", async () => ({
  ...await vi.importActual<typeof import("../../store/aiRunner")>("../../store/aiRunner"),
  executeActionTag: vi.fn(async () => {}),
}));

const root: NodeDto = {
  id: "root", type: "core", status: "active", title: "Design", content: "A design to review",
  summary: "", content_hash: "root", summary_hash: "",
  metadata: { severity: null, lens: "manual", created_by: "user", model: null, token_count: 5 },
  context_controls: { pin_global: false, exclude_from_ai: false },
  layout: { x: 100, y: 160, width: 320, height: 180, collapsed: false }, created_at: 1, updated_at: 1,
};

function Harness() { return modalState.value === "chord_a" ? <LensMenu /> : null; }
const flush = () => new Promise(resolve => setTimeout(resolve, 40));

describe("Lens menu pointer and keyboard interaction", () => {
  let container: HTMLDivElement;
  let trigger: HTMLButtonElement;
  let detach: () => void;
  const runLens = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    setCustomLenses([]);
    loadSnapshot({ path: "", nodes: [root], edges: [], camera: { x: 0, y: 0, zoom: 1, last_focus_id: root.id }, token_budget: 6000 });
    modalState.value = "navigate";
    container = document.createElement("div");
    trigger = document.createElement("button");
    document.body.append(trigger, container);
    trigger.focus();
    detach = attachKeymap(runLens);
    render(<Harness />, container);
  });

  afterEach(() => {
    detach();
    render(null, container);
    container.remove();
    trigger.remove();
    modalState.value = "navigate";
    setCustomLenses([]);
  });

  async function open(): Promise<void> { modalState.value = "chord_a"; await flush(); }
  function key(value: string, shiftKey = false): void {
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: value, shiftKey, bubbles: true, cancelable: true }));
  }
  const button = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

  it("offers real actions with descriptions and runs Study with a click", async () => {
    await open();
    expect(container.querySelectorAll('button[role="menuitem"]')).toHaveLength(9);
    expect(button("Study & Recall").textContent).toContain("Q");
    expect(button("Study & Recall").textContent).toContain("active-recall quizzes");
    expect(button("Synthesize").disabled).toBe(true);
    button("Study & Recall").click();
    expect(executeActionTag).toHaveBeenCalledWith(expect.objectContaining({ lens: "study" }));
    expect(modalState.value).toBe("navigate");
  });

  it("navigates with arrows, Tab, Home and End; Escape restores focus without running", async () => {
    await open();
    key("ArrowDown");
    expect(document.activeElement).toBe(button("Red-Team"));
    key("Tab");
    expect(document.activeElement).toBe(button("Edge Cases"));
    key("ArrowUp");
    expect(document.activeElement).toBe(button("Red-Team"));
    key("End");
    expect(document.activeElement).toBe(button("Custom Prompt"));
    key("Home");
    expect(document.activeElement).toBe(button("Red-Team"));
    key("Tab", true);
    expect(document.activeElement).toBe(button("Close Lens menu"));
    expect(modalState.value).toBe("chord_a");
    key("Escape");
    expect(modalState.value).toBe("navigate");
    await flush();
    expect(document.activeElement).toBe(trigger);
    expect(executeActionTag).not.toHaveBeenCalled();
    expect(runLens).not.toHaveBeenCalled();
  });

  it.each([["q", "study"], ["r", "red_team"], [" ", "custom"]])("preserves A then %s as the %s shortcut", async (shortcut, lens) => {
    // Canvas keyboard focus, rather than the test's trigger button.
    trigger.blur();
    key("a");
    await flush();
    expect(document.activeElement).toBe(container.querySelector('[role="menu"]'));
    key(shortcut);
    expect(runLens).toHaveBeenCalledWith(lens);
    expect(modalState.value).toBe("navigate");
  });

  it.each(["Enter", " "])("activates a focused action once with %s", async value => {
    await open();
    button("Study & Recall").focus();
    const event = new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true });
    button("Study & Recall").dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(executeActionTag).toHaveBeenCalledTimes(1);
    expect(executeActionTag).toHaveBeenCalledWith(expect.objectContaining({ lens: "study" }));
    expect(modalState.value).toBe("navigate");
  });

  it.each(["click", "Enter", " "])("closes with the X button using %s without running a lens", async action => {
    await open();
    const closeButton = button("Close Lens menu");
    if (action === "click") closeButton.click();
    else { closeButton.focus(); key(action); }
    await flush();
    expect(modalState.value).toBe("navigate");
    expect(document.activeElement).toBe(trigger);
    expect(executeActionTag).not.toHaveBeenCalled();
    expect(runLens).not.toHaveBeenCalled();
  });

  it("includes installed custom lenses and enables Synthesize for multiple selections", async () => {
    const preset = { ...BUILTIN_LENS_PRESETS[0]!, id: "custom-threat" };
    setCustomLenses([preset]);
    selectedIds.value = new Set(["root", "other"]);
    await open();
    expect(button("Synthesize").disabled).toBe(false);
    button(preset.name).click();
    expect(executeActionTag).toHaveBeenCalledWith(expect.objectContaining({ customLens: preset }));
  });

  it("dismisses on an outside pointer click without executing an action", async () => {
    await open();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(modalState.value).toBe("navigate");
    expect(executeActionTag).not.toHaveBeenCalled();
  });
});
