import { afterEach, describe, expect, it, vi } from "vitest";
import { loadWhatsAppSignupSdk, openWhatsAppSignup } from "@/lib/comm/whatsapp-signup.browser";

const config = { appId: "8000", configId: "8001", version: "v26.0" };
type Sdk = Parameters<typeof openWhatsAppSignup>[0];
type LoginCallback = Parameters<Sdk["login"]>[0];
const browser = window as Window & {
  FB?: Partial<Sdk> & { __buffer?: unknown };
  fbAsyncInit?: () => void;
};

function start(mode: "popup" | "blocked" | "silent" = "popup") {
  let callback: LoginCallback | undefined;
  const popup = { closed: false, close: vi.fn() } as unknown as Window;
  const native = window.open;
  window.open = vi.fn(() => (mode === "blocked" ? null : popup));
  const login = vi.fn((handler: LoginCallback) => {
    callback = handler;
    if (mode !== "silent") window.open("https://www.facebook.com/");
  });
  const complete = vi.fn();
  const stop = vi.fn();
  const step = vi.fn();
  const close = openWhatsAppSignup({ login, init: vi.fn() }, config, complete, stop, step);
  window.open = native;
  return {
    code: (code?: string) => callback?.(code ? { authResponse: { code } } : undefined),
    login,
    complete,
    stop,
    close,
    step,
    popup,
  };
}

function metaMessage(source: Window, event: string, origin = "https://www.facebook.com") {
  window.dispatchEvent(
    new MessageEvent("message", {
      origin,
      source,
      data: JSON.stringify({
        type: "WA_EMBEDDED_SIGNUP",
        event,
        data: { phone_number_id: "345", messaging_account_ids: ["123"] },
      }),
    }),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete browser.FB;
  delete browser.fbAsyncInit;
  document
    .querySelectorAll('script[src="https://connect.facebook.net/en_US/sdk.js"]')
    .forEach((s) => s.remove());
});

describe("WhatsApp SDK readiness", () => {
  it("waits for the real bundle after the bootstrap loads its queueing stub", async () => {
    const initStub = vi.fn();
    const loginStub = vi.fn();
    const loaded = vi.fn();
    const loading = loadWhatsAppSignupSdk(config);
    void loading.then(loaded);
    browser.FB = { __buffer: {}, init: initStub, login: loginStub };
    document.querySelector('script[src*="connect.facebook.net"]')?.dispatchEvent(new Event("load"));
    await Promise.resolve();
    expect(loaded).not.toHaveBeenCalled();
    expect(initStub).not.toHaveBeenCalled();
    const real = { init: vi.fn(), login: vi.fn() };
    browser.FB = real;
    browser.fbAsyncInit?.();
    expect(await loading).toBe(real);
    expect(await loadWhatsAppSignupSdk(config)).toBe(real);
    expect(real.init).toHaveBeenCalledExactlyOnceWith({
      appId: "8000",
      version: "v26.0",
      cookie: false,
      xfbml: false,
    });
  });

  it("times out a bootstrap without a bundle and retries without the failed stub", async () => {
    vi.useFakeTimers();
    const first = loadWhatsAppSignupSdk(config);
    const rejection = expect(first).rejects.toMatchObject({ stage: "load" });
    browser.FB = { __buffer: {}, init: vi.fn(), login: vi.fn() };
    vi.advanceTimersByTime(15000);
    await rejection;
    expect(browser.FB).toBeUndefined();
    const retry = loadWhatsAppSignupSdk(config);
    browser.FB = { init: vi.fn(), login: vi.fn() };
    browser.fbAsyncInit?.();
    expect(await retry).toBe(browser.FB);
  });
});

describe("WhatsApp signup popup", () => {
  it.each([true, false])(
    "joins the independent Meta callbacks exactly once (code first: %s)",
    (codeFirst) => {
      const attempt = start();
      expect(attempt.login).toHaveBeenCalledWith(expect.any(Function), {
        config_id: config.configId,
        response_type: "code",
        override_default_response_type: true,
        extras: { version: "v5" },
      });
      if (codeFirst) attempt.code("one-time-code");
      metaMessage(attempt.popup, "FINISH");
      if (!codeFirst) attempt.code("one-time-code");
      metaMessage(attempt.popup, "FINISH");
      attempt.code("duplicate-code");
      expect(attempt.complete).toHaveBeenCalledExactlyOnceWith({
        code: "one-time-code",
        phone: "345",
        wabas: ["123"],
        coexistence: false,
      });
      expect(attempt.stop).not.toHaveBeenCalled();
    },
  );

  it("rejects deceptive origins and stale popup sources across a retry", () => {
    vi.useFakeTimers();
    const previous = start();
    previous.close();
    const attempt = start();
    attempt.code("one-time-code");
    metaMessage(previous.popup, "CANCEL");
    metaMessage(previous.popup, "FINISH");
    previous.code("stale-code");
    metaMessage(attempt.popup, "FINISH", "https://www.facebook.com.evil.test");
    expect(attempt.complete).not.toHaveBeenCalled();
    expect(attempt.stop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(8000);
    expect(attempt.complete).toHaveBeenCalledExactlyOnceWith({
      code: "one-time-code",
      wabas: [],
      phone: undefined,
      coexistence: undefined,
    });
  });

  it("keeps an empty SDK callback from swallowing the official cancellation event", () => {
    const attempt = start();
    attempt.code();
    metaMessage(attempt.popup, "CANCEL");
    expect(attempt.stop).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/cancelled/),
      "cancelled",
    );
    expect(attempt.complete).not.toHaveBeenCalled();
  });

  it("stops if Meta finishes without returning an authorization code", () => {
    vi.useFakeTimers();
    const attempt = start();
    metaMessage(attempt.popup, "FINISH");
    vi.advanceTimersByTime(15000);
    attempt.code("late-code");
    expect(attempt.stop).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/without returning an authorization code/),
      "missing-code",
    );
    expect(attempt.complete).not.toHaveBeenCalled();
  });

  it("reports blocked and silent popup paths without waiting for a full onboarding session", () => {
    vi.useFakeTimers();
    const blocked = start("blocked");
    expect(blocked.stop).toHaveBeenCalledExactlyOnceWith(expect.any(String), "popup-blocked");
    const silent = start("silent");
    vi.advanceTimersByTime(25000);
    expect(silent.stop).toHaveBeenCalledExactlyOnceWith(expect.any(String), "missing-callback");
  });

  it("allows an active popup time for onboarding and still bounds an abandoned session", () => {
    vi.useFakeTimers();
    const attempt = start();
    vi.advanceTimersByTime(14 * 60_000);
    expect(attempt.stop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(attempt.stop).toHaveBeenCalledExactlyOnceWith(expect.any(String), "timeout");
  });
});
