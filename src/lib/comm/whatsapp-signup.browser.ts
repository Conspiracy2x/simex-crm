import {
  readWhatsAppSignupEvent,
  whatsappSignupInput,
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
type FacebookWindow = Window & { FB?: FacebookSdk; fbAsyncInit?: () => void };

let pendingSdk: Promise<FacebookSdk> | undefined;

export function loadWhatsAppSignupSdk(config: WhatsAppSignupConfig) {
  const browser = window as FacebookWindow;
  pendingSdk ??= new Promise<FacebookSdk>((resolve, reject) => {
    if (browser.FB) {
      resolve(browser.FB);
      return;
    }
    const script = document.createElement("script");
    const previousInit = browser.fbAsyncInit;
    script.src = "https://connect.facebook.net/en_US/sdk.js";
    script.async = true;
    script.crossOrigin = "anonymous";
    const timer = window.setTimeout(fail, 12000);
    function clear() {
      window.clearTimeout(timer);
      if (browser.fbAsyncInit === ready) {
        if (previousInit) browser.fbAsyncInit = previousInit;
        else delete browser.fbAsyncInit;
      }
      script.onerror = null;
      script.onload = null;
    }
    function fail() {
      clear();
      script.remove();
      reject(
        new Error("The Meta sign-in window could not load. Allow Facebook scripts and try again."),
      );
    }
    function ready() {
      if (!browser.FB) return;
      clear();
      resolve(browser.FB);
    }
    browser.fbAsyncInit = ready;
    script.onerror = fail;
    script.onload = ready;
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
  onWaiting: () => void,
) {
  type Finish = Extract<ReturnType<typeof readWhatsAppSignupEvent>, { event: "finish" }>;
  let code: string | undefined;
  let session: Finish | undefined;
  let closed = false;
  let settleTimer: number | undefined;
  const delayed = window.setTimeout(onWaiting, 25000);
  const expires = window.setTimeout(
    () => stop("Meta did not respond in time. Allow popups for this CRM, then try again."),
    3 * 60_000,
  );
  function cleanup() {
    closed = true;
    window.clearTimeout(expires);
    window.clearTimeout(delayed);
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
    if (status?.event === "finish" && !session) {
      session = status;
      if (code) finish();
      else
        settleTimer = window.setTimeout(
          () =>
            stop(
              "Meta finished without an authorization code. Try again and click Finish in the Meta window before closing it.",
            ),
          12000,
        );
    }
  }
  window.addEventListener("message", receive);
  try {
    // Keep FB.login in the click handler's call stack so the browser permits the popup.
    sdk.login(
      (response) => {
        if (closed || code) return;
        const authorization = whatsappSignupInput.shape.code.safeParse(
          response?.authResponse?.code,
        );
        if (!authorization.success) {
          stop(
            "Meta did not return authorization. Click Finish in the Meta window. If it did not open, allow popups for this CRM and try again.",
          );
          return;
        }
        code = authorization.data;
        if (session) finish();
        else {
          // The provider can verify a single account and number if session info never arrives.
          settleTimer = window.setTimeout(finish, 8000);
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
