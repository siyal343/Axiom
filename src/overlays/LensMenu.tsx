import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { worldToScreen } from "../canvas/camera";
import { customLensesSignal, getAllActionTags, type ActionTagDef } from "../input/actionTags";
import { executeActionTag } from "../store/aiRunner";
import { cameraControllerRef, cardDomRefs, graphVersion, nodesMap } from "../store/graphStore";
import { focusId, modalState, selectedIds } from "../store/selection";

const SHORTCUTS = [
  ["@redteam", "R"], ["@edgecase", "E"], ["@diverge", "D"],
  ["@feynman", "F"], ["@study", "Q"], ["@research", "L"],
  ["@triage", "T"], ["@synthesize", "S"], ["@custom", "Space"],
] as const;

export function LensMenu() {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const nodeId = focusId.value;
  const selectionCount = selectedIds.value.size;
  void customLensesSignal.value;
  const version = graphVersion.value;
  const actions = getAllActionTags();
  const entries = [
    ...SHORTCUTS.flatMap(([tag, shortcut]) => {
      const action = actions.find(item => item.tag === tag);
      return action ? [{ action, shortcut: shortcut as string }] : [];
    }),
    ...actions.filter(action => action.kind === "lens" && action.customLens)
      .map(action => ({ action, shortcut: "" })),
  ];

  const close = (restoreFocus = false): void => {
    if (modalState.value === "chord_a") modalState.value = "navigate";
    if (restoreFocus) {
      queueMicrotask(() => {
        const trigger = nodeId ? cardDomRefs.get(nodeId)?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]') : null;
        (trigger ?? previousFocus.current)?.focus();
      });
    }
  };

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const position = (): void => {
      const node = nodeId ? nodesMap.get(nodeId) : undefined;
      const controller = cameraControllerRef.current;
      const width = menu.offsetWidth;
      const height = menu.offsetHeight;
      let left = (window.innerWidth - width) / 2;
      let top = 112;
      if (node && controller) {
        const cam = controller.getCamera();
        const origin = worldToScreen(node.layout.x, node.layout.y, cam);
        const right = origin.x + node.layout.width * cam.zoom + 12;
        left = right + width <= window.innerWidth - 16 ? right : origin.x - width - 12;
        top = origin.y;
      }
      menu.style.left = `${Math.max(16, Math.min(window.innerWidth - width - 16, left))}px`;
      menu.style.top = `${Math.max(112, Math.min(window.innerHeight - height - 78, top))}px`;
    };
    position();
    const unsubscribe = cameraControllerRef.current?.subscribeFrame?.(position);
    window.addEventListener("resize", position);
    return () => {
      unsubscribe?.();
      window.removeEventListener("resize", position);
    };
  }, [nodeId, version, entries.length]);

  useEffect(() => {
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    menuRef.current?.focus();
    const onOutsidePointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Element && event.target.closest('[aria-controls="ai-lens-menu"]')) return;
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) close();
    };
    window.addEventListener("pointerdown", onOutsidePointerDown, true);
    return () => window.removeEventListener("pointerdown", onOutsidePointerDown, true);
  }, []);

  const run = (action: ActionTagDef): void => {
    close();
    void executeActionTag(action);
  };

  return (
    <div
      ref={menuRef}
      id="ai-lens-menu"
      class="lens-menu"
      role="menu"
      aria-label="AI lenses"
      tabIndex={-1}
      onPointerDown={event => event.stopPropagation()}
      onKeyDown={event => {
        const selector = event.key === "Tab" ? 'button:not(:disabled)' : 'button[role="menuitem"]:not(:disabled)';
        const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>(selector) ?? []);
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const activeButton = document.activeElement instanceof HTMLButtonElement && menuRef.current?.contains(document.activeElement)
          ? document.activeElement : null;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          close(true);
        } else if (["ArrowDown", "ArrowUp", "Home", "End", "Tab"].includes(event.key)) {
          event.preventDefault();
          event.stopPropagation();
          const backwards = event.key === "ArrowUp" || (event.key === "Tab" && event.shiftKey);
          const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
            : index < 0 ? (backwards ? buttons.length - 1 : 0)
              : (index + (backwards ? -1 : 1) + buttons.length) % buttons.length;
          buttons[next]?.focus();
        } else if (event.key === "Enter" || (event.key === " " && activeButton)) {
          event.preventDefault();
          event.stopPropagation();
          (activeButton ?? buttons[0])?.click();
        }
      }}
    >
      <div class="lens-menu__header">
        <strong>AI lenses</strong>
        <div class="lens-menu__dismiss">
          <span>Esc to close</span>
          <button type="button" class="lens-menu__close" aria-label="Close Lens menu" title="Close (Esc)" onClick={() => close(true)}>
            <span aria-hidden="true">×</span>
          </button>
        </div>
      </div>
      <div class="lens-menu__items">
        {entries.map(({ action, shortcut }) => {
          const needsSelection = action.kind === "lens" && action.lens === "synthesize" && selectionCount < 2;
          const disabled = needsSelection || (action.kind === "lens" && selectionCount === 0 && nodeId === null);
          const description = needsSelection ? "Select two or more cards to combine." : action.description;
          return (
            <button
              key={action.tag}
              type="button"
              role="menuitem"
              class="lens-menu__item"
              aria-label={action.label}
              aria-describedby={`lens-description-${action.tag.slice(1)}`}
              disabled={disabled}
              onClick={() => run(action)}
            >
              <span class="lens-menu__label">{action.label}{shortcut && <kbd>{shortcut}</kbd>}</span>
              <span class="lens-menu__description" id={`lens-description-${action.tag.slice(1)}`}>{description}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
