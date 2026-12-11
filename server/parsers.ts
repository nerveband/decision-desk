import type { InboxAttachment, InboxBucket, InboxChannel, InboxDraft } from "../shared/contracts";
import { extractPreviewUrls, sanitizeEmailHtml } from "./html-sanitize";

export interface RouteEntry {
  client: string;
  project?: string;
}

export interface OpenLoopRecord {
  id: string;
  state: "needs-me" | "waiting-other" | "parked-until" | "done";
  owner: string;
  due: string | null;
  paseoId: string | null;
  source: string;
  summary: string;
}

export interface TrackedStateRecord {
  key: string;
  channel: "gmail" | "wa";
  threadId: string;
  state: string;
  sinceIso: string | null;
}

export interface ExplicitDecisionRecord {
  id: string;
  client: string | null;
  title: string;
  refresher: string;
  question: string;
  draft: string | null;
  draftId: string | null;
  draftHtml: string | null;
  draftChannel: string | null;
  draftRecipient: string | null;
  sourceBodyText: string | null;
  sourceBodyHtml: string | null;
  sourceAccount: string | null;
  sourceThreadId: string | null;
  previewUrls: string[];
  dueDate: string | null;
  urgency: "high" | "normal" | "low";
  agentId: string | null;
  createdAt: string | null;
}

export interface InboxFeedRecord {
  id: string;
  channel: InboxChannel;
  account: string | null;
  threadId: string | null;
  client: string | null;
  fromName: string;
  fromAddress: string | null;
  subject: string;
  snippet: string;
  bodyText: string;
  bodyHtml: string | null;
  receivedAt: string | null;
  bucket: InboxBucket;
  urgency: "high" | "normal" | "low";
  unread: boolean;
  starred: boolean;
  linkedAgentId: string | null;
  draft: InboxDraft | null;
  previewUrls: string[];
  attachments: InboxAttachment[];
}

export interface ProactiveQueueRecord {
  key: string;
  owner: string | null;
  who: string | null;
  kind: string;
  summary: string;
  urgency: "high" | "normal" | "low";
  dueIso: string | null;
  proposedCalTime: string | null;
  source: string;
  createdAt: string | null;
}

export interface CampaignAlertRecord {
  id: string;
  campaign: string;
  client: string | null;
  action: string;
  targetDate: string | null;
  daysOut: number | null;
}

export interface ParsedBriefRecord {
  id: string;
  period: "morning" | "afternoon" | "weekend" | "live";
  title: string;
  generatedAt: string;
  headline: string;
  bullets: string[];
  bodyHtml?: string | null;
}

const VALID_LOOP_STATES = new Set(["needs-me", "waiting-other", "parked-until", "done"]);

export function cleanMessageText(raw: string): string {
  return raw
    .replace(/^\d{10,}:\d+:\s*/, "")
    .replace(/\s*<@[A-Z0-9]+>\s*/g, " ")
    .replace(/\u2014/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeUrgency(value: unknown): "high" | "normal" | "low" {
  const s = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (s === "high" || s === "urgent" || s === "urgent_today" || s === "urgent_24h" || s === "critical") {
    return "high";
  }
  if (s === "low") return "low";
  return "normal";
}

function normalizeInboxChannel(value: unknown): InboxChannel {
  const s = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (s === "whatsapp" || s === "wa") return "whatsapp";
  if (s === "slack") return "slack";
  if (s === "imessage" || s === "imsg") return "imessage";
  return "gmail";
}

function normalizeInboxBucket(value: unknown): InboxBucket {
  const s = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (s === "urgent") return "urgent";
  if (s === "client_request" || s === "request") return "client_request";
  if (s === "reply_needed" || s === "reply") return "reply_needed";
  if (s === "campaign_update" || s === "campaign") return "campaign_update";
  if (s === "appointment" || s === "calendar" || s === "calendar-proposal") return "appointment";
  return "fyi";
}

function parseFromDisplay(rawFrom: string): { name: string; address: string | null } {
  const trimmed = rawFrom.trim();
  const angle = trimmed.match(/^(.+?)\s*<([^>]+)>$/);
  if (angle) {
    return {
      name: angle[1].replace(/^["']|["']$/g, "").trim() || angle[2].trim(),
      address: angle[2].trim(),
    };
  }
  if (trimmed.includes("@")) {
    return { name: trimmed.split("@")[0], address: trimmed };
  }
  return { name: trimmed || "Unknown sender", address: null };
}

export function parseOpenLoopsMarkdown(markdown: string): OpenLoopRecord[] {
  const results: OpenLoopRecord[] = [];
  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("|") || !line.endsWith("|")) continue;
    if (/^\|\s*-+/.test(line)) continue;
    const cells = line
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim());
    if (cells.length < 7) continue;
    const [id, stateRaw, owner, dueRaw, paseoRaw, source, ...summaryParts] = cells;
    if (!/^OL-\d+$/i.test(id)) continue;
    const state = stateRaw.toLowerCase();
    if (!VALID_LOOP_STATES.has(state)) continue;

    const cleanCell = (v: string) => (!v || v === "-" ? null : v.trim());
    const rawSummary = summaryParts.join(" | ").trim();
    results.push({
      id: id.toUpperCase(),
      state: state as OpenLoopRecord["state"],
      owner: owner.trim(),
      due: cleanCell(dueRaw),
      paseoId: cleanCell(paseoRaw),
      source: source.trim() || "manual",
      summary: cleanMessageText(rawSummary) || rawSummary,
    });
  }
  return results;
}

export function parseTrackedStateJson(rawText: string): TrackedStateRecord[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
  const records: TrackedStateRecord[] = [];
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const entry = value as Record<string, unknown>;
    const state = typeof entry.state === "string" ? entry.state.trim().toLowerCase() : "";
    if (!state) continue;

    let channel: "gmail" | "wa";
    let threadId = "";
    if (key.startsWith("gmail:")) {
      channel = "gmail";
      const parts = key.split(":");
      threadId = parts[parts.length - 1] ?? "";
    } else if (key.startsWith("wa:")) {
      channel = "wa";
      threadId = key.slice(3);
    } else {
      continue;
    }
    if (!threadId) continue;

    let sinceIso: string | null = null;
    if (typeof entry.since === "number" && Number.isFinite(entry.since)) {
      const ms = entry.since > 1e12 ? entry.since : Math.round(entry.since * 1000);
      sinceIso = new Date(ms).toISOString();
    }

    records.push({ key, channel, threadId, state, sinceIso });
  }
  return records;
}

export function parseRoutesYaml(yamlText: string): RouteEntry[] {
  const routes: RouteEntry[] = [];
  let current: RouteEntry | null = null;
  for (const rawLine of yamlText.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "");
    const clientMatch = line.match(/^\s*-\s*client:\s*([a-zA-Z0-9_-]+)/);
    if (clientMatch) {
      if (current) routes.push(current);
      current = { client: clientMatch[1].trim() };
      continue;
    }
    if (current) {
      const projectMatch = line.match(/^\s*project:\s*(.+?)\s*$/);
      if (projectMatch) {
        current.project = projectMatch[1].replace(/^["']|["']$/g, "").trim();
      }
    }
  }
  if (current) routes.push(current);
  return routes;
}

export function parseExplicitDecisionsJson(rawText: string): ExplicitDecisionRecord[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return [];
  }
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { decisions?: unknown }).decisions)
      ? (parsed as { decisions: unknown[] }).decisions
      : [];

  const out: ExplicitDecisionRecord[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i] as Record<string, unknown>;
    if (!item || typeof item !== "object") continue;
    const title = typeof item.title === "string" ? cleanMessageText(item.title) : "";
    const refresher = typeof item.refresher === "string" ? cleanMessageText(item.refresher) : title;
    const question = typeof item.question === "string" ? cleanMessageText(item.question) : "";
    if (!title && !question) continue;
    const draft = typeof item.draft === "string" && item.draft.trim() ? item.draft.trim() : null;
    const sourceBodyText =
      typeof item.sourceBodyText === "string" && item.sourceBodyText.trim()
        ? item.sourceBodyText.trim()
        : null;
    const explicitUrls = Array.isArray(item.previewUrls)
      ? item.previewUrls.filter((u): u is string => typeof u === "string" && /^https?:\/\//i.test(u))
      : [];
    const previewUrls = Array.from(
      new Set([
        ...explicitUrls,
        ...extractPreviewUrls(`${refresher} ${draft ?? ""} ${sourceBodyText ?? ""}`),
      ]),
    ).slice(0, 6);

    out.push({
      id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : `dec-${i + 1}`,
      client: typeof item.client === "string" ? item.client.trim() : null,
      title: title || question,
      refresher: refresher || title,
      question: question || "Ready to proceed?",
      draft,
      draftId: typeof item.draftId === "string" && item.draftId.trim() ? item.draftId.trim() : null,
      draftHtml: sanitizeEmailHtml(typeof item.draftHtml === "string" ? item.draftHtml : null),
      draftChannel: typeof item.channel === "string" ? item.channel.trim() : null,
      draftRecipient: typeof item.recipient === "string" ? item.recipient.trim() : null,
      sourceBodyText,
      sourceBodyHtml: sanitizeEmailHtml(
        typeof item.sourceBodyHtml === "string" ? item.sourceBodyHtml : null,
      ),
      sourceAccount: typeof item.account === "string" && item.account.trim() ? item.account.trim() : null,
      sourceThreadId:
        typeof item.threadId === "string" && item.threadId.trim() ? item.threadId.trim() : null,
      previewUrls,
      dueDate: typeof item.dueDate === "string" ? item.dueDate.trim() : null,
      urgency: normalizeUrgency(item.urgency),
      agentId: typeof item.agentId === "string" ? item.agentId.trim() : null,
      createdAt: typeof item.createdAt === "string" ? item.createdAt.trim() : null,
    });
  }
  return out;
}

export function parseInboxFeedJson(rawText: string): InboxFeedRecord[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return [];
  }
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { messages?: unknown }).messages)
      ? (parsed as { messages: unknown[] }).messages
      : [];

  const out: InboxFeedRecord[] = [];
  for (let i = 0; i < list.length; i++) {
    const row = list[i] as Record<string, unknown>;
    if (!row || typeof row !== "object") continue;
    const subject = typeof row.subject === "string" ? cleanMessageText(row.subject) : "";
    const snippet = typeof row.snippet === "string" ? cleanMessageText(row.snippet) : "";
    const bodyText =
      typeof row.bodyText === "string" && row.bodyText.trim()
        ? row.bodyText.trim()
        : snippet || subject;
    if (!subject && !bodyText) continue;

    const rawDraft = row.draft && typeof row.draft === "object" ? (row.draft as Record<string, unknown>) : null;
    const draft: InboxDraft | null =
      rawDraft && typeof rawDraft.bodyText === "string" && rawDraft.bodyText.trim()
        ? {
            id: typeof rawDraft.id === "string" && rawDraft.id.trim() ? rawDraft.id.trim() : `draft-${i + 1}`,
            to: typeof rawDraft.to === "string" && rawDraft.to.trim() ? rawDraft.to.trim() : null,
            subject: typeof rawDraft.subject === "string" ? cleanMessageText(rawDraft.subject) : null,
            bodyText: rawDraft.bodyText.trim(),
            bodyHtml: sanitizeEmailHtml(typeof rawDraft.bodyHtml === "string" ? rawDraft.bodyHtml : null),
            updatedAt: typeof rawDraft.updatedAt === "string" ? rawDraft.updatedAt : null,
          }
        : null;

    const rawAttachments = Array.isArray(row.attachments) ? row.attachments : [];
    const attachments: InboxAttachment[] = [];
    for (const a of rawAttachments) {
      if (!a || typeof a !== "object") continue;
      const rec = a as Record<string, unknown>;
      if (typeof rec.name !== "string" || !rec.name.trim()) continue;
      attachments.push({
        name: rec.name.trim(),
        mimeType: typeof rec.mimeType === "string" ? rec.mimeType : null,
        sizeBytes: typeof rec.sizeBytes === "number" ? rec.sizeBytes : null,
      });
    }

    const explicitUrls = Array.isArray(row.previewUrls)
      ? row.previewUrls.filter((u): u is string => typeof u === "string" && /^https?:\/\//i.test(u))
      : [];
    const previewUrls = Array.from(
      new Set([
        ...explicitUrls,
        ...extractPreviewUrls(`${bodyText} ${draft?.bodyText ?? ""}`),
      ]),
    ).slice(0, 6);

    const fallbackFrom = parseFromDisplay(typeof row.from === "string" ? row.from : "");
    out.push({
      id: typeof row.id === "string" && row.id.trim() ? row.id.trim() : `inbox-${i + 1}`,
      channel: normalizeInboxChannel(row.channel),
      account: typeof row.account === "string" && row.account.trim() ? row.account.trim() : null,
      threadId: typeof row.threadId === "string" && row.threadId.trim() ? row.threadId.trim() : null,
      client: typeof row.client === "string" && row.client.trim() ? row.client.trim() : null,
      fromName:
        typeof row.fromName === "string" && row.fromName.trim()
          ? cleanMessageText(row.fromName)
          : fallbackFrom.name,
      fromAddress:
        typeof row.fromAddress === "string" && row.fromAddress.trim()
          ? row.fromAddress.trim()
          : fallbackFrom.address,
      subject: subject || "(No subject)",
      snippet: snippet || bodyText.slice(0, 180),
      bodyText,
      bodyHtml: sanitizeEmailHtml(typeof row.bodyHtml === "string" ? row.bodyHtml : null),
      receivedAt: typeof row.receivedAt === "string" ? row.receivedAt : null,
      bucket: normalizeInboxBucket(row.bucket),
      urgency: normalizeUrgency(row.urgency),
      unread: row.unread !== false,
      starred: Boolean(row.starred),
      linkedAgentId:
        typeof row.linkedAgentId === "string" && row.linkedAgentId.trim()
          ? row.linkedAgentId.trim()
          : null,
      draft,
      previewUrls,
      attachments,
    });
  }
  return out;
}

export function parseGmailTriageLogJson(rawText: string): InboxFeedRecord[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return [];
  }
  const entries =
    parsed && typeof parsed === "object" && Array.isArray((parsed as { entries?: unknown }).entries)
      ? ((parsed as { entries: unknown[] }).entries)
      : [];

  const byThread = new Map<string, InboxFeedRecord>();
  for (let i = 0; i < entries.length; i++) {
    const row = entries[i] as Record<string, unknown>;
    if (!row || typeof row !== "object") continue;
    const rawBucket = typeof row.bucket === "string" ? row.bucket.toLowerCase() : "noise";
    if (rawBucket === "noise") continue;
    const threadId = typeof row.thread_id === "string" ? row.thread_id.trim() : "";
    const account = typeof row.account === "string" ? row.account.trim() : null;
    const key = threadId ? `gmail:${account ?? "mail"}:${threadId}` : `triage-${i + 1}`;
    const subject = typeof row.subject === "string" ? cleanMessageText(row.subject) : "";
    const summary = typeof row.summary === "string" ? cleanMessageText(row.summary) : "";
    if (!subject && !summary) continue;
    const fromParsed = parseFromDisplay(typeof row.from === "string" ? row.from : "");

    byThread.set(key, {
      id: key,
      channel: "gmail",
      account,
      threadId: threadId || null,
      client: typeof row.client === "string" && row.client.trim() ? row.client.trim() : null,
      fromName: fromParsed.name,
      fromAddress: fromParsed.address,
      subject: subject || "(No subject)",
      snippet: summary || subject,
      bodyText: summary || subject,
      bodyHtml: null,
      receivedAt: typeof row.ts === "string" ? row.ts : null,
      bucket: normalizeInboxBucket(rawBucket),
      urgency: normalizeUrgency(row.urgency),
      unread: true,
      starred: false,
      linkedAgentId: null,
      draft: null,
      previewUrls: extractPreviewUrls(summary),
      attachments: [],
    });
  }
  return Array.from(byThread.values());
}

export function parseQueueItemsJson(
  rawText: string,
  arrayKey: "items" | "proposals",
): ProactiveQueueRecord[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return [];
  }
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as Record<string, unknown>)[arrayKey])
      ? ((parsed as Record<string, unknown>)[arrayKey] as unknown[])
      : [];

  const out: ProactiveQueueRecord[] = [];
  for (let i = 0; i < list.length; i++) {
    const row = list[i] as Record<string, unknown>;
    if (!row || typeof row !== "object") continue;
    const summary = typeof row.summary === "string" ? cleanMessageText(row.summary) : "";
    if (!summary) continue;
    const key =
      typeof row.dedupe_key === "string" && row.dedupe_key.trim()
        ? row.dedupe_key.trim()
        : `${arrayKey}-${i + 1}`;
    out.push({
      key,
      owner: typeof row.owner === "string" && row.owner.trim() ? row.owner.trim() : null,
      who: typeof row.who === "string" && row.who.trim() ? cleanMessageText(row.who) : null,
      kind: typeof row.kind === "string" ? row.kind.trim() : arrayKey,
      summary,
      urgency: normalizeUrgency(row.urgency),
      dueIso: typeof row.due_iso === "string" && row.due_iso.trim() ? row.due_iso.trim() : null,
      proposedCalTime:
        typeof row.proposed_cal_time === "string" && row.proposed_cal_time.trim()
          ? row.proposed_cal_time.trim()
          : null,
      source: typeof row.source === "string" && row.source.trim() ? row.source.trim() : "queue",
      createdAt:
        typeof row.created_at === "string" && row.created_at.trim() ? row.created_at.trim() : null,
    });
  }
  return out;
}

export function parseCampaignRadarJson(rawText: string): CampaignAlertRecord[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return [];
  }
  const alerts =
    parsed && typeof parsed === "object" && Array.isArray((parsed as { alerts?: unknown }).alerts)
      ? ((parsed as { alerts: unknown[] }).alerts)
      : [];
  const out: CampaignAlertRecord[] = [];
  for (const entry of alerts) {
    const row = entry as Record<string, unknown>;
    if (!row || typeof row !== "object") continue;
    const campaign = typeof row.campaign === "string" ? cleanMessageText(row.campaign) : "";
    const action = typeof row.action === "string" ? cleanMessageText(row.action) : "";
    if (!campaign) continue;
    const clientsArr = Array.isArray(row.clients) ? row.clients : [];
    const firstClient = typeof clientsArr[0] === "string" ? clientsArr[0] : null;
    out.push({
      id: typeof row.id === "string" ? row.id : campaign,
      campaign,
      client: firstClient,
      action,
      targetDate: typeof row.target_date === "string" ? row.target_date : null,
      daysOut: typeof row.days_out === "number" ? row.days_out : null,
    });
  }
  return out;
}

export function parseBriefsJsonOrMarkdown(rawText: string, filename = "brief"): ParsedBriefRecord[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.briefs)
          ? parsed.briefs
          : [];
      const out: ParsedBriefRecord[] = [];
      for (let i = 0; i < arr.length; i++) {
        const b = arr[i] as Record<string, unknown>;
        if (!b || typeof b !== "object") continue;
        const periodRaw = typeof b.period === "string" ? b.period.toLowerCase() : "morning";
        const period =
          periodRaw === "afternoon" || periodRaw === "weekend" || periodRaw === "live"
            ? periodRaw
            : "morning";
        const bullets = Array.isArray(b.bullets)
          ? b.bullets.filter((x): x is string => typeof x === "string").map(cleanMessageText)
          : [];
        out.push({
          id: typeof b.id === "string" ? b.id : `brief-${i + 1}`,
          period,
          title: typeof b.title === "string" ? cleanMessageText(b.title) : `${period} brief`,
          generatedAt: typeof b.generatedAt === "string" ? b.generatedAt : new Date().toISOString(),
          headline: typeof b.headline === "string" ? cleanMessageText(b.headline) : "",
          bullets,
          bodyHtml: sanitizeEmailHtml(typeof b.bodyHtml === "string" ? b.bodyHtml : null),
        });
      }
      if (out.length > 0) return out;
    } catch {
      // Fall through to markdown parser
    }
  }

  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const headingLine = lines.find((l) => l.startsWith("#")) ?? filename;
  const title = cleanMessageText(headingLine.replace(/^#+\s*/, ""));
  const bullets = lines
    .filter((l) => l.startsWith("- ") || l.startsWith("* ") || /^\d+\.\s+/.test(l))
    .map((l) => cleanMessageText(l.replace(/^([-*]|\d+\.)\s+/, "")))
    .slice(0, 8);
  const lower = `${filename} ${title}`.toLowerCase();
  const period: ParsedBriefRecord["period"] = lower.includes("afternoon")
    ? "afternoon"
    : lower.includes("weekend")
      ? "weekend"
      : "morning";

  return [
    {
      id: `md-${filename}`,
      period,
      title: title || "Daily Brief",
      generatedAt: new Date().toISOString(),
      headline: bullets[0] ?? cleanMessageText(lines[0] ?? ""),
      bullets,
      bodyHtml: null,
    },
  ];
}
