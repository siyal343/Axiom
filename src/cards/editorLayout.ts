import { type CameraTransform, worldToScreen } from "../canvas/camera";

export interface EditorRect {
  left: number;
  top: number;
  width: number;
  minHeight: number;
  maxHeight: number;
}

export function computeEditorRect(
  bounds: { x: number; y: number; width: number; height: number },
  cam: CameraTransform,
  viewport: { width: number; height: number },
): EditorRect {
  const margin = 16;
  const topSpace = 112;
  const bottomSpace = 78;
  const screenPos = worldToScreen(bounds.x, bounds.y, cam);
  const width = Math.min(
    Math.max(1, viewport.width - margin * 2),
    Math.max(320, Math.round(bounds.width * cam.zoom)),
  );
  const minHeight = Math.min(
    Math.max(1, viewport.height - topSpace - bottomSpace),
    Math.max(180, Math.round(bounds.height * cam.zoom)),
  );
  const left = Math.max(margin, Math.min(viewport.width - width - margin, screenPos.x));
  const top = Math.max(topSpace, Math.min(viewport.height - minHeight - bottomSpace, screenPos.y));
  return {
    left,
    top,
    width,
    minHeight,
    maxHeight: Math.max(minHeight, viewport.height - top - bottomSpace),
  };
}
