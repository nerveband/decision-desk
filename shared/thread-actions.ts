import type { ChatFooterMode, DeskItem, InboxMessage } from "./contracts";

export type ThreadFooterIntent =
  | { kind: "none" }
  | {
      kind: "review_draft";
      badgeLabel: string;
      primaryLabel: string;
      itemId: string;
      clientName: string;
      clientSlug: string;
      title: string;
      refresher: string;
      question: string | null;
      draftText: string;
      draftId: string | null;
      threadId: string | null;
      account: string | null;
      channel: string | null;
      hasGmailThread: boolean;
    }
  | {
      kind: "decide";
      badgeLabel: string;
      primaryLabel: string;
      itemId: string;
      clientName: string;
      clientSlug: string;
      title: string;
      refresher: string;
      question: string;
      threadId: string | null;
      account: string | null;
      channel: string | null;
      hasGmailThread: boolean;
    }
  | {
      kind: "archive_email";
      badgeLabel: string;
      primaryLabel: string;
      itemId: string;
      clientName: string;
      clientSlug: string;
      title: string;
      refresher: string;
      account: string;
      threadId: string;
      channel: string;
    }
  | {
      kind: "resolve_loop";
      badgeLabel: string;
      primaryLabel: string;
      itemId: string;
      clientName: string;
      clientSlug: string;
      title: string;
      refresher: string;
      dueDate: string | null;
      hasGmailThread: boolean;
      account: string | null;
      threadId: string | null;
    }
  | {
      kind: "quiet_status";
      badgeLabel: string;
      clientName: string;
      canArchiveAgent: boolean;
      item: DeskItem | null;
    };

export function hasExplicitDecision(item: DeskItem | null | undefined): boolean {
  if (!item) return false;
  if (item.draftChannel === "proposed-task" || /^dec:(finding-|wip-|stage:)/i.test(item.id)) {
    return true;
  }
  const fromDecisionSource =
    item.origins.includes("decisions") || item.origins.includes("proactive");
  if (fromDecisionSource && Boolean(item.question?.trim())) return true;
  return false;
}

/**
 * True only when a DeskItem actually asks for an approval (staged outgoing draft
 * or an explicit decision prompt), not when a coding or Q&A agent simply finished a reply.
 */
export function itemNeedsApproval(item: DeskItem | null | undefined): boolean {
  if (!item) return false;
  if (item.draft && item.draft.trim().length > 0) return true;
  if (hasExplicitDecision(item)) return true;
  if (item.loopId && item.loopState === "needs-me" && Boolean(item.question?.trim())) {
    return true;
  }
  return false;
}

/**
 * Resolves the exact contextual footer action for a Paseo chat thread so
 * non-approval threads never show a misleading Approve button.
 */
export function resolveThreadFooterIntent({
  linkedItem,
  linkedInbox,
  isWorkingLive,
  liveStatus,
  footerMode,
}: {
  linkedItem: DeskItem | null;
  linkedInbox: InboxMessage | null;
  isWorkingLive: boolean;
  liveStatus: string | null;
  footerMode: ChatFooterMode;
}): ThreadFooterIntent {
  if (footerMode === "off") return { kind: "none" };
  if (!linkedItem && !linkedInbox) return { kind: "none" };

  const clientName = linkedItem?.clientName ?? linkedInbox?.clientName ?? "Workspace";

  // Never duplicate Paseo's native Allow/Deny permission prompt inside the chat
  if (linkedItem?.attentionReason === "permission") {
    return { kind: "none" };
  }

  // Never duplicate Paseo's native working spinner in actionable-only mode
  if (isWorkingLive) {
    if (footerMode === "actionable-only") return { kind: "none" };
    return {
      kind: "quiet_status",
      badgeLabel: "Working",
      clientName,
      canArchiveAgent: false,
      item: linkedItem,
    };
  }

  // Error states are handled right in the chat; never flash Approve
  if (liveStatus === "error" || linkedItem?.agentStatus === "error") {
    if (footerMode === "actionable-only") return { kind: "none" };
    return {
      kind: "quiet_status",
      badgeLabel: "Needs review",
      clientName,
      canArchiveAgent: Boolean(linkedItem?.agentId && !linkedItem.agentArchived),
      item: linkedItem,
    };
  }

  // 1. Staged outgoing draft ready for review/send
  if (linkedItem && linkedItem.bucket === "needs-you" && linkedItem.draft?.trim()) {
    return {
      kind: "review_draft",
      badgeLabel: "Draft ready",
      primaryLabel: "Review draft",
      itemId: linkedItem.id,
      clientName: linkedItem.clientName,
      clientSlug: linkedItem.clientSlug,
      title: linkedItem.title,
      refresher: linkedItem.refresher,
      question: linkedItem.question,
      draftText: linkedItem.draft,
      draftId: linkedItem.draftId,
      threadId: linkedItem.sourceThreadId,
      account: linkedItem.sourceAccount,
      channel: linkedItem.draftChannel ?? linkedItem.trackedChannel,
      hasGmailThread: Boolean(linkedItem.sourceAccount && linkedItem.sourceThreadId),
    };
  }

  // A linked email draft only stands in when the thread has no explicit decision of its own.
  if (
    (!linkedItem || (linkedItem.bucket === "needs-you" && !hasExplicitDecision(linkedItem))) &&
    linkedInbox?.draft?.bodyText?.trim()
  ) {
    return {
      kind: "review_draft",
      badgeLabel: "Draft ready",
      primaryLabel: "Review draft",
      itemId: linkedInbox.id,
      clientName: linkedInbox.clientName,
      clientSlug: linkedInbox.clientSlug,
      title: linkedInbox.subject,
      refresher: linkedInbox.snippet,
      question: "Approve and send this draft, edit it, or dismiss?",
      draftText: linkedInbox.draft.bodyText,
      draftId: linkedInbox.draft.id,
      threadId: linkedInbox.threadId,
      account: linkedInbox.account,
      channel: linkedInbox.channel,
      hasGmailThread: Boolean(
        linkedInbox.channel === "gmail" && linkedInbox.account && linkedInbox.threadId,
      ),
    };
  }

  // 2. Explicit decision queued from decisions.md / proactive orchestrator list
  if (linkedItem && linkedItem.bucket === "needs-you" && hasExplicitDecision(linkedItem)) {
    return {
      kind: "decide",
      badgeLabel: "Decision needed",
      primaryLabel: "Decide",
      itemId: linkedItem.id,
      clientName: linkedItem.clientName,
      clientSlug: linkedItem.clientSlug,
      title: linkedItem.title,
      refresher: linkedItem.refresher,
      question: linkedItem.question!,
      threadId: linkedItem.sourceThreadId,
      account: linkedItem.sourceAccount,
      channel: linkedItem.draftChannel ?? linkedItem.trackedChannel,
      hasGmailThread: Boolean(linkedItem.sourceAccount && linkedItem.sourceThreadId),
    };
  }

  // 3. Linked Gmail thread without a draft -> Archive email (Done / Waiting / Dismiss), never Approve
  const gmailAccount =
    linkedItem?.sourceAccount ??
    (linkedInbox?.channel === "gmail" ? linkedInbox.account : null);
  const gmailThreadId =
    linkedItem?.sourceThreadId ??
    (linkedInbox?.channel === "gmail" ? linkedInbox.threadId : null);
  if (
    gmailAccount &&
    gmailThreadId &&
    (!linkedItem || linkedItem.bucket === "needs-you" || linkedItem.bucket === "waiting")
  ) {
    return {
      kind: "archive_email",
      badgeLabel: "Gmail thread",
      primaryLabel: "Archive email",
      itemId: linkedItem?.id ?? linkedInbox!.id,
      clientName,
      clientSlug: linkedItem?.clientSlug ?? linkedInbox!.clientSlug,
      title: linkedItem?.title ?? linkedInbox!.subject,
      refresher: linkedItem?.refresher ?? linkedInbox!.snippet,
      account: gmailAccount,
      threadId: gmailThreadId,
      channel: "gmail",
    };
  }

  // 4. Due open loop without a draft -> Resolve (Done / Note / Park), never blind Approve
  if (
    linkedItem &&
    linkedItem.bucket === "needs-you" &&
    linkedItem.loopId &&
    linkedItem.loopState === "needs-me"
  ) {
    return {
      kind: "resolve_loop",
      badgeLabel: linkedItem.dueDate ? `Loop due ${linkedItem.dueDate}` : "Open loop",
      primaryLabel: "Resolve",
      itemId: linkedItem.id,
      clientName: linkedItem.clientName,
      clientSlug: linkedItem.clientSlug,
      title: linkedItem.title,
      refresher: linkedItem.refresher,
      dueDate: linkedItem.dueDate,
      hasGmailThread: Boolean(linkedItem.sourceAccount && linkedItem.sourceThreadId),
      account: linkedItem.sourceAccount,
      threadId: linkedItem.sourceThreadId,
    };
  }

  // 5. Plain finished / idle / coding thread -> quiet! No action needed in default mode.
  if (footerMode === "actionable-only") {
    return { kind: "none" };
  }

  return {
    kind: "quiet_status",
    badgeLabel:
      linkedItem?.attentionReason === "finished"
        ? "Replied"
        : linkedItem?.bucket === "waiting"
          ? "Waiting"
          : "Linked",
    clientName,
    canArchiveAgent: Boolean(linkedItem?.agentId && !linkedItem.agentArchived),
    item: linkedItem,
  };
}

/**
 * Every desk item a thread owns, most actionable first (needs-you drafts, then needs-you decisions,
 * then the rest). A thread can stage several drafts and decisions, so never pick just the first match.
 */
export function itemsForAgent(items: DeskItem[], agentId: string): DeskItem[] {
  const rank = (i: DeskItem) => (i.bucket === "needs-you" ? 0 : 2) + (i.draft?.trim() ? 0 : 1);
  return items
    .filter((i) => i.agentId === agentId)
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => rank(a.item) - rank(b.item) || a.idx - b.idx)
    .map((x) => x.item);
}
