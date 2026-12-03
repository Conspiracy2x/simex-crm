import { afterEach, describe, expect, it, vi } from "vitest";
import { openWhatsAppSignup } from "@/lib/comm/whatsapp-signup.browser";

const config = { appId: "8000", configId: "8001", version: "v26.0" };
type LoginCallback = Parameters<Parameters<typeof openWhatsAppSignup>[0]["login"]>[0];

function start() {
  let callback: LoginCallback | undefined;
  const login = vi.fn((handler: LoginCallback) => {
    callback = handler;
  });
  const complete = vi.fn();
  const stop = vi.fn();
  const close = openWhatsAppSignup({ login, init: vi.fn() }, config, complete, stop);
  return {
    code: (code: string) => callback?.({ authResponse: { code } }),
    login,
    complete,
    stop,
    close,
  };
}

function metaMessage(event: string, origin = "https://www.facebook.com") {
  window.dispatchEvent(
    new MessageEvent("message", {
      origin,
      data: JSON.stringify({
        type: "WA_EMBEDDED_SIGNUP",
        event,
        data: { phone_number_id: "345", messaging_account_ids: ["123"] },
      }),
    }),
  );
}

afterEach(() => vi.useRealTimers());

describe("WhatsApp signup popup", () => {
  it.each([true, false])("joins the independent Meta callbacks exactly once", (codeFirst) => {
    const attempt = start();
    expect(attempt.login).toHaveBeenCalledWith(expect.any(Function), {
      config_id: config.configId,
      response_type: "code",
      override_default_response_type: true,
      extras: { version: "v5" },
    });
    if (codeFirst) attempt.code("one-time-code");
    metaMessage("FINISH");
    if (!codeFirst) attempt.code("one-time-code");
    metaMessage("FINISH");
    attempt.code("duplicate-code");
    expect(attempt.complete).toHaveBeenCalledExactlyOnceWith({
      code: "one-time-code",
      phone: "345",
      wabas: ["123"],
      coexistence: false,
    });
    expect(attempt.stop).not.toHaveBeenCalled();
  });

  it("discards events from other origins and uses verified server fallback when Meta omits session info", () => {
    vi.useFakeTimers();
    const attempt = start();
    attempt.code("one-time-code");
    metaMessage("FINISH", "https://www.facebook.com.evil.test");
    expect(attempt.complete).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2500);
    expect(attempt.complete).toHaveBeenCalledExactlyOnceWith({
      code: "one-time-code",
      wabas: [],
      phone: undefined,
      coexistence: undefined,
    });
  });

  it("cleans up after cancellation and leaves further requests untouched", () => {
    const attempt = start();
    metaMessage("CANCEL");
    metaMessage("FINISH");
    attempt.code("one-time-code");
    expect(attempt.stop).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/cancelled/));
    expect(attempt.complete).not.toHaveBeenCalled();
    attempt.close();
  });
});
