import type { RpcInput } from "@getpaseo/plugin";
import {
  execCommand,
  type PluginHandlerContext,
  type PluginSettings,
  type PluginSubscriptionContext,
} from "@getpaseo/plugin/server";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type {
  DeskSnapshot,
  deskHostSettings,
  deskPwaStatusRpc,
  deskRelayDecisionRpc,
  deskRetagRpc,
  deskSaveCanvasRpc,
  deskSearchRpc,
  deskSnapshotRpc,
  deskSyncRpc,
} from "../shared/contracts";
import { buildDeskSnapshot, type RawPaseoAgent, type RawPaseoWorkspace } from "./aggregator";
import { resolveClientIdentity } from "./clients";
import { loadRuntimeConfig, type DeskRuntimeConfig } from "./config";
import {
  loadCanvasState,
  loadClientOverrides,
  resolveOverridesPath,
  saveClientOverride,
  updateCanvasState,
} from "./overrides";
import {
  parseBriefsJsonOrMarkdown,
  parseCampaignRadarJson,
  parseExplicitDecisionsJson,
  parseGmailTriageLogJson,
  parseInboxFeedJson,
  parseOpenLoopsMarkdown,
  parseQueueItemsJson,
  parseRoutesYaml,
  parseTrackedStateJson,
  type InboxFeedRecord,
  type ParsedBriefRecord,
} from "./parsers";
import { relayDecisionToOrchestrator } from "./relay";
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
        briefsRes,
        clientOverrides,
        canvasState,
        live,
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
        readBriefsSafe(config.briefsPath),
        loadClientOverrides(),
        loadCanvasState(),
        paseoClient ? fetchLivePaseo(paseoClient) : Promise.resolve({ agents: [], workspaces: [] }),
      ]);

      // Use live inbox-feed.json as authoritative when present; fall back to append-only
      // gmail-triage-log.json only when inbox-feed.json is not configured/available so
      // archived Gmail threads are never resurrected from historical triage logs.
      const mergedInbox = inboxFile.ok
        ? parseInboxFeedJson(inboxFile.text)
        : triageFile.ok
          ? parseGmailTriageLogJson(triageFile.text)
          : [];

      const snapshot = buildDeskSnapshot({
        config,
        agents: live.agents,
        workspaces: live.workspaces,
        openLoops: loopsFile.ok ? parseOpenLoopsMarkdown(loopsFile.text) : [],
        trackedStates: stateFile.ok ? parseTrackedStateJson(stateFile.text) : [],
        routes: routesFile.ok ? parseRoutesYaml(routesFile.text) : [],
        explicitDecisions: decisionsFile.ok ? parseExplicitDecisionsJson(decisionsFile.text) : [],
        inboxMessages: mergedInbox,
        proactiveItems: proactiveFile.ok ? parseQueueItemsJson(proactiveFile.text, "items") : [],
        calendarProposals: calendarFile.ok
          ? parseQueueItemsJson(calendarFile.text, "proposals")
          : [],
        campaignAlerts: campaignFile.ok ? parseCampaignRadarJson(campaignFile.text) : [],
        fileBriefs: briefsRes.briefs,
        collectorWarnings: healthFile.ok ? parseCollectorWarnings(healthFile.text) : [],
        clientOverrides,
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

  async function relayDecision(
    input: RpcInput<typeof deskRelayDecisionRpc>,
    ctx: PluginHandlerContext,
  ) {
    latestPaseo = ctx.paseo;
    const config = await resolveCurrentConfig(settingsHandle);
    const live = await fetchLivePaseo(ctx.paseo);
    return relayDecisionToOrchestrator(input, live.agents, config, ctx.paseo);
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

  async function syncNow(_input: RpcInput<typeof deskSyncRpc>) {
    if (syncInFlight) return syncInFlight;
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
        const res = await execCommand(config.refreshCommand, [], { timeout: 45_000 });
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
      const targets: [string | null, string][] = [
        [config.openLoopsPath, "open-loops"],
        [config.stateJsonPath, "state"],
        [config.decisionsJsonPath, "decisions"],
        [config.inboxFeedPath, "inbox"],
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
      return relayDecisionToOrchestrator(
        rawInput as unknown as RpcInput<typeof deskRelayDecisionRpc>,
        live.agents,
        config,
        latestPaseo,
      );
    },
    syncNow: (force) => syncNow({ force }),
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
    retagClient,
    saveCanvas,
    syncNow,
    searchItems,
    watchChanges,
    getPwaStatus,
    dispose,
  };
}
