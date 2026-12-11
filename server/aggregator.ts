import type {
  BriefCard,
  CalendarProposal,
  ClientSummary,
  DeskBucket,
  DeskItem,
  DeskOrigin,
  DeskSnapshot,
} from "../shared/contracts";
import { matchesPrivacyPattern, resolveClientIdentity } from "./clients";
import type { DeskRuntimeConfig } from "./config";
import type {
  CampaignAlertRecord,
  ExplicitDecisionRecord,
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
  proactiveItems: readonly ProactiveQueueRecord[];
  calendarProposals: readonly ProactiveQueueRecord[];
  campaignAlerts: readonly CampaignAlertRecord[];
  fileBriefs: readonly ParsedBriefRecord[];
  collectorWarnings: readonly string[];
  routes: readonly RouteEntry[];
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
    case "done":
      return 4;
  }
}

function urgencyRank(u: "high" | "normal" | "low"): number {
  if (u === "high") return 0;
  if (u === "normal") return 1;
  return 2;
}

export function buildDeskSnapshot(input: BuildDeskSnapshotInput): DeskSnapshot {
  const now = input.options?.now ?? new Date();
  const nowMs = now.getTime();
  const todayYmd = now.toISOString().slice(0, 10);
  const includeDone = input.options?.includeDone ?? false;
  const cfg = input.config;

  const isPrivateText = (text: string) => matchesPrivacyPattern(text, cfg.privacyBlockPatterns);

  // Locate orchestrator agent dynamically by configured label (default role=orchestrator)
  const orchestrator =
    input.agents.find(
      (a) =>
        !a.archivedAt &&
        a.labels[cfg.orchestratorLabelKey]?.toLowerCase() === cfg.orchestratorLabelValue.toLowerCase(),
    ) ?? null;

  const wsMap = new Map<string, RawPaseoWorkspace>();
  for (const w of input.workspaces) wsMap.set(w.id, w);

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
  const items: DeskItem[] = [];

  // 1. Explicit structured decisions (from decisions.json, with refresher + question + word-for-word draft)
  for (const dec of input.explicitDecisions) {
    const client = resolveClientIdentity({
      rawClient: dec.client,
      title: dec.title,
      routes: input.routes,
      aliases: cfg.clientAliases,
      hiddenClients: cfg.hiddenClients,
    });
    if (client.hidden || isPrivateText(`${dec.title} ${dec.refresher} ${dec.draft ?? ""}`)) continue;
    if (dec.agentId) matchedAgentIds.add(dec.agentId);

    const overdueDays = Math.max(0, diffDaysFromToday(dec.dueDate, todayYmd));
    items.push({
      id: `dec:${dec.id}`,
      title: dec.title,
      refresher: dec.refresher,
      question: dec.question,
      draft: dec.draft,
      draftChannel: dec.draftChannel,
      draftRecipient: dec.draftRecipient,
      bucket: "needs-you",
      clientSlug: client.slug,
      clientName: client.name,
      clientMonogram: client.monogram,
      origins: dec.agentId ? ["decisions", "paseo"] : ["decisions"],
      urgency: dec.urgency,
      timestamp: dec.createdAt ?? (dec.dueDate ? `${dec.dueDate}T12:00:00.000Z` : null),
      dueDate: dec.dueDate,
      overdue: overdueDays > 0,
      overdueDays,
      agentId: dec.agentId,
      agentShortId: dec.agentId ? dec.agentId.slice(0, 7) : null,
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
      trackedChannel: null,
      trackedKey: null,
      trackedState: null,
      canWake: Boolean(dec.agentId),
      canOpenThread: Boolean(dec.agentId),
    });
  }

  // 2. Live Paseo agents (joined to open-loops & tracked state.json)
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

    const client = resolveClientIdentity({
      rawClient: agent.labels.client ?? loop?.owner ?? null,
      cwd: agent.cwd,
      title: agent.title,
      routes: input.routes,
      aliases: cfg.clientAliases,
      hiddenClients: cfg.hiddenClients,
    });
    const combinedText = `${agent.title ?? ""} ${loop?.summary ?? ""}`;
    if (client.hidden || isPrivateText(combinedText)) continue;

    const ws = agent.workspaceId ? wsMap.get(agent.workspaceId) ?? null : null;
    const lastMs = parseIsoMs(agent.lastActivityAt ?? agent.updatedAt ?? agent.createdAt);
    const ageHours = lastMs ? (nowMs - lastMs) / 3_600_000 : 999;

    let bucket: DeskBucket;
    if (loop?.state === "needs-me") bucket = "needs-you";
    else if (agent.requiresAttention || agent.attentionReason === "permission" || agent.attentionReason === "error") {
      bucket = "needs-you";
    } else if (tracked?.state === "waiting") {
      bucket = "needs-you";
    } else if (agent.status === "running" || agent.status === "initializing" || agent.status === "idle") {
      bucket = "working";
    } else if (loop?.state === "parked-until") {
      bucket = "parked";
    } else if (loop?.state === "waiting-other" || tracked?.state === "client") {
      bucket = "waiting";
    } else if (loop?.state === "done" || tracked?.state === "done") {
      bucket = "done";
    } else if (
      agent.status === "closed" &&
      ageHours <= 48 &&
      ((agent.title ?? "").includes("[Auto-Draft]") ||
        (agent.title ?? "").toLowerCase().includes("urgent"))
    ) {
      bucket = "needs-you";
    } else if (tracked?.state === "working") {
      bucket = "working";
    } else {
      bucket = "waiting";
    }

    if (bucket === "done" && !includeDone) continue;

    const origins: DeskOrigin[] = ["paseo"];
    if (loop) origins.push("open-loop");
    if (tracked) origins.push(tracked.channel === "gmail" ? "gmail" : "whatsapp");

    const dueDate = loop?.due ?? null;
    const overdueDays = bucket !== "done" ? Math.max(0, diffDaysFromToday(dueDate, todayYmd)) : 0;
    const cleanTitle = (agent.title ?? "").trim() || `Thread ${agent.id.slice(0, 7)}`;

    const refresher =
      loop?.summary ??
      (agent.attentionReason === "permission"
        ? "Waiting for your permission inside Paseo."
        : agent.attentionReason === "error"
          ? "Agent hit an error and needs a look."
          : agent.status === "running"
            ? "Agent is actively running a turn."
            : tracked
              ? `Linked ${tracked.channel === "gmail" ? "Gmail" : "WhatsApp"} thread (${tracked.state}, read-only).`
              : "Prepared thread ready for review or follow-up.");

    const question =
      bucket === "needs-you"
        ? agent.attentionReason === "permission"
          ? "Approve or decline the pending request in this thread?"
          : cleanTitle.includes("[Auto-Draft]")
            ? "Approve the prepared draft, request edits, or dismiss?"
            : "Approve next step, edit instructions, or dismiss?"
        : null;

    items.push({
      id: `paseo:${agent.id}`,
      title: cleanTitle,
      refresher,
      question,
      draft: null,
      draftChannel: tracked?.channel === "gmail" ? "Email" : tracked?.channel === "wa" ? "WhatsApp" : null,
      draftRecipient: null,
      bucket,
      clientSlug: client.slug,
      clientName: client.name,
      clientMonogram: client.monogram,
      origins,
      urgency:
        overdueDays > 0 || agent.attentionReason === "permission" || cleanTitle.toLowerCase().includes("urgent")
          ? "high"
          : "normal",
      timestamp: agent.lastActivityAt ?? agent.updatedAt ?? agent.createdAt ?? tracked?.sinceIso ?? null,
      dueDate,
      overdue: overdueDays > 0,
      overdueDays,
      agentId: agent.id,
      agentShortId: agent.id.slice(0, 7),
      agentStatus: agent.status,
      agentArchived: false,
      requiresAttention: agent.requiresAttention,
      attentionReason: agent.attentionReason,
      workspaceId: agent.workspaceId,
      workspaceName: ws?.title ?? ws?.name ?? null,
      provider: agent.provider,
      loopId: loop?.id ?? null,
      loopState: loop?.state ?? null,
      loopSource: loop?.source ?? null,
      trackedChannel: tracked?.channel ?? null,
      trackedKey: tracked?.key ?? null,
      trackedState: tracked?.state ?? null,
      canWake: agent.status !== "running" && agent.status !== "initializing",
      canOpenThread: true,
    });
  }

  // 3. Remaining open-loops.md rows
  const seenSummaries = new Set<string>(items.map((i) => i.refresher.toLowerCase()));
  for (const loop of input.openLoops) {
    if (matchedLoopIds.has(loop.id)) continue;
    const bucket: DeskBucket =
      loop.state === "needs-me"
        ? "needs-you"
        : loop.state === "waiting-other"
          ? "waiting"
          : loop.state === "parked-until"
            ? "parked"
            : "done";
    if (bucket === "done" && !includeDone) continue;

    const client = resolveClientIdentity({
      rawClient: loop.owner,
      title: loop.summary,
      routes: input.routes,
      aliases: cfg.clientAliases,
      hiddenClients: cfg.hiddenClients,
    });
    if (client.hidden || isPrivateText(loop.summary)) continue;

    seenSummaries.add(loop.summary.toLowerCase());
    const overdueDays = bucket !== "done" ? Math.max(0, diffDaysFromToday(loop.due, todayYmd)) : 0;
    const origins: DeskOrigin[] = ["open-loop"];
    if (loop.source === "gmail") origins.push("gmail");
    if (loop.source === "wa") origins.push("whatsapp");

    items.push({
      id: `loop:${loop.id}`,
      title: deriveHeadline(loop.summary),
      refresher: loop.summary,
      question: bucket === "needs-you" ? "Approve follow-up, edit direction, or dismiss?" : null,
      draft: null,
      draftChannel: loop.source === "gmail" ? "Email" : loop.source === "wa" ? "WhatsApp" : loop.source,
      draftRecipient: null,
      bucket,
      clientSlug: client.slug,
      clientName: client.name,
      clientMonogram: client.monogram,
      origins,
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
      trackedChannel: loop.source === "gmail" ? "gmail" : loop.source === "wa" ? "wa" : null,
      trackedKey: null,
      trackedState: null,
      canWake: false,
      canOpenThread: false,
    });
  }

  // 4. Proactive radar queue items not already duplicated in open loops
  for (const pq of input.proactiveItems) {
    if (pq.kind === "calendar") continue; // Calendar items live in the dedicated Calendar tab
    if (seenSummaries.has(pq.summary.toLowerCase())) continue;
    const client = resolveClientIdentity({
      rawClient: pq.owner,
      title: pq.summary,
      routes: input.routes,
      aliases: cfg.clientAliases,
      hiddenClients: cfg.hiddenClients,
    });
    if (client.hidden || isPrivateText(`${pq.who ?? ""} ${pq.summary}`)) continue;
    seenSummaries.add(pq.summary.toLowerCase());

    const overdueDays = Math.max(0, diffDaysFromToday(pq.dueIso, todayYmd));
    items.push({
      id: `proactive:${pq.key}`,
      title: deriveHeadline(pq.summary),
      refresher: pq.who ? `${pq.who}: ${pq.summary}` : pq.summary,
      question: "Handle now, send edits to orchestrator, or dismiss?",
      draft: null,
      draftChannel: pq.source,
      draftRecipient: pq.who,
      bucket: "needs-you",
      clientSlug: client.slug,
      clientName: client.name,
      clientMonogram: client.monogram,
      origins: ["proactive"],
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
    const bucket: DeskBucket =
      st.state === "waiting"
        ? "needs-you"
        : st.state === "working"
          ? "working"
          : st.state === "done"
            ? "done"
            : "waiting";
    if (bucket === "done" && !includeDone) continue;

    const label = st.channel === "gmail" ? "Gmail" : "WhatsApp";
    const shortTid = st.threadId.replace(/@.+$/, "").slice(0, 10);
    const clientSlug = st.channel === "gmail" ? "tracked-mail" : "direct";
    const clientName = st.channel === "gmail" ? "Tracked Email" : "Direct Messages";
    const clientMonogram = st.channel === "gmail" ? "EM" : "DM";

    items.push({
      id: `state:${st.key}`,
      title: `${label} thread ${shortTid}`,
      refresher:
        st.state === "waiting"
          ? "Tracked thread is waiting on your reply (read-only)."
          : st.state === "client"
            ? "Waiting on external reply (read-only)."
            : "Tracked in active orchestrator queue (read-only).",
      question: bucket === "needs-you" ? "Ask orchestrator to draft a reply or dismiss?" : null,
      draft: null,
      draftChannel: label,
      draftRecipient: null,
      bucket,
      clientSlug,
      clientName,
      clientMonogram,
      origins: [st.channel === "gmail" ? "gmail" : "whatsapp"],
      urgency: "normal",
      timestamp: st.sinceIso,
      dueDate: null,
      overdue: false,
      overdueDays: 0,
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
      loopSource: null,
      trackedChannel: st.channel,
      trackedKey: st.key,
      trackedState: st.state,
      canWake: false,
      canOpenThread: false,
    });
  }

  // Sort cleanly: bucket -> explicit drafts & Paseo threads -> urgency/overdue -> newest
  items.sort((a, b) => {
    const br = bucketRank(a.bucket) - bucketRank(b.bucket);
    if (br !== 0) return br;
    const aHasDraft = a.draft ? 0 : 1;
    const bHasDraft = b.draft ? 0 : 1;
    if (aHasDraft !== bHasDraft) return aHasDraft - bHasDraft;
    if (a.canOpenThread !== b.canOpenThread) return a.canOpenThread ? -1 : 1;
    const ur = urgencyRank(a.urgency) - urgencyRank(b.urgency);
    if (ur !== 0) return ur;
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
    return (parseIsoMs(b.timestamp) ?? 0) - (parseIsoMs(a.timestamp) ?? 0);
  });

  // 6. Calendar holds & proposals
  const calendarProposals: CalendarProposal[] = [];
  const seenCal = new Set<string>();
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
    const ur = urgencyRank(a.urgency) - urgencyRank(b.urgency);
    if (ur !== 0) return ur;
    return (parseIsoMs(b.createdAt) ?? 0) - (parseIsoMs(a.createdAt) ?? 0);
  });

  // 7. Morning & afternoon briefs (loaded files + live synthesized desk brief)
  const needsItems = items.filter((i) => i.bucket === "needs-you");
  const workingItems = items.filter((i) => i.bucket === "working");
  const waitingItems = items.filter((i) => i.bucket === "waiting");
  const parkedItems = items.filter((i) => i.bucket === "parked");
  const overdueWaiting = [...waitingItems, ...parkedItems].filter((i) => i.overdue);

  const hour = now.getHours();
  const livePeriod: BriefCard["period"] = hour < 12 ? "morning" : "afternoon";
  const liveBullets: string[] = [];
  if (needsItems.length > 0) {
    const lead = needsItems[0];
    const leadLabel = lead.title.toLowerCase().startsWith(lead.clientName.toLowerCase())
      ? lead.title
      : `${lead.clientName}: ${lead.title}`;
    liveBullets.push(
      `${needsItems.length} decision${needsItems.length === 1 ? "" : "s"} waiting on you; top item is ${leadLabel}.`,
    );
  } else {
    liveBullets.push("Nothing waiting on your decision right now.");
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
    liveBullets.push(`${calendarProposals.length} calendar hold${calendarProposals.length === 1 ? "" : "s"} or proposal${calendarProposals.length === 1 ? "" : "s"} ready for review.`);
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
          ? `${needsItems.length} need you, ${workingItems.length} working, ${calendarProposals.length} calendar proposals.`
          : `All clear on decisions. ${workingItems.length} working, ${waitingItems.length + parkedItems.length} waiting.`,
      bullets: liveBullets,
      source: "synthesized",
    },
    ...input.fileBriefs
      .filter((b) => !isPrivateText(`${b.title} ${b.headline} ${b.bullets.join(" ")}`))
      .map((b) => ({ ...b, source: "file" as const })),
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
    if (item.bucket !== "done") c.totalActiveCount += 1;

    const itemMs = parseIsoMs(item.timestamp) ?? 0;
    const prevMs = parseIsoMs(c.latestActivityAt) ?? 0;
    if (itemMs >= prevMs) {
      c.latestActivityAt = item.timestamp ?? c.latestActivityAt;
      if (!c.latestSummary && item.bucket !== "done") c.latestSummary = item.title;
    }
    if (item.agentId && !c.latestAgentId) c.latestAgentId = item.agentId;
  }

  for (const cal of calendarProposals) {
    const c = ensureClient(cal.clientSlug, cal.clientName, cal.clientMonogram);
    c.calendarCount += 1;
  }

  const clients = Array.from(clientMap.values()).sort((a, b) => {
    if (b.needsYouCount !== a.needsYouCount) return b.needsYouCount - a.needsYouCount;
    if (b.workingCount !== a.workingCount) return b.workingCount - a.workingCount;
    if (b.calendarCount !== a.calendarCount) return b.calendarCount - a.calendarCount;
    return a.name.localeCompare(b.name);
  });

  const workspaceBadges: DeskSnapshot["workspaceBadges"] = {};
  for (const item of items) {
    if (!item.workspaceId || item.bucket === "done") continue;
    const badge = workspaceBadges[item.workspaceId] ?? {
      needsYou: 0,
      working: 0,
      waiting: 0,
      clientName: item.clientName,
    };
    if (item.bucket === "needs-you") badge.needsYou += 1;
    else if (item.bucket === "working") badge.working += 1;
    else badge.waiting += 1;
    workspaceBadges[item.workspaceId] = badge;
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
    orchestratorName: orchestrator?.title ?? null,
    counts: {
      needsYou: needsItems.length,
      working: workingItems.length,
      waiting: waitingItems.length,
      parked: parkedItems.length,
      openLoops: openLoopCount,
      calendar: calendarProposals.length,
      briefs: briefs.length,
      clients: clients.length,
    },
    items,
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
    sources: input.sources,
  };
}
