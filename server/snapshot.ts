import type { RpcInput } from "@getpaseo/plugin";
import type {
  PluginHandlerContext,
  PluginSettings,
  PluginSubscriptionContext,
} from "@getpaseo/plugin/server";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type {
  DeskSnapshot,
  deskHostSettings,
  deskRelayDecisionRpc,
  deskSnapshotRpc,
} from "../shared/contracts";
import { buildDeskSnapshot, type RawPaseoAgent, type RawPaseoWorkspace } from "./aggregator";
import { loadRuntimeConfig, type DeskRuntimeConfig } from "./config";
import {
  parseBriefsJsonOrMarkdown,
  parseCampaignRadarJson,
  parseExplicitDecisionsJson,
  parseOpenLoopsMarkdown,
  parseQueueItemsJson,
  parseRoutesYaml,
  parseTrackedStateJson,
  type ParsedBriefRecord,
} from "./parsers";
import { relayDecisionToOrchestrator } from "./relay";

let lastGoodSnapshot: DeskSnapshot | null = null;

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

export function createDeskHandlers(
  settingsHandle: PluginSettings<typeof deskHostSettings.schema>,
) {
  async function getSnapshot(
    input: RpcInput<typeof deskSnapshotRpc>,
    ctx: PluginHandlerContext,
  ): Promise<DeskSnapshot> {
    try {
      const config = await resolveCurrentConfig(settingsHandle);
      const [
        loopsFile,
        stateFile,
        routesFile,
        decisionsFile,
        proactiveFile,
        calendarFile,
        campaignFile,
        healthFile,
        briefsRes,
        live,
      ] = await Promise.all([
        readTextSafe(config.openLoopsPath),
        readTextSafe(config.stateJsonPath),
        readTextSafe(config.routesYamlPath),
        readTextSafe(config.decisionsJsonPath),
        readTextSafe(config.proactiveQueuePath),
        readTextSafe(config.calendarProposalsPath),
        readTextSafe(config.campaignRadarPath),
        readTextSafe(config.collectorHealthPath),
        readBriefsSafe(config.briefsPath),
        fetchLivePaseo(ctx.paseo),
      ]);

      const snapshot = buildDeskSnapshot({
        config,
        agents: live.agents,
        workspaces: live.workspaces,
        openLoops: loopsFile.ok ? parseOpenLoopsMarkdown(loopsFile.text) : [],
        trackedStates: stateFile.ok ? parseTrackedStateJson(stateFile.text) : [],
        routes: routesFile.ok ? parseRoutesYaml(routesFile.text) : [],
        explicitDecisions: decisionsFile.ok ? parseExplicitDecisionsJson(decisionsFile.text) : [],
        proactiveItems: proactiveFile.ok ? parseQueueItemsJson(proactiveFile.text, "items") : [],
        calendarProposals: calendarFile.ok
          ? parseQueueItemsJson(calendarFile.text, "proposals")
          : [],
        campaignAlerts: campaignFile.ok ? parseCampaignRadarJson(campaignFile.text) : [],
        fileBriefs: briefsRes.briefs,
        collectorWarnings: healthFile.ok ? parseCollectorWarnings(healthFile.text) : [],
        sources: {
          configLoaded: config.configLoaded,
          paseoAgentsCount: live.agents.length,
          openLoopsLoaded: loopsFile.ok,
          stateJsonLoaded: stateFile.ok,
          calendarLoaded: calendarFile.ok,
          proactiveLoaded: proactiveFile.ok,
          decisionsLoaded: decisionsFile.ok,
          briefsLoaded: briefsRes.ok,
        },
        options: {
          includeDone: Boolean(input.includeDone),
        },
      });

      lastGoodSnapshot = snapshot;
      return snapshot;
    } catch (err) {
      console.error("[decision-desk] Snapshot build failed, using cached fallback:", err);
      if (lastGoodSnapshot) return lastGoodSnapshot;
      throw err;
    }
  }

  async function relayDecision(
    input: RpcInput<typeof deskRelayDecisionRpc>,
    ctx: PluginHandlerContext,
  ) {
    const config = await resolveCurrentConfig(settingsHandle);
    const live = await fetchLivePaseo(ctx.paseo);
    return relayDecisionToOrchestrator(input, live.agents, config, ctx.paseo);
  }

  function watchChanges(
    _input: unknown,
    ctx: PluginSubscriptionContext<{ type: "changed"; source: string; at: string }>,
  ): void {
    const watchers: fs.FSWatcher[] = [];
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;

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
        [config.proactiveQueuePath, "proactive"],
        [config.calendarProposalsPath, "calendar"],
        [config.briefsPath, "briefs"],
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
    });

    const interval = setInterval(() => {
      if (closed || ctx.signal.aborted) return;
      void ctx.push({ type: "changed", source: "tick", at: new Date().toISOString() }).catch(() => {});
    }, 30_000);

    ctx.signal.addEventListener(
      "abort",
      () => {
        closed = true;
        if (debounceTimer) clearTimeout(debounceTimer);
        clearInterval(interval);
        for (const w of watchers) {
          try {
            w.close();
          } catch {}
        }
      },
      { once: true },
    );
  }

  return { getSnapshot, relayDecision, watchChanges };
}
