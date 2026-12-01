import { signal } from "@preact/signals";
import { parseIpcError } from "../ipc/client";
import { minimapOpen } from "../store/selection";

export type ToastVariant = "info" | "warning" | "error";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
  action?: ToastAction;
  details?: string;
}

export const toastsSignal = signal<ToastItem[]>([]);
const toastTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function dismissToast(id: string): void {
  const timer = toastTimers.get(id);
  if (timer !== undefined) {
    clearTimeout(timer);
    toastTimers.delete(id);
  }
  toastsSignal.value = toastsSignal.value.filter((t) => t.id !== id);
}

export function pushToast(
  message: string,
  variant: ToastVariant = "info",
  action?: ToastAction,
  details?: string,
): string {
  const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const next: ToastItem = { id, message, variant, action, details };
  toastsSignal.value = [...toastsSignal.value.slice(-3), next];

  if (!details) {
    const timeoutMs = variant === "error" || action !== undefined ? 5000 : 3200;
    const timer = setTimeout(() => {
      toastTimers.delete(id);
      dismissToast(id);
    }, timeoutMs);
    toastTimers.set(id, timer);
  }
  return id;
}

export function notifyIpcError(err: unknown): void {
  const parsed = parseIpcError(err);
  pushToast(parsed.message, parsed.code === "NODE_LOCKED" ? "warning" : "error");
}

export function ToastStack() {
  const items = toastsSignal.value;
  const isMinimapOpen = minimapOpen.value;
  if (items.length === 0) {
    return null;
  }

  return (
    <div
      class={`toast-stack ${isMinimapOpen ? "toast-stack--above-minimap" : ""}`}
      aria-live="polite"
    >
      {items.map((toast) => (
        <div key={toast.id} class={`toast toast--${toast.variant}`}>
          <span class="toast__message">{toast.message}</span>
          {toast.details && <details class="toast__details"><summary>Technical details</summary><pre>{toast.details}</pre></details>}
          {toast.action && (
            <button
              type="button"
              class="toast__action"
              onClick={() => {
                toast.action?.onClick();
                dismissToast(toast.id);
              }}
            >
              {toast.action.label}
            </button>
          )}
          <button
            type="button"
            class="toast__close"
            aria-label="Dismiss"
            onClick={() => dismissToast(toast.id)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
