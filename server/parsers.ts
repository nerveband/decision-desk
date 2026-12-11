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
  draftChannel: string | null;
  draftRecipient: string | null;
  dueDate: string | null;
  urgency: "high" | "normal" | "low";
  agentId: string | null;
  createdAt: string | null;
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
  if (s === "high" || s === "urgent" || s === "critical") return "high";
  if (s === "low") return "low";
  return "normal";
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
    out.push({
      id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : `dec-${i + 1}`,
      client: typeof item.client === "string" ? item.client.trim() : null,
      title: title || question,
      refresher: refresher || title,
      question: question || "Ready to proceed?",
      draft: typeof item.draft === "string" && item.draft.trim() ? item.draft.trim() : null,
      draftChannel: typeof item.channel === "string" ? item.channel.trim() : null,
      draftRecipient: typeof item.recipient === "string" ? item.recipient.trim() : null,
      dueDate: typeof item.dueDate === "string" ? item.dueDate.trim() : null,
      urgency: normalizeUrgency(item.urgency),
      agentId: typeof item.agentId === "string" ? item.agentId.trim() : null,
      createdAt: typeof item.createdAt === "string" ? item.createdAt.trim() : null,
    });
  }
  return out;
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
        });
      }
      if (out.length > 0) return out;
    } catch {
      // Fall through to markdown parser
    }
  }

  // Markdown brief fallback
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
    },
  ];
}
