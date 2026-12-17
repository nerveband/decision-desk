import type {
  AgentDeliverable,
  BriefCard,
  CalendarEventItem,
  CalendarProposal,
  ClientSummary,
  CrossChannelNote,
  DeskBucket,
  DeskItem,
  DeskOrigin,
  DeskSnapshot,
  InboxAttachment,
  InboxMessage,
  PreviewLink,
} from "../shared/contracts";
import { matchesPrivacyPattern, resolveClientIdentity } from "./clients";
import type { DeskRuntimeConfig } from "./config";
import { checkDraftHygiene, extractPreviewUrls } from "./html-sanitize";
import type {
  CanvasStateData,
  ClientOverrideEntry,
  DismissedEntry,
  SnoozedEntry,
} from "./overrides";
import {
  classifyPreviewUrls,
  parseLoopSummary,
  type CalendarEventRecord,
  type CampaignAlertRecord,
  type ClientLastDecisionRecord,
  type DailyForecastRecord,
  type ExplicitDecisionRecord,
  type InboxFeedRecord,
  type LifecycleStatsRecord,
  type OpenLoopRecord,
  type ParsedBriefRecord,
  type ProactiveQueueRecord,
  type RouteEntry,
  type ThreadContextRecord,
  type TrackedStateRecord,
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
  threadContext?: Readonly<Record<string, ThreadContextRecord>>;
  lastDecisions?: Readonly<Record<string, readonly ClientLastDecisionRecord[]>>;
  lifecycleStats?: LifecycleStatsRecord | null;
  dailyForecast?: DailyForecastRecord | null;
  calendarEvents?: readonly CalendarEventRecord[];
  explicitDecisions: readonly ExplicitDecisionRecord[];
  inboxMessages?: readonly InboxFeedRecord[];
  proactiveItems: readonly ProactiveQueueRecord[];
  calendarProposals: readonly ProactiveQueueRecord[];
  campaignAlerts: readonly CampaignAlertRecord[];
  fileBriefs: readonly ParsedBriefRecord[];
  collectorWarnings: readonly string[];
  routes: readonly RouteEntry[];
  clientOverrides?: Readonly<Record<string, ClientOverrideEntry>>;
  dismissedKeys?: Readonly<Record<string, DismissedEntry>>;
  snoozedKeys?: Readonly<Record<string, SnoozedEntry>>;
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

/** Strip countdown prefixes ("Campaign runway (38d out (T-42d)):") and trailing ISO due dates; the card shows the date. */
export function cleanHeadlineText(text: string): string {
  return text
    .trim()
    .replace(/^(?:campaign\s+)?runway\s*\((?:[^()]|\([^()]*\))*\)\s*:\s*/i, "")
    .replace(/\s+(?:due\s+)?(?:before|by)\s+\d{4}-\d{2}-\d{2}\.?$/i, "")
    .trim();
}

/**
 * Upstream year inference sometimes stamps "tomorrow" as last year (a message from today due 2025-12-16).
 * A due date 300-400 days before the message arrived is that slip; move it forward one year.
 */
export function fixDueYear(dueDate: string | null, timestamp: string | null): string | null {
  if (!dueDate || !timestamp || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return dueDate;
  const dueMs = Date.parse(`${dueDate}T00:00:00Z`);
  const tsMs = Date.parse(timestamp);
  if (!Number.isFinite(dueMs) || !Number.isFinite(tsMs)) return dueDate;
  const gapDays = (tsMs - dueMs) / 86_400_000;
  if (gapDays < 300 || gapDays > 400) return dueDate;
  return `${Number(dueDate.slice(0, 4)) + 1}${dueDate.slice(4)}`;
}

/** "+12035129822" -> "(203) 512-9822"; anything that isn't a bare US number passes through. */
export function prettyPhone(who: string): string {
  const m = who.trim().match(/^\+?1?(\d{3})(\d{3})(\d{4})$/);
  return m && /^\+/.test(who.trim()) ? `(${m[1]}) ${m[2]}-${m[3]}` : who;
}

function deriveHeadline(text: string): string {
  const clean = cleanHeadlineText(text);
  const colonIdx = clean.indexOf(":");
  if (colonIdx > 6 && colonIdx <= 56) {
    return clean.slice(0, colonIdx).trim();
  }
  if (clean.length <= 72) return clean;
  const slice = clean.slice(0, 70);
  const sp = slice.lastIndexOf(" ");
  return `${(sp > 35 ? slice.slice(0, sp) : slice).trimEnd()}...`;
}

const STALE_THRESHOLD_MS = 14 * 86_400_000;

function formatShortDate(iso: string | null | undefined, nowYear: number): string {
  const ms = parseIsoMs(iso);
  if (!ms) return "";
  const d = new Date(ms);
  const mon = d.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  const day = d.getUTCDate();
  return d.getUTCFullYear() !== nowYear ? `${mon} ${day}, ${d.getUTCFullYear()}` : `${mon} ${day}`;
}

function normalizeMatchText(raw: string): string {
  const parsed = parseLoopSummary(raw);
  const core = parsed ? parsed.ask : raw;
  return core
    .replace(/^\d{10,}:\d+:\s*/, "")
    .replace(/^(?:asks|says):\s*/i, "")
    .replace(/\s*action:\s*.*$/i, "")
    .replace(/<@[A-Z0-9]+>/g, " ")
    .replace(/@[a-z0-9_.-]+/gi, " ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function isTextDuplicate(normA: string, normB: string): boolean {
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  if (normA.length >= 20 && normB.length >= 20) {
    const leadA = normA.slice(0, 48);
    const leadB = normB.slice(0, 48);
    if (normA.includes(leadB) || normB.includes(leadA)) return true;
  }
  const wordsA = new Set(normA.split(" ").filter((w) => w.length >= 3));
  const wordsB = new Set(normB.split(" ").filter((w) => w.length >= 3));
  if (wordsA.size >= 4 && wordsB.size >= 4) {
    let inter = 0;
    for (const w of wordsA) if (wordsB.has(w)) inter += 1;
    const union = wordsA.size + wordsB.size - inter;
    if (union > 0 && inter / union >= 0.7) return true;
  }
  return false;
}

function computeIsStale(
  bucket: DeskBucket,
  timestamp: string | null,
  dueDate: string | null,
  hasDraft: boolean,
  nowMs: number,
): boolean {
  if (hasDraft) return false;
  if (bucket !== "needs-you" && bucket !== "waiting" && bucket !== "parked" && bucket !== "backlog") return false;
  if (dueDate && /^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    const dueMs = Date.parse(`${dueDate}T00:00:00Z`);
    if (Number.isFinite(dueMs) && dueMs > nowMs) return false;
  }
  const tsMs = parseIsoMs(timestamp);
  if (!tsMs) return false;
  return nowMs - tsMs > STALE_THRESHOLD_MS;
}

/** River items with no activity for this long drift out of active view on their own. */
export const RIVER_EXPIRY_MS = 72 * 3_600_000;

/**
 * True Commitments: ready drafts, real deadlines, overdue or urgent asks, silent client risk, and
 * anything already in motion. The River: proactive radar findings, FYI chatter, low-urgency asks,
 * and parked ideas. Unknown items default to commitment so nothing important ever expires silently.
 */
export function classifyFlow(item: DeskItem): "commitment" | "river" {
  if (item.draft || item.dueDate || item.overdue || item.silentRisk || item.urgency === "high") {
    return "commitment";
  }
  if (item.bucket === "working" || item.bucket === "waiting" || item.bucket === "done") return "commitment";
  if (item.bucket === "parked" || item.loopState === "parked-until") return "river";
  if (item.origins.includes("proactive")) return "river";
  if (item.urgency === "low") return "river";
  if (item.tags.some((t) => /^fyi$/i.test(t))) return "river";
  return "commitment";
}

export function isRiverExpired(item: DeskItem, nowMs: number): boolean {
  if (item.flow !== "river") return false;
  if (item.bucket !== "needs-you" && item.bucket !== "parked") return false;
  const snoozeMs = parseIsoMs(item.snoozedUntil ?? null);
  if (snoozeMs && snoozeMs > nowMs) return false;
  const tsMs = parseIsoMs(item.timestamp);
  if (!tsMs) return false;
  return nowMs - tsMs > RIVER_EXPIRY_MS;
}

function buildFallbackOriginAndUrl(
  channel: string | null | undefined,
  account: string | null | undefined,
  threadId: string | null | undefined,
  who: string | null | undefined,
): { originLabel: string | null; sourceUrl: string | null } {
  const ch = (channel ?? "").trim().toLowerCase();
  const acct = (account ?? "").trim();
  const tid = (threadId ?? "").trim();
  const w = (who ?? "").trim();
  if (ch === "gmail" || ch === "email") {
    const originLabel = acct ? `Gmail · ${acct}` : "Gmail";
    const sourceUrl = tid
      ? acct
        ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(acct)}#all/${encodeURIComponent(tid)}`
        : `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(tid)}`
      : "https://mail.google.com/mail/";
    return { originLabel, sourceUrl };
  }
  if (ch === "wa" || ch === "whatsapp") {
    const clean = tid.replace(/^wa:/i, "");
    const isGroup = clean.endsWith("@g.us");
    const originLabel = isGroup
      ? w
        ? `WhatsApp group · ${w}`
        : "WhatsApp group"
      : w
        ? `WhatsApp · ${w}`
        : "WhatsApp";
    const digits = !isGroup ? clean.split("@")[0].replace(/\D+/g, "") : "";
    const sourceUrl =
      digits.length >= 10 && digits.length <= 13 ? `https://wa.me/${digits}` : "whatsapp://";
    return { originLabel, sourceUrl };
  }
  if (ch === "imsg" || ch === "imessage") {
    const clean = tid.replace(/^imsg:/i, "");
    const originLabel = w ? `iMessage · ${w}` : "iMessage";
    const sourceUrl = clean && (clean.includes("@") || /\d{7,}/.test(clean)) ? `sms:${clean}` : "sms:";
    return { originLabel, sourceUrl };
  }
  if (ch === "slack") {
    const clean = tid.replace(/^slack:/i, "");
    const cidMatch = `${clean} ${w}`.match(/\b([CD][A-Z0-9]{8,})\b/i);
    const originLabel =
      clean && !/^[0-9a-f]{12,}$/i.test(clean) ? `Slack · ${clean}` : w ? `Slack · ${w}` : "Slack · Datstra";
    const sourceUrl = cidMatch
      ? `slack://channel?team=T063BJF2GLC&id=${cidMatch[1].toUpperCase()}`
      : "slack://open?team=T063BJF2GLC";
    return { originLabel, sourceUrl };
  }
  if (ch === "drafts") {
    const clean = (tid || w).replace(/^drafts:/i, "").replace(/^\d{4}-\d{2}-\d{2}-/, "").replace(/\.md$/i, "").replace(/-/g, " ").trim();
    return {
      originLabel: clean ? `Drafts · ${clean.slice(0, 34)}` : "Drafts note",
      sourceUrl: clean ? `drafts://search?query=${encodeURIComponent(clean.slice(0, 36))}` : "drafts://",
    };
  }
  return { originLabel: w || null, sourceUrl: null };
}

function estimateLifecycleDue(
  bucket: DeskBucket,
  urgency: "high" | "normal" | "low",
  timestamp: string | null,
  dueDate: string | null,
  hasDraft: boolean,
  nowMs: number,
): { estimatedDueDate: string | null; lifecycleLabel: string | null } {
  if (dueDate && /^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    return { estimatedDueDate: dueDate, lifecycleLabel: "Requested due date" };
  }
  if (bucket === "done") return { estimatedDueDate: null, lifecycleLabel: null };
  const baseMs = parseIsoMs(timestamp) ?? nowMs;
  let cycleDays = 3;
  let lifecycleLabel = "Est. · 3d client cycle";
  if (hasDraft || urgency === "high") {
    cycleDays = 1;
    lifecycleLabel = "Est. · 24h turnaround";
  } else if (bucket === "waiting") {
    cycleDays = 3;
    lifecycleLabel = "Est. · 3d follow-up";
  } else if (bucket === "parked") {
    cycleDays = 7;
    lifecycleLabel = "Est. · 7d check-in";
  } else if (bucket === "working" || bucket === "backlog") {
    cycleDays = 5;
    lifecycleLabel = "Est. · 5d task cycle";
  }
  const estIso = new Date(baseMs + cycleDays * 86_400_000).toISOString().slice(0, 10);
  return { estimatedDueDate: estIso, lifecycleLabel };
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
  const nowYear = now.getUTCFullYear();
  const todayYmd = now.toISOString().slice(0, 10);
  const includeDone = input.options?.includeDone ?? false;
  const cfg = input.config;
  const threadCtxMap = input.threadContext ?? {};
  const dismissedMap = input.dismissedKeys ?? {};

  const expandDismissLookupKeys = (raw: string): string[] => {
    const k = raw.trim().toLowerCase();
    if (!k) return [];
    const out = new Set<string>([k]);
    const m = /^(proactive|whatsapp|imessage|slack|gmail|drafts|cal|loop|state):(.+)$/.exec(k);
    if (m && m[2]) {
      const bare = m[2].trim();
      if (bare) {
        out.add(bare);
        if (/^[0-9a-f]{12,32}$/.test(bare)) {
          for (const pref of ["proactive", "whatsapp", "imessage", "slack", "gmail", "drafts", "cal"]) {
            out.add(`${pref}:${bare}`);
          }
        }
      }
    } else if (/^[0-9a-f]{12,32}$/.test(k)) {
      for (const pref of ["proactive", "whatsapp", "imessage", "slack", "gmail", "drafts", "cal"]) {
        out.add(`${pref}:${k}`);
      }
    }
    return Array.from(out);
  };

  const isDismissed = (
    keys: Array<string | null | undefined>,
    itemTimestampIso?: string | null,
  ): boolean => {
    if (includeDone) return false;
    const itemMs = parseIsoMs(itemTimestampIso);
    for (const raw of keys) {
      if (!raw) continue;
      for (const k of expandDismissLookupKeys(raw)) {
        const entry = dismissedMap[k];
        if (!entry) continue;
        const dismissedAtMs = parseIsoMs(entry.at);
        // If newer activity arrived AFTER the dismissal, let the thread resurface.
        if (itemMs && dismissedAtMs && itemMs > dismissedAtMs + 60_000) {
          continue;
        }
        return true;
      }
    }
    return false;
  };

  const isExpiredEphemeralPing = (text: string, receivedIso: string | null | undefined): boolean => {
    const clean = text.replace(/\s+/g, " ").trim();
    if (!clean) return false;
    if (
      !/\b(?:join(?:\s+(?:the\s+)?(?:zoom|meet|meeting|call|us))?\s+now|hop\s+on\s+now|jump\s+on\s+now|are\s+you\s+joining\s+now)\b/i.test(
        clean,
      )
    ) {
      return false;
    }
    const tsMs = parseIsoMs(receivedIso);
    if (!tsMs) return false;
    return nowMs - tsMs > 48 * 3_600_000;
  };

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
  const orchestratorCandidates = input.agents.filter(
    (a) =>
      !a.archivedAt &&
      a.labels[cfg.orchestratorLabelKey]?.toLowerCase() === cfg.orchestratorLabelValue.toLowerCase(),
  );
  const orchestrator =
    orchestratorCandidates.find(
      (a) => a.status === "idle" || a.status === "running" || a.status === "initializing",
    ) ??
    orchestratorCandidates.find((a) => a.status !== "closed") ??
    orchestratorCandidates[0] ??
    null;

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
      ) ||
      isDismissed([raw.id, raw.threadId, raw.draft?.id], raw.receivedAt) ||
      (!raw.draft && isExpiredEphemeralPing(`${raw.subject} ${raw.ask ?? ""} ${raw.snippet}`, raw.receivedAt))
    ) {
      continue;
    }

    const fbOrigin = buildFallbackOriginAndUrl(raw.channel, raw.account, raw.threadId, raw.fromName);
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
      originLabel: raw.originLabel ?? fbOrigin.originLabel,
      sourceUrl: raw.sourceUrl ?? fbOrigin.sourceUrl,
      subject: raw.subject,
      ask: raw.ask ?? null,
      suggestedAction: raw.action ?? null,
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
      previewLinks: raw.previewLinks ?? classifyPreviewUrls(raw.previewUrls),
      diffSummary: raw.diffSummary ?? null,
      confidence: raw.confidence ?? null,
      quickOptions: raw.quickOptions ?? [],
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
    const tDiff = (parseIsoMs(b.receivedAt) ?? 0) - (parseIsoMs(a.receivedAt) ?? 0);
    if (tDiff !== 0) return tDiff;
    return a.id.localeCompare(b.id);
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
    // Per-client WIP cap was removed; never surface stale wip-* proposed-task clutter
    if (/^wip-/i.test(dec.id) && !includeDone) continue;
    const linkedAgent = dec.agentId ? agentById.get(dec.agentId) ?? null : null;
    const decExactKey = exactSourceKey(dec.draftChannel, dec.sourceAccount, dec.sourceThreadId);
    // Staged items stand on their own: link an inbox message only on an exact channel+account+thread match,
    // and never borrow its draft, so a decision can't pick up another message's send action.
    const isStaged = dec.id.startsWith("stage:");
    const linkedInbox =
      (decExactKey ? inboxByExactSource.get(decExactKey) : null) ??
      (isStaged
        ? null
        : (dec.sourceThreadId ? inboxByThread.get(dec.sourceThreadId.toLowerCase()) : null) ??
          unambiguousInboxForAgent(dec.agentId)) ??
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
    if (
      client.hidden ||
      isPrivateText(
        `${dec.title} ${dec.refresher} ${dec.question} ${dec.who ?? ""} ${dec.draftRecipient ?? ""} ${dec.draft ?? ""} ${dec.previewUrls.join(" ")}`,
      )
    )
      continue;
    const decTimestamp =
      dec.createdAt ?? linkedInbox?.receivedAt ?? (dec.dueDate ? `${dec.dueDate}T12:00:00.000Z` : null);
    // A staged item's own status decides visibility (the store keeps what the user cleared); shared thread or
    // draft dismissals must not hide a sibling the thread staged later.
    if (
      !isStaged &&
      isDismissed(
        [`dec:${dec.id}`, dec.id, dec.sourceThreadId, dec.draftId, linkedInbox?.id, linkedInbox?.draft?.id],
        decTimestamp,
      )
    ) {
      if (dec.agentId) matchedAgentIds.add(dec.agentId);
      if (linkedInbox) matchedInboxIds.add(linkedInbox.id);
      continue;
    }
    if (dec.agentId) matchedAgentIds.add(dec.agentId);
    if (linkedInbox) matchedInboxIds.add(linkedInbox.id);

    // Keep draft text, HTML, draftId, and source identifiers atomic from the same authoritative record
    const useDecisionDraft = Boolean(dec.draft) || isStaged;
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
    const decFb = buildFallbackOriginAndUrl(
      effectiveDraftChannel,
      effectiveSourceAccount,
      effectiveSourceThreadId,
      dec.who ?? linkedInbox?.fromName,
    );
    const decLife = estimateLifecycleDue(
      "needs-you",
      dec.urgency,
      decTimestamp,
      dec.dueDate,
      Boolean(effectiveDraft),
      nowMs,
    );
    // Second privacy pass over what will actually be shown, including fields filled from linked records.
    const shownWho = dec.who ?? linkedInbox?.fromName ?? null;
    const shownRecipient = dec.draftRecipient ?? linkedInbox?.draft?.to ?? linkedInbox?.fromName ?? null;
    if (
      isPrivateText(
        [shownWho, shownRecipient, effectiveDraft, effectiveSourceAccount, linkedAgent?.title, dec.ask ?? linkedInbox?.ask]
          .filter(Boolean)
          .join(" "),
      )
    )
      continue;
    items.push({
      id: `dec:${dec.id}`,
      title: dec.title,
      who: shownWho,
      ask: dec.ask ?? linkedInbox?.ask ?? null,
      suggestedAction: dec.action ?? linkedInbox?.suggestedAction ?? dec.question,
      approveLabel: dec.approveLabel ?? null,
      dismissLabel: dec.dismissLabel ?? null,
      stateLabel: null,
      originLabel: linkedInbox?.originLabel ?? decFb.originLabel,
      sourceUrl: linkedInbox?.sourceUrl ?? decFb.sourceUrl,
      estimatedDueDate: decLife.estimatedDueDate,
      lifecycleLabel: decLife.lifecycleLabel,
      linkedAgentTitle: linkedAgent?.title ?? null,
      dedupeKeys: [
        `dec:${dec.id}`,
        ...(effectiveSourceThreadId ? [effectiveSourceThreadId] : []),
        ...(effectiveDraftId ? [effectiveDraftId] : []),
      ],
      stale: computeIsStale("needs-you", decTimestamp, dec.dueDate, Boolean(effectiveDraft), nowMs),
      refresher: dec.refresher,
      question: dec.question,
      draft: effectiveDraft,
      draftId: effectiveDraftId,
      draftHtml: effectiveDraftHtml,
      draftChannel: effectiveDraftChannel,
      draftRecipient: shownRecipient,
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

    const isChildHelperFinished =
      Boolean(agent.labels["paseo.parent-agent-id"] || agent.labels.parentAgentId) &&
      agent.status !== "error" &&
      agent.attentionReason !== "permission" &&
      agent.attentionReason !== "error";

    const trackedMs = parseIsoMs(tracked?.sinceIso ?? null);
    const trackedAgeDays = trackedMs ? Math.floor((nowMs - trackedMs) / 86_400_000) : 99;
    const isFreshClientWait = tracked?.state === "client" && trackedAgeDays <= 7;

    let bucket: DeskBucket;
    if (agent.status === "running" || agent.status === "initializing") {
      bucket = "working";
    } else if (agent.status === "error" || (agent.requiresAttention && !isChildHelperFinished)) {
      bucket = "needs-you";
    } else if (linkedInbox?.draft) {
      bucket = "needs-you";
    } else if (loop?.state === "needs-me") {
      bucket = isDueTodayOrOverdue(loop.due, todayYmd) ? "needs-you" : "backlog";
    } else if (loop?.state === "waiting-other" || isFreshClientWait) {
      bucket = "waiting";
    } else if (loop?.state === "parked-until") {
      bucket = "parked";
    } else if (loop?.state === "done" || tracked?.state === "done") {
      bucket = "done";
    } else if (tracked?.state === "waiting") {
      bucket = "needs-you";
    } else if (agent.status === "idle" || agent.status === "closed" || isChildHelperFinished) {
      bucket = "backlog";
    } else {
      bucket = "backlog";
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
    if (
      isDismissed(
        [
          `paseo:${agent.id}`,
          agent.id,
          loop?.id,
          loop ? `loop:${loop.id}` : null,
          tracked?.key,
          tracked ? `state:${tracked.key}` : null,
          linkedInbox?.threadId ?? threadIds[0],
          linkedInbox?.draft?.id,
        ],
        ts,
      )
    ) {
      continue;
    }
    const parsedLoop = loop ? parseLoopSummary(loop.summary) : null;
    const agentThreadCtx = tracked ? threadCtxMap[tracked.key] ?? null : null;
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
        question = parsedLoop?.action ?? "Resolve this open loop, update it, or park it?";
      } else if (tracked?.state === "waiting") {
        question = "Reply, draft a response, or archive this thread?";
      } else {
        // Plain finished Paseo chat or coding thread: do not synthesize a fake approval prompt
        question = null;
      }
    }

    const agentWho = parsedLoop?.who ?? linkedInbox?.fromName ?? agentThreadCtx?.who ?? null;
    const agentAsk = parsedLoop?.ask ?? linkedInbox?.ask ?? agentThreadCtx?.ask ?? null;
    const agentSuggestedAction =
      parsedLoop?.action ?? linkedInbox?.suggestedAction ?? question ?? null;
    const agentStateLabel = tracked
      ? `${tracked.state === "client" ? `Waiting on ${agentWho ?? "reply"}` : tracked.state === "working" ? "Agent working" : "Needs your reply"}${formatShortDate(tracked.sinceIso, nowYear) ? ` since ${formatShortDate(tracked.sinceIso, nowYear)}` : ""}`
      : null;

    const agFb = buildFallbackOriginAndUrl(
      linkedInbox?.channel ?? tracked?.channel ?? agent.labels.source,
      linkedInbox?.account ?? tracked?.account ?? null,
      linkedInbox?.threadId ?? threadIds[0] ?? null,
      agentWho,
    );
    const agUrgency: "high" | "normal" | "low" =
      agent.status === "error" ||
      agent.attentionReason === "permission" ||
      overdueDays > 0 ||
      Boolean(effectiveDraft)
        ? "high"
        : "normal";
    const agLife = estimateLifecycleDue(bucket, agUrgency, ts, dueDate, Boolean(effectiveDraft), nowMs);

    items.push({
      id: `paseo:${agent.id}`,
      title,
      who: agentWho,
      ask: agentAsk,
      suggestedAction: agentSuggestedAction,
      stateLabel: agentStateLabel,
      originLabel: linkedInbox?.originLabel ?? agentThreadCtx?.originLabel ?? agFb.originLabel,
      sourceUrl: linkedInbox?.sourceUrl ?? agentThreadCtx?.sourceUrl ?? agFb.sourceUrl,
      estimatedDueDate: agLife.estimatedDueDate,
      lifecycleLabel: agLife.lifecycleLabel,
      linkedAgentTitle: agent.title ?? null,
      dedupeKeys: [
        `paseo:${agent.id}`,
        ...(loop ? [loop.id, `loop:${loop.id}`] : []),
        ...(tracked ? [tracked.key, `state:${tracked.key}`] : []),
        ...(linkedInbox?.threadId ? [linkedInbox.threadId] : threadIds.slice(0, 1)),
      ],
      stale: computeIsStale(bucket, ts, dueDate, Boolean(effectiveDraft), nowMs),
      refresher: agentAsk ?? refresher,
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
    if (isDismissed([`draft:${msg.id}`, msg.id, msg.threadId, msg.draft.id], msg.draft.updatedAt ?? msg.receivedAt)) {
      continue;
    }
    const draftLife = estimateLifecycleDue(
      "needs-you",
      "high",
      msg.draft.updatedAt ?? msg.receivedAt,
      null,
      true,
      nowMs,
    );
    items.push({
      id: `draft:${msg.id}`,
      title: msg.subject,
      who: msg.fromName,
      ask: msg.ask ?? msg.snippet,
      suggestedAction: msg.suggestedAction ?? "Approve and send this staged draft, edit it, or dismiss",
      stateLabel: null,
      originLabel: msg.originLabel ?? null,
      sourceUrl: msg.sourceUrl ?? null,
      estimatedDueDate: draftLife.estimatedDueDate,
      lifecycleLabel: draftLife.lifecycleLabel,
      linkedAgentTitle: null,
      dedupeKeys: [
        `draft:${msg.id}`,
        msg.id,
        ...(msg.threadId ? [msg.threadId] : []),
        msg.draft.id,
      ],
      stale: false,
      refresher: `${msg.fromName}: ${msg.ask ?? msg.snippet}`,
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

  // 3. Remaining unmatched open-loops.md entries (deduped & enriched with matching proactive-radar entries)
  const seenNorms: string[] = items.map((i) => normalizeMatchText(i.ask ?? i.refresher)).filter(Boolean);
  const closedLoopNorms: string[] = [];
  for (const loop of input.openLoops) {
    if (loop.state === "done") {
      const n = normalizeMatchText(loop.summary);
      if (n) closedLoopNorms.push(n);
    }
  }
  const matchedProactiveKeys = new Set<string>();
  const proactiveWithNorms = input.proactiveItems
    .filter((pq) => pq.kind !== "calendar")
    .map((pq) => ({
      pq,
      norm: normalizeMatchText(pq.ask || pq.summary),
    }));

  for (const loop of input.openLoops) {
    if (matchedLoopIds.has(loop.id)) continue;
    if (loop.state === "done" && !includeDone) continue;

    const loopNorm = normalizeMatchText(loop.summary);
    const matchedProactive = proactiveWithNorms.filter(
      (entry) =>
        !matchedProactiveKeys.has(entry.pq.key) &&
        isTextDuplicate(loopNorm, entry.norm),
    );
    for (const m of matchedProactive) {
      matchedProactiveKeys.add(m.pq.key);
    }
    const leadPq = matchedProactive[0]?.pq ?? null;

    const loopOv = lookupOverride(
      `loop:${loop.id}`,
      loop.paseoId,
      leadPq ? `proactive:${leadPq.key}` : null,
    );
    const client = resolveClientIdentity({
      rawClient: loopOv?.slug ?? (loop.owner && !/^\d+$/.test(loop.owner) ? loop.owner : leadPq?.owner) ?? loop.owner,
      title: loop.summary,
      routes: input.routes,
      aliases: cfg.clientAliases,
      hiddenClients: cfg.hiddenClients,
    });
    if (loopOv?.name && client.name.toLowerCase() === client.slug.replace(/-/g, " ")) {
      client.name = loopOv.name;
    }
    if (client.hidden || isPrivateText(loop.summary)) continue;

    const parsedLoop = parseLoopSummary(loop.summary);
    const who = parsedLoop?.who ?? leadPq?.who ?? null;
    const ask = parsedLoop?.ask ?? leadPq?.ask ?? loop.summary;
    const suggestedAction =
      parsedLoop?.action ?? leadPq?.action ?? (loop.state === "needs-me" ? "Review, reply, or mark done" : null);
    const loopTs =
      leadPq?.receivedAt ??
      leadPq?.createdAt ??
      (loop.due ? `${loop.due}T12:00:00.000Z` : null);
    const mergedDedupeKeys = Array.from(
      new Set([
        `loop:${loop.id}`,
        loop.id,
        ...matchedProactive.flatMap((m) => [
          `proactive:${m.pq.key}`,
          m.pq.key,
          ...(m.pq.chatRef ? [m.pq.chatRef] : []),
        ]),
      ]),
    );
    if (isDismissed(mergedDedupeKeys, loopTs)) continue;

    let bucket: DeskBucket;
    if (loop.state === "needs-me") {
      // Undated open loops that came from proactive radar or are due today/overdue surface in Needs you
      bucket =
        isDueTodayOrOverdue(loop.due, todayYmd) || matchedProactive.length > 0
          ? "needs-you"
          : "backlog";
    } else if (loop.state === "waiting-other") {
      bucket = "waiting";
    } else if (loop.state === "parked-until") {
      bucket = "parked";
    } else {
      bucket = "done";
    }

    const overdueDays = Math.max(0, diffDaysFromToday(loop.due, todayYmd));
    const loopChannelOrigin = normalizeOriginChannel(loop.source);
    if (loopNorm) seenNorms.push(loopNorm);

    const loopFb = buildFallbackOriginAndUrl(
      loopChannelOrigin ?? leadPq?.source,
      null,
      leadPq?.chatRef ?? null,
      who,
    );
    const loopUrgency: "high" | "normal" | "low" =
      overdueDays > 0 || leadPq?.urgency === "high" ? "high" : "normal";
    const loopLife = estimateLifecycleDue(bucket, loopUrgency, loopTs, loop.due, false, nowMs);
    const headlineSource = ask.replace(/^(?:Asks|Says):\s*/i, "");
    items.push({
      id: `loop:${loop.id}`,
      title: leadPq?.title || deriveHeadline(headlineSource),
      who,
      ask,
      suggestedAction,
      stateLabel:
        loop.state === "waiting-other"
          ? `Waiting on ${who ?? "reply"}${loop.due ? ` (due ${formatShortDate(loop.due, nowYear)})` : ""}`
          : loop.state === "parked-until"
            ? `Parked${loop.due ? ` until ${loop.due}` : ""}`
            : null,
      originLabel: leadPq?.originLabel ?? loopFb.originLabel,
      sourceUrl: leadPq?.sourceUrl ?? loopFb.sourceUrl,
      estimatedDueDate: loopLife.estimatedDueDate,
      lifecycleLabel: loopLife.lifecycleLabel,
      linkedAgentTitle: null,
      dedupeKeys: mergedDedupeKeys,
      stale: computeIsStale(bucket, loopTs, loop.due, false, nowMs),
      refresher: who ? `${who}: ${ask}` : ask,
      question:
        bucket === "needs-you" || loop.state === "needs-me"
          ? suggestedAction ?? "Approve next step, send edits, or dismiss?"
          : null,
      draft: null,
      draftId: null,
      draftHtml: null,
      draftChannel: loopChannelOrigin ?? leadPq?.source ?? null,
      draftRecipient: who,
      sourceBodyText: leadPq?.original ?? null,
      sourceBodyHtml: null,
      sourceAccount: null,
      sourceThreadId: leadPq?.chatRef ?? null,
      previewUrls: extractPreviewUrls(`${loop.summary} ${leadPq?.original ?? ""}`),
      hygieneIssues: [],
      tags: collectTags([loop.id, loop.state, loop.source, leadPq?.kind]),
      bucket,
      clientSlug: client.slug,
      clientName: client.name,
      clientMonogram: client.monogram,
      origins: collectOrigins([
        loopChannelOrigin,
        "open-loop",
        matchedProactive.length > 0 ? "proactive" : null,
        loop.paseoId ? "paseo" : null,
      ]),
      urgency: overdueDays > 0 || leadPq?.urgency === "high" ? "high" : "normal",
      timestamp: loopTs,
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

  // 4. Proactive radar queue items not already duplicated in active or closed open loops
  for (const { pq, norm: pqNorm } of proactiveWithNorms) {
    if (matchedProactiveKeys.has(pq.key)) continue;
    if (pqNorm && closedLoopNorms.some((cn) => isTextDuplicate(cn, pqNorm))) continue;
    if (pqNorm && seenNorms.some((sn) => isTextDuplicate(sn, pqNorm))) continue;

    const pqTs = pq.receivedAt ?? pq.createdAt ?? (pq.dueIso ? `${pq.dueIso}T12:00:00.000Z` : null);
    const pqDedupeKeys = Array.from(
      new Set([`proactive:${pq.key}`, pq.key, ...(pq.chatRef ? [pq.chatRef] : [])]),
    );
    if (isDismissed(pqDedupeKeys, pqTs)) continue;

    const pqOv = lookupOverride(`proactive:${pq.key}`, pq.chatRef);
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
    if (pqNorm) seenNorms.push(pqNorm);

    const parsedPq = parseLoopSummary(pq.summary);
    const who = pq.who ?? parsedPq?.who ?? null;
    const ask = pq.ask ?? parsedPq?.ask ?? pq.summary;
    const suggestedAction =
      pq.action ?? parsedPq?.action ?? "Handle now, send edits to orchestrator, or dismiss";
    const pqFb = buildFallbackOriginAndUrl(pq.source, null, pq.chatRef ?? null, who);
    const pqLife = estimateLifecycleDue("needs-you", pq.urgency, pqTs, pq.dueIso, false, nowMs);
    const headlineSource = ask.replace(/^(?:Asks|Says):\s*/i, "");
    const overdueDays = Math.max(0, diffDaysFromToday(pq.dueIso, todayYmd));
    items.push({
      id: `proactive:${pq.key}`,
      title: pq.title || deriveHeadline(headlineSource),
      who,
      ask,
      suggestedAction,
      stateLabel: null,
      originLabel: pq.originLabel ?? pqFb.originLabel,
      sourceUrl: pq.sourceUrl ?? pqFb.sourceUrl,
      estimatedDueDate: pqLife.estimatedDueDate,
      lifecycleLabel: pqLife.lifecycleLabel,
      linkedAgentTitle: null,
      dedupeKeys: pqDedupeKeys,
      stale: computeIsStale("needs-you", pqTs, pq.dueIso, false, nowMs),
      refresher: who ? `${who}: ${ask}` : ask,
      question: suggestedAction,
      draft: null,
      draftId: null,
      draftHtml: null,
      draftChannel: pq.source,
      draftRecipient: who,
      sourceBodyText: pq.original ?? pq.summary,
      sourceBodyHtml: null,
      sourceAccount: null,
      sourceThreadId: pq.chatRef ?? null,
      previewUrls: extractPreviewUrls(`${pq.summary} ${pq.original ?? ""}`),
      hygieneIssues: [],
      tags: collectTags([pq.source, pq.kind, pq.urgency === "high" ? "urgent" : null]),
      bucket: "needs-you",
      clientSlug: client.slug,
      clientName: client.name,
      clientMonogram: client.monogram,
      origins: collectOrigins([normalizeOriginChannel(pq.source), "proactive"]),
      urgency: pq.urgency,
      timestamp: pqTs,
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

  // 5. Remaining unlinked tracked state.json threads (enriched with threadContext; suppress automated noise)
  for (const st of input.trackedStates) {
    if (matchedTrackedKeys.has(st.key)) continue;
    if (st.state === "done" && !includeDone) continue;
    if (isPrivateText(st.key)) continue;
    if (inboxByThread.has(st.threadId.toLowerCase())) continue;

    const ctx = threadCtxMap[st.key] ?? null;
    if (ctx && isPrivateText(`${ctx.who ?? ""} ${ctx.subject ?? ""} ${ctx.ask ?? ""}`)) continue;

    // Never surface opaque bare-ID state rows (no subject, sender, ask, or linked agent title)
    // when threadContext is loaded (unless includeDone is explicitly enabled).
    const hasThreadContextLoaded = Object.keys(threadCtxMap).length > 0;
    const hasHumanContext = Boolean(ctx?.who || ctx?.subject || ctx?.ask || ctx?.agentTitle);
    if (hasThreadContextLoaded && !hasHumanContext && !includeDone) {
      continue;
    }

    const effectiveTs = ctx?.receivedAt ?? st.sinceIso;
    const stateDedupeKeys = [`state:${st.key}`, st.key, st.threadId];
    if (isDismissed(stateDedupeKeys, effectiveTs)) continue;

    const sinceMs = parseIsoMs(effectiveTs ?? st.sinceIso);
    const ageDays = sinceMs ? Math.floor((nowMs - sinceMs) / 86_400_000) : 0;

    // Suppress stale or FYI automated notifications (e.g. App Store Connect / noreply waiting rows)
    // so they never surface as a fresh decision when no action is needed.
    if (ctx?.automated && (st.state === "waiting" || st.state === "client")) {
      if (ageDays >= 3 || !ctx.ask || /fyi|notification|automated/i.test(ctx.ask)) {
        continue;
      }
    }

    let bucket: DeskBucket;
    if (st.state === "waiting") {
      if (ctx?.automated || (st.channel === "wa" && ctx?.lastFromMe)) {
        bucket = ageDays <= 7 ? "waiting" : "backlog";
      } else {
        bucket = "needs-you";
      }
    } else if (st.state === "working") {
      // Unlinked state.json "working" rows have NO live running Paseo agent; never fake Working.
      bucket = "backlog";
    } else if (st.state === "client") {
      // Only genuinely recent client-waiting rows belong in Waiting; older ghosts move to backlog.
      bucket = ageDays <= 7 ? "waiting" : "backlog";
    } else {
      bucket = "done";
    }
    if (bucket === "done" && !includeDone) continue;

    const isOverdue = bucket === "waiting" && ageDays >= 7 && ageDays <= 14;
    const isStale = computeIsStale(bucket, effectiveTs, null, false, nowMs);
    const channelName = st.channel === "gmail" ? "Gmail" : "WhatsApp";
    const shortThread = st.threadId.length > 14 ? `${st.threadId.slice(0, 12)}...` : st.threadId;
    const dateStr = formatShortDate(effectiveTs ?? st.sinceIso, nowYear);
    const whoLabel = ctx?.who ?? null;

    const stOv = lookupOverride(`state:${st.key}`, st.threadId, ctx?.agentId);
    const stClient = resolveClientIdentity({
      rawClient: stOv?.slug ?? ctx?.client ?? null,
      title: `${ctx?.agentTitle ?? ""} ${ctx?.subject ?? ""} ${whoLabel ?? ""}`.trim() || null,
      routes: input.routes,
      aliases: cfg.clientAliases,
      hiddenClients: cfg.hiddenClients,
    });
    if (stOv?.name && stClient.name.toLowerCase() === stClient.slug.replace(/-/g, " ")) {
      stClient.name = stOv.name;
    }
    if (stClient.hidden) continue;

    const hasResolvedClient = stClient.slug !== "general";
    const clientSlug = hasResolvedClient ? stClient.slug : "general";
    const clientName = hasResolvedClient ? stClient.name : "Tracked Inbox";
    const clientMonogram = hasResolvedClient
      ? stClient.monogram
      : st.channel === "gmail"
        ? "GM"
        : "WA";

    const stateLabel =
      st.state === "client"
        ? `Waiting on ${whoLabel ?? "reply"}${dateStr ? ` since ${dateStr}` : ""}`
        : st.state === "working"
          ? `${ctx?.agentTitle ? "Working" : "In progress"}${dateStr ? ` since ${dateStr}` : ""}`
          : st.state === "waiting"
            ? ctx?.lastFromMe
              ? `Waiting on ${whoLabel ?? "reply"}${dateStr ? ` since ${dateStr}` : ""}`
              : `Needs reply${whoLabel ? ` to ${whoLabel}` : ""}${dateStr ? ` since ${dateStr}` : ""}`
            : `Tracked (${st.state})`;

    const title =
      st.channel === "gmail"
        ? ctx?.subject ||
          ctx?.agentTitle ||
          (whoLabel ? `Email from ${whoLabel}` : `${channelName} thread ${shortThread}`)
        : ctx?.ask
          ? deriveHeadline(ctx.ask.replace(/^(?:Asks|Says):\s*/i, ""))
          : ctx?.agentTitle ||
            (whoLabel ? `WhatsApp with ${whoLabel}` : `${channelName} thread ${shortThread}`);

    const suggestedAction =
      st.state === "client"
        ? `Follow up with ${whoLabel ?? "them"} or mark done`
        : st.state === "working"
          ? `Check ${ctx?.agentTitle ? `"${ctx.agentTitle}"` : "linked agent"} or mark done`
          : st.channel === "gmail"
            ? `Reply to ${whoLabel ?? "sender"} or archive email`
            : `Reply to ${whoLabel ?? "contact"} or dismiss`;

    const refresherParts = [
      stateLabel,
      ctx?.ask ?? null,
      ctx?.agentTitle ? `Agent: ${ctx.agentTitle}` : null,
    ].filter(Boolean);

    const stFb = buildFallbackOriginAndUrl(st.channel, st.account, st.threadId, whoLabel);
    const stLife = estimateLifecycleDue(
      bucket,
      isOverdue ? "high" : "low",
      effectiveTs,
      null,
      false,
      nowMs,
    );

    items.push({
      id: `state:${st.key}`,
      title,
      who: whoLabel,
      ask: ctx?.ask ?? null,
      suggestedAction,
      stateLabel,
      originLabel: ctx?.originLabel ?? stFb.originLabel,
      sourceUrl: ctx?.sourceUrl ?? stFb.sourceUrl,
      estimatedDueDate: stLife.estimatedDueDate,
      lifecycleLabel: stLife.lifecycleLabel,
      linkedAgentTitle: ctx?.agentTitle ?? null,
      dedupeKeys: stateDedupeKeys,
      stale: isStale,
      refresher:
        refresherParts.length > 0
          ? refresherParts.join(" · ")
          : `Tracked ${channelName} thread (${st.state}) without an active Paseo worker.`,
      question: bucket === "needs-you" ? suggestedAction : null,
      draft: null,
      draftId: null,
      draftHtml: null,
      draftChannel: channelName,
      draftRecipient: whoLabel,
      sourceBodyText: ctx?.bodyText ?? ctx?.ask ?? null,
      sourceBodyHtml: null,
      sourceAccount: st.account,
      sourceThreadId: st.threadId,
      previewUrls: [],
      hygieneIssues: [],
      tags: collectTags([
        st.channel,
        `state:${st.state}`,
        ctx?.agentArchived ? "agent archived" : null,
        isStale ? "old" : null,
      ]),
      bucket,
      clientSlug,
      clientName,
      clientMonogram,
      origins: collectOrigins([
        st.channel === "gmail" ? "gmail" : "whatsapp",
        ctx?.agentId ? "paseo" : null,
      ]),
      urgency: isOverdue ? "high" : "low",
      timestamp: effectiveTs,
      dueDate: null,
      overdue: isOverdue,
      overdueDays: isOverdue ? ageDays : 0,
      agentId: ctx?.agentId ?? null,
      agentShortId: ctx?.agentId ? ctx.agentId.slice(0, 7) : null,
      agentStatus: ctx?.agentArchived ? "closed" : null,
      agentArchived: Boolean(ctx?.agentArchived),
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
      canOpenThread: Boolean(ctx?.agentId),
    });
  }

  // 5b. Unified Evidence, Memory, Cross-Channel, Silent-Risk, Lifecycle & Snooze enrichment
  const snoozedMap = input.snoozedKeys ?? {};
  const lastDecisionsMap = input.lastDecisions ?? {};
  const lifecycleByClient = input.lifecycleStats?.byClientDays ?? {};
  const topicWords = (txt: string): Set<string> => {
    const stop = new Set([
      "with", "from", "that", "this", "they", "them", "their", "about", "please",
      "send", "reply", "read", "then", "mark", "done", "needs", "waiting", "team",
      "client", "request", "email", "whatsapp", "message", "ashraf", "wavedepth",
    ]);
    const out = new Set<string>();
    for (const w of txt.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []) {
      if (!stop.has(w) && !/^\d+$/.test(w)) out.add(w);
    }
    return out;
  };
  const formatShortAge = (iso: string | null): string => {
    const ms = parseIsoMs(iso);
    if (!ms) return "";
    const hrs = Math.max(1, Math.round((nowMs - ms) / 3_600_000));
    return hrs < 24 ? `${hrs}h ago` : `${Math.round(hrs / 24)}d ago`;
  };
  const formatSnoozeDate = (iso: string): string => {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return iso.slice(0, 10);
    return new Date(ms).toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  };
  const lookupSnooze = (item: DeskItem): SnoozedEntry | null => {
    const keys = [
      item.id,
      item.sourceThreadId,
      item.loopId,
      item.loopId ? `loop:${item.loopId}` : null,
      item.trackedKey,
      item.trackedKey ? `state:${item.trackedKey}` : null,
      ...(item.dedupeKeys ?? []),
    ];
    for (const k of keys) {
      if (!k) continue;
      const hit = snoozedMap[k.toLowerCase()];
      if (hit && hit.untilIso && Date.parse(hit.untilIso) > nowMs) return hit;
    }
    return null;
  };
  const inboxByClient = new Map<string, InboxMessage[]>();
  for (const m of inboxMessages) {
    const arr = inboxByClient.get(m.clientSlug) ?? [];
    arr.push(m);
    inboxByClient.set(m.clientSlug, arr);
  }
  // Also harvest closed open loops as fallback lastDecisions if feed didn't supply them
  const doneLoopsByClient = new Map<string, ClientLastDecisionRecord[]>();
  for (const l of input.openLoops) {
    if (l.state !== "done") continue;
    const cl = resolveClientIdentity({
      rawClient: l.owner,
      title: l.summary,
      routes: input.routes,
      aliases: cfg.clientAliases,
      hiddenClients: cfg.hiddenClients,
    });
    if (cl.hidden || cl.slug === "general" || cl.slug === "personal") continue;
    const parsed = parseLoopSummary(l.summary);
    const summaryText = (parsed?.ask ?? l.summary).trim().slice(0, 115);
    if (!summaryText) continue;
    const arr = doneLoopsByClient.get(cl.slug) ?? [];
    arr.push({ id: l.id, date: l.due, summary: summaryText });
    doneLoopsByClient.set(cl.slug, arr);
  }

  for (const item of items) {
    if (item.who) item.who = prettyPhone(item.who);
    const fixedDue = fixDueYear(item.dueDate, item.timestamp);
    if (fixedDue !== item.dueDate) {
      item.dueDate = fixedDue;
      const lateDays = Math.max(0, diffDaysFromToday(fixedDue, todayYmd));
      item.overdue = lateDays > 0;
      item.overdueDays = lateDays;
    }
    const itemWords = topicWords(`${item.title} ${item.ask ?? ""} ${item.refresher}`);
    const matchedInbox =
      (item.sourceThreadId ? inboxByThread.get(item.sourceThreadId.toLowerCase()) : null) ??
      (item.agentId ? unambiguousInboxForAgent(item.agentId) : null) ??
      (inboxByClient.get(item.clientSlug) ?? []).find((m) => {
        const mw = topicWords(`${m.subject} ${m.ask ?? ""}`);
        let overlap = 0;
        for (const w of mw) if (itemWords.has(w)) overlap++;
        return overlap >= 2;
      }) ??
      null;

    // 1. Attachments + structured previewLinks + inherited source deep link
    if ((!item.sourceUrl || item.sourceUrl === "slack://open") && matchedInbox?.sourceUrl) {
      item.sourceUrl = matchedInbox.sourceUrl;
    }
    if (!item.originLabel && matchedInbox?.originLabel) {
      item.originLabel = matchedInbox.originLabel;
    }
    if (!item.sourceUrl) {
      const chFallback =
        item.draftChannel ??
        item.trackedChannel ??
        item.loopSource ??
        (item.origins.includes("gmail")
          ? "gmail"
          : item.origins.includes("slack")
            ? "slack"
            : item.origins.includes("whatsapp")
              ? "whatsapp"
              : item.origins.includes("imessage")
                ? "imessage"
                : null);
      if (chFallback) {
        const fb = buildFallbackOriginAndUrl(
          chFallback,
          item.sourceAccount,
          item.sourceThreadId,
          item.who,
        );
        if (fb.sourceUrl) item.sourceUrl = fb.sourceUrl;
        if (!item.originLabel && fb.originLabel) item.originLabel = fb.originLabel;
      }
    }
    const attachments: InboxAttachment[] = [];
    const seenAtt = new Set<string>();
    for (const a of matchedInbox?.attachments ?? []) {
      const k = a.name.toLowerCase();
      if (!seenAtt.has(k)) {
        seenAtt.add(k);
        attachments.push(a);
      }
    }
    const allUrls = Array.from(
      new Set([
        ...(item.previewUrls ?? []),
        ...(matchedInbox?.previewUrls ?? []),
        ...extractPreviewUrls(`${item.sourceBodyText ?? ""} ${item.draft ?? ""}`),
      ]),
    ).slice(0, 6);
    item.previewUrls = allUrls;
    const previewLinks: PreviewLink[] = classifyPreviewUrls(allUrls, 4);
    item.previewLinks = previewLinks;
    item.attachments = attachments;

    // 2. Diff summary, confidence, and pre-computed 1-tap quick options
    if (!item.diffSummary && matchedInbox?.diffSummary) {
      item.diffSummary = matchedInbox.diffSummary;
    }
    if (item.confidence == null && matchedInbox?.confidence != null) {
      item.confidence = matchedInbox.confidence;
    }
    if ((!item.quickOptions || item.quickOptions.length === 0) && matchedInbox?.quickOptions?.length) {
      item.quickOptions = matchedInbox.quickOptions;
    }

    // 3. Last decision made on this client / topic
    const clientHistory =
      lastDecisionsMap[item.clientSlug] ?? doneLoopsByClient.get(item.clientSlug) ?? [];
    if (clientHistory.length > 0 && !item.lastDecision) {
      let best = clientHistory[clientHistory.length - 1];
      let bestScore = -1;
      for (const h of clientHistory) {
        if (h.id && h.id === item.loopId) continue;
        const hw = topicWords(h.summary);
        let overlap = 0;
        for (const w of hw) if (itemWords.has(w)) overlap++;
        if (overlap > bestScore) {
          bestScore = overlap;
          best = h;
        }
      }
      if (best && best.id !== item.loopId) {
        // Future dates here are due dates, not when the decision happened; leave them out.
        const bestMs = parseIsoMs(best.date ?? null);
        const when = bestMs && bestMs <= nowMs ? ` (${formatShortDate(best.date, nowYear)})` : "";
        item.lastDecision = `Last decision${when}: ${best.summary}`;
      }
    }

    // 4. Linked Agent Deliverable box (when agent is idle/closed)
    if (item.agentId && item.agentStatus !== "running" && item.agentStatus !== "initializing") {
      const ag = agentById.get(item.agentId);
      const delivUrls = previewLinks
        .filter((l) => l.kind === "preview" || l.kind === "doc" || l.kind === "figma")
        .map((l) => l.url)
        .slice(0, 2);
      const rawMetaSummary =
        typeof ag?.metadata?.["decision-desk.deliverable"] === "string"
          ? String(ag.metadata["decision-desk.deliverable"])
          : typeof ag?.labels?.summary === "string"
            ? ag.labels.summary
            : null;
      const summaryLine =
        rawMetaSummary ||
        (item.draft
          ? `Prepared ${item.draftChannel ?? "reply"} draft (${item.draft.length} chars) ready for your OK.`
          : delivUrls.length > 0
            ? `Linked deliverable ready to inspect (${previewLinks[0]?.label ?? "preview"}).`
            : null);
      if (summaryLine) {
        const deliverable: AgentDeliverable = {
          summary: summaryLine.slice(0, 140),
          urls: delivUrls,
        };
        item.agentDeliverable = deliverable;
      }
    }

    // 5. Cross-channel continuity notes (same client, different channel within 48h)
    const primaryChannels = new Set<string>(item.origins);
    if (item.trackedChannel === "wa") primaryChannels.add("whatsapp");
    if (item.trackedChannel === "gmail") primaryChannels.add("gmail");
    const crossNotes: CrossChannelNote[] = [];
    const seenCrossCh = new Set<string>();
    const itemMs = parseIsoMs(item.timestamp) ?? nowMs;
    for (const m of inboxByClient.get(item.clientSlug) ?? []) {
      if (m.id === matchedInbox?.id) continue;
      if (primaryChannels.has(m.channel) || seenCrossCh.has(m.channel)) continue;
      const mMs = parseIsoMs(m.receivedAt);
      if (!mMs || Math.abs(itemMs - mMs) > 48 * 3_600_000) continue;
      const mw = topicWords(`${m.subject} ${m.ask ?? ""} ${m.snippet}`);
      let overlap = 0;
      for (const w of mw) if (itemWords.has(w)) overlap++;
      if (overlap >= 1 || (inboxByClient.get(item.clientSlug)?.length ?? 0) <= 3) {
        seenCrossCh.add(m.channel);
        const chLabel =
          m.channel === "whatsapp"
            ? "WhatsApp"
            : m.channel === "gmail"
              ? "Gmail"
              : m.channel === "imessage"
                ? "iMessage"
                : "Slack";
        crossNotes.push({
          channel: m.channel,
          label: `Also on ${chLabel}`,
          ageLabel: formatShortAge(m.receivedAt) || "recent",
          sourceUrl: m.sourceUrl ?? null,
        });
      }
      if (crossNotes.length >= 2) break;
    }
    if (crossNotes.length > 0) {
      item.crossChannelNotes = crossNotes;
    }

    // 6. Lifecycle-learned due date refinement (uses real per-client median when available)
    if (!item.dueDate && item.timestamp && item.bucket !== "done") {
      const learnedDays = lifecycleByClient[item.clientSlug];
      if (typeof learnedDays === "number" && learnedDays >= 0.5 && learnedDays <= 14) {
        const baseMs = parseIsoMs(item.timestamp);
        if (baseMs) {
          const estYmd = new Date(baseMs + Math.round(learnedDays * 86_400_000))
            .toISOString()
            .slice(0, 10);
          item.estimatedDueDate = estYmd;
          item.lifecycleLabel = `~${learnedDays}d ${item.clientName.split(" ")[0]} avg`;
        }
      }
    }

    // 7. Silent-risk escalation (client waiting >= 48h with no draft and not already stale)
    if (!item.stale && !item.draft && item.timestamp && item.bucket === "needs-you") {
      const tsMs = parseIsoMs(item.timestamp);
      const ageHrs = tsMs ? (nowMs - tsMs) / 3_600_000 : 0;
      const isClientItem =
        item.clientSlug !== "general" && item.clientSlug !== "personal" && item.clientSlug !== "system";
      if (isClientItem && ageHrs >= 48 && ageHrs < 14 * 24) {
        const days = Math.floor(ageHrs / 24);
        item.silentRisk = days >= 3 ? "They've been waiting a few days. No reply drafted yet." : "No reply drafted yet.";
        item.urgency = "high";
      }
    }

    // 8. Persistent Snooze override -> moves to Waiting with explicit wake date
    const snoozeHit = lookupSnooze(item);
    if (snoozeHit) {
      item.snoozedUntil = snoozeHit.untilIso;
      item.dueDate = snoozeHit.untilIso.slice(0, 10);
      item.estimatedDueDate = snoozeHit.untilIso.slice(0, 10);
      item.lifecycleLabel = "Snoozed";
      item.stateLabel = `Snoozed until ${formatSnoozeDate(snoozeHit.untilIso)}`;
      if (item.bucket === "needs-you") {
        item.bucket = "waiting";
        item.requiresAttention = false;
      }
    }
  }

  // The River vs True Commitments: low-priority non-commitments flow downstream and quietly
  // expire after RIVER_EXPIRY_MS; commitments (drafts, deadlines, blockers, urgent asks) never auto-expire.
  for (let idx = items.length - 1; idx >= 0; idx -= 1) {
    const item = items[idx]!;
    item.flow = classifyFlow(item);
    if (!includeDone && isRiverExpired(item, nowMs)) items.splice(idx, 1);
  }

  // Sort items: bucket -> fresh before stale -> draft ready -> overdue -> silentRisk -> urgency -> newest activity
  items.sort((a, b) => {
    const bDiff = bucketRank(a.bucket) - bucketRank(b.bucket);
    if (bDiff !== 0) return bDiff;
    const sDiff = (a.stale ? 1 : 0) - (b.stale ? 1 : 0);
    if (sDiff !== 0) return sDiff;
    const dDiff = (a.draft ? 0 : 1) - (b.draft ? 0 : 1);
    if (dDiff !== 0) return dDiff;
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
    const srDiff = (a.silentRisk ? 0 : 1) - (b.silentRisk ? 0 : 1);
    if (srDiff !== 0) return srDiff;
    const uDiff = urgencyRank(a.urgency) - urgencyRank(b.urgency);
    if (uDiff !== 0) return uDiff;
    const tDiff = (parseIsoMs(b.timestamp) ?? 0) - (parseIsoMs(a.timestamp) ?? 0);
    if (tDiff !== 0) return tDiff;
    return a.id.localeCompare(b.id);
  });

  // 6. Calendar holds & proposals (auto-drop expired/past proposals so old holds never bury the calendar)
  const seenCal = new Set<string>();
  const calendarProposals: CalendarProposal[] = [];
  const monthMap: Record<string, number> = {
    jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2,
    apr: 3, april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6,
    aug: 7, august: 7, sep: 8, sept: 8, september: 8,
    oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
  };
  const isExpiredCalendarProposal = (cal: ProactiveQueueRecord): boolean => {
    if (includeDone) return false;
    if (cal.dueIso && diffDaysFromToday(cal.dueIso, todayYmd) > 0) {
      return true;
    }
    const createdMs = parseIsoMs(cal.createdAt);
    const ageHours = createdMs ? (nowMs - createdMs) / 3_600_000 : 0;
    const blob = `${cal.summary ?? ""} ${cal.proposedCalTime ?? ""}`;
    if (/\b(?:tonight|today)\b/i.test(blob) && ageHours > 24) {
      return true;
    }
    const explicitDateRe = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})\b/i;
    const dm = explicitDateRe.exec(blob);
    if (dm) {
      const mIdx = monthMap[dm[1]!.toLowerCase()];
      const dayNum = Number(dm[2]);
      if (mIdx !== undefined && dayNum >= 1 && dayNum <= 31) {
        const candidateMs = Date.UTC(nowYear, mIdx, dayNum, 23, 59, 59);
        // Only treat as past if within the last 60 days (avoid dropping Jan events in Dec)
        if (candidateMs < nowMs - 86_400_000 && nowMs - candidateMs < 60 * 86_400_000) {
          return true;
        }
      }
    }
    if (!cal.dueIso && ageHours > 72) {
      return true;
    }
    return false;
  };
  for (const cal of input.calendarProposals) {
    if (seenCal.has(cal.key)) continue;
    if (isDismissed([`cal:${cal.key}`, cal.key], cal.createdAt)) continue;
    if (isExpiredCalendarProposal(cal)) continue;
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
  const needsItems = items.filter((i) => i.bucket === "needs-you" && !i.stale);
  const workingItems = items.filter((i) => i.bucket === "working");
  const waitingItems = items.filter((i) => i.bucket === "waiting" && !i.stale);
  const parkedItems = items.filter((i) => i.bucket === "parked" && !i.stale);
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

  const tomorrowYmd = new Date(nowMs + 86_400_000).toISOString().slice(0, 10);
  const nextWeekEndYmd = new Date(nowMs + 8 * 86_400_000).toISOString().slice(0, 10);
  const dueTodayCount = needsItems.filter(
    (i) => (i.dueDate ?? i.estimatedDueDate ?? "") <= todayYmd,
  ).length;
  const dueTomorrowCount = items.filter(
    (i) => !i.stale && i.bucket !== "done" && (i.dueDate ?? i.estimatedDueDate) === tomorrowYmd,
  ).length;
  const dueNextWeekCount = items.filter((i) => {
    const d = i.dueDate ?? i.estimatedDueDate;
    return !i.stale && i.bucket !== "done" && Boolean(d && d > tomorrowYmd && d <= nextWeekEndYmd);
  }).length;
  const fallbackMood: BriefCard["mood"] =
    overdueWaiting.length > 0 || dueTodayCount >= 5
      ? "busy"
      : needsItems.length === 0
        ? "clear"
        : "partly";
  const fmtDayShort = (d: Date) =>
    d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  const tomorrowDate = new Date(nowMs + 86_400_000);
  const dowUtc = now.getUTCDay(); // 0=Sun..6=Sat
  const daysToNextMon = dowUtc === 0 ? 1 : dowUtc === 6 ? 2 : 8 - dowUtc;
  const comingMon = new Date(nowMs + daysToNextMon * 86_400_000);
  const comingFri = new Date(comingMon.getTime() + 4 * 86_400_000);
  const weekSpanLabel = `${comingMon.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}-${comingFri.getUTCDate()}`;
  const fallbackHorizons: NonNullable<BriefCard["horizons"]> = [
    {
      label: `Today · ${fmtDayShort(now)}`,
      outlook:
        needsItems.length === 0
          ? "Clear skies, nothing urgent waiting on you"
          : `${needsItems.length} item${needsItems.length === 1 ? "" : "s"} waiting for your call`,
      tone: dueTodayCount >= 4 ? "alert" : needsItems.length > 0 ? "warn" : "clear",
    },
    {
      label: `Tomorrow · ${fmtDayShort(tomorrowDate)}`,
      outlook:
        dueTomorrowCount > 0
          ? `${dueTomorrowCount} coming due tomorrow`
          : calendarProposals.length > 0
            ? `${calendarProposals.length} hold${calendarProposals.length === 1 ? "" : "s"} to place`
            : "Light and open so far",
      tone: dueTomorrowCount >= 3 ? "warn" : "clear",
    },
    {
      label: dowUtc === 0 || dowUtc === 6 ? `This week · ${weekSpanLabel}` : `Week of ${comingMon.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`,
      outlook:
        dueNextWeekCount > 0
          ? `${dueNextWeekCount} client milestone${dueNextWeekCount === 1 ? "" : "s"} lined up`
          : "Steady runway, no major collisions yet",
      tone: "clear",
    },
  ];
  const df = input.dailyForecast;
  const primaryBrief: BriefCard =
    df && !isPrivateText(`${df.headline} ${df.narrative} ${df.bullets.join(" ")}`)
      ? {
          id: `forecast-${livePeriod}`,
          period: livePeriod,
          title: livePeriod === "morning" ? "Today's Forecast" : "Afternoon Forecast",
          generatedAt: df.generatedAt,
          condition: df.condition,
          mood: df.mood,
          headline: df.headline,
          narrative: df.narrative || null,
          horizons: df.horizons.length > 0 ? df.horizons : fallbackHorizons,
          bullets: df.bullets.length > 0 ? df.bullets : liveBullets,
          bodyHtml: null,
          source: "file",
        }
      : {
          id: `live-${livePeriod}`,
          period: livePeriod,
          title: livePeriod === "morning" ? "Today's Forecast" : "Afternoon Forecast",
          generatedAt: now.toISOString(),
          condition:
            fallbackMood === "clear"
              ? "Clear skies"
              : fallbackMood === "busy"
                ? "Busy morning"
                : "Partly active",
          mood: fallbackMood,
          headline:
            needsItems.length > 0
              ? `Mostly smooth once you knock out ${needsItems.length} quick decision${needsItems.length === 1 ? "" : "s"}.`
              : "Clear skies ahead. Nothing urgent is waiting on you right now.",
          narrative:
            needsItems.length > 0
              ? `Top of the stack is ${needsItems[0]!.clientName}: ${needsItems[0]!.title}. ${workingItems.length > 0 ? `${workingItems.length} agents are moving things along in the background.` : "The rest of the week looks manageable."}`
              : `${workingItems.length} active threads are humming in the background while tomorrow looks calm.`,
          horizons: fallbackHorizons,
          bullets: liveBullets,
          bodyHtml: null,
          source: "synthesized",
        };

  const briefs: BriefCard[] = [
    primaryBrief,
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
  const calendarEvents: CalendarEventItem[] = (input.calendarEvents ?? [])
    .filter((ev) => !isPrivateText(ev.summary))
    .map((ev) => ({
      id: ev.id,
      summary: ev.summary,
      startIso: ev.startIso,
      endIso: ev.endIso,
      allDay: ev.allDay,
      account: ev.account,
      attendeesCount: ev.attendeesCount,
    }))
    .sort((a, b) => a.startIso.localeCompare(b.startIso));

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
      calendar: calendarProposals.length + calendarEvents.length,
      briefs: briefs.length,
      clients: clients.length,
    },
    items,
    inboxMessages,
    calendarProposals,
    calendarEvents,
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
    reliability: null,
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
