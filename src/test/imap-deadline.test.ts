// @vitest-environment node
import { EventEmitter } from "node:events";
import tls from "node:tls";
import { afterEach, expect, it, vi } from "vitest";
import { ImapClient, imapQuote } from "@/lib/comm/imap.server";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("uses the remaining sync budget for an in-flight IMAP command", async () => {
  vi.useFakeTimers();
  const socket = Object.assign(new EventEmitter(), { destroy: vi.fn(), write: vi.fn() });
  vi.spyOn(tls, "connect").mockReturnValue(socket as unknown as tls.TLSSocket);
  const connecting = ImapClient.connect("mail.example.invalid", 993, Date.now() + 100);
  socket.emit("data", Buffer.from("* OK fixture\r\n"));
  const client = await connecting;
  const pending = expect(client.listFolders()).rejects.toThrow("Mail server timed out");
  await vi.advanceTimersByTimeAsync(100);

  await pending;
  expect(socket.destroy).toHaveBeenCalledOnce();
});

it("does not open a connection after the sync time limit", async () => {
  const connect = vi.spyOn(tls, "connect");
  await expect(ImapClient.connect("mail.example.invalid", 993, Date.now())).rejects.toThrow(
    "Mailbox sync time limit reached",
  );
  expect(connect).not.toHaveBeenCalled();
});

it("quotes mailbox arguments while rejecting line breaks", () => {
  expect(imapQuote('Sent "Projects"')).toBe('"Sent \\"Projects\\""');
  expect(() => imapQuote("multiple\nlines")).toThrow("Invalid IMAP command argument");
});
