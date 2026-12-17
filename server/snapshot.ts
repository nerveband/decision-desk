import type { RpcInput } from "@getpaseo/plugin";
import {
  execCommand,
  type PluginHandlerContext,
  type PluginSettings,
  type PluginSubscriptionContext,
} from "@getpaseo/plugin/server";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  DeskSnapshot,
  deskHostSettings,
  deskParkIdeaRpc,
  deskPwaStatusRpc,
  deskRelayDecisionRpc,
  deskRetagRpc,
  deskSaveCanvasRpc,
  deskSearchRpc,
  deskSnapshotRpc,
  deskSnoozeRpc,
  deskSyncRpc,
  deskUndismissRpc,
} from "../shared/contracts";
import { buildDeskSnapshot, type RawPaseoAgent, type RawPaseoWorkspace } from "./aggregator";
import { resolveClientIdentity } from "./clients";
import { loadRuntimeConfig, type DeskRuntimeConfig } from "./config";
import {
  loadCanvasState,
  loadClientOverrides,
  loadDismissedKeys,
  loadSnoozedKeys,
  removeDismissedKeys,
  resolveOverridesPath,
  saveClientOverride,
  saveDismissedKeys,
  saveSnoozedKeys,
  updateCanvasState,
} from "./overrides";
import {
  parseBriefsJsonOrMarkdown,
  parseCampaignRadarJson,
  parseExplicitDecisionsJson,
  parseGmailTriageLogJson,
  parseInboxFeedExtras,
  parseInboxFeedJson,
  parseOpenLoopsMarkdown,
  parseQueueItemsJson,
  parseRoutesYaml,
  parseThreadContextJson,
  parseTrackedStateJson,
  type InboxFeedRecord,
  type ParsedBriefRecord,
} from "./parsers";
import { relayDecisionToOrchestrator } from "./relay";
import {
  claimStagedRevision,
  findStagedDecision,
  listStagedDecisions,
  mergeStagedWithSynced,
  parseStagedRef,
  releaseStagedClaim,
  reopenStagedDecision,
  resolveStagedByGmailThread,
  resolveStagedDecision,
  stagedAsDecisionsJson,
  stagedPathFor,
} from "./staged-store";
import { parseFeedReliability } from "../shared/reliability";
import { createPwaCompanionServer } from "./pwa/pwa-server";

const lastGoodSnapshots = new Map<string, DeskSnapshot>();
let syncInFlight: Promise<{ ok: boolean; ran: boolean; syncedAt: string; message: string }> | null =
  null;

async function readTextSafe(filePath: string | null): Promise<{ ok: boolean; text: string }> {
  if (!filePath) return { ok: false, text: "" };
  try {
    const text = await fsp.readFile(filePath, "utf8");
    return { ok: true, text };
  } catch {
    return { ok: false, text: "" };
  }
}

/** decision-desk-sync and send-and-archive write confirmed send receipts next to the inbox feed. */
function resolveReceiptsPath(inboxFeedPath: string | null): string | null {
  return inboxFeedPath ? path.join(path.dirname(inboxFeedPath), "send-receipts.json") : null;
}

async function readBriefsSafe(
  briefsPath: string | null,
): Promise<{ ok: boolean; briefs: ParsedBriefRecord[] }> {
  if (!briefsPath) return { ok: false, briefs: [] };
  try {
    const stat = await fsp.stat(briefsPath);
    if (stat.isFile()) {
      const text = await fsp.readFile(briefsPath, "utf8");
      return { ok: true, briefs: parseBriefsJsonOrMarkdown(text, path.basename(briefsPath)) };
    }
    if (stat.isDirectory()) {
      const entries = (await fsp.readdir(briefsPath))
        .filter((f) => f.endsWith(".md") || f.endsWith(".json"))
        .sort()
        .reverse()
        .slice(0, 6);
      const briefs: ParsedBriefRecord[] = [];
      for (const name of entries) {
        const text = await fsp.readFile(path.join(briefsPath, name), "utf8");
        briefs.push(...parseBriefsJsonOrMarkdown(text, name.replace(/\.(md|json)$/, "")));
      }
      return { ok: true, briefs };
    }
  } catch {
    // Optional briefs source
  }
  return { ok: false, briefs: [] };
}

function parseCollectorWarnings(rawText: string): string[] {
  if (!rawText) return [];
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object") return [];
    const warnings: string[] = [];
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (v && typeof v === "object") {
        const rec = v as Record<string, unknown>;
        if (rec.ok === false || rec.status === "error" || rec.status === "down") {
          const msg = typeof rec.error === "string" ? rec.error : "needs attention";
          warnings.push(`${k}: ${msg}`);
        }
      }
    }
    return warnings;
  } catch {
    return [];
  }
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

function normalizeAgentStatus(value: unknown): RawPaseoAgent["status"] {
  if (
    value === "initializing" ||
    value === "idle" ||
    value === "running" ||
    value === "error" ||
    value === "closed"
  ) {
    return value;
  }
  return "closed";
}

export async function fetchLivePaseo(paseo: PluginHandlerContext["paseo"]): Promise<{
  agents: RawPaseoAgent[];
  workspaces: RawPaseoWorkspace[];
}> {
  try {
    const [agentRes, wsRes] = await Promise.all([
      paseo.agents.list({
        scope: "active",
        page: { limit: 200 },
      } as Parameters<typeof paseo.agents.list>[0]),
      paseo.workspaces.list({
        page: { limit: 200 },
      } as Parameters<typeof paseo.workspaces.list>[0]),
    ]);

    const rawAgents = Array.isArray(agentRes?.entries) ? agentRes.entries : [];
    const agents: RawPaseoAgent[] = rawAgents
      .map((entry) => {
        const outer = entry as unknown as Record<string, unknown>;
        const a = (
          outer.agent && typeof outer.agent === "object" ? outer.agent : outer
        ) as Record<string, unknown>;
        const id = asString(a.id) ?? asString(a.agentId) ?? "";
        const pendingPermissions = Array.isArray(a.pendingPermissions) ? a.pendingPermissions : [];
        const hasPendingPerm = pendingPermissions.length > 0;
        return {
          id,
          workspaceId: asString(a.workspaceId),
          title: asString(a.title) ?? asString(a.name),
          status: normalizeAgentStatus(a.status),
          cwd: asString(a.cwd),
          provider: asString(a.provider),
          createdAt: asString(a.createdAt),
          updatedAt: asString(a.updatedAt),
          lastActivityAt:
            asString(a.lastActivityAt) ??
            asString(a.attentionTimestamp) ??
            asString(a.updatedAt) ??
            asString(a.createdAt),
          archivedAt: asString(a.archivedAt),
          background: Boolean(a.background) || Boolean(a.internal),
          requiresAttention: Boolean(a.requiresAttention) || hasPendingPerm,
          attentionReason: asString(a.attentionReason) ?? (hasPendingPerm ? "permission" : null),
          labels: asStringRecord(a.labels),
          metadata:
            a.metadata && typeof a.metadata === "object" && !Array.isArray(a.metadata)
              ? (a.metadata as Record<string, unknown>)
              : undefined,
        };
      })
      .filter((a) => a.id.length > 0);

    const rawWs = Array.isArray(wsRes?.entries) ? wsRes.entries : [];
    const workspaces: RawPaseoWorkspace[] = rawWs
      .map((entry) => {
        const w = entry as unknown as Record<string, unknown>;
        const id = asString(w.id) ?? asString(w.workspaceId) ?? "";
        const rawLabels = Array.isArray(w.labels) ? w.labels : [];
        const labels = rawLabels
          .map((l) =>
            typeof l === "string"
              ? l
              : typeof (l as { name?: unknown })?.name === "string"
                ? String((l as { name: string }).name)
                : "",
          )
          .filter(Boolean);
        return {
          id,
          name: asString(w.name) ?? asString(w.title) ?? id,
          title: asString(w.title),
          directory: asString(w.directory) ?? asString(w.cwd),
          status: asString(w.status),
          labels,
        };
      })
      .filter((w) => w.id.length > 0);

    return { agents, workspaces };
  } catch (err) {
    console.error("[decision-desk] Failed to list live Paseo entities:", err);
    return { agents: [], workspaces: [] };
  }
}

async function resolveCurrentConfig(
  settingsHandle: PluginSettings<typeof deskHostSettings.schema>,
): Promise<DeskRuntimeConfig> {
  try {
    const state = await settingsHandle.read();
    return loadRuntimeConfig(state.status === "ready" ? state.values : null);
  } catch {
    return loadRuntimeConfig(null);
  }
}

function mergeInboxFeeds(
  primary: readonly InboxFeedRecord[],
  fallbackTriage: readonly InboxFeedRecord[],
): InboxFeedRecord[] {
  const map = new Map<string, InboxFeedRecord>();
  for (const m of fallbackTriage) {
    const key = m.threadId ? `tid:${m.threadId.toLowerCase()}` : m.id;
    map.set(key, m);
  }
  for (const m of primary) {
    const key = m.threadId ? `tid:${m.threadId.toLowerCase()}` : m.id;
    map.set(key, m);
  }
  return Array.from(map.values());
}

export function createDeskHandlers(
  settingsHandle: PluginSettings<typeof deskHostSettings.schema>,
) {
  const activeDisposers = new Set<() => void>();
  let latestPaseo: PluginHandlerContext["paseo"] | null = null;

  async function buildSnapshotCore(
    includeDone: boolean,
    paseoClient: PluginHandlerContext["paseo"] | null,
  ): Promise<DeskSnapshot> {
    const cacheKey = includeDone ? "done" : "active";
    try {
      const config = await resolveCurrentConfig(settingsHandle);
      const [
        loopsFile,
        stateFile,
        routesFile,
        decisionsFile,
        inboxFile,
        triageFile,
        proactiveFile,
        calendarFile,
        campaignFile,
        healthFile,
        receiptsFile,
        briefsRes,
        clientOverrides,
        dismissedKeys,
        snoozedKeys,
        canvasState,
        live,
        stagedRes,
      ] = await Promise.all([
        readTextSafe(config.openLoopsPath),
        readTextSafe(config.stateJsonPath),
        readTextSafe(config.routesYamlPath),
        readTextSafe(config.decisionsJsonPath),
        readTextSafe(config.inboxFeedPath),
        readTextSafe(config.gmailTriageLogPath),
        readTextSafe(config.proactiveQueuePath),
        readTextSafe(config.calendarProposalsPath),
        readTextSafe(config.campaignRadarPath),
        readTextSafe(config.collectorHealthPath),
        readTextSafe(resolveReceiptsPath(config.inboxFeedPath)),
        readBriefsSafe(config.briefsPath),
        loadClientOverrides(),
        loadDismissedKeys(),
        loadSnoozedKeys(),
        loadCanvasState(),
        paseoClient ? fetchLivePaseo(paseoClient) : Promise.resolve({ agents: [], workspaces: [] }),
        listStagedDecisions(stagedPathFor(config.decisionsJsonPath)).then(
          (items) => ({ items, error: null as string | null }),
          (err) => ({ items: [], error: err instanceof Error ? err.message : String(err) }),
        ),
      ]);

      // Use live inbox-feed.json as authoritative when present; fall back to append-only
      // gmail-triage-log.json only when inbox-feed.json is not configured/available so
      // archived Gmail threads are never resurrected from historical triage logs.
      const mergedInbox = inboxFile.ok
        ? parseInboxFeedJson(inboxFile.text)
        : triageFile.ok
          ? parseGmailTriageLogJson(triageFile.text)
          : [];
      const threadContext = inboxFile.ok ? parseThreadContextJson(inboxFile.text) : {};
      const feedExtras = inboxFile.ok
        ? parseInboxFeedExtras(inboxFile.text)
        : { lastDecisions: {}, lifecycleStats: null, dailyForecast: null, calendarEvents: [] };

      const snapshot = buildDeskSnapshot({
        config,
        agents: live.agents,
        workspaces: live.workspaces,
        openLoops: loopsFile.ok ? parseOpenLoopsMarkdown(loopsFile.text) : [],
        trackedStates: stateFile.ok ? parseTrackedStateJson(stateFile.text) : [],
        threadContext,
        lastDecisions: feedExtras.lastDecisions,
        lifecycleStats: feedExtras.lifecycleStats,
        dailyForecast: feedExtras.dailyForecast,
        calendarEvents: feedExtras.calendarEvents,
        routes: routesFile.ok ? parseRoutesYaml(routesFile.text) : [],
        explicitDecisions: mergeStagedWithSynced(
          parseExplicitDecisionsJson(stagedAsDecisionsJson(stagedRes.items)),
          decisionsFile.ok ? parseExplicitDecisionsJson(decisionsFile.text) : [],
        ),
        inboxMessages: mergedInbox,
        proactiveItems: proactiveFile.ok ? parseQueueItemsJson(proactiveFile.text, "items") : [],
        calendarProposals: calendarFile.ok
          ? parseQueueItemsJson(calendarFile.text, "proposals")
          : [],
        campaignAlerts: campaignFile.ok ? parseCampaignRadarJson(campaignFile.text) : [],
        fileBriefs: briefsRes.briefs,
        collectorWarnings: [
          // An unreadable staged store must show up, not look like an empty desk.
          ...(stagedRes.error ? [`Staged decisions could not be read: ${stagedRes.error}`] : []),
          ...(healthFile.ok ? parseCollectorWarnings(healthFile.text) : []),
        ],
        clientOverrides,
        dismissedKeys,
        snoozedKeys,
        canvasState,
        sources: {
          configLoaded: config.configLoaded,
          paseoAgentsCount: live.agents.length,
          openLoopsLoaded: loopsFile.ok,
          stateJsonLoaded: stateFile.ok,
          inboxLoaded: inboxFile.ok || triageFile.ok,
          calendarLoaded: calendarFile.ok,
          proactiveLoaded: proactiveFile.ok,
          decisionsLoaded: decisionsFile.ok,
          briefsLoaded: briefsRes.ok,
          canRefreshNow: Boolean(config.refreshCommand),
        },
        options: {
          includeDone,
        },
      });

      snapshot.reliability = inboxFile.ok
        ? parseFeedReliability(inboxFile.text, receiptsFile.ok ? receiptsFile.text : null)
        : null;

      lastGoodSnapshots.set(cacheKey, snapshot);
      return snapshot;
    } catch (err) {
      console.error("[decision-desk] Snapshot build failed, using cached fallback:", err);
      const cached = lastGoodSnapshots.get(cacheKey);
      if (cached) {
        return {
          ...cached,
          stale: true,
          staleReason: err instanceof Error ? err.message : "Snapshot refresh failed",
        };
      }
      throw err;
    }
  }

  async function getSnapshot(
    input: RpcInput<typeof deskSnapshotRpc>,
    ctx: PluginHandlerContext,
  ): Promise<DeskSnapshot> {
    latestPaseo = ctx.paseo;
    return buildSnapshotCore(Boolean(input.includeDone), ctx.paseo);
  }

  function collectClearedKeys(input: RpcInput<typeof deskRelayDecisionRpc>): string[] {
    const keys = new Set<string>();
    const addWithVariants = (val?: string | null) => {
      const k = (val ?? "").trim();
      if (!k) return;
      keys.add(k);
      const m = /^(proactive|whatsapp|imessage|slack|gmail|drafts|cal|loop|state):(.+)$/i.exec(k);
      const bare = m?.[2]?.trim() ?? k;
      if (bare && bare !== k) keys.add(bare);
      if (/^[0-9a-f]{12,32}$/i.test(bare)) {
        const low = bare.toLowerCase();
        keys.add(low);
        for (const pref of ["proactive", "whatsapp", "imessage", "slack", "gmail", "drafts", "cal"]) {
          keys.add(`${pref}:${low}`);
        }
      }
    };
    addWithVariants(input.itemId);
    if (input.itemId.startsWith("paseo:")) {
      addWithVariants(input.agentId);
    }
    addWithVariants(input.threadId);
    addWithVariants(input.draftId);
    if (input.loopId) {
      addWithVariants(input.loopId);
      addWithVariants(`loop:${input.loopId}`);
    }
    if (input.trackedKey) {
      addWithVariants(input.trackedKey);
      addWithVariants(`state:${input.trackedKey}`);
    }
    for (const rel of input.relatedIds ?? []) addWithVariants(rel);
    return Array.from(keys);
  }

  const APPROVE_ACTIONS = new Set(["approve", "approve_close", "approve_wait"]);

  async function stagedStorePath(config?: DeskRuntimeConfig): Promise<string> {
    return stagedPathFor((config ?? (await resolveCurrentConfig(settingsHandle))).decisionsJsonPath);
  }

  function relayRefusal(message: string) {
    return {
      ok: false,
      orchestratorId: null,
      orchestratorName: null,
      relayedAt: new Date().toISOString(),
      messageSent: "",
      error: message,
    };
  }

  /**
   * Staged items are acted on by exact id and revision only (never by related ids). Approve first claims the
   * exact version the user saw under the store lock, so it can't be approved twice or after it changed.
   */
  async function relayWithStaged(
    input: RpcInput<typeof deskRelayDecisionRpc>,
    agents: RawPaseoAgent[],
    config: DeskRuntimeConfig,
    paseo: PluginHandlerContext["paseo"],
  ) {
    const ref = parseStagedRef(input.itemId);
    if (!ref) return relayDecisionToOrchestrator(input, agents, config, paseo);
    const storePath = await stagedStorePath(config);
    if (APPROVE_ACTIONS.has(input.action)) {
      const claim = await claimStagedRevision(storePath, input.itemId);
      if (!claim.ok) {
        return relayRefusal(
          claim.reason === "changed"
            ? "This item changed since you opened it. Review the new version, then approve again."
            : claim.reason === "cleared"
              ? "This item was already approved or cleared."
              : "This staged item no longer exists.",
        );
      }
      const res = await relayDecisionToOrchestrator(input, agents, config, paseo, claim.rec, claim.superseded);
      if (!res.ok) await releaseStagedClaim(storePath, claim.rec, claim.superseded).catch(() => {});
      return res;
    }
    const rec = await findStagedDecision(storePath, input.itemId);
    if (rec && rec.status !== "open" && input.action === "edit") {
      return relayRefusal("This item was already approved or cleared.");
    }
    if (!rec) {
      return input.action === "dismiss"
        ? { ...relayRefusal(""), ok: true, savedLocally: true, error: undefined }
        : relayRefusal("This staged item no longer exists.");
    }
    return relayDecisionToOrchestrator(input, agents, config, paseo, rec);
  }

  /** Throws when the clear could not be saved, so the desk never reports a clear that didn't stick. */
  async function persistDismissalIfCleared(
    input: RpcInput<typeof deskRelayDecisionRpc>,
  ): Promise<void> {
    const clearsQueue =
      input.action === "dismiss" ||
      input.action === "approve_close" ||
      input.action === "approve_wait" ||
      input.action === "approve" ||
      input.action === "archive_email";
    if (!clearsQueue) return;
    const outcome = input.action === "dismiss" ? "dismissed" : input.action === "archive_email" ? "done" : "approved";
    const ref = parseStagedRef(input.itemId);
    if (ref) {
      // Staged items are cleared at the source only. Their status governs visibility, so no dismissal keys
      // (which could hide sibling items on the same thread).
      await resolveStagedDecision(await stagedStorePath(), ref.id, outcome, { kind: "desk" });
      return;
    }
    if (input.draftId && input.threadId) {
      await resolveStagedByGmailThread(await stagedStorePath(), input.account, input.threadId, outcome);
    }
    const keys = collectClearedKeys(input);
    if (keys.length === 0) return;
    await saveDismissedKeys({ keys, action: input.action, title: input.title });
  }

  function persistFailure(err: unknown) {
    console.error("[decision-desk] Failed to save clear:", err);
    return relayRefusal(`Could not save this in Decision Desk: ${err instanceof Error ? err.message : String(err)}`);
  }

  async function relayDecision(
    input: RpcInput<typeof deskRelayDecisionRpc>,
    ctx: PluginHandlerContext,
  ) {
    latestPaseo = ctx.paseo;
    const config = await resolveCurrentConfig(settingsHandle);
    const live = await fetchLivePaseo(ctx.paseo);
    if (input.action === "dismiss") {
      // Persist the dismissal first so tapping Dismiss never bounces back even if the orchestrator is busy.
      try {
        await persistDismissalIfCleared(input);
      } catch (err) {
        return persistFailure(err);
      }
      const res = await relayWithStaged(input, live.agents, config, ctx.paseo);
      // Saved here but nothing reached a thread: say so, instead of claiming it was relayed.
      return res.ok ? res : { ...res, ok: true, savedLocally: true, error: undefined };
    }
    const res = await relayWithStaged(input, live.agents, config, ctx.paseo);
    if (res.ok) {
      try {
        await persistDismissalIfCleared(input);
      } catch (err) {
        return { ...res, error: `Sent, but could not clear it from the desk: ${err instanceof Error ? err.message : String(err)}` };
      }
    }
    return res;
  }

  /** Undo: removes desk dismissal keys and reopens staged items the desk dismissed (never approved ones). */
  async function undismissItems(input: RpcInput<typeof deskUndismissRpc>) {
    const stagedRefs = input.keys.filter((k) => parseStagedRef(k));
    const otherKeys = input.keys.filter((k) => !parseStagedRef(k));
    let removed = otherKeys.length ? await removeDismissedKeys(otherKeys) : 0;
    let allReopened = true;
    if (stagedRefs.length) {
      const storePath = await stagedStorePath();
      const seen = new Set<string>();
      for (const ref of stagedRefs) {
        const id = parseStagedRef(ref)!.id;
        if (seen.has(id)) continue;
        seen.add(id);
        if (await reopenStagedDecision(storePath, ref)) removed++;
        else allReopened = false;
      }
    }
    // A staged item that was approved (or changed) can't be undone here; report it instead of faking success.
    return { ok: allReopened, removed };
  }

  async function snoozeItems(input: RpcInput<typeof deskSnoozeRpc>) {
    await saveSnoozedKeys({
      keys: input.keys,
      untilIso: input.untilIso,
      title: input.title,
    });
    return {
      ok: true,
      count: input.keys.length,
      untilIso: input.untilIso,
    };
  }

  async function parkIdea(input: RpcInput<typeof deskParkIdeaRpc>) {
    const config = await resolveCurrentConfig(settingsHandle);
    const cleanSummary = input.summary.replace(/\s+/g, " ").replace(/\|/g, "/").trim().slice(0, 220);
    const cleanOwner =
      input.owner
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .slice(0, 32) || "wavedepth";
    const dueDate = input.dueDate.trim();
    const label = input.windowLabel?.trim() || dueDate;
    const summaryLine = `[Parked] ${cleanSummary}`;

    const cliCandidates = [
      path.join(os.homedir(), ".local", "bin", "open-loops"),
      "open-loops",
    ];
    for (const bin of cliCandidates) {
      try {
        const res = await execCommand(
          bin,
          [
            "add",
            "--state",
            "parked-until",
            "--owner",
            cleanOwner,
            "--due",
            dueDate,
            "--source",
            "manual",
            summaryLine,
          ],
          { timeout: 10_000 },
        );
        const match = /OL-\d+/.exec(res.stdout || "");
        return {
          ok: true,
          id: match ? match[0] : null,
          dueDate,
          message: `Parked for ${label}. Back to deep work.`,
        };
      } catch {
        // Try next candidate or file fallback
      }
    }

    if (config.openLoopsPath) {
      try {
        const existing = await fsp.readFile(config.openLoopsPath, "utf8").catch(() => "");
        let maxNum = 0;
        for (const m of existing.matchAll(/\|\s*OL-(\d+)\s*\|/g)) {
          const n = Number(m[1]);
          if (Number.isFinite(n) && n > maxNum) maxNum = n;
        }
        const nextId = `OL-${String(maxNum + 1).padStart(4, "0")}`;
        const row = `| ${nextId} | parked-until | ${cleanOwner} | ${dueDate} | - | manual | ${summaryLine} |\n`;
        await fsp.appendFile(config.openLoopsPath, row, "utf8");
        return {
          ok: true,
          id: nextId,
          dueDate,
          message: `Parked for ${label}. Back to deep work.`,
        };
      } catch (err) {
        return {
          ok: false,
          id: null,
          dueDate,
          message: err instanceof Error ? err.message : "Could not write parked item.",
        };
      }
    }

    return {
      ok: false,
      id: null,
      dueDate,
      message: "Open loops ledger is not configured on this host.",
    };
  }

  async function retagClient(
    input: RpcInput<typeof deskRetagRpc>,
    ctx: PluginHandlerContext,
  ) {
    const config = await resolveCurrentConfig(settingsHandle);
    const resolved = resolveClientIdentity({
      rawClient: input.clientSlug,
      aliases: config.clientAliases,
      hiddenClients: [],
    });
    const finalName = input.clientName?.trim() || resolved.name;
    const keys = [input.itemId, input.agentId, input.threadId].filter(
      (v): v is string => typeof v === "string" && v.trim().length > 0,
    );
    await saveClientOverride({
      keys,
      slug: resolved.slug,
      name: finalName,
    });

    let updatedAgentLabel = false;
    if (input.agentId && input.agentId.trim()) {
      try {
        await ctx.paseo.agents
          .ref(input.agentId)
          .setMetadata({ "decision-desk.client": resolved.slug });
        updatedAgentLabel = true;
      } catch {
        // Optional metadata capability on older hosts
      }
      try {
        await execCommand(
          "paseo",
          ["agent", "update", input.agentId, "--label", `client=${resolved.slug}`],
          { timeout: 10_000 },
        );
        updatedAgentLabel = true;
      } catch {
        // Local override file already persisted even if CLI update unavailable
      }
    }

    return {
      ok: true,
      clientSlug: resolved.slug,
      clientName: finalName,
      updatedAgentLabel,
    };
  }

  async function saveCanvas(input: RpcInput<typeof deskSaveCanvasRpc>) {
    const state = await updateCanvasState(input);
    return {
      ok: !state.rejectedStale,
      rejectedStale: state.rejectedStale,
      revision: state.revision,
      count: Object.keys(state.positions).length + state.notes.length,
      activeLayoutId: state.activeLayoutId,
      activeLayoutName: state.activeLayoutName,
      positions: state.positions,
      notes: state.notes,
      savedLayouts: state.savedLayouts,
    };
  }

  async function syncNow(input: RpcInput<typeof deskSyncRpc>) {
    if (syncInFlight) return syncInFlight;
    const mode = input.mode ?? "fast";
    const run = (async () => {
      const config = await resolveCurrentConfig(settingsHandle);
      const syncedAt = new Date().toISOString();
      if (!config.refreshCommand) {
        return {
          ok: true,
          ran: false,
          syncedAt,
          message: "Reloaded local snapshot (no external refreshCommand configured).",
        };
      }
      try {
        // decision-desk-sync --fast: parallel channel sync (~3.5s). "full" also rebuilds the brief (~3 min).
        const isDeskSync = path.basename(config.refreshCommand) === "decision-desk-sync";
        const args = isDeskSync ? (mode === "full" ? ["--refresh-brief"] : ["--fast"]) : [];
        const res = await execCommand(config.refreshCommand, args, {
          timeout: mode === "full" ? 240_000 : 30_000,
        });
        return {
          ok: true,
          ran: true,
          syncedAt: new Date().toISOString(),
          message: (res.stdout || "Synced inbox and drafts.").trim().slice(0, 220),
        };
      } catch (err) {
        return {
          ok: false,
          ran: true,
          syncedAt: new Date().toISOString(),
          message: err instanceof Error ? err.message : String(err),
        };
      }
    })();

    syncInFlight = run;
    try {
      return await run;
    } finally {
      syncInFlight = null;
    }
  }

  async function searchItems(input: RpcInput<typeof deskSearchRpc>, ctx: PluginHandlerContext) {
    const snap = lastGoodSnapshots.get("active") ?? (await getSnapshot({ includeDone: false }, ctx));
    const q = input.query.trim().toLowerCase();
    const results: Array<{
      id: string;
      identifier: string;
      title: string;
      subtitle?: string;
      url: string;
      text: string;
      resourceType: string;
    }> = [];

    const matches = (haystack: string) => !q || haystack.toLowerCase().includes(q);

    for (const msg of snap.inboxMessages) {
      const hay = `${msg.clientName} ${msg.fromName} ${msg.subject} ${msg.snippet} ${msg.channel}`;
      if (!matches(hay)) continue;
      const lines = [
        `Channel: ${msg.channel}`,
        `Client: ${msg.clientName}`,
        `From: ${msg.fromName}${msg.fromAddress ? ` <${msg.fromAddress}>` : ""}`,
        `Subject: ${msg.subject}`,
        msg.account ? `Account: ${msg.account}` : "",
        msg.threadId ? `Thread ID: ${msg.threadId}` : "",
        "",
        msg.bodyText.slice(0, 2500),
      ];
      if (msg.draft) {
        lines.push("", `Staged outgoing draft (${msg.draft.id}):`, msg.draft.bodyText.slice(0, 1500));
      }
      results.push({
        id: msg.id,
        identifier: msg.channel.toUpperCase(),
        title: msg.subject,
        subtitle: `${msg.clientName} · ${msg.fromName}`,
        url: `https://decision-desk.local/inbox/${encodeURIComponent(msg.id)}`,
        text: lines.filter(Boolean).join("\n"),
        resourceType: msg.draft ? "email-with-draft" : msg.channel,
      });
      if (results.length >= 16) break;
    }

    for (const item of snap.items) {
      if (results.length >= 24) break;
      const hay = `${item.clientName} ${item.title} ${item.refresher} ${item.bucket} ${item.loopId ?? ""}`;
      if (!matches(hay)) continue;
      const lines = [
        `Client: ${item.clientName}`,
        `Status: ${item.bucket}`,
        `Title: ${item.title}`,
        `Refresher: ${item.refresher}`,
        item.question ? `Decision question: ${item.question}` : "",
        item.dueDate ? `Due: ${item.dueDate}` : "",
        item.draft ? `\nStaged draft:\n${item.draft}` : "",
      ];
      results.push({
        id: item.id,
        identifier: item.loopId ?? item.bucket.toUpperCase(),
        title: item.title,
        subtitle: `${item.clientName} · ${item.bucket}`,
        url: `https://decision-desk.local/item/${encodeURIComponent(item.id)}`,
        text: lines.filter(Boolean).join("\n"),
        resourceType: "decision",
      });
    }

    return { items: results };
  }

  function watchChanges(
    _input: unknown,
    ctx: PluginSubscriptionContext<{ type: "changed"; source: string; at: string }>,
  ): void {
    latestPaseo = ctx.paseo;
    if (ctx.signal.aborted) return;

    const watchers: fs.FSWatcher[] = [];
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let interval: ReturnType<typeof setInterval> | null = null;
    let unsubscribeAgents: (() => void) | null = null;
    let closed = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      activeDisposers.delete(cleanup);
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      if (interval) {
        clearInterval(interval);
        interval = null;
      }
      if (unsubscribeAgents) {
        try {
          unsubscribeAgents();
        } catch {}
        unsubscribeAgents = null;
      }
      for (const w of watchers) {
        try {
          w.close();
        } catch {}
      }
      watchers.length = 0;
    };

    activeDisposers.add(cleanup);
    ctx.signal.addEventListener("abort", cleanup, { once: true });
    if (ctx.signal.aborted) {
      cleanup();
      return;
    }

    const emit = (source: string) => {
      if (closed || ctx.signal.aborted) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        if (closed || ctx.signal.aborted) return;
        void ctx.push({ type: "changed", source, at: new Date().toISOString() }).catch(() => {});
      }, 450);
    };

    void resolveCurrentConfig(settingsHandle).then((config) => {
      if (closed || ctx.signal.aborted) return;
      try {
        fs.mkdirSync(path.dirname(stagedPathFor(config.decisionsJsonPath)), { recursive: true });
      } catch {}
      const targets: [string | null, string][] = [
        [config.openLoopsPath, "open-loops"],
        [config.stateJsonPath, "state"],
        [config.decisionsJsonPath, "decisions"],
        [stagedPathFor(config.decisionsJsonPath), "staged"],
        [config.inboxFeedPath, "inbox"],
        [resolveReceiptsPath(config.inboxFeedPath), "receipts"],
        [config.gmailTriageLogPath, "gmail-triage"],
        [config.proactiveQueuePath, "proactive"],
        [config.calendarProposalsPath, "calendar"],
        [config.briefsPath, "briefs"],
        [resolveOverridesPath(), "overrides"],
      ];
      const watchedDirs = new Map<string, Set<string>>();
      for (const [filePath, label] of targets) {
        if (!filePath) continue;
        const dir = path.dirname(filePath);
        const base = path.basename(filePath);
        let set = watchedDirs.get(dir);
        if (!set) {
          set = new Set();
          watchedDirs.set(dir, set);
        }
        set.add(`${base}:${label}`);
      }
      for (const [dir, entries] of watchedDirs.entries()) {
        if (closed || ctx.signal.aborted) break;
        try {
          if (!fs.existsSync(dir)) continue;
          const watcher = fs.watch(dir, (_ev, filename) => {
            if (!filename) {
              emit("local-feed");
              return;
            }
            for (const entry of entries) {
              const [base, label] = entry.split(":");
              if (filename === base) {
                emit(label);
                break;
              }
            }
          });
          watcher.on("error", () => {});
          watchers.push(watcher);
        } catch {
          // Ignore unavailable directories
        }
      }
      if (closed || ctx.signal.aborted) cleanup();
    });

    try {
      unsubscribeAgents = ctx.paseo.agents.subscribe(() => {
        emit("agent-update");
      });
    } catch {
      // Optional live agent event stream
    }

    interval = setInterval(() => {
      if (closed || ctx.signal.aborted) {
        cleanup();
        return;
      }
      void ctx.push({ type: "changed", source: "tick", at: new Date().toISOString() }).catch(() => {});
    }, 30_000);

    if (ctx.signal.aborted) cleanup();
  }

  const pwaServer = createPwaCompanionServer({
    getSnapshot: (includeDone) => buildSnapshotCore(includeDone, latestPaseo),
    relayDecision: async (rawInput) => {
      if (!latestPaseo) {
        return {
          ok: false,
          orchestratorId: null,
          orchestratorName: null,
          relayedAt: new Date().toISOString(),
          messageSent: "",
          error: "Open Decision Desk once in Paseo so the daemon connection is active.",
        };
      }
      const config = await resolveCurrentConfig(settingsHandle);
      const live = await fetchLivePaseo(latestPaseo);
      const typedInput = rawInput as unknown as RpcInput<typeof deskRelayDecisionRpc>;
      const res = await relayWithStaged(typedInput, live.agents, config, latestPaseo);
      if (res.ok) {
        await persistDismissalIfCleared(typedInput);
      }
      return res;
    },
    syncNow: (force) => syncNow({ force, mode: "fast" }),
  });

  const syncPwaFromConfig = async () => {
    const cfg = await resolveCurrentConfig(settingsHandle);
    return pwaServer.syncConfig(cfg.pwa);
  };

  void syncPwaFromConfig().catch(() => {});

  let unsubHostSettings: (() => void) | null = null;
  try {
    if (typeof settingsHandle.subscribe === "function") {
      unsubHostSettings = settingsHandle.subscribe(() => {
        void syncPwaFromConfig().catch(() => {});
      });
    }
  } catch {
    // Optional live settings subscription
  }

  async function getPwaStatus(
    input: RpcInput<typeof deskPwaStatusRpc>,
    ctx: PluginHandlerContext,
  ) {
    latestPaseo = ctx.paseo;
    if (input?.sync) {
      return syncPwaFromConfig();
    }
    return pwaServer.getStatus();
  }

  function dispose() {
    for (const d of Array.from(activeDisposers)) {
      d();
    }
    if (unsubHostSettings) {
      try {
        unsubHostSettings();
      } catch {}
      unsubHostSettings = null;
    }
    void pwaServer.stop();
  }

  return {
    getSnapshot,
    relayDecision,
    undismissItems,
    snoozeItems,
    parkIdea,
    retagClient,
    saveCanvas,
    syncNow,
    searchItems,
    watchChanges,
    getPwaStatus,
    dispose,
  };
}
