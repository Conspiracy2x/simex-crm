import {
  readWhatsAppSignupEvent,
  type WhatsAppSignupConfig,
  type WhatsAppSignupInput,
} from "./whatsapp-signup";

type FacebookSdk = {
  init(options: { appId: string; version: string; cookie: boolean; xfbml: boolean }): void;
  login(
    callback: (response?: { authResponse?: { code?: string } }) => void,
    options: {
      config_id: string;
      response_type: "code";
      override_default_response_type: true;
      extras: { version: "v5" };
    },
  ): void;
};
type FacebookWindow = Window & { FB?: FacebookSdk };

let pendingSdk: Promise<FacebookSdk> | undefined;

export function loadWhatsAppSignupSdk(config: WhatsAppSignupConfig) {
  const browser = window as FacebookWindow;
  pendingSdk ??= new Promise<FacebookSdk>((resolve, reject) => {
    if (browser.FB) {
      resolve(browser.FB);
      return;
    }
    const script = document.createElement("script");
    script.src = "https://connect.facebook.net/en_US/sdk.js";
    script.async = true;
    script.crossOrigin = "anonymous";
    const timer = window.setTimeout(fail, 12000);
    function fail() {
      window.clearTimeout(timer);
      script.remove();
      reject(
        new Error("The Meta sign-in window could not load. Allow Facebook scripts and try again."),
      );
    }
    script.onerror = fail;
    script.onload = () => {
      window.clearTimeout(timer);
      if (browser.FB) resolve(browser.FB);
      else fail();
    };
    document.head.append(script);
  }).catch((error: unknown) => {
    pendingSdk = undefined;
    throw error;
  });
  return pendingSdk.then((sdk) => {
    sdk.init({ appId: config.appId, version: config.version, cookie: false, xfbml: false });
    return sdk;
  });
}

export function openWhatsAppSignup(
  sdk: FacebookSdk,
  config: WhatsAppSignupConfig,
  onComplete: (input: WhatsAppSignupInput) => void,
  onStop: (message: string) => void,
) {
  type Finish = Extract<ReturnType<typeof readWhatsAppSignupEvent>, { event: "finish" }>;
  let code: string | undefined;
  let session: Finish | undefined;
  let closed = false;
  let settleTimer: number | undefined;
  const expires = window.setTimeout(
    () => stop("The Meta signup window timed out. Close it and try connecting again."),
    15 * 60_000,
  );
  function cleanup() {
    closed = true;
    window.clearTimeout(expires);
    window.clearTimeout(settleTimer);
    window.removeEventListener("message", receive);
  }
  function stop(message: string) {
    if (closed) return;
    cleanup();
    onStop(message);
  }
  function finish() {
    if (closed || !code) return;
    cleanup();
    onComplete({
      code,
      wabas: session?.wabas ?? [],
      phone: session?.phone,
      coexistence: session?.coexistence,
    });
  }
  function receive(event: MessageEvent) {
    const status = readWhatsAppSignupEvent(event.origin, event.data);
    if (status?.event === "cancel")
      stop("WhatsApp authorization was cancelled. You can try again.");
    if (status?.event === "error") {
      stop(
        "Meta could not complete signup. Check your business access and number eligibility, then try again.",
      );
    }
    if (status?.event === "finish") {
      session = status;
      finish();
    }
  }
  window.addEventListener("message", receive);
  try {
    // Keep FB.login in the click handler's call stack so the browser permits the popup.
    sdk.login(
      (response) => {
        if (closed || code) return;
        code = response?.authResponse?.code;
        if (!code) {
          stop(
            "No Meta authorization was received. If the window did not open, allow popups and try again.",
          );
        } else if (session) {
          finish();
        } else {
          // Meta's login callback and Embedded Signup session info arrive independently.
          settleTimer = window.setTimeout(finish, 2500);
        }
      },
      {
        config_id: config.configId,
        response_type: "code",
        override_default_response_type: true,
        extras: { version: "v5" },
      },
    );
  } catch {
    stop("The Meta sign-in window could not open. Allow popups for the CRM and try again.");
  }
  return cleanup;
}
