import { describe, expect, it } from "vitest";
import {
  canSendFreeform,
  fillTemplate,
  invalidAddresses,
  isUnread,
  normalizeMessageId,
  parseAddressList,
  replySubject,
  splitReferences,
  templateParamCount,
  toWhatsappRecipient,
} from "@/lib/comm/rules";
import { buildMime, dotStuff } from "@/lib/comm/mime-build";
import { parseWhatsAppChange } from "@/lib/comm/whatsapp-payload";

const now = Date.parse("2026-12-01T12:00:00Z");

describe("WhatsApp 24-hour reply window", () => {
  it("allows free replies within 24 hours of the customer's last message", () => {
    expect(canSendFreeform("2026-11-30T12:00:01Z", now)).toBe(true);
  });
  it("requires a template once 24 hours have passed or the customer never wrote", () => {
    expect(canSendFreeform("2026-11-30T12:00:00Z", now)).toBe(false);
    expect(canSendFreeform(null, now)).toBe(false);
  });
});

describe("recipient numbers", () => {
  it("turns Bangladeshi local numbers into international digits", () => {
    expect(toWhatsappRecipient("01712-345678")).toBe("8801712345678");
    expect(toWhatsappRecipient("+880 1712 345678")).toBe("8801712345678");
  });
});

describe("unread conversations", () => {
  it("is unread when a customer message arrived after the person last opened it", () => {
    expect(isUnread("2026-12-01T10:00:00Z", "2026-12-01T09:00:00Z")).toBe(true);
    expect(isUnread("2026-12-01T10:00:00Z", "2026-12-01T10:05:00Z")).toBe(false);
    expect(isUnread(null, null)).toBe(false);
  });
});

describe("email addressing and threading", () => {
  it("splits and checks recipient lists", () => {
    const list = parseAddressList("a@x.com, B@Y.com; bad");
    expect(list).toEqual(["a@x.com", "b@y.com", "bad"]);
    expect(invalidAddresses(list)).toEqual(["bad"]);
  });
  it("keeps one Re: prefix and threads by Message-ID", () => {
    expect(replySubject("Re: Quote")).toBe("Re: Quote");
    expect(replySubject("Quote")).toBe("Re: Quote");
    expect(normalizeMessageId("abc@x")).toBe("<abc@x>");
    expect(splitReferences("<a@x> <b@y>")).toEqual(["<a@x>", "<b@y>"]);
  });
  it("never sends Bcc recipients in the message headers", () => {
    const mime = buildMime(
      {
        from: { name: "Sam", address: "sam@simex.com" },
        to: ["c@x.com"],
        cc: ["d@x.com"],
        subject: "Hello",
        text: "Hi",
        messageId: "<1@simex.com>",
      },
      "seed",
    );
    expect(mime).toContain("Cc: d@x.com");
    expect(mime).not.toMatch(/^Bcc:/m);
  });
  it("dot-stuffs lines that start with a dot", () => {
    expect(dotStuff("a\r\n.b")).toBe("a\r\n..b");
  });
});

describe("templates", () => {
  it("fills positional fields in order", () => {
    expect(templateParamCount("Order {{1}} arrives {{2}}")).toBe(2);
    expect(fillTemplate("Order {{1}} arrives {{2}}", ["A1", "Friday"])).toBe(
      "Order A1 arrives Friday",
    );
  });
});

describe("WhatsApp webhook parsing", () => {
  const wrap = (value: unknown) => ({ entry: [{ changes: [{ field: "messages", value }] }] });
  it("reads an inbound image with caption and the sender's name", () => {
    const p = parseWhatsAppChange(
      "whatsapp.message",
      wrap({
        metadata: { phone_number_id: "pn1", display_phone_number: "+880 1700-000000" },
        contacts: [{ wa_id: "8801712345678", profile: { name: "Rahim" } }],
        messages: [
          {
            id: "wamid.1",
            from: "8801712345678",
            timestamp: "1764590400",
            type: "image",
            image: { id: "m1", mime_type: "image/jpeg", caption: "Site photo" },
          },
        ],
      }),
    );
    expect(p.phoneNumberId).toBe("pn1");
    expect(p.messages[0]).toMatchObject({
      direction: "inbound",
      contact_name: "Rahim",
      body: "Site photo",
      kind: "image",
    });
    expect(p.messages[0]!.attachments[0]).toMatchObject({
      provider_media_id: "m1",
      mime_type: "image/jpeg",
    });
  });
  it("keeps every status callback with its provider time", () => {
    const p = parseWhatsAppChange(
      "whatsapp.status",
      wrap({
        statuses: [
          { id: "wamid.9", status: "read", timestamp: "1764590400", recipient_id: "88017" },
          { id: "wamid.9", status: "failed", errors: [{ code: 131047 }] },
        ],
      }),
    );
    expect(p.statuses).toHaveLength(2);
    expect(p.statuses[0]!.provider_timestamp).toBe("2025-12-01T12:00:00.000Z");
    expect(p.statuses[1]!.errors).toEqual([{ code: 131047 }]);
  });
  it("treats messages sent from the phone app as outbound", () => {
    const p = parseWhatsAppChange(
      "whatsapp.smb_message_echoes",
      wrap({
        message_echoes: [
          {
            id: "wamid.2",
            from: "8801700000000",
            to: "8801712345678",
            type: "text",
            text: { body: "Sent from phone" },
          },
        ],
      }),
    );
    expect(p.messages[0]).toMatchObject({
      direction: "outbound",
      contact_address: "8801712345678",
      notify: false,
    });
  });
  it("flags account removal so sending stops", () => {
    const p = parseWhatsAppChange("whatsapp.account_update", wrap({ event: "PARTNER_REMOVED" }));
    expect(p.accountEvent?.disables).toBe(true);
  });
});

import { inFolder, isArchived, replyRecipients, templateBodyProblem } from "@/lib/comm/rules";

describe("inbox folders", () => {
  const c = { last_inbound_at: "2026-12-01T10:00:00Z", last_outbound_at: null };
  it("keeps an archived conversation out of the inbox until the customer writes again", () => {
    expect(inFolder("inbox", c, { archivedAt: "2026-12-01T11:00:00Z", hasDraft: false })).toBe(
      false,
    );
    expect(inFolder("archived", c, { archivedAt: "2026-12-01T11:00:00Z", hasDraft: false })).toBe(
      true,
    );
    expect(isArchived("2026-12-01T09:00:00Z", c.last_inbound_at)).toBe(false);
  });
  it("lists conversations the team replied in under Sent and personal drafts under Drafts", () => {
    expect(inFolder("sent", c, { hasDraft: false })).toBe(false);
    expect(
      inFolder("sent", { ...c, last_outbound_at: "2026-12-01T10:05:00Z" }, { hasDraft: false }),
    ).toBe(true);
    expect(inFolder("drafts", c, { hasDraft: true })).toBe(true);
  });
});

describe("reply recipients", () => {
  const m = {
    direction: "inbound" as const,
    from_address: "Client@x.com",
    to_addresses: ["me@simex.com", "boss@x.com"],
    cc_addresses: ["me@simex.com", "pa@x.com", "client@x.com"],
  };
  it("Reply goes to the sender only", () => {
    expect(replyRecipients(m, "me@simex.com", false)).toEqual({ to: ["client@x.com"], cc: [] });
  });
  it("Reply all keeps everyone except the mailbox itself, without duplicates", () => {
    expect(replyRecipients(m, "ME@simex.com", true)).toEqual({
      to: ["client@x.com", "boss@x.com"],
      cc: ["pa@x.com"],
    });
  });
});

describe("new WhatsApp templates", () => {
  it("accepts a full sentence with numbered fields", () => {
    expect(
      templateBodyProblem(
        "Hello {{1}}, your site visit with SIMEX is planned for {{2}}. Reply here to change it.",
      ),
    ).toBeNull();
  });
  it("rejects fields out of order, at the edges, or with too few words", () => {
    expect(templateBodyProblem("Hello {{2}} and welcome to SIMEX today.")).not.toBeNull();
    expect(templateBodyProblem("{{1}} thanks for contacting SIMEX today.")).not.toBeNull();
    expect(templateBodyProblem("Hi {{1}} {{2}} ok")).not.toBeNull();
  });
});
