import type {
  BriefCard,
  CalendarProposal,
  ClientSummary,
  DeskBucket,
  DeskItem,
  DeskOrigin,
  DeskSnapshot,
  InboxMessage,
} from "../shared/contracts";
import { matchesPrivacyPattern, resolveClientIdentity } from "./clients";
import type { DeskRuntimeConfig } from "./config";
import { checkDraftHygiene, extractPreviewUrls } from "./html-sanitize";
import type { CanvasStateData, ClientOverrideEntry } from "./overrides";
import type {
  CampaignAlertRecord,
  ExplicitDecisionRecord,
  InboxFeedRecord,
  OpenLoopRecord,
  ParsedBriefRecord,
  ProactiveQueueRecord,
  RouteEntry,
  TrackedStateRecord,
} from "./parsers";

export interface RawPaseoAgent {
  id: string;
  workspaceId: string | null;
  title: string | null;
  status: "initializing" | "idle" | "running" | "error" | "closed";
  cwd: string | null;
  provider: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  lastActivityAt: string | null;
  archivedAt: string | null;
  background: boolean;
  requiresAttention: boolean;
  attentionReason: string | null;
  labels: Record<string, string>;
  metadata?: Record<string, unknown>;
}

export interface RawPaseoWorkspace {
  id: string;
  name: string;
  title: string | null;
  directory: string | null;
  status: string | null;
  labels: string[];
}

export interface BuildDeskSnapshotInput {
  config: DeskRuntimeConfig;
  agents: readonly RawPaseoAgent[];
  workspaces: readonly RawPaseoWorkspace[];
  openLoops: readonly OpenLoopRecord[];
  trackedStates: readonly TrackedStateRecord[];
  explicitDecisions: readonly ExplicitDecisionRecord[];
  inboxMessages?: readonly InboxFeedRecord[];
  proactiveItems: readonly ProactiveQueueRecord[];
  calendarProposals: readonly ProactiveQueueRecord[];
  campaignAlerts: readonly CampaignAlertRecord[];
  fileBriefs: readonly ParsedBriefRecord[];
  collectorWarnings: readonly string[];
  routes: readonly RouteEntry[];
  clientOverrides?: Readonly<Record<string, ClientOverrideEntry>>;
  canvasPositions?: Readonly<Record<string, { x: number; y: number }>>;
  canvasState?: CanvasStateData;
  sources: DeskSnapshot["sources"];
  options?: {
    includeDone?: boolean;
    now?: Date;
  };
}

function parseIsoMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function diffDaysFromToday(dueDate: string | null, todayYmd: string): number {
  if (!dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return 0;
  const dueMs = Date.parse(`${dueDate}T00:00:00Z`);
  const todayMs = Date.parse(`${todayYmd}T00:00:00Z`);
  if (!Number.isFinite(dueMs) || !Number.isFinite(todayMs)) return 0;
  return Math.floor((todayMs - dueMs) / 86_400_000);
}

/** True only when a due date exists and is today or already overdue. */
function isDueTodayOrOverdue(dueDate: string | null, todayYmd: string): boolean {
  if (!dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return false;
  const dueMs = Date.parse(`${dueDate}T00:00:00Z`);
  const todayMs = Date.parse(`${todayYmd}T00:00:00Z`);
  if (!Number.isFinite(dueMs) || !Number.isFinite(todayMs)) return false;
  return dueMs <= todayMs;
}

function normalizeOriginChannel(raw: string | null | undefined): DeskOrigin | null {
  const v = (raw ?? "").trim().toLowerCase();
  if (!v) return null;
  if (v === "gmail" || v === "email" || v === "mail" || v.startsWith("gmail:")) return "gmail";
  if (v === "whatsapp" || v === "wa" || v.startsWith("wa:") || v.includes("whatsapp")) {
    return "whatsapp";
  }
  if (v === "slack" || v.startsWith("slack:")) return "slack";
  if (v === "imessage" || v === "imsg" || v === "sms" || v === "messages") return "imessage";
  if (v === "calendar" || v === "cal") return "calendar";
  if (v === "paseo" || v === "agent") return "paseo";
  return null;
}

function collectOrigins(candidates: Array<DeskOrigin | null | undefined>): DeskOrigin[] {
  const out: DeskOrigin[] = [];
  for (const c of candidates) {
    if (c && !out.includes(c)) out.push(c);
  }
  return out;
}

function deriveHeadline(text: string): string {
  const clean = text.trim();
  const colonIdx = clean.indexOf(":");
  if (colonIdx > 6 && colonIdx <= 56) {
    return clean.slice(0, colonIdx).trim();
  }
  if (clean.length <= 72) return clean;
  const slice = clean.slice(0, 70);
  const sp = slice.lastIndexOf(" ");
  return `${(sp > 35 ? slice.slice(0, sp) : slice).trimEnd()}...`;
}

function bucketRank(bucket: DeskBucket): number {
  switch (bucket) {
    case "needs-you":
      return 0;
    case "working":
      return 1;
    case "waiting":
      return 2;
    case "parked":
      return 3;
    case "backlog":
      return 4;
    case "done":
      return 5;
  }
}

function urgencyRank(u: "high" | "normal" | "low"): number {
  if (u === "high") return 0;
  if (u === "normal") return 1;
  return 2;
}

function inboxBucketRank(bucket: InboxMessage["bucket"]): number {
  switch (bucket) {
    case "urgent":
      return 0;
    case "client_request":
      return 1;
    case "reply_needed":
      return 2;
    case "campaign_update":
      return 3;
    case "appointment":
      return 4;
    case "fyi":
      return 5;
  }
}

export function buildDeskSnapshot(input: BuildDeskSnapshotInput): DeskSnapshot {
  const now = input.options?.now ?? new Date();
  const nowMs = now.getTime();
  const todayYmd = now.toISOString().slice(0, 10);
  const includeDone = input.options?.includeDone ?? false;
  const cfg = input.config;

  const isPrivateText = (text: string) => matchesPrivacyPattern(text, cfg.privacyBlockPatterns);
  const overrides = input.clientOverrides ?? {};
  const lookupOverride = (...keys: Array<string | null | undefined>): ClientOverrideEntry | null => {
    for (const raw of keys) {
      const k = (raw ?? "").trim().toLowerCase();
      if (k && overrides[k]) return overrides[k];
    }
    return null;
  };
  const agentMetaClient = (agent: RawPaseoAgent | null | undefined): string | null => {
    const val = agent?.metadata?.["decision-desk.client"];
    return typeof val === "string" && val.trim() ? val.trim() : null;
  };
  const collectTags = (rawList: Array<string | null | undefined>): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const raw of rawList) {
      const t = (raw ?? "").trim();
      if (!t || seen.has(t.toLowerCase())) continue;
      seen.add(t.toLowerCase());
      out.push(t);
      if (out.length >= 6) break;
    }
    return out;
  };

  // Locate orchestrator agent dynamically by configured label (default role=orchestrator)
  const orchestrator =
    input.agents.find(
      (a) =>
        !a.archivedAt &&
        a.labels[cfg.orchestratorLabelKey]?.toLowerCase() === cfg.orchestratorLabelValue.toLowerCase(),
    ) ?? null;

  const wsMap = new Map<string, RawPaseoWorkspace>();
  for (const w of input.workspaces) wsMap.set(w.id, w);

  const agentById = new Map<string, RawPaseoAgent>();
  const agentByThread = new Map<string, RawPaseoAgent>();
  for (const a of input.agents) {
    if (a.background || a.archivedAt) continue;
    agentById.set(a.id, a);
    for (const tid of [a.labels.thread, a.labels.thread2]) {
      if (tid && tid.trim()) {
        agentByThread.set(tid.trim().toLowerCase(), a);
      }
    }
  }

  // 0. Build unified Inbox messages first so Needs-you / Agent items can cross-link live drafts & HTML emails
  const inboxMessages: InboxMessage[] = [];
  const inboxByExactSource = new Map<string, InboxMessage>();
  const inboxByThread = new Map<string, InboxMessage>();
  const inboxListByAgent = new Map<string, InboxMessage[]>();

  const exactSourceKey = (
    channel?: string | null,
    account?: string | null,
    threadId?: string | null,
  ): string | null => {
    const t = (threadId ?? "").trim().toLowerCase();
    if (!t) return null;
    const c = (channel ?? "").trim().toLowerCase();
    const a = (account ?? "").trim().toLowerCase();
    return `${c}|${a}|${t}`;
  };

  const unambiguousInboxForAgent = (agentId?: string | null): InboxMessage | null => {
    if (!agentId) return null;
    const list = inboxListByAgent.get(agentId);
    return list && list.length === 1 ? list[0] : null;
  };

  for (const raw of input.inboxMessages ?? []) {
    const linkedAgent =
      (raw.linkedAgentId ? agentById.get(raw.linkedAgentId) : null) ??
      (raw.threadId ? agentByThread.get(raw.threadId.toLowerCase()) : null) ??
      null;

    const ov = lookupOverride(raw.id, raw.threadId, linkedAgent?.id);
    const client = resolveClientIdentity({
      rawClient:
        ov?.slug ??
        agentMetaClient(linkedAgent) ??
        raw.client ??
        linkedAgent?.labels.client ??
        null,
      cwd: linkedAgent?.cwd ?? null,
      title: raw.subject,
      routes: input.routes,
      aliases: cfg.clientAliases,
      hiddenClients: cfg.hiddenClients,
    });
    if (ov?.name && client.name.toLowerCase() === client.slug.replace(/-/g, " ")) {
      client.name = ov.name;
    }

    if (
      client.hidden ||
      isPrivateText(
        `${raw.fromName} ${raw.fromAddress ?? ""} ${raw.subject} ${raw.snippet} ${raw.draft?.bodyText ?? ""}`,
      )
    ) {
      continue;
    }

    const msg: InboxMessage = {
      id: raw.id,
      channel: raw.channel,
      account: raw.account,
      threadId: raw.threadId,
      clientSlug: client.slug,
      clientName: client.name,
      clientMonogram: client.monogram,
      fromName: raw.fromName,
      fromAddress: raw.fromAddress,
      subject: raw.subject,
      snippet: raw.snippet,
      bodyText: raw.bodyText,
      bodyHtml: raw.bodyHtml,
      receivedAt: raw.receivedAt,
      bucket: raw.bucket,
      urgency: raw.urgency,
      unread: raw.unread,
      starred: raw.starred,
      linkedAgentId: linkedAgent?.id ?? raw.linkedAgentId,
      draft: raw.draft,
      previewUrls: raw.previewUrls,
      attachments: raw.attachments,
      hygieneIssues: checkDraftHygiene(raw.draft?.bodyText, cfg.hygieneChecks),
      tags: collectTags([
        raw.channel,
        raw.draft ? "draft ready" : null,
        raw.starred ? "starred" : null,
        raw.bucket !== "fyi" ? raw.bucket.replace(/_/g, " ") : null,
        linkedAgent ? "linked agent" : null,
      ]),
    };

    inboxMessages.push(msg);
    const exKey = exactSourceKey(msg.channel, msg.account, msg.threadId);
    if (exKey) inboxByExactSource.set(exKey, msg);
    if (msg.threadId) inboxByThread.set(msg.threadId.toLowerCase(), msg);
    if (msg.linkedAgentId) {
      const list = inboxListByAgent.get(msg.linkedAgentId) ?? [];
      list.push(msg);
      inboxListByAgent.set(msg.linkedAgentId, list);
    }
  }

  inboxMessages.sort((a, b) => {
    const aHasDraft = a.draft ? 0 : 1;
    const bHasDraft = b.draft ? 0 : 1;
    if (aHasDraft !== bHasDraft) return aHasDraft - bHasDraft;
    const bucketDiff = inboxBucketRank(a.bucket) - inboxBucketRank(b.bucket);
    if (bucketDiff !== 0) return bucketDiff;
    const urgDiff = urgencyRank(a.urgency) - urgencyRank(b.urgency);
    if (urgDiff !== 0) return urgDiff;
    return (parseIsoMs(b.receivedAt) ?? 0) - (parseIsoMs(a.receivedAt) ?? 0);
  });

  const loopByPaseoId = new Map<string, OpenLoopRecord>();
  for (const l of input.openLoops) {
    if (l.paseoId) loopByPaseoId.set(l.paseoId.toLowerCase(), l);
  }

  const trackedByThread = new Map<string, TrackedStateRecord>();
  for (const st of input.trackedStates) {
    trackedByThread.set(st.threadId.toLowerCase(), st);
  }

  const matchedLoopIds = new Set<string>();
  const matchedTrackedKeys = new Set<string>();
  const matchedAgentIds = new Set<string>();
  const matchedInboxIds = new Set<string>();
  const items: DeskItem[] = [];

  // 1. Explicit structured decisions (from decisions.json, enriched with inbox draft & HTML)
  for (const dec of input.explicitDecisions) {
    const linkedAgent = dec.agentId ? agentById.get(dec.agentId) ?? null : null;
    const decExactKey = exactSourceKey(dec.draftChannel, dec.sourceAccount, dec.sourceThreadId);
    const linkedInbox =
      (decExactKey ? inboxByExactSource.get(decExactKey) : null) ??
      (dec.sourceThreadId ? inboxByThread.get(dec.sourceThreadId.toLowerCase()) : null) ??
      unambiguousInboxForAgent(dec.agentId) ??
      null;

    const decOv = lookupOverride(`dec:${dec.id}`, dec.agentId, dec.sourceThreadId, linkedInbox?.id);
    const client = resolveClientIdentity({
      rawClient:
        decOv?.slug ??
        agentMetaClient(linkedAgent) ??
        dec.client ??
        linkedInbox?.clientSlug ??
        linkedAgent?.labels.client ??
        null,
      cwd: linkedAgent?.cwd ?? null,
      title: dec.title,
      routes: input.routes,
      aliases: cfg.clientAliases,
      hiddenClients: cfg.hiddenClients,
    });
    if (decOv?.name && client.name.toLowerCase() === client.slug.replace(/-/g, " ")) {
      client.name = decOv.name;
    }
    if (client.hidden || isPrivateText(`${dec.title} ${dec.refresher} ${dec.draft ?? ""}`)) continue;
    if (dec.agentId) matchedAgentIds.add(dec.agentId);
    if (linkedInbox) matchedInboxIds.add(linkedInbox.id);

    // Keep draft text, HTML, draftId, and source identifiers atomic from the same authoritative record
    const useDecisionDraft = Boolean(dec.draft);
    const effectiveDraft = useDecisionDraft ? dec.draft : linkedInbox?.draft?.bodyText ?? null;
    const effectiveDraftHtml = useDecisionDraft
      ? dec.draftHtml ?? null
      : linkedInbox?.draft?.bodyHtml ?? null;
    const effectiveDraftId = useDecisionDraft
      ? dec.draftId ?? null
      : linkedInbox?.draft?.id ?? null;
    const effectiveDraftChannel = useDecisionDraft
      ? dec.draftChannel ?? (linkedInbox?.threadId === dec.sourceThreadId ? linkedInbox?.channel ?? null : null)
      : linkedInbox?.channel ?? dec.draftChannel ?? null;
    const effectiveSourceAccount = useDecisionDraft
      ? dec.sourceAccount ?? (linkedInbox?.threadId === dec.sourceThreadId ? linkedInbox?.account ?? null : null)
      : linkedInbox?.account ?? dec.sourceAccount ?? null;
    const effectiveSourceThreadId = useDecisionDraft
      ? dec.sourceThreadId ?? null
      : linkedInbox?.threadId ?? dec.sourceThreadId ?? null;
    const effectiveSourceHtml = dec.sourceBodyHtml ?? linkedInbox?.bodyHtml ?? null;
    const effectiveSourceText = dec.sourceBodyText ?? linkedInbox?.bodyText ?? null;
    const previewUrls = Array.from(
      new Set([...dec.previewUrls, ...(linkedInbox?.previewUrls ?? [])]),
    ).slice(0, 6);

    const ws = linkedAgent?.workspaceId ? wsMap.get(linkedAgent.workspaceId) : undefined;
    const overdueDays = Math.max(0, diffDaysFromToday(dec.dueDate, todayYmd));
    items.push({
      id: `dec:${dec.id}`,
      title: dec.title,
      refresher: dec.refresher,
      question: dec.question,
      draft: effectiveDraft,
      draftId: effectiveDraftId,
      draftHtml: effectiveDraftHtml,
      draftChannel: effectiveDraftChannel,
      draftRecipient: dec.draftRecipient ?? linkedInbox?.draft?.to ?? linkedInbox?.fromName ?? null,
      sourceBodyText: effectiveSourceText,
      sourceBodyHtml: effectiveSourceHtml,
      sourceAccount: effectiveSourceAccount,
      sourceThreadId: effectiveSourceThreadId,
      previewUrls,
      hygieneIssues: checkDraftHygiene(effectiveDraft, cfg.hygieneChecks),
      tags: collectTags([
        effectiveDraft ? "draft ready" : null,
        dec.draftChannel ?? linkedInbox?.channel,
        linkedAgent?.labels.source ? `source:${linkedAgent.labels.source}` : null,
        linkedAgent?.provider,
        dec.sourceThreadId ? "gmail thread" : null,
      ]),
      bucket: "needs-you",
      clientSlug: client.slug,
      clientName: client.name,
      clientMonogram: client.monogram,
      origins: collectOrigins([
        normalizeOriginChannel(effectiveDraftChannel),
        linkedInbox ? linkedInbox.channel : null,
        normalizeOriginChannel(linkedAgent?.labels.source),
        effectiveSourceAccount && effectiveSourceAccount.includes("@") ? "gmail" : null,
        dec.agentId ? "paseo" : null,
        "decisions",
      ]),
      urgency: dec.urgency,
      timestamp: dec.createdAt ?? linkedInbox?.receivedAt ?? (dec.dueDate ? `${dec.dueDate}T12:00:00.000Z` : null),
      dueDate: dec.dueDate,
      overdue: overdueDays > 0,
      overdueDays,
      agentId: dec.agentId,
      agentShortId: dec.agentId ? dec.agentId.slice(0, 7) : null,
      agentStatus: linkedAgent?.status ?? null,
      agentArchived: Boolean(linkedAgent?.archivedAt),
      requiresAttention: true,
      attentionReason: linkedAgent?.attentionReason ?? null,
      workspaceId: linkedAgent?.workspaceId ?? null,
      workspaceName: ws?.title ?? ws?.name ?? null,
      provider: linkedAgent?.provider ?? null,
      loopId: null,
      loopState: null,
      loopSource: null,
      trackedChannel: linkedInbox?.channel === "gmail" ? "gmail" : linkedInbox?.channel === "whatsapp" ? "wa" : null,
      trackedKey: null,
      trackedState: null,
      canWake: Boolean(dec.agentId),
      canOpenThread: Boolean(dec.agentId),
    });
  }

  // 2. Live Paseo agents (joined to open-loops, tracked state.json, and live inbox drafts/emails)
  for (const agent of input.agents) {
    if (agent.background || agent.archivedAt) continue;
    const roleVal = agent.labels[cfg.orchestratorLabelKey]?.toLowerCase();
    if (roleVal === cfg.orchestratorLabelValue.toLowerCase() || roleVal === "chat") continue;
    if (matchedAgentIds.has(agent.id)) continue;

    const shortId = agent.id.slice(0, 7).toLowerCase();
    const fullLower = agent.id.toLowerCase();
    const loop =
      loopByPaseoId.get(fullLower) ??
      loopByPaseoId.get(shortId) ??
      input.openLoops.find(
        (l) =>
          l.paseoId &&
          (fullLower.startsWith(l.paseoId.toLowerCase()) ||
            l.paseoId.toLowerCase().startsWith(shortId)),
      ) ??
      null;
    if (loop) matchedLoopIds.add(loop.id);

    const threadIds = [agent.labels.thread, agent.labels.thread2]
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .map((v) => v.trim().toLowerCase());

    let tracked: TrackedStateRecord | null = null;
    for (const tid of threadIds) {
      const hit = trackedByThread.get(tid);
      if (hit) {
        tracked = hit;
        matchedTrackedKeys.add(hit.key);
        break;
      }
    }

    let linkedInbox: InboxMessage | null = null;
    for (const tid of threadIds) {
      const hit = inboxByThread.get(tid);
      if (hit) {
        linkedInbox = hit;
        break;
      }
    }
    if (!linkedInbox) {
      linkedInbox = unambiguousInboxForAgent(agent.id);
    }
    if (linkedInbox) matchedInboxIds.add(linkedInbox.id);

    const agOv = lookupOverride(`paseo:${agent.id}`, agent.id, threadIds[0], linkedInbox?.id);
    const client = resolveClientIdentity({
      rawClient:
        agOv?.slug ??
        agentMetaClient(agent) ??
        agent.labels.client ??
        loop?.owner ??
        linkedInbox?.clientSlug ??
        null,
      cwd: agent.cwd,
      title: agent.title ?? linkedInbox?.subject ?? null,
      routes: input.routes,
      aliases: cfg.clientAliases,
      hiddenClients: cfg.hiddenClients,
    });
    if (agOv?.name && client.name.toLowerCase() === client.slug.replace(/-/g, " ")) {
      client.name = agOv.name;
    }
    const combinedText = `${agent.title ?? ""} ${loop?.summary ?? ""} ${agent.cwd ?? ""} ${linkedInbox?.subject ?? ""}`;
    if (client.hidden || isPrivateText(combinedText)) continue;

    let bucket: DeskBucket;
    if (agent.status === "running" || agent.status === "initializing") {
      bucket = "working";
    } else if (agent.status === "error" || agent.requiresAttention) {
      bucket = "needs-you";
    } else if (linkedInbox?.draft) {
      bucket = "needs-you";
    } else if (loop?.state === "needs-me") {
      bucket = isDueTodayOrOverdue(loop.due, todayYmd) ? "needs-you" : "backlog";
    } else if (loop?.state === "waiting-other" || tracked?.state === "client") {
      bucket = "waiting";
    } else if (loop?.state === "parked-until") {
      bucket = "parked";
    } else if (loop?.state === "done" || tracked?.state === "done") {
      bucket = "done";
    } else if (tracked?.state === "waiting") {
      bucket = "needs-you";
    } else if (tracked?.state === "working") {
      bucket = "working";
    } else if (agent.status === "idle") {
      bucket = "backlog";
    } else {
      bucket = "waiting";
    }

    if (bucket === "done" && !includeDone) continue;

    const origins = collectOrigins([
      linkedInbox ? linkedInbox.channel : null,
      tracked ? (tracked.channel === "gmail" ? "gmail" : "whatsapp") : null,
      normalizeOriginChannel(agent.labels.source),
      normalizeOriginChannel(loop?.source),
      "paseo",
      loop ? "open-loop" : null,
    ]);

    const title = agent.title?.trim() || linkedInbox?.subject || loop?.summary || `Agent ${shortId}`;
    const refresher = loop?.summary || linkedInbox?.snippet || title;
    const dueDate = loop?.due ?? null;
    const overdueDays = Math.max(0, diffDaysFromToday(dueDate, todayYmd));
    const ts = agent.lastActivityAt ?? linkedInbox?.receivedAt ?? tracked?.sinceIso ?? agent.createdAt;
    const ws = agent.workspaceId ? wsMap.get(agent.workspaceId) : undefined;
    const effectiveDraft = linkedInbox?.draft?.bodyText ?? null;
    const previewUrls = Array.from(
      new Set([...(linkedInbox?.previewUrls ?? []), ...extractPreviewUrls(refresher)]),
    ).slice(0, 6);

    let question: string | null = null;
    if (bucket === "needs-you" || loop?.state === "needs-me") {
      if (effectiveDraft) {
        question = "Approve and send this draft, edit it, or dismiss?";
      } else if (agent.attentionReason === "permission") {
        question = "Waiting on permission in this thread to continue.";
      } else if (agent.status === "error" || agent.attentionReason === "error") {
        question = "This thread hit an error. Review and send next instructions?";
      } else if (loop?.state === "needs-me") {
        question = "Resolve this open loop, update it, or park it?";
      } else if (tracked?.state === "waiting") {
        question = "Reply, draft a response, or archive this thread?";
      } else {
        // Plain finished Paseo chat or coding thread: do not synthesize a fake approval prompt
        question = null;
      }
    }

    items.push({
      id: `paseo:${agent.id}`,
      title,
      refresher,
      question,
      draft: effectiveDraft,
      draftId: linkedInbox?.draft?.id ?? null,
      draftHtml: linkedInbox?.draft?.bodyHtml ?? null,
      draftChannel: linkedInbox ? linkedInbox.channel : tracked ? tracked.channel : null,
      draftRecipient: linkedInbox?.draft?.to ?? linkedInbox?.fromName ?? null,
      sourceBodyText: linkedInbox?.bodyText ?? null,
      sourceBodyHtml: linkedInbox?.bodyHtml ?? null,
      sourceAccount: linkedInbox?.account ?? null,
      sourceThreadId: linkedInbox?.threadId ?? threadIds[0] ?? null,
      previewUrls,
      hygieneIssues: checkDraftHygiene(effectiveDraft, cfg.hygieneChecks),
      tags: collectTags([
        effectiveDraft ? "draft ready" : null,
        agent.labels.source ? `source:${agent.labels.source}` : null,
        linkedInbox?.channel ?? tracked?.channel,
        loop?.id,
        agent.provider,
        agent.attentionReason ? `needs:${agent.attentionReason}` : null,
      ]),
      bucket,
      clientSlug: client.slug,
      clientName: client.name,
      clientMonogram: client.monogram,
      origins,
      urgency:
        agent.status === "error" ||
        agent.attentionReason === "permission" ||
        overdueDays > 0 ||
        Boolean(effectiveDraft)
          ? "high"
          : "normal",
      timestamp: ts,
      dueDate,
      overdue: overdueDays > 0,
      overdueDays,
      agentId: agent.id,
      agentShortId: shortId,
      agentStatus: agent.status,
      agentArchived: Boolean(agent.archivedAt),
      requiresAttention: agent.requiresAttention,
      attentionReason: agent.attentionReason,
      workspaceId: agent.workspaceId,
      workspaceName: ws?.title ?? ws?.name ?? null,
      provider: agent.provider,
      loopId: loop?.id ?? null,
      loopState: loop?.state ?? null,
      loopSource: loop?.source ?? null,
      trackedChannel: tracked?.channel ?? (linkedInbox?.channel === "gmail" ? "gmail" : null),
      trackedKey: tracked?.key ?? null,
      trackedState: tracked?.state ?? null,
      canWake: agent.status !== "running" && agent.status !== "initializing",
      canOpenThread: true,
    });
  }

  // 2b. Standalone inbox messages with a ready outgoing draft that are not linked to an active Paseo worker
  for (const msg of inboxMessages) {
    if (!msg.draft || matchedInboxIds.has(msg.id)) continue;
    matchedInboxIds.add(msg.id);
    items.push({
      id: `draft:${msg.id}`,
      title: msg.subject,
      refresher: `${msg.fromName}: ${msg.snippet}`,
      question: "Approve and send this staged draft, edit it, or dismiss?",
      draft: msg.draft.bodyText,
      draftId: msg.draft.id,
      draftHtml: msg.draft.bodyHtml,
      draftChannel: msg.channel,
      draftRecipient: msg.draft.to ?? msg.fromName,
      sourceBodyText: msg.bodyText,
      sourceBodyHtml: msg.bodyHtml,
      sourceAccount: msg.account,
      sourceThreadId: msg.threadId,
      previewUrls: msg.previewUrls,
      hygieneIssues: msg.hygieneIssues,
      tags: collectTags(["draft ready", msg.channel, msg.starred ? "starred" : null]),
      bucket: "needs-you",
      clientSlug: msg.clientSlug,
      clientName: msg.clientName,
      clientMonogram: msg.clientMonogram,
      origins: collectOrigins([msg.channel, msg.linkedAgentId ? "paseo" : null]),
      urgency: "high",
      timestamp: msg.draft.updatedAt ?? msg.receivedAt,
      dueDate: null,
      overdue: false,
      overdueDays: 0,
      agentId: msg.linkedAgentId,
      agentShortId: msg.linkedAgentId ? msg.linkedAgentId.slice(0, 7) : null,
      agentStatus: null,
      agentArchived: false,
      requiresAttention: true,
      attentionReason: null,
      workspaceId: null,
      workspaceName: null,
      provider: null,
      loopId: null,
      loopState: null,
      loopSource: null,
      trackedChannel: msg.channel === "gmail" ? "gmail" : msg.channel === "whatsapp" ? "wa" : null,
      trackedKey: msg.id,
      trackedState: "waiting",
      canWake: Boolean(msg.linkedAgentId),
      canOpenThread: Boolean(msg.linkedAgentId),
    });
  }

  // 3. Remaining unmatched open-loops.md entries
  const seenSummaries = new Set<string>(items.map((i) => i.refresher.toLowerCase()));
  for (const loop of input.openLoops) {
    if (matchedLoopIds.has(loop.id)) continue;
    if (loop.state === "done" && !includeDone) continue;

    const loopOv = lookupOverride(`loop:${loop.id}`, loop.paseoId);
    const client = resolveClientIdentity({
      rawClient: loopOv?.slug ?? loop.owner,
      title: loop.summary,
      routes: input.routes,
      aliases: cfg.clientAliases,
      hiddenClients: cfg.hiddenClients,
    });
    if (loopOv?.name && client.name.toLowerCase() === client.slug.replace(/-/g, " ")) {
      client.name = loopOv.name;
    }
    if (client.hidden || isPrivateText(loop.summary)) continue;

    let bucket: DeskBucket;
    if (loop.state === "needs-me") {
      bucket = isDueTodayOrOverdue(loop.due, todayYmd) ? "needs-you" : "backlog";
    } else if (loop.state === "waiting-other") {
      bucket = "waiting";
    } else if (loop.state === "parked-until") {
      bucket = "parked";
    } else {
      bucket = "done";
    }

    const overdueDays = Math.max(0, diffDaysFromToday(loop.due, todayYmd));
    const loopChannelOrigin = normalizeOriginChannel(loop.source);
    seenSummaries.add(loop.summary.toLowerCase());

    items.push({
      id: `loop:${loop.id}`,
      title: deriveHeadline(loop.summary),
      refresher: loop.summary,
      question:
        bucket === "needs-you" || loop.state === "needs-me"
          ? "Approve next step, send edits, or dismiss?"
          : null,
      draft: null,
      draftId: null,
      draftHtml: null,
      draftChannel: loopChannelOrigin,
      draftRecipient: null,
      sourceBodyText: null,
      sourceBodyHtml: null,
      sourceAccount: null,
      sourceThreadId: null,
      previewUrls: extractPreviewUrls(loop.summary),
      hygieneIssues: [],
      tags: collectTags([loop.id, loop.state, loop.source]),
      bucket,
      clientSlug: client.slug,
      clientName: client.name,
      clientMonogram: client.monogram,
      origins: collectOrigins([loopChannelOrigin, "open-loop", loop.paseoId ? "paseo" : null]),
      urgency: overdueDays > 0 ? "high" : "normal",
      timestamp: loop.due ? `${loop.due}T12:00:00.000Z` : null,
      dueDate: loop.due,
      overdue: overdueDays > 0,
      overdueDays,
      agentId: null,
      agentShortId: loop.paseoId ? loop.paseoId.slice(0, 7) : null,
      agentStatus: null,
      agentArchived: false,
      requiresAttention: bucket === "needs-you",
      attentionReason: null,
      workspaceId: null,
      workspaceName: null,
      provider: null,
      loopId: loop.id,
      loopState: loop.state,
      loopSource: loop.source,
      trackedChannel:
        loopChannelOrigin === "gmail" ? "gmail" : loopChannelOrigin === "whatsapp" ? "wa" : null,
      trackedKey: null,
      trackedState: null,
      canWake: false,
      canOpenThread: false,
    });
  }

  // 4. Proactive radar queue items not already duplicated in open loops
  for (const pq of input.proactiveItems) {
    if (pq.kind === "calendar") continue;
    if (seenSummaries.has(pq.summary.toLowerCase())) continue;
    const pqOv = lookupOverride(`proactive:${pq.key}`);
    const client = resolveClientIdentity({
      rawClient: pqOv?.slug ?? pq.owner,
      title: pq.summary,
      routes: input.routes,
      aliases: cfg.clientAliases,
      hiddenClients: cfg.hiddenClients,
    });
    if (pqOv?.name && client.name.toLowerCase() === client.slug.replace(/-/g, " ")) {
      client.name = pqOv.name;
    }
    if (client.hidden || isPrivateText(`${pq.who ?? ""} ${pq.summary}`)) continue;
    seenSummaries.add(pq.summary.toLowerCase());

    const overdueDays = Math.max(0, diffDaysFromToday(pq.dueIso, todayYmd));
    items.push({
      id: `proactive:${pq.key}`,
      title: deriveHeadline(pq.summary),
      refresher: pq.who ? `${pq.who}: ${pq.summary}` : pq.summary,
      question: "Handle now, send edits to orchestrator, or dismiss?",
      draft: null,
      draftId: null,
      draftHtml: null,
      draftChannel: pq.source,
      draftRecipient: pq.who,
      sourceBodyText: pq.summary,
      sourceBodyHtml: null,
      sourceAccount: null,
      sourceThreadId: null,
      previewUrls: extractPreviewUrls(pq.summary),
      hygieneIssues: [],
      tags: collectTags([pq.source, pq.kind, pq.urgency === "high" ? "urgent" : null]),
      bucket: "needs-you",
      clientSlug: client.slug,
      clientName: client.name,
      clientMonogram: client.monogram,
      origins: collectOrigins([normalizeOriginChannel(pq.source), "proactive"]),
      urgency: pq.urgency,
      timestamp: pq.createdAt ?? (pq.dueIso ? `${pq.dueIso}T12:00:00.000Z` : null),
      dueDate: pq.dueIso,
      overdue: overdueDays > 0,
      overdueDays,
      agentId: null,
      agentShortId: null,
      agentStatus: null,
      agentArchived: false,
      requiresAttention: true,
      attentionReason: null,
      workspaceId: null,
      workspaceName: null,
      provider: null,
      loopId: null,
      loopState: null,
      loopSource: pq.source,
      trackedChannel: pq.source === "gmail" ? "gmail" : pq.source === "wa" ? "wa" : null,
      trackedKey: null,
      trackedState: null,
      canWake: false,
      canOpenThread: false,
    });
  }

  // 5. Remaining unlinked tracked state.json threads
  for (const st of input.trackedStates) {
    if (matchedTrackedKeys.has(st.key)) continue;
    if (st.state === "done" && !includeDone) continue;
    if (isPrivateText(st.key)) continue;
    if (inboxByThread.has(st.threadId.toLowerCase())) continue;

    let bucket: DeskBucket;
    if (st.state === "waiting") bucket = "needs-you";
    else if (st.state === "working") bucket = "working";
    else if (st.state === "client") bucket = "waiting";
    else bucket = "done";
    if (bucket === "done" && !includeDone) continue;

    const sinceMs = parseIsoMs(st.sinceIso);
    const staleDays = sinceMs ? Math.floor((nowMs - sinceMs) / 86_400_000) : 0;
    const isOverdue = bucket === "waiting" && staleDays >= 7;
    const channelName = st.channel === "gmail" ? "Gmail" : "WhatsApp";
    const shortThread = st.threadId.length > 14 ? `${st.threadId.slice(0, 12)}...` : st.threadId;

    items.push({
      id: `state:${st.key}`,
      title: `${channelName} thread ${shortThread}`,
      refresher: `Tracked ${channelName} thread (${st.state}) without an active Paseo worker.`,
      question: bucket === "needs-you" ? "Reply, assign a worker, or dismiss?" : null,
      draft: null,
      draftId: null,
      draftHtml: null,
      draftChannel: channelName,
      draftRecipient: null,
      sourceBodyText: null,
      sourceBodyHtml: null,
      sourceAccount: null,
      sourceThreadId: st.threadId,
      previewUrls: [],
      hygieneIssues: [],
      tags: collectTags([st.channel, `state:${st.state}`]),
      bucket,
      clientSlug: "general",
      clientName: "Tracked Inbox",
      clientMonogram: st.channel === "gmail" ? "GM" : "WA",
      origins: [st.channel === "gmail" ? "gmail" : "whatsapp"],
      urgency: isOverdue ? "high" : "low",
      timestamp: st.sinceIso,
      dueDate: null,
      overdue: isOverdue,
      overdueDays: isOverdue ? staleDays : 0,
      agentId: null,
      agentShortId: null,
      agentStatus: null,
      agentArchived: false,
      requiresAttention: bucket === "needs-you",
      attentionReason: null,
      workspaceId: null,
      workspaceName: null,
      provider: null,
      loopId: null,
      loopState: null,
      loopSource: st.channel,
      trackedChannel: st.channel,
      trackedKey: st.key,
      trackedState: st.state,
      canWake: false,
      canOpenThread: false,
    });
  }

  // Sort items: bucket -> draft ready -> overdue -> urgency -> newest activity
  items.sort((a, b) => {
    const bDiff = bucketRank(a.bucket) - bucketRank(b.bucket);
    if (bDiff !== 0) return bDiff;
    const dDiff = (a.draft ? 0 : 1) - (b.draft ? 0 : 1);
    if (dDiff !== 0) return dDiff;
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
    const uDiff = urgencyRank(a.urgency) - urgencyRank(b.urgency);
    if (uDiff !== 0) return uDiff;
    return (parseIsoMs(b.timestamp) ?? 0) - (parseIsoMs(a.timestamp) ?? 0);
  });

  // 6. Calendar holds & proposals
  const seenCal = new Set<string>();
  const calendarProposals: CalendarProposal[] = [];
  for (const cal of input.calendarProposals) {
    if (seenCal.has(cal.key)) continue;
    const client = resolveClientIdentity({
      rawClient: cal.owner,
      title: cal.summary,
      routes: input.routes,
      aliases: cfg.clientAliases,
      hiddenClients: cfg.hiddenClients,
    });
    if (client.hidden || isPrivateText(`${cal.who ?? ""} ${cal.summary}`)) continue;
    seenCal.add(cal.key);

    calendarProposals.push({
      id: `cal:${cal.key}`,
      title: deriveHeadline(cal.summary),
      summary: cal.summary,
      proposedTime: cal.proposedCalTime,
      dueDate: cal.dueIso,
      who: cal.who,
      clientSlug: client.slug,
      clientName: client.name,
      clientMonogram: client.monogram,
      source: cal.source,
      urgency: cal.urgency,
      createdAt: cal.createdAt,
    });
  }
  calendarProposals.sort((a, b) => {
    const uDiff = urgencyRank(a.urgency) - urgencyRank(b.urgency);
    if (uDiff !== 0) return uDiff;
    return (parseIsoMs(b.createdAt) ?? 0) - (parseIsoMs(a.createdAt) ?? 0);
  });

  // 7. Morning & afternoon briefs (loaded files + live synthesized desk brief)
  const needsItems = items.filter((i) => i.bucket === "needs-you");
  const workingItems = items.filter((i) => i.bucket === "working");
  const waitingItems = items.filter((i) => i.bucket === "waiting");
  const parkedItems = items.filter((i) => i.bucket === "parked");
  const overdueWaiting = [...waitingItems, ...parkedItems].filter((i) => i.overdue);
  const inboxActionable = inboxMessages.filter((m) => m.bucket !== "fyi");
  const stagedDraftsCount = needsItems.filter((i) => Boolean(i.draft)).length;

  const hour = now.getHours();
  const livePeriod: BriefCard["period"] = hour < 12 ? "morning" : "afternoon";
  const liveBullets: string[] = [];
  if (needsItems.length > 0) {
    const lead = needsItems[0];
    const leadLabel = lead.title.toLowerCase().startsWith(lead.clientName.toLowerCase())
      ? lead.title
      : `${lead.clientName}: ${lead.title}`;
    liveBullets.push(
      `${needsItems.length} decision${needsItems.length === 1 ? "" : "s"} waiting on you${stagedDraftsCount > 0 ? ` (${stagedDraftsCount} with ready drafts)` : ""}; top item is ${leadLabel}.`,
    );
  } else {
    liveBullets.push("Nothing waiting on your decision right now.");
  }
  if (inboxActionable.length > 0) {
    liveBullets.push(
      `${inboxActionable.length} actionable inbox message${inboxActionable.length === 1 ? "" : "s"} ready to read or start as tasks inside Paseo.`,
    );
  }
  if (workingItems.length > 0) {
    liveBullets.push(`${workingItems.length} thread${workingItems.length === 1 ? "" : "s"} actively working.`);
  }
  if (overdueWaiting.length > 0) {
    liveBullets.push(
      `${overdueWaiting.length} follow-up${overdueWaiting.length === 1 ? "" : "s"} past due date (${overdueWaiting.slice(0, 2).map((w) => w.clientName).join(", ")}).`,
    );
  } else if (waitingItems.length + parkedItems.length > 0) {
    liveBullets.push(`${waitingItems.length + parkedItems.length} items waiting on others or parked.`);
  }
  if (calendarProposals.length > 0) {
    liveBullets.push(
      `${calendarProposals.length} calendar hold${calendarProposals.length === 1 ? "" : "s"} or proposal${calendarProposals.length === 1 ? "" : "s"} ready for review.`,
    );
  }
  for (const camp of input.campaignAlerts.slice(0, 2)) {
    if (!isPrivateText(`${camp.campaign} ${camp.action}`)) {
      liveBullets.push(
        `Runway (${camp.daysOut ?? "?"}d out): ${camp.campaign}${camp.targetDate ? ` by ${camp.targetDate}` : ""}.`,
      );
    }
  }
  for (const warn of input.collectorWarnings.slice(0, 2)) {
    liveBullets.push(`Collector notice: ${warn}`);
  }

  const briefs: BriefCard[] = [
    {
      id: `live-${livePeriod}`,
      period: livePeriod,
      title: livePeriod === "morning" ? "Morning Brief" : "Afternoon Brief",
      generatedAt: now.toISOString(),
      headline:
        needsItems.length > 0
          ? `${needsItems.length} need you, ${inboxActionable.length} actionable inbox, ${workingItems.length} working, ${calendarProposals.length} calendar.`
          : `All clear on decisions. ${inboxActionable.length} inbox, ${workingItems.length} working.`,
      bullets: liveBullets,
      bodyHtml: null,
      source: "synthesized",
    },
    ...input.fileBriefs
      .filter((b) => !isPrivateText(`${b.title} ${b.headline} ${b.bullets.join(" ")}`))
      .map((b) => ({ ...b, bodyHtml: b.bodyHtml ?? null, source: "file" as const })),
  ];

  // 8. Client grouping & workspace row badges
  const clientMap = new Map<string, ClientSummary>();
  const ensureClient = (slug: string, name: string, monogram: string) => {
    let entry = clientMap.get(slug);
    if (!entry) {
      entry = {
        slug,
        name,
        monogram,
        needsYouCount: 0,
        inboxCount: 0,
        workingCount: 0,
        waitingCount: 0,
        parkedCount: 0,
        calendarCount: 0,
        totalActiveCount: 0,
        latestActivityAt: null,
        latestAgentId: null,
        latestSummary: null,
      };
      clientMap.set(slug, entry);
    }
    return entry;
  };

  for (const item of items) {
    const c = ensureClient(item.clientSlug, item.clientName, item.clientMonogram);
    if (item.bucket === "needs-you") c.needsYouCount += 1;
    else if (item.bucket === "working") c.workingCount += 1;
    else if (item.bucket === "waiting") c.waitingCount += 1;
    else if (item.bucket === "parked") c.parkedCount += 1;
    if (item.bucket !== "done" && item.bucket !== "backlog") c.totalActiveCount += 1;

    const itemMs = parseIsoMs(item.timestamp) ?? 0;
    const prevMs = parseIsoMs(c.latestActivityAt) ?? 0;
    if (itemMs >= prevMs) {
      c.latestActivityAt = item.timestamp ?? c.latestActivityAt;
      if (!c.latestSummary && item.bucket !== "done") c.latestSummary = item.title;
    }
    if (item.agentId && !c.latestAgentId) c.latestAgentId = item.agentId;
  }

  for (const msg of inboxActionable) {
    const c = ensureClient(msg.clientSlug, msg.clientName, msg.clientMonogram);
    c.inboxCount += 1;
    c.totalActiveCount += 1;
  }

  for (const cal of calendarProposals) {
    const c = ensureClient(cal.clientSlug, cal.clientName, cal.clientMonogram);
    c.calendarCount += 1;
  }

  const clients = Array.from(clientMap.values()).sort((a, b) => {
    if (b.needsYouCount !== a.needsYouCount) return b.needsYouCount - a.needsYouCount;
    if (b.inboxCount !== a.inboxCount) return b.inboxCount - a.inboxCount;
    if (b.workingCount !== a.workingCount) return b.workingCount - a.workingCount;
    if (b.calendarCount !== a.calendarCount) return b.calendarCount - a.calendarCount;
    return a.name.localeCompare(b.name);
  });

  // Count inbox messages strictly attributable to each workspace via linked agents
  // so client-wide inbox totals are never duplicated onto unrelated workspace rows.
  const inboxCountByWorkspace = new Map<string, number>();
  const inboxDraftsByWorkspace = new Map<string, number>();
  for (const msg of inboxActionable) {
    if (!msg.linkedAgentId) continue;
    const wsId = agentById.get(msg.linkedAgentId)?.workspaceId;
    if (!wsId) continue;
    inboxCountByWorkspace.set(wsId, (inboxCountByWorkspace.get(wsId) ?? 0) + 1);
    if (msg.draft) {
      inboxDraftsByWorkspace.set(wsId, (inboxDraftsByWorkspace.get(wsId) ?? 0) + 1);
    }
  }

  const workspaceBadges: DeskSnapshot["workspaceBadges"] = {};
  for (const item of items) {
    if (!item.workspaceId || item.bucket === "done" || item.bucket === "backlog") continue;
    const badge = workspaceBadges[item.workspaceId] ?? {
      needsYou: 0,
      working: 0,
      waiting: 0,
      inbox: inboxCountByWorkspace.get(item.workspaceId) ?? 0,
      drafts: 0,
      overdue: 0,
      decisions: 0,
      clientSlug: item.clientSlug,
      clientName: item.clientName,
    };
    if (item.bucket === "needs-you") badge.needsYou += 1;
    else if (item.bucket === "working") badge.working += 1;
    else if (item.bucket === "waiting") badge.waiting += 1;

    if (item.draft && item.bucket !== "working") badge.drafts += 1;
    if (item.overdue) badge.overdue += 1;

    const liveAgent = item.agentId ? agentById.get(item.agentId) : undefined;
    const hasExplicitDecision =
      item.bucket === "needs-you" &&
      (Boolean(item.question) ||
        item.agentStatus === "error" ||
        Boolean(liveAgent?.requiresAttention) ||
        Boolean(liveAgent?.attentionReason));
    if (hasExplicitDecision && !item.draft) {
      badge.decisions += 1;
    }

    workspaceBadges[item.workspaceId] = badge;
  }

  // Include workspaces that have directly linked inbox messages even without a DeskItem
  for (const ws of input.workspaces) {
    if (workspaceBadges[ws.id]) continue;
    if (orchestrator?.workspaceId && ws.id === orchestrator.workspaceId) continue;
    const wsInbox = inboxCountByWorkspace.get(ws.id) ?? 0;
    if (wsInbox <= 0) continue;
    const c = resolveClientIdentity({
      cwd: ws.directory,
      title: ws.title ?? ws.name,
      routes: input.routes,
      aliases: cfg.clientAliases,
      hiddenClients: cfg.hiddenClients,
    });
    if (!c.hidden) {
      workspaceBadges[ws.id] = {
        needsYou: 0,
        working: 0,
        waiting: 0,
        inbox: wsInbox,
        drafts: inboxDraftsByWorkspace.get(ws.id) ?? 0,
        overdue: 0,
        decisions: 0,
        clientSlug: c.slug,
        clientName: c.name,
      };
    }
  }

  // 9. Pull-only Running List (oldest-first Needs you)
  const needsOldestFirst = needsItems.slice().sort((a, b) => {
    return (
      (parseIsoMs(a.timestamp) ?? Number.MAX_SAFE_INTEGER) -
      (parseIsoMs(b.timestamp) ?? Number.MAX_SAFE_INTEGER)
    );
  });

  const runningNeeds = needsOldestFirst.map((item, idx) => ({
    rank: idx + 1,
    itemId: item.id,
    clientName: item.clientName,
    line: `${item.clientName}: ${item.title}${item.dueDate ? ` (due ${item.dueDate})` : ""}`,
    agentId: item.agentId,
    dueDate: item.dueDate,
  }));

  const runningWorking = workingItems.map((item) => ({
    itemId: item.id,
    clientName: item.clientName,
    line: `${item.clientName}: ${item.title}`,
    agentId: item.agentId,
  }));

  const runningOverdue = overdueWaiting.map((item) => ({
    itemId: item.id,
    clientName: item.clientName,
    line: `${item.clientName}: ${item.title}${item.dueDate ? ` (due ${item.dueDate})` : ""}`,
    dueDate: item.dueDate,
  }));

  const closingPrompt =
    runningNeeds.length > 0 ? "Which one next?" : "Nothing needed, we're waiting.";

  const plainLines: string[] = [
    `Needs you (${runningNeeds.length})`,
    ...(runningNeeds.length === 0
      ? ["None."]
      : runningNeeds.map((r) => `${r.rank}. ${r.line}`)),
    "",
    `Working (${runningWorking.length})`,
    ...(runningWorking.length === 0
      ? ["None."]
      : runningWorking.map((r) => `- ${r.line}`)),
    "",
    `Waiting on others: ${waitingItems.length + parkedItems.length}`,
    ...runningOverdue.map((r) => `- Overdue: ${r.line}`),
    "",
    closingPrompt,
  ];

  const openLoopCount = items.filter((i) => Boolean(i.loopId)).length;

  return {
    generatedAt: now.toISOString(),
    userName: cfg.userName,
    orchestratorFound: Boolean(orchestrator),
    orchestratorId: orchestrator?.id ?? null,
    orchestratorName: orchestrator?.title ?? null,
    counts: {
      needsYou: needsItems.length,
      stagedDrafts: stagedDraftsCount,
      inbox: inboxMessages.length,
      inboxActionable: inboxActionable.length,
      working: workingItems.length,
      waiting: waitingItems.length,
      parked: parkedItems.length,
      openLoops: openLoopCount,
      calendar: calendarProposals.length,
      briefs: briefs.length,
      clients: clients.length,
    },
    items,
    inboxMessages,
    calendarProposals,
    briefs,
    clients,
    runningList: {
      needsYou: runningNeeds,
      working: runningWorking,
      waitingCount: waitingItems.length + parkedItems.length,
      overdueWaiting: runningOverdue,
      closingPrompt,
      plainText: plainLines.join("\n"),
    },
    workspaceBadges,
    stale: false,
    staleReason: null,
    canvasPositions: { ...(input.canvasState?.positions ?? input.canvasPositions ?? {}) },
    canvas: input.canvasState ?? {
      activeLayoutId: null,
      activeLayoutName: "Workspace",
      revision: 0,
      positions: { ...(input.canvasPositions ?? {}) },
      notes: [],
      savedLayouts: [],
    },
    sources: input.sources,
  };
}
