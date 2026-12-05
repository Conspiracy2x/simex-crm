// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  updates: [] as Record<string, unknown>[],
  lockError: false,
  forwardOnly: false,
  search: vi.fn(async () => [10, 11, 12]),
  fetchRaw: vi.fn<(uid: number) => Promise<Buffer | null>>(),
}));

vi.mock("@/integrations/supabase/client.server", () => {
  const account = {
    id: "mailbox",
    channel: "email",
    status: "connected",
    organization_id: "org",
    owner_id: null,
    email_sync_generation: "current",
    get company_email_forward_only() {
      return fixture.forwardOnly;
    },
    address: "agent@example.invalid",
    settings: {
      imap_host: "imap.gmail.com",
      imap_port: 993,
      smtp_host: "smtp.gmail.com",
      smtp_port: 465,
      username: "agent@example.invalid",
    },
    sync_cursor: {},
  };
  return {
    supabaseAdmin: {
      from(table: string) {
        const chain = {
          eq: () => chain,
          is: () => chain,
          filter: () => chain,
          or: () => chain,
          select: () => chain,
          single: async () => ({ data: account }),
          maybeSingle: async () => ({
            data: table === "comm_account_secrets" ? { ciphertext: "mock" } : { id: "known-email" },
          }),
          update: (data: Record<string, unknown>) => {
            fixture.updates.push(data);
            return chain;
          },
          then: (
            resolve: (value: {
              data: { id: string }[] | null;
              error?: { message: string };
            }) => void,
          ) =>
            resolve(
              fixture.lockError
                ? { data: null, error: { message: "fixture failure" } }
                : { data: [account] },
            ),
        };
        return chain;
      },
    },
  };
});

vi.mock("@/lib/comm/crypto.server", () => ({
  decryptMailboxSecret: async () => "fixture-password",
}));

vi.mock("@/lib/comm/imap.server", () => ({
  imapDate: () => "01-Dec-2026",
  pickSentFolder: () => null,
  ImapClient: {
    connect: async () => ({
      login: async () => {},
      logout: async () => {},
      listFolders: async () => [],
      select: async () => ({ uidValidity: 9, uidNext: 13 }),
      search: fixture.search,
      sizes: async () => new Map(),
      fetchRaw: fixture.fetchRaw,
    }),
  },
}));

afterEach(() => {
  vi.restoreAllMocks();
  fixture.fetchRaw.mockReset();
  fixture.updates.length = 0;
  fixture.lockError = false;
  fixture.forwardOnly = false;
  fixture.search.mockClear();
});

it("leaves the remaining messages pending when initial sync reaches its deadline", async () => {
  const { syncMailbox } = await import("@/lib/comm/email.server");
  const now = vi.spyOn(Date, "now").mockReturnValue(1);
  fixture.fetchRaw.mockImplementation(async () => {
    now.mockReturnValue(20);
    return Buffer.from("Message-ID: <test@example.invalid>\r\n\r\nFixture");
  });

  await syncMailbox("mailbox", 10);

  expect(fixture.fetchRaw).toHaveBeenCalledTimes(1);
  expect(fixture.updates).toContainEqual({ sync_cursor: { INBOX: { v: 9, last: 10 } } });
});

it("keeps the cursor when a candidate message cannot be fetched", async () => {
  const { syncMailbox } = await import("@/lib/comm/email.server");
  fixture.fetchRaw.mockResolvedValue(null);

  await expect(syncMailbox("mailbox")).rejects.toThrow("the next sync will retry it");
  expect(fixture.updates.some((update) => "sync_cursor" in update)).toBe(false);
});

it("checkpoints completed messages when a later message cannot be fetched", async () => {
  const { syncMailbox } = await import("@/lib/comm/email.server");
  fixture.fetchRaw
    .mockResolvedValueOnce(Buffer.from("Message-ID: <test@example.invalid>\r\n\r\nFixture"))
    .mockResolvedValueOnce(null);

  await expect(syncMailbox("mailbox")).rejects.toThrow("the next sync will retry it");
  expect(fixture.fetchRaw.mock.calls).toEqual([
    [10, false],
    [11, false],
  ]);
  expect(fixture.updates).toContainEqual({ sync_cursor: { INBOX: { v: 9, last: 10 } } });
});

it("reports a database lock error without attempting IMAP", async () => {
  const { syncMailbox } = await import("@/lib/comm/email.server");
  fixture.lockError = true;

  await expect(syncMailbox("mailbox")).rejects.toThrow("could not acquire a database lock");
  expect(fixture.fetchRaw).not.toHaveBeenCalled();
});

it("sets a forward-only cutoff instead of searching prior mail in an unfamiliar folder", async () => {
  const { syncMailbox } = await import("@/lib/comm/email.server");
  fixture.forwardOnly = true;
  expect(await syncMailbox("mailbox")).toMatchObject({ imported: 0, skipped: false });
  expect(fixture.search).not.toHaveBeenCalled();
  expect(fixture.fetchRaw).not.toHaveBeenCalled();
  expect(fixture.updates).toContainEqual({ sync_cursor: { INBOX: { v: 9, last: 12 } } });
});
