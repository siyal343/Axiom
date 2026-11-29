import { describe, expect, it } from "vitest";
import { computeEditorRect } from "../editorLayout";

describe("editor placement across zoom levels", () => {
  const bounds = { x: 0, y: 0, width: 320, height: 180 };
  const viewport = { width: 1280, height: 800 };

  it.each([1, 2.5])("matches the visible card width at %sx when it fits", zoom => {
    const rect = computeEditorRect(bounds, { x: 240, y: 170, zoom }, viewport);
    expect(rect.left).toBe(240);
    expect(rect.top).toBe(170);
    expect(rect.width).toBe(bounds.width * zoom);
    expect(rect.minHeight).toBe(bounds.height * zoom);
  });

  it("keeps text editing readable when the canvas is zoomed out", () => {
    const rect = computeEditorRect(bounds, { x: 240, y: 170, zoom: 0.5 }, viewport);
    expect(rect.width).toBeGreaterThanOrEqual(320);
    expect(rect.minHeight).toBeGreaterThanOrEqual(180);
  });

  it("contains an oversized, offscreen card editor within the minimum window", () => {
    const rect = computeEditorRect(
      { x: -400, y: -400, width: 960, height: 1200 },
      { x: 0, y: 0, zoom: 2.5 },
      { width: 800, height: 560 },
    );
    expect(rect.left).toBeGreaterThanOrEqual(16);
    expect(rect.top).toBeGreaterThanOrEqual(112);
    expect(rect.left + rect.width).toBeLessThanOrEqual(784);
    expect(rect.top + rect.maxHeight).toBeLessThanOrEqual(482);
    expect(rect.minHeight).toBeLessThanOrEqual(rect.maxHeight);
  });

  it("leaves room for the footer and canvas controls as a long document grows", () => {
    const rect = computeEditorRect(bounds, { x: 480, y: 310, zoom: 1 }, viewport);
    expect(rect.maxHeight).toBeGreaterThanOrEqual(rect.minHeight);
    expect(rect.top + rect.maxHeight).toBe(viewport.height - 78);
  });
});
