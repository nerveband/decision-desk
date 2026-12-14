import type {
  InboxAttachment,
  InboxBucket,
  InboxChannel,
  InboxDraft,
  PreviewLink,
  QuickOption,
} from "../shared/contracts";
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
  account: string | null;
  threadId: string;
  state: string;
  sinceIso: string | null;
}

export interface ThreadContextRecord {
  key: string;
  channel: "gmail" | "wa";
  who: string | null;
  address: string | null;
  subject: string | null;
  receivedAt: string | null;
  ask: string | null;
  bodyText?: string | null;
  originLabel?: string | null;
  sourceUrl?: string | null;
  automated: boolean;
  lastFromMe: boolean;
  client: string | null;
  agentId: string | null;
  agentTitle: string | null;
  agentArchived: boolean;
}

export interface ExplicitDecisionRecord {
  id: string;
  client: string | null;
  title: string;
  who?: string | null;
  ask?: string | null;
  action?: string | null;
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
  approveLabel?: string | null;
  dismissLabel?: string | null;
}

const FINDING_CHANNEL_LABELS: Record<string, string> = {
  gmail: "email",
  whatsapp: "WhatsApp",
  slack: "Slack",
  imessage: "iMessage",
};

/**
 * dot-connector findings arrive as keyword soup ("ISLA: Gmail + Whatsapp overlap (islamic,
 * leaders, protect)"). Rewrite them from their source lines into what happened and what to do.
 */
export function humanizeFinding(rec: ExplicitDecisionRecord): ExplicitDecisionRecord {
  if (!/^finding-/i.test(rec.id) && !/^\[finding\]/i.test(rec.title)) return rec;
  const sources: { channel: string; who: string; subject: string }[] = [];
  for (const line of (rec.sourceBodyText ?? "").split("\n")) {
    const m = line.match(/^\s*-\s*(gmail|whatsapp|slack|imessage)\s*\(([^)]*)\):\s*(.+)$/i);
    if (m) sources.push({ channel: m[1].toLowerCase(), who: m[2].trim(), subject: m[3].trim() });
  }
  const clientLabel = rec.title.match(/^\[finding\]\s*([^:]+):/i)?.[1]?.trim() ?? null;
  const placeOf = (c: string) => FINDING_CHANNEL_LABELS[c] ?? c;
  const places = Array.from(new Set(sources.map((s) => placeOf(s.channel))));
  const placesText = places.length >= 2 ? `${places.slice(0, -1).join(", ")} and ${places[places.length - 1]}` : "two places";
  // Lead with the email subject: it is usually the clearest statement of the topic
  const lead = sources.find((s) => s.channel === "gmail") ?? sources[0] ?? null;
  const topic = lead ? lead.subject.replace(/^(re|fwd?):\s*/i, "").slice(0, 90) : null;
  const who = sources.map((s) => `${s.who.split(",")[0].trim()} (${placeOf(s.channel)})`).join(" and ");
  const summary = sources
    .map((s, i) => {
      const name = s.who.split(",")[0].trim();
      if (s.channel === "gmail") return `${name} emailed "${s.subject.slice(0, 80)}"`;
      return `${i === 0 ? name : `the ${name}`} ${placeOf(s.channel)} chat is discussing something related`;
    })
    .join(", and ");
  const sentence = summary ? `${summary.charAt(0).toUpperCase()}${summary.slice(1)}.` : null;
  return {
    ...rec,
    title: topic
      ? `${topic} (also on ${places.filter((p) => p !== placeOf(lead!.channel)).join(" and ") || "another channel"})`
      : `${clientLabel ?? "Same topic"} in ${placesText}`,
    who: who || rec.who,
    refresher: sentence ?? rec.refresher,
    ask: sentence ?? rec.ask,
    action:
      "Start one agent on both threads. It reads them and drafts one reply for you to check. Nothing is sent without you.",
    question: "Want one agent to handle both threads together?",
    approveLabel: "Start one agent",
    dismissLabel: "Not needed",
  };
}

export interface InboxFeedRecord {
  id: string;
  channel: InboxChannel;
  account: string | null;
  threadId: string | null;
  client: string | null;
  fromName: string;
  fromAddress: string | null;
  originLabel?: string | null;
  sourceUrl?: string | null;
  subject: string;
  ask?: string | null;
  action?: string | null;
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
  previewLinks?: PreviewLink[];
  diffSummary?: string | null;
  confidence?: number | null;
  quickOptions?: QuickOption[];
  attachments: InboxAttachment[];
}

export interface ClientLastDecisionRecord {
  id: string;
  date: string | null;
  summary: string;
}

export interface LifecycleStatsRecord {
  globalDays: Record<string, number>;
  byClientDays: Record<string, number>;
}

export interface CalendarEventRecord {
  id: string;
  summary: string;
  startIso: string;
  endIso: string | null;
  allDay: boolean;
  account: string | null;
  attendeesCount: number;
}

export interface DailyForecastRecord {
  generatedAt: string;
  condition: string;
  mood: "clear" | "partly" | "busy" | "storm";
  headline: string;
  narrative: string;
  horizons: Array<{ label: string; outlook: string; tone: "clear" | "warn" | "alert" }>;
  bullets: string[];
}

export interface ProactiveQueueRecord {
  key: string;
  owner: string | null;
  who: string | null;
  kind: string;
  title?: string | null;
  summary: string;
  ask?: string | null;
  action?: string | null;
  original?: string | null;
  chatRef?: string | null;
  originLabel?: string | null;
  sourceUrl?: string | null;
  receivedAt?: string | null;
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

const LOOP_SUMMARY_RE = /^([^:]{2,90}): (.+?)\.? Action: (.+?)\.?$/;

export function parseLoopSummary(
  summary: string,
): { who: string; ask: string; action: string } | null {
  const m = summary.trim().match(LOOP_SUMMARY_RE);
  if (!m) return null;
  return {
    who: m[1].trim(),
    ask: m[2].trim(),
    action: m[3].trim(),
  };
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
    let account: string | null = null;
    let threadId = "";
    if (key.startsWith("gmail:")) {
      channel = "gmail";
      const parts = key.split(":");
      account = parts.length >= 3 && parts[1].trim() ? parts[1].trim() : null;
      threadId = parts.length >= 3 ? parts.slice(2).join(":") : (parts[parts.length - 1] ?? "");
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

    records.push({ key, channel, account, threadId, state, sinceIso });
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
      who: typeof item.who === "string" && item.who.trim() ? cleanMessageText(item.who) : null,
      ask: typeof item.ask === "string" && item.ask.trim() ? cleanMessageText(item.ask) : null,
      action:
        typeof item.action === "string" && item.action.trim() ? cleanMessageText(item.action) : null,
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
    out[out.length - 1] = humanizeFinding(out[out.length - 1]);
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
      const rawName =
        typeof rec.name === "string" && rec.name.trim()
          ? rec.name.trim()
          : typeof rec.filename === "string" && rec.filename.trim()
            ? rec.filename.trim()
            : "";
      if (!rawName) continue;
      attachments.push({
        name: rawName,
        mimeType: typeof rec.mimeType === "string" ? rec.mimeType : null,
        sizeBytes:
          typeof rec.sizeBytes === "number"
            ? rec.sizeBytes
            : typeof rec.size === "number"
              ? rec.size
              : null,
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

    const previewLinks: PreviewLink[] = Array.isArray(row.previewLinks)
      ? row.previewLinks
          .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === "object"))
          .map((l): PreviewLink | null => {
            const url = typeof l.url === "string" ? l.url.trim() : "";
            const domain = typeof l.domain === "string" ? l.domain.trim() : "";
            const label = typeof l.label === "string" ? l.label.trim() : domain || url;
            const rawKind = typeof l.kind === "string" ? l.kind : "web";
            const kind = (
              ["preview", "figma", "doc", "design", "image", "pdf", "meeting", "web"].includes(
                rawKind,
              )
                ? rawKind
                : "web"
            ) as PreviewLink["kind"];
            if (!url) return null;
            let host = "";
            try {
              host = new URL(url).hostname;
            } catch {
              return null;
            }
            // A host with no dot ("https://the") is a scraping artifact, not a real link.
            if (!host.includes(".")) return null;
            return {
              url,
              domain: domain || url,
              label,
              kind,
              thumbUrl: typeof l.thumbUrl === "string" && l.thumbUrl.trim() ? l.thumbUrl.trim() : null,
            };
          })
          .filter((x): x is PreviewLink => x !== null)
      : classifyPreviewUrls(previewUrls);

    const quickOptions: QuickOption[] = Array.isArray(row.quickOptions)
      ? row.quickOptions
          .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === "object"))
          .map((o): QuickOption | null => {
            const label = typeof o.label === "string" ? cleanMessageText(o.label) : "";
            const instruction =
              typeof o.instruction === "string" ? cleanMessageText(o.instruction) : "";
            return label && instruction ? { label, instruction } : null;
          })
          .filter((x): x is QuickOption => x !== null)
          .slice(0, 3)
      : [];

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
      originLabel:
        typeof row.originLabel === "string" && row.originLabel.trim()
          ? cleanMessageText(row.originLabel)
          : null,
      sourceUrl:
        typeof row.sourceUrl === "string" && row.sourceUrl.trim() ? row.sourceUrl.trim() : null,
      subject: subject || "(No subject)",
      ask: typeof row.ask === "string" && row.ask.trim() ? cleanMessageText(row.ask) : null,
      action:
        typeof row.action === "string" && row.action.trim() ? cleanMessageText(row.action) : null,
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
      previewLinks,
      diffSummary:
        typeof row.diffSummary === "string" && row.diffSummary.trim()
          ? cleanMessageText(row.diffSummary)
          : null,
      confidence: typeof row.confidence === "number" ? row.confidence : null,
      quickOptions,
      attachments,
    });
  }
  return out;
}

const NOISY_LINK_RE =
  /(unsubscribe|optout|click\.|track\.|mailchi\.mp|list-manage|doubleclick|facebook\.com\/tr|w3\.org\/2000)/i;

export function classifyPreviewUrls(urls: readonly string[], limit = 4): PreviewLink[] {
  const out: PreviewLink[] = [];
  const seen = new Set<string>();
  for (const raw of urls) {
    const u = (raw ?? "").trim().replace(/[.,;)>\]}]+$/, "");
    if (!u || seen.has(u) || NOISY_LINK_RE.test(u)) continue;
    let host = "";
    let pathname = "";
    try {
      const parsed = new URL(u);
      host = parsed.hostname.toLowerCase().replace(/^www\./, "");
      pathname = parsed.pathname.replace(/^\/+|\/+$/g, "");
    } catch {
      continue;
    }
    // A host with no dot ("https://the") is a scraping artifact, not a real link.
    if (!host || !host.includes(".")) continue;
    seen.add(u);
    const lowPath = pathname.toLowerCase();
    let kind: PreviewLink["kind"] = "web";
    let label = host;
    let thumbUrl: string | null = null;
    if (
      host.includes("share.wavedepth.com") ||
      host.endsWith(".here.now") ||
      host.includes("share.datstraanalytics.com")
    ) {
      kind = "preview";
      const slug = pathname.split("/")[0] || host.split(".")[0] || "preview";
      label = `Preview: ${slug.replace(/-/g, " ").slice(0, 32)}`;
    } else if (host.includes("figma.com")) {
      kind = "figma";
      const parts = pathname.split("/").filter((x) => x && !["file", "design", "proto", "board"].includes(x));
      label = parts.length > 0 ? `Figma: ${parts[parts.length - 1].replace(/-/g, " ").slice(0, 30)}` : "Figma file";
    } else if (host.includes("docs.google.com") || host.includes("drive.google.com")) {
      kind = "doc";
      const sub = lowPath.includes("/presentation/")
        ? "Slides"
        : lowPath.includes("/spreadsheets/")
          ? "Sheet"
          : lowPath.includes("/document/")
            ? "Doc"
            : "Drive";
      label = `Google ${sub}`;
    } else if (host.includes("canva.com")) {
      kind = "design";
      label = "Canva design";
    } else if (/\.(png|jpe?g|webp|gif)$/i.test(lowPath)) {
      kind = "image";
      label = pathname.split("/").pop()?.slice(0, 32) || "Image";
      thumbUrl = u;
    } else if (/\.pdf$/i.test(lowPath)) {
      kind = "pdf";
      label = pathname.split("/").pop()?.slice(0, 32) || "PDF document";
    } else if (
      host.includes("zoom.us") ||
      host.includes("meet.google.com") ||
      host.includes("calendly.com") ||
      host.includes("cal.com")
    ) {
      kind = "meeting";
      label = host.includes("zoom") || host.includes("meet.google") ? "Meeting link" : "Booking link";
    } else {
      const tail = pathname.split("/").pop()?.replace(/[-_]/g, " ").slice(0, 26) ?? "";
      label = tail.length > 2 ? `${host} / ${tail}` : host;
    }
    out.push({ url: u, domain: host, label, kind, thumbUrl });
    if (out.length >= limit) break;
  }
  return out;
}

export function parseInboxFeedExtras(rawText: string): {
  lastDecisions: Record<string, ClientLastDecisionRecord[]>;
  lifecycleStats: LifecycleStatsRecord | null;
  dailyForecast: DailyForecastRecord | null;
  calendarEvents: CalendarEventRecord[];
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { lastDecisions: {}, lifecycleStats: null, dailyForecast: null, calendarEvents: [] };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { lastDecisions: {}, lifecycleStats: null, dailyForecast: null, calendarEvents: [] };
  }
  const obj = parsed as Record<string, unknown>;
  const lastDecisions: Record<string, ClientLastDecisionRecord[]> = {};
  if (obj.lastDecisions && typeof obj.lastDecisions === "object" && !Array.isArray(obj.lastDecisions)) {
    for (const [slug, rows] of Object.entries(obj.lastDecisions as Record<string, unknown>)) {
      if (!Array.isArray(rows)) continue;
      const cleanRows: ClientLastDecisionRecord[] = [];
      for (const r of rows) {
        if (!r || typeof r !== "object") continue;
        const rec = r as Record<string, unknown>;
        const summary = typeof rec.summary === "string" ? cleanMessageText(rec.summary) : "";
        if (!summary) continue;
        cleanRows.push({
          id: typeof rec.id === "string" ? rec.id : "",
          date: typeof rec.date === "string" ? rec.date : null,
          summary,
        });
      }
      if (cleanRows.length > 0) lastDecisions[slug.toLowerCase()] = cleanRows;
    }
  }
  let lifecycleStats: LifecycleStatsRecord | null = null;
  if (obj.lifecycleStats && typeof obj.lifecycleStats === "object") {
    const ls = obj.lifecycleStats as Record<string, unknown>;
    const globalDays: Record<string, number> = {};
    const byClientDays: Record<string, number> = {};
    if (ls.globalDays && typeof ls.globalDays === "object") {
      for (const [k, v] of Object.entries(ls.globalDays as Record<string, unknown>)) {
        if (typeof v === "number" && Number.isFinite(v)) globalDays[k] = v;
      }
    }
    if (ls.byClientDays && typeof ls.byClientDays === "object") {
      for (const [k, v] of Object.entries(ls.byClientDays as Record<string, unknown>)) {
        if (typeof v === "number" && Number.isFinite(v)) byClientDays[k.toLowerCase()] = v;
      }
    }
    lifecycleStats = { globalDays, byClientDays };
  }
  let dailyForecast: DailyForecastRecord | null = null;
  if (obj.dailyForecast && typeof obj.dailyForecast === "object") {
    const df = obj.dailyForecast as Record<string, unknown>;
    const headline = typeof df.headline === "string" ? cleanMessageText(df.headline) : "";
    if (headline) {
      const rawMood = typeof df.mood === "string" ? df.mood.toLowerCase() : "partly";
      const mood = (
        ["clear", "partly", "busy", "storm"].includes(rawMood) ? rawMood : "partly"
      ) as DailyForecastRecord["mood"];
      const horizons = Array.isArray(df.horizons)
        ? df.horizons
            .filter((h): h is Record<string, unknown> => Boolean(h && typeof h === "object"))
            .map((h) => {
              const toneRaw = typeof h.tone === "string" ? h.tone.toLowerCase() : "clear";
              const tone = (
                ["clear", "warn", "alert"].includes(toneRaw) ? toneRaw : "clear"
              ) as "clear" | "warn" | "alert";
              return {
                label: typeof h.label === "string" ? cleanMessageText(h.label) : "",
                outlook: typeof h.outlook === "string" ? cleanMessageText(h.outlook) : "",
                tone,
              };
            })
            .filter((h) => h.label && h.outlook)
            .slice(0, 4)
        : [];
      const bullets = Array.isArray(df.bullets)
        ? df.bullets
            .filter((b): b is string => typeof b === "string" && b.trim().length > 0)
            .map((b) => cleanMessageText(b))
            .slice(0, 6)
        : [];
      dailyForecast = {
        generatedAt:
          typeof df.generatedAt === "string" && df.generatedAt.trim()
            ? df.generatedAt
            : new Date().toISOString(),
        condition:
          typeof df.condition === "string" && df.condition.trim()
            ? cleanMessageText(df.condition)
            : "Day outlook",
        mood,
        headline,
        narrative: typeof df.narrative === "string" ? cleanMessageText(df.narrative) : "",
        horizons,
        bullets,
      };
    }
  }
  const calendarEvents: CalendarEventRecord[] = [];
  if (Array.isArray(obj.calendarEvents)) {
    for (const rawEv of obj.calendarEvents) {
      if (!rawEv || typeof rawEv !== "object") continue;
      const ev = rawEv as Record<string, unknown>;
      const summary = typeof ev.summary === "string" ? cleanMessageText(ev.summary) : "";
      const startIso = typeof ev.startIso === "string" ? ev.startIso.trim() : "";
      if (!summary || !startIso) continue;
      calendarEvents.push({
        id: typeof ev.id === "string" && ev.id.trim() ? ev.id.trim() : `ev-${calendarEvents.length}`,
        summary,
        startIso,
        endIso: typeof ev.endIso === "string" && ev.endIso.trim() ? ev.endIso.trim() : null,
        allDay: Boolean(ev.allDay) || !startIso.includes("T"),
        account: typeof ev.account === "string" && ev.account.trim() ? ev.account.trim() : null,
        attendeesCount: typeof ev.attendeesCount === "number" && Number.isFinite(ev.attendeesCount) ? ev.attendeesCount : 0,
      });
    }
  }
  return { lastDecisions, lifecycleStats, dailyForecast, calendarEvents };
}

export function parseThreadContextJson(rawText: string): Record<string, ThreadContextRecord> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {};
  }
  const rawCtx =
    parsed &&
    typeof parsed === "object" &&
    !Array.isArray(parsed) &&
    (parsed as { threadContext?: unknown }).threadContext &&
    typeof (parsed as { threadContext?: unknown }).threadContext === "object"
      ? ((parsed as { threadContext: Record<string, unknown> }).threadContext)
      : null;
  if (!rawCtx) return {};

  const out: Record<string, ThreadContextRecord> = {};
  for (const [key, val] of Object.entries(rawCtx)) {
    if (!val || typeof val !== "object") continue;
    const rec = val as Record<string, unknown>;
    const ch = rec.channel === "wa" || key.startsWith("wa:") ? "wa" : "gmail";
    out[key] = {
      key,
      channel: ch,
      who: typeof rec.who === "string" && rec.who.trim() ? cleanMessageText(rec.who) : null,
      address: typeof rec.address === "string" && rec.address.trim() ? rec.address.trim() : null,
      subject:
        typeof rec.subject === "string" && rec.subject.trim() ? cleanMessageText(rec.subject) : null,
      receivedAt:
        typeof rec.receivedAt === "string" && rec.receivedAt.trim() ? rec.receivedAt.trim() : null,
      ask: typeof rec.ask === "string" && rec.ask.trim() ? cleanMessageText(rec.ask) : null,
      bodyText:
        typeof rec.bodyText === "string" && rec.bodyText.trim() ? rec.bodyText.trim() : null,
      originLabel:
        typeof rec.originLabel === "string" && rec.originLabel.trim()
          ? cleanMessageText(rec.originLabel)
          : null,
      sourceUrl:
        typeof rec.sourceUrl === "string" && rec.sourceUrl.trim() ? rec.sourceUrl.trim() : null,
      automated: Boolean(rec.automated),
      lastFromMe: Boolean(rec.lastFromMe),
      client: typeof rec.client === "string" && rec.client.trim() ? rec.client.trim() : null,
      agentId: typeof rec.agentId === "string" && rec.agentId.trim() ? rec.agentId.trim() : null,
      agentTitle:
        typeof rec.agentTitle === "string" && rec.agentTitle.trim()
          ? cleanMessageText(rec.agentTitle)
          : null,
      agentArchived: Boolean(rec.agentArchived),
    };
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
      title: typeof row.title === "string" && row.title.trim() ? cleanMessageText(row.title) : null,
      summary,
      ask: typeof row.ask === "string" && row.ask.trim() ? cleanMessageText(row.ask) : null,
      action:
        typeof row.action === "string" && row.action.trim() ? cleanMessageText(row.action) : null,
      original:
        typeof row.original === "string" && row.original.trim() ? row.original.trim() : null,
      chatRef:
        typeof row.chat_ref === "string" && row.chat_ref.trim() ? row.chat_ref.trim() : null,
      originLabel:
        typeof row.origin_label === "string" && row.origin_label.trim()
          ? cleanMessageText(row.origin_label)
          : null,
      sourceUrl:
        typeof row.source_url === "string" && row.source_url.trim()
          ? row.source_url.trim()
          : null,
      receivedAt:
        typeof row.received_at === "string" && row.received_at.trim()
          ? row.received_at.trim()
          : null,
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
