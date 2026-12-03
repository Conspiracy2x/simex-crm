import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { Thread } from "@/components/comm/thread";
import { InfoPanel } from "@/components/comm/info-panel";
import type { Conversation } from "@/lib/comm/data";
import type { ConversationMetadata } from "@/lib/comm/managed";

const mocks = vi.hoisted(() => ({
  me: { id: "member", isOwner: true },
  rpc: vi.fn(async () => ({ error: null })),
  invalidateQueries: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock("@/hooks/use-me", () => ({ useMe: () => mocks.me }));
vi.mock("@/hooks/use-directory", () => ({
  usePeopleMap: () => new Map(),
  personName: () => "Fixture user",
}));
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal()),
  useQueryClient: () => ({ invalidateQueries: mocks.invalidateQueries }),
  useInfiniteQuery: () => ({ data: { pages: [] }, isSuccess: true }),
  useQuery: () => ({ data: null }),
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal()),
  Link: () => null,
}));
vi.mock("@/components/crm/task-dialog", () => ({ TaskDialog: () => null }));
vi.mock("@/components/crm/lead-form", () => ({ LeadFormDialog: () => null }));
vi.mock("@/components/comm/workspace-management", () => ({
  TargetControls: () => <span>Company assignment controls</span>,
}));
vi.mock("@/components/comm/notes", () => ({
  ConversationNotes: ({ canWrite }: { canWrite: boolean }) =>
    canWrite ? <span>Add note</span> : null,
}));
vi.mock("@/components/comm/composer", () => ({
  Composer: ({
    canReply,
    unavailableMessage,
  }: {
    canReply: boolean;
    unavailableMessage?: string;
  }) => (canReply ? <button type="button">Send email</button> : <span>{unavailableMessage}</span>),
}));

const conversation = {
  id: "thread",
  account_id: "company",
  channel: "email",
  contact_address: "contact@example.invalid",
  contact_name: "Fixture contact",
  lead_id: "lead",
  last_message_at: null,
  last_inbound_at: null,
  lead_match: "manual",
} as Conversation;

const company: ConversationMetadata = {
  emailScope: "company",
  account: {
    name: "SIMEX",
    address: "projects@example.invalid",
    employee: null,
    status: "connected",
  },
  canReply: true,
  canCreateFollowUp: true,
  assigned: false,
  hasAssignment: false,
  followUp: null,
  inbox: true,
  needsReply: false,
};

beforeEach(() => {
  mocks.me.isOwner = true;
});

it("renders historical private email without offering company actions to its former owner", () => {
  const metadata = {
    ...company,
    emailScope: "private" as const,
    canReply: false,
    canCreateFollowUp: false,
  };
  render(
    <>
      <Thread
        conversation={conversation}
        emailAccess="full"
        account={undefined}
        metadata={metadata}
      />
      <InfoPanel conversation={conversation} account={undefined} metadata={metadata} />
    </>,
  );
  expect(screen.getByText("Private history")).toBeInTheDocument();
  expect(screen.getByText(/protected private history/)).toBeInTheDocument();
  expect(screen.queryByText("Company assignment controls")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Send email" })).not.toBeInTheDocument();
});

it("opens a company reply with Full Communication and shows Developer controls", () => {
  render(
    <>
      <Thread
        conversation={conversation}
        emailAccess="full"
        account={undefined}
        metadata={company}
      />
      <InfoPanel conversation={conversation} account={undefined} metadata={company} />
    </>,
  );
  expect(screen.getByRole("button", { name: "Send email" })).toBeInTheDocument();
  expect(screen.getByText("Company assignment controls")).toBeInTheDocument();
  expect(screen.getByText("Add note")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "New" })).toBeInTheDocument();
});

it("shows View Only copy and hides send, notes, follow-up and management controls", () => {
  mocks.me.isOwner = false;
  const metadata = { ...company, canReply: false, canCreateFollowUp: false };
  render(
    <>
      <Thread
        conversation={conversation}
        emailAccess="view"
        account={undefined}
        metadata={metadata}
      />
      <InfoPanel conversation={conversation} account={undefined} metadata={metadata} />
    </>,
  );
  expect(screen.getByText(/View Only access to company email/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Send email" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "New" })).not.toBeInTheDocument();
  expect(screen.queryByText("Add note")).not.toBeInTheDocument();
  expect(screen.queryByText("Company assignment controls")).not.toBeInTheDocument();
});
