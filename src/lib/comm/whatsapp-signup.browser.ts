import {
  readWhatsAppSignupEvent,
  whatsappSignupInput,
  type SignupSessionShape,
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
type FacebookWindow = Window & {
  FB?: Partial<FacebookSdk> & { __buffer?: unknown };
  fbAsyncInit?: () => void;
};

let initialized: { sdk: FacebookSdk; appId: string; version: string } | undefined;
let pendingSdk: Promise<FacebookSdk> | undefined;

export class WhatsAppSdkError extends Error {
  constructor(public readonly stage: "load" | "init") {
    super(
      stage === "load"
        ? "Meta’s SDK did not load. Allow Facebook scripts and try again."
        : "Meta’s SDK could not initialize. Ask a Developer to check the app configuration.",
    );
  }
}

function readySdk(sdk: FacebookWindow["FB"]): sdk is FacebookSdk {
  // Meta's bootstrap exposes init and login immediately as queueing stubs. The real bundle
  // replaces that object and calls fbAsyncInit. A bootstrap script load is not SDK readiness.
  return (
    !!sdk && !sdk.__buffer && typeof sdk.init === "function" && typeof sdk.login === "function"
  );
}

export function loadWhatsAppSignupSdk(config: WhatsAppSignupConfig) {
  const browser = window as FacebookWindow;
  const appId = config.appId;
  const version = config.version;
  if (
    initialized &&
    initialized.sdk === browser.FB &&
    initialized.appId === appId &&
    initialized.version === version
  ) {
    return Promise.resolve(initialized.sdk);
  }
  pendingSdk ??= new Promise<FacebookSdk>((resolve, reject) => {
    const previousInit = browser.fbAsyncInit;
    let settled = false;
    const initialSdk = browser.FB;
    const script = initialSdk ? undefined : document.createElement("script");
    const timer = readySdk(initialSdk) ? undefined : window.setTimeout(fail, 15000);

    function cleanup() {
      settled = true;
      window.clearTimeout(timer);
      if (browser.fbAsyncInit === ready) {
        if (previousInit) browser.fbAsyncInit = previousInit;
        else delete browser.fbAsyncInit;
      }
      if (script) script.onerror = script.onload = null;
    }

    function fail() {
      if (settled) return;
      cleanup();
      script?.remove();
      // A failed bootstrap stub stops Meta from loading a replacement on Retry.
      if (script && !initialSdk && browser.FB?.__buffer) delete browser.FB;
      reject(new WhatsAppSdkError("load"));
    }

    function ready() {
      const sdk = browser.FB;
      if (settled || !readySdk(sdk)) return;
      cleanup();
      try {
        sdk.init({ appId, version, cookie: false, xfbml: false });
        initialized = { sdk, appId, version };
        resolve(sdk);
      } catch {
        reject(new WhatsAppSdkError("init"));
      }
    }

    if (readySdk(initialSdk)) {
      ready();
      return;
    }
    browser.fbAsyncInit = ready;
    if (!script) return;
    script.src = "https://connect.facebook.net/en_US/sdk.js";
    script.async = true;
    script.crossOrigin = "anonymous";
    script.onerror = fail;
    script.onload = ready;
    document.head.append(script);
  }).finally(() => {
    pendingSdk = undefined;
  });
  return pendingSdk;
}

const signupFailures = {
  "popup-blocked": "The Meta login window was blocked. Allow popups for this CRM and try again.",
  "popup-open": "The Meta login window could not open. Reload the setup and try again.",
  "popup-closed":
    "The Meta window closed before returning authorization. Reopen it and click Finish.",
  cancelled: "WhatsApp authorization was cancelled. You can try again.",
  "provider-error":
    "Meta could not complete signup. Check your business access and number eligibility.",
  "missing-code":
    "Meta finished without returning an authorization code. Reopen it and click Finish before closing.",
  "missing-callback":
    "Meta did not open a tracked window or return a callback. Check your popup settings and the CRM’s Meta allowed domain.",
  "missing-session":
    "Meta returned authorization without the WhatsApp signup result. Retry and finish the setup in Meta.",
  "missing-account":
    "Meta’s signup result did not include the selected WhatsApp Business account. Retry and select the office account.",
  "missing-phone":
    "Meta’s signup result did not include the selected phone number. Retry and select the office number.",
  "missing-assets":
    "Meta’s signup result did not include the selected account or phone number. Retry and select both in Meta.",
  "invalid-assets":
    "Meta returned invalid or conflicting account information. Retry and select one office account and number.",
  timeout:
    "WhatsApp authorization timed out. Start a new attempt when you are ready to finish in Meta.",
} as const;
type SignupFailure = keyof typeof signupFailures;
export type SignupBrowserStep =
  | "loginInvoked"
  | "popupOpened"
  | "loginCallback"
  | "authorizationCode"
  | "sessionEvent"
  | "submitted";

export function openWhatsAppSignup(
  sdk: FacebookSdk,
  config: WhatsAppSignupConfig,
  onComplete: (input: WhatsAppSignupInput) => void,
  onStop: (message: string, reason: SignupFailure) => void,
  onStep: (step: SignupBrowserStep) => void,
  onSession?: (shape: SignupSessionShape, afterCode: boolean) => void,
) {
  type Finish = Extract<ReturnType<typeof readWhatsAppSignupEvent>, { event: "finish" }>;
  let code: string | undefined;
  let session: Finish | undefined;
  let sessionFailure: SignupFailure = "missing-session";
  let popup: Window | null = null;
  let blocked = false;
  let closed = false;
  let settleTimer: number | undefined;
  let closeTimer: number | undefined;
  let openingTimer: number | undefined;
  let popupWatch: number | undefined;
  const expires = window.setTimeout(() => stop("timeout"), 15 * 60_000);

  function cleanup() {
    closed = true;
    window.clearTimeout(expires);
    window.clearTimeout(settleTimer);
    window.clearTimeout(closeTimer);
    window.clearTimeout(openingTimer);
    window.clearInterval(popupWatch);
    window.removeEventListener("message", receive);
  }

  function stop(reason: SignupFailure) {
    if (closed) return;
    cleanup();
    onStop(signupFailures[reason], reason);
  }

  function finish() {
    if (closed || !code || !session) return;
    cleanup();
    onStep("submitted");
    onComplete({
      code,
      wabas: session.wabas,
      phone: session.phone,
      coexistence: session.coexistence,
    });
  }

  function receive(event: MessageEvent) {
    // Bind Meta session messages to this specific popup. Late messages from a previous
    // attempt cannot be paired with a new code.
    if (!popup || event.source !== popup) return;
    const status = readWhatsAppSignupEvent(
      event.origin,
      event.data,
      onSession ? (shape) => onSession(shape, !!code) : undefined,
    );
    if (!status) return;
    if (status.event === "cancel") stop("cancelled");
    else if (status.event === "error") stop("provider-error");
    else if (status.event === "invalid") sessionFailure = "invalid-assets";
    else if (status.event === "incomplete" && sessionFailure !== "invalid-assets") {
      sessionFailure = status.hasAccount
        ? "missing-phone"
        : status.hasPhone
          ? "missing-account"
          : "missing-assets";
    } else if (status.event === "finish" && !session) {
      onStep("sessionEvent");
      session = status;
      if (code) finish();
      else {
        window.clearTimeout(closeTimer);
        window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(() => stop("missing-code"), 15000);
      }
    }
  }

  function loginCallback(response?: { authResponse?: { code?: string } }) {
    if (closed || code) return;
    window.clearTimeout(openingTimer);
    onStep("loginCallback");
    const authorization = whatsappSignupInput.shape.code.safeParse(response?.authResponse?.code);
    if (!authorization.success) {
      if (!session && settleTimer === undefined) {
        // The session event can trail an empty login callback, especially when the popup closes.
        settleTimer = window.setTimeout(() => stop("missing-code"), 5000);
      }
      return;
    }
    code = authorization.data;
    onStep("authorizationCode");
    window.clearTimeout(closeTimer);
    window.clearTimeout(settleTimer);
    if (session) finish();
    // Leave time for the server to exchange Meta's short-lived authorization code.
    else settleTimer = window.setTimeout(() => stop(sessionFailure), 15000);
  }

  window.addEventListener("message", receive);
  const nativeOpen = window.open;
  try {
    // Scope observation to this synchronous SDK call. Keep the native target, features,
    // return value and browser activation intact, and never log the OAuth URL.
    window.open = (...args) => {
      const opened = nativeOpen.apply(window, args);
      if (opened) popup = opened;
      else blocked = true;
      return opened;
    };
    onStep("loginInvoked");
    sdk.login(loginCallback, {
      config_id: config.configId,
      response_type: "code",
      override_default_response_type: true,
      extras: { version: "v5" },
    });
  } catch {
    stop("popup-open");
  } finally {
    window.open = nativeOpen;
  }

  if (!closed) {
    if (!popup && blocked) stop("popup-blocked");
    else if (popup) {
      onStep("popupOpened");
      popupWatch = window.setInterval(() => {
        if (!popup?.closed || !document.hasFocus()) return;
        window.clearInterval(popupWatch);
        if (!code && !session) closeTimer = window.setTimeout(() => stop("popup-closed"), 5000);
      }, 500);
    } else if (!code && settleTimer === undefined) {
      openingTimer = window.setTimeout(() => stop("missing-callback"), 25000);
    }
  }

  return () => {
    cleanup();
    popup?.close();
  };
}
