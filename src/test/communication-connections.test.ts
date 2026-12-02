import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { smtpVerify } from "@/lib/comm/smtp.server";
import { waErrorMessage, waRequest } from "@/lib/comm/whatsapp.server";

const server = vi.hoisted(() => ({ mode: "plain", writes: [] as string[], upgraded: false }));

vi.mock("node:tls", async () => {
  const { EventEmitter } = await import("node:events");
  function connect(options: { socket?: unknown }, ready?: () => void) {
    const socket = new EventEmitter() as InstanceType<typeof EventEmitter> & {
      write: (line: string) => void;
      destroy: () => void;
      setTimeout: () => void;
    };
    let loginStep = 0;
    if (options.socket) server.upgraded = true;
    socket.setTimeout = () => undefined;
    socket.destroy = () => {
      socket.emit("close");
    };
    socket.write = (raw) => {
      const line = raw.trim();
      server.writes.push(line);
      queueMicrotask(() => {
        if (server.mode === "closed") {
          socket.emit("close");
          return;
        }
        let response = "250 OK";
        if (line.startsWith("EHLO"))
          response =
            server.mode === "starttls" && !server.upgraded
              ? "250-hello\r\n250 STARTTLS"
              : `250-hello\r\n250 AUTH ${server.mode === "login" || server.mode === "reject-login" ? "LOGIN" : "PLAIN"}`;
        else if (line === "STARTTLS") response = "220 Upgrade now";
        else if (line.startsWith("AUTH PLAIN")) response = "235 Authenticated";
        else if (line === "AUTH LOGIN") {
          response = "334 Username";
          loginStep = 1;
        } else if (loginStep === 1) {
          response = "334 Password";
          loginStep = 2;
        } else if (loginStep === 2) {
          response =
            server.mode === "reject-login"
              ? "535 Incorrect authentication data"
              : "235 Authenticated";
          loginStep = 0;
        } else if (line === "QUIT") response = "221 Bye";
        socket.emit("data", Buffer.from(`${response}\r\n`));
      });
    };
    queueMicrotask(() => {
      ready?.();
      if (!options.socket)
        queueMicrotask(() => socket.emit("data", Buffer.from("220 Test mail server\r\n")));
    });
    return socket;
  }
  return { default: { connect } };
});
vi.mock("node:net", async () => ({
  default: { connect: (await import("node:tls")).default.connect },
}));

beforeEach(() => {
  server.mode = "plain";
  server.writes = [];
  server.upgraded = false;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const settings = {
  host: "mail.example.invalid",
  port: 465,
  secure: true,
  user: "test@example.invalid",
  pass: "test-only-password",
};

describe("mailbox connection checks", () => {
  it("verifies PLAIN sign-in without sending a message", async () => {
    await smtpVerify(settings);
    expect(server.writes.some((line) => line.startsWith("AUTH PLAIN "))).toBe(true);
    expect(server.writes).not.toContain("DATA");
  });
  it("uses LOGIN when that is the server's supported method", async () => {
    server.mode = "login";
    await smtpVerify(settings);
    expect(server.writes).toContain("AUTH LOGIN");
    expect(server.writes).toContain(Buffer.from(settings.pass).toString("base64"));
  });
  it("verifies STARTTLS sign-in instead of silently skipping the outgoing server", async () => {
    server.mode = "starttls";
    await smtpVerify({ ...settings, port: 587, secure: false });
    const upgrade = server.writes.indexOf("STARTTLS");
    const authentication = server.writes.findIndex((line) => line.startsWith("AUTH PLAIN "));
    expect(upgrade).toBeGreaterThan(-1);
    expect(authentication).toBeGreaterThan(upgrade);
    expect(server.upgraded).toBe(true);
  });
  it("does not expose a base64 password in an authentication failure", async () => {
    server.mode = "reject-login";
    const error = await smtpVerify(settings).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    if (!(error instanceof Error)) throw new Error("Expected failed sign-in");
    expect(error.message).toContain("535");
    expect(error.message).not.toContain(settings.pass);
    expect(error.message).not.toContain(Buffer.from(settings.pass).toString("base64"));
  });
  it("rejects an interrupted connection without waiting for a timeout", async () => {
    server.mode = "closed";
    await expect(smtpVerify(settings)).rejects.toThrow("Mail server closed the connection");
  });
});

describe("WhatsApp connection results", () => {
  beforeEach(() => vi.stubEnv("WHATSAPP_PROVIDER", "lovable"));
  it("reads credentials at call time, including after the server module was imported", async () => {
    vi.stubEnv("LOVABLE_API_KEY", "");
    vi.stubEnv("WHATSAPP_API_KEY", "test-only-connection");
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "test-number" })));
    vi.stubGlobal("fetch", request);
    await expect(waRequest("/phone_number")).rejects.toThrow("LOVABLE_API_KEY is not configured");
    expect(request).not.toHaveBeenCalled();
    vi.stubEnv("LOVABLE_API_KEY", "test-only-runtime-key");
    expect((await waRequest("/phone_number")).ok).toBe(true);
    expect(request.mock.calls[0]?.[0]).toBe(
      "https://connector-gateway.lovable.dev/whatsapp/phone_number",
    );
    const headers = new Headers(request.mock.calls[0]?.[1]?.headers);
    expect(headers.get("Authorization")).toBe("Bearer test-only-runtime-key");
    expect(headers.get("X-Connection-Api-Key")).toBe("test-only-connection");
  });
  it("retains the provider's status and reason on failure", async () => {
    vi.stubEnv("LOVABLE_API_KEY", "test-only-key");
    vi.stubEnv("WHATSAPP_API_KEY", "test-only-connection");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 190, message: "Invalid access token" } }), {
          status: 401,
        }),
      ),
    );
    const result = await waRequest("/phone_number");
    expect(result.ok).toBe(false);
    expect(result.status).toBe(401);
    expect(waErrorMessage(result, "connection failed")).toContain("Invalid access token");
  });
  it("does not treat a provider error inside HTTP 200 as success", async () => {
    vi.stubEnv("LOVABLE_API_KEY", "test-only-key");
    vi.stubEnv("WHATSAPP_API_KEY", "test-only-connection");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ error: { message: "Account disabled" } })),
        ),
    );
    expect((await waRequest("/phone_number")).ok).toBe(false);
  });
});
