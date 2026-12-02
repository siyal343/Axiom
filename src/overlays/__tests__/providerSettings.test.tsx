// @vitest-environment jsdom
import { render } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSettingsDto, SaveSettingsInput } from "../../ipc/types";
import { closeSettingsModal, openSettingsModal } from "../../store/aiRunner";
import { SettingsModal } from "../SettingsModal";
import { describeProviderError, redactProviderDetails } from "../providerError";
import { pushToast, toastsSignal, ToastStack } from "../ToastStack";

const settings: AppSettingsDto = {
  reasoning: { provider: "openai_compat", model: "answers-saved", base_url: "https://api.example.test/v1", has_api_key: true, temperature: 0.4, max_tokens: 4096 },
  utility: { provider: "ollama", model: "summaries-saved", base_url: "http://localhost:11434", has_api_key: false, temperature: 0.2, max_tokens: 256 },
  auto_summarize: false, default_token_budget: 6000, theme: "dark", custom_lenses: [],
};
const flush = () => new Promise(resolve => setTimeout(resolve, 40));

describe("provider setup and error recovery", () => {
  let container: HTMLDivElement;
  const invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
    if (command === "get_settings") return structuredClone(settings);
    if (command === "test_provider_connection") return { ok: true, latency_ms: 12, message: "Connected" };
    if (command === "save_settings") {
      const input = args?.input as SaveSettingsInput;
      return { ...input, reasoning: { ...input.reasoning, has_api_key: true }, utility: { ...input.utility, has_api_key: true } };
    }
    if (command === "save_flow_system_prompt") return;
    throw new Error(`Unexpected command ${command}`);
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    toastsSignal.value = [];
    Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke } });
    container = document.createElement("div");
    document.body.appendChild(container);
    render(<SettingsModal />, container);
    openSettingsModal("providers");
    await flush();
  });
  afterEach(() => {
    render(null, container);
    container.remove();
    closeSettingsModal();
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
    toastsSignal.value = [];
  });
  const button = (label: string, root: ParentNode = container) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find(item => item.textContent?.trim() === label)!;
  async function changeModel(value: string): Promise<void> {
    const section = container.querySelector('[aria-label="AI answers"]')!;
    const input = section.querySelector<HTMLInputElement>('input[placeholder="Model ID from your provider"]')!;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
  }

  it("starts with one basic connection and tests its draft without saving unrelated settings", async () => {
    expect(container.querySelector<HTMLDetailsElement>(".settings-advanced")?.open).toBe(false);
    expect(container.querySelector<HTMLDetailsElement>(".settings-summary-setup")?.open).toBe(false);
    await changeModel("answers-draft");
    button("Test Connection", container.querySelector('[aria-label="AI answers"]')!).click();
    await flush();
    expect(invoke).toHaveBeenCalledWith("test_provider_connection", expect.objectContaining({ tier: "reasoning", config: expect.objectContaining({ model: "answers-draft" }), apiKey: null }), undefined);
    expect(invoke.mock.calls.some(([command]) => command === "save_settings")).toBe(false);
  });

  it("keeps summaries and their background-request setting unchanged unless reuse is selected", async () => {
    await changeModel("changed-primary");
    button("Save Settings").click();
    await flush();
    expect(invoke).toHaveBeenCalledWith("save_settings", expect.objectContaining({ reuseReasoningKey: false, input: expect.objectContaining({ auto_summarize: false, utility: expect.objectContaining({ model: "summaries-saved", provider: "ollama" }), utility_api_key: null }) }), undefined);
  });

  it("copies configuration only by explicit opt-in and delegates saved-key reuse to the backend", async () => {
    const checkbox = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).find(input => input.parentElement?.textContent?.includes("Copy AI answers configuration"))!;
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    await flush();
    expect(container.textContent).toContain("Nothing is copied until you save");
    button("Save Settings").click();
    await flush();
    expect(invoke).toHaveBeenCalledWith("save_settings", expect.objectContaining({ reuseReasoningKey: true, input: expect.objectContaining({ auto_summarize: false, reasoning_api_key: null, utility_api_key: null, utility: expect.objectContaining({ model: "answers-saved", provider: "openai_compat" }) }) }), undefined);
  });

  it("selecting Gemini provides its endpoint and requires an explicit model and fresh key", async () => {
    const select = container.querySelector<HTMLSelectElement>('[aria-label="AI answers"] select')!;
    select.value = "gemini";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await flush();
    const primary = container.querySelector('[aria-label="AI answers"]')!;
    expect(primary.querySelector<HTMLInputElement>('input[placeholder="Model ID from your provider"]')?.value).toBe("");
    expect(Array.from(primary.querySelectorAll<HTMLInputElement>('input[type="text"]')).some(input => input.value === "https://generativelanguage.googleapis.com/v1beta/openai/")).toBe(true);
    expect(primary.textContent).toContain("Will clear on save");
  });

  it("shows actionable authentication recovery with expandable sanitized technical details", () => {
    const raw = 'HTTP 401: {"error":"invalid key","api_key":"private-fixture"} Authorization: Bearer another-secret';
    const error = describeProviderError({ code: "PROVIDER_AUTH", message: raw });
    expect(error.message).toContain("AI answers could not authenticate");
    expect(error.message).not.toContain("HTTP");
    expect(error.details).not.toContain("private-fixture");
    expect(error.details).not.toContain("another-secret");
    pushToast(error.message, "error", { label: "Open Settings", onClick: () => openSettingsModal("providers") }, error.details);
    render(<ToastStack />, container);
    expect(container.querySelector("details summary")?.textContent).toBe("Technical details");
    expect(redactProviderDetails("https://example.test/?key=secret-token")).not.toContain("secret-token");
  });
});
