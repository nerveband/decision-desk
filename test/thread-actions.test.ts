import assert from "node:assert/strict";
import test from "node:test";
import type { DeskItem } from "../shared/contracts";
import { itemNeedsApproval, itemsForAgent, resolveThreadFooterIntent } from "../shared/thread-actions";

function makeItem(overrides: Partial<DeskItem> = {}): DeskItem {
  return {
    id: "paseo:ag-sample-1",
    title: "Refactor mobile layout spacing",
    refresher: "Updated padding and typography on mobile screens",
    question: null,
    draft: null,
    draftId: null,
    draftHtml: null,
    draftChannel: null,
    draftRecipient: null,
    sourceBodyText: null,
    sourceBodyHtml: null,
    sourceAccount: null,
    sourceThreadId: null,
    previewUrls: [],
    hygieneIssues: [],
    tags: [],
    bucket: "needs-you",
    clientSlug: "acme-labs",
    clientName: "Acme Labs",
    clientMonogram: "AL",
    origins: ["paseo"],
    urgency: "normal",
    timestamp: "2026-12-11T18:00:00Z",
    dueDate: null,
    overdue: false,
    overdueDays: 0,
    agentId: "ag-sample-1",
    agentShortId: "ag-samp",
    agentStatus: "idle",
    agentArchived: false,
    requiresAttention: true,
    attentionReason: "finished",
    workspaceId: "ws-1",
    workspaceName: "acme-app",
    provider: "claude",
    loopId: null,
    loopState: null,
    loopSource: null,
    trackedChannel: null,
    trackedKey: null,
    trackedState: null,
    canOpenThread: true,
    canWake: true,
    ...overrides,
  };
}

test("thread footer adapts strictly to thread context and hides Approve on plain finished chats", () => {
  // 1. Plain finished coding/Q&A thread -> hidden in actionable-only, quiet status (no Approve) in always
  const codingThread = makeItem();
  assert.equal(itemNeedsApproval(codingThread), false);
  assert.deepEqual(
    resolveThreadFooterIntent({
      linkedItem: codingThread,
      linkedInbox: null,
      isWorkingLive: false,
      liveStatus: "idle",
      footerMode: "actionable-only",
    }),
    { kind: "none" },
  );
  const alwaysQuiet = resolveThreadFooterIntent({
    linkedItem: codingThread,
    linkedInbox: null,
    isWorkingLive: false,
    liveStatus: "idle",
    footerMode: "all",
  });
  assert.equal(alwaysQuiet.kind, "quiet_status");
  if (alwaysQuiet.kind === "quiet_status") {
    assert.equal(alwaysQuiet.badgeLabel, "Replied");
    assert.equal(alwaysQuiet.canArchiveAgent, true);
  }

  // 2. Staged outgoing draft -> Review draft
  const draftItem = makeItem({
    draft: "Hi Jamie, sending the Q4 deck over now.",
    draftId: "dr-101",
    draftChannel: "gmail",
    origins: ["gmail", "paseo"],
    sourceAccount: "work",
    sourceThreadId: "thr-101",
  });
  assert.equal(itemNeedsApproval(draftItem), true);
  const draftIntent = resolveThreadFooterIntent({
    linkedItem: draftItem,
    linkedInbox: null,
    isWorkingLive: false,
    liveStatus: "idle",
    footerMode: "actionable-only",
  });
  assert.equal(draftIntent.kind, "review_draft");
  if (draftIntent.kind === "review_draft") {
    assert.equal(draftIntent.primaryLabel, "Review draft");
  }

  // 3. Explicit decision queued from decisions source -> Decide
  const decisionItem = makeItem({
    origins: ["decisions", "paseo"],
    question: "Confirm Tuesday 2pm kickoff or move to Wednesday?",
  });
  assert.equal(itemNeedsApproval(decisionItem), true);
  const decideIntent = resolveThreadFooterIntent({
    linkedItem: decisionItem,
    linkedInbox: null,
    isWorkingLive: false,
    liveStatus: "idle",
    footerMode: "actionable-only",
  });
  assert.equal(decideIntent.kind, "decide");

  // 4. Linked Gmail thread without a draft -> Archive email (never Approve)
  const gmailItem = makeItem({
    origins: ["gmail", "paseo"],
    sourceAccount: "work",
    sourceThreadId: "thr-202",
  });
  assert.equal(itemNeedsApproval(gmailItem), false);
  const gmailIntent = resolveThreadFooterIntent({
    linkedItem: gmailItem,
    linkedInbox: null,
    isWorkingLive: false,
    liveStatus: "idle",
    footerMode: "actionable-only",
  });
  assert.equal(gmailIntent.kind, "archive_email");

  // 5. Due open loop without a draft -> Resolve
  const loopItem = makeItem({
    origins: ["open-loop", "paseo"],
    loopId: "OL-42",
    loopState: "needs-me",
    dueDate: "2026-12-11",
  });
  const loopIntent = resolveThreadFooterIntent({
    linkedItem: loopItem,
    linkedInbox: null,
    isWorkingLive: false,
    liveStatus: "idle",
    footerMode: "actionable-only",
  });
  assert.equal(loopIntent.kind, "resolve_loop");

  // 6. Native Paseo permission prompt -> never duplicated by plugin footer
  const permItem = makeItem({
    attentionReason: "permission",
    question: "Waiting on permission in this thread to continue.",
  });
  assert.deepEqual(
    resolveThreadFooterIntent({
      linkedItem: permItem,
      linkedInbox: null,
      isWorkingLive: false,
      liveStatus: "idle",
      footerMode: "all",
    }),
    { kind: "none" },
  );
});

test("a thread with several staged items keeps all of them, drafts first", () => {
  const mk = (id: string, bucket: string, draft: string | null, agentId = "a1") =>
    ({ id, bucket, draft, agentId }) as unknown as DeskItem;
  const items = [
    mk("paseo:a1", "working", null),
    mk("dec:deploy", "needs-you", null),
    mk("dec:ali", "needs-you", "Salaam Ali"),
    mk("dec:other", "needs-you", "x", "a2"),
    mk("dec:lisa", "needs-you", "Salaam Lisa"),
  ];
  assert.deepEqual(itemsForAgent(items, "a1").map((i) => i.id), ["dec:ali", "dec:lisa", "dec:deploy", "paseo:a1"]);
});
