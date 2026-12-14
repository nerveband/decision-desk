import {
  useAgent,
  usePaseo,
  useRpc,
  useSettings,
  useSubscription,
  type PluginHostProps,
} from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import {
  deskDeviceSettings,
  deskParkIdeaRpc,
  deskRelayDecisionRpc,
  deskRetagRpc,
  deskSaveCanvasRpc,
  deskSnapshotRpc,
  deskSnoozeRpc,
  deskSyncRpc,
  deskUndismissRpc,
  deskWatchSub,
  type ArchiveDisposition,
  type CanvasNote,
  type DeskDeviceSettingsValues,
  type DeskItem,
  type RelayAction,
} from "../shared/contracts";

export const DEFAULT_DEVICE_PREFS: DeskDeviceSettingsValues = {
  defaultSection: "needs-you",
  viewMode: "split",
  chatPlacement: "inline",
  chatModalWide: true,
  enableKeyboardShortcuts: true,
  queuePaneWidth: 340,
  chatPaneWidth: 380,
  gridGroupBy: "client",
  showMediumSidebar: false,
  sidebarBadgeMode: "needs-you",
  workspaceBadgeMode: "actionable-only",
  chatFooterMode: "actionable-only",
  showInboxSidebarRow: false,
  showListTimes: true,
  showListTags: false,
  showListOriginIcons: true,
  showListClientName: true,
  showThreadTags: true,
  showRefresher: true,
  showDraftInline: true,
  showPreviewLinks: true,
  autoShowHtml: true,
  showSourceDetailsByDefault: false,
  defaultChatMode: "closed",
  hideFyiInbox: true,
  showDoneLoops: false,
  showBriefUpFront: true,
  lastSelectedBySection: {},
  lastExpandedBySection: {},
  lastSelectedInboxId: null,
  lastDeckSkippedBySection: {},
  lastClientFilter: "all",
  lastCalendarGroupMode: "due",
  lastBriefExpanded: true,
  lastBriefDetailsOpen: false,
  lastOldExpanded: false,
  lastMediumListOpen: false,
  lastShowAllRows: false,
  lastMovingQuietlyExpanded: false,
  lastCollapsedBursts: {},
};

export function useDeskPreferences(): DeskDeviceSettingsValues {
  const settings = useSettings(deskDeviceSettings);
  return useMemo(() => {
    if (settings.status === "ready") {
      return { ...DEFAULT_DEVICE_PREFS, ...settings.values };
    }
    return DEFAULT_DEVICE_PREFS;
  }, [settings]);
}

export function useDeskPreferencesControl() {
  const settings = useSettings(deskDeviceSettings);
  const values = useMemo(() => {
    if (settings.status === "ready") {
      return { ...DEFAULT_DEVICE_PREFS, ...settings.values };
    }
    return DEFAULT_DEVICE_PREFS;
  }, [settings]);

  async function patchPrefs(next: Partial<DeskDeviceSettingsValues>): Promise<boolean> {
    if (settings.status === "ready" || settings.status === "invalid") {
      return settings.save({ ...values, ...next }, settings.revision);
    }
    if (settings.status === "error") {
      const resetOk = await settings.reset();
      if (resetOk) await settings.reload();
    }
    return false;
  }

  return {
    prefs: values,
    patchPrefs,
    ready: settings.status === "ready" || settings.status === "invalid",
  };
}

/**
 * Offline-tolerant TanStack Query snapshot hook with live Paseo agent_update invalidation.
 * Keeps the last successful snapshot visible when reconnecting on mobile, and refreshes
 * immediately when an agent transitions between running and idle.
 */
export function useDeskSnapshot(hostId: string) {
  const prefs = useDeskPreferences();
  const paseo = usePaseo();
  const fetchSnapshot = useRpc(deskSnapshotRpc);
  const queryClient = useQueryClient();
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const queryKey = useMemo(
    () => ["decision-desk-snapshot", hostId, prefs.showDoneLoops],
    [hostId, prefs.showDoneLoops],
  );

  const scheduleInvalidate = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: ["decision-desk-snapshot", hostId] });
    }, 280);
  };

  useSubscription(deskWatchSub, {}, () => {
    scheduleInvalidate();
  });

  // Subscribe directly to live Paseo agent_update events so embedded AgentChat turns update instantly
  useEffect(() => {
    let unsub: (() => void) | undefined;
    try {
      if (paseo?.agents && typeof paseo.agents.subscribe === "function") {
        unsub = paseo.agents.subscribe(() => {
          scheduleInvalidate();
        });
      }
    } catch {
      // Optional live subscription on older hosts
    }
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      try {
        unsub?.();
      } catch {}
    };
  }, [paseo, hostId, queryClient]);

  const query = useQuery({
    queryKey,
    queryFn: () => fetchSnapshot({ includeDone: prefs.showDoneLoops }),
    staleTime: 10_000,
    gcTime: 1000 * 60 * 60 * 24,
    refetchInterval: 20_000,
    retry: 1,
    placeholderData: (prev, prevQuery) =>
      prevQuery?.queryKey?.[1] === hostId ? prev : undefined,
  });

  return {
    ...query,
    prefs,
    isStaleOffline: Boolean(query.data && (query.isError || query.data.stale)),
    staleReason: query.data?.staleReason ?? (query.isError ? "Reconnecting to Paseo host..." : null),
    refresh: () => queryClient.invalidateQueries({ queryKey: ["decision-desk-snapshot", hostId] }),
  };
}

/**
 * Reads live Paseo agent status directly from the client cache so sending a message
 * in embedded AgentChat flips Working state in 0 ms (before the daemon RPC round-trips).
 */
export function useLiveAgentStatus(
  agentId: string | null | undefined,
  _hostId: string,
  fallbackStatus: DeskItem["agentStatus"],
): DeskItem["agentStatus"] {
  const safeAgentId = agentId || "__decision_desk_no_agent__";
  const liveStatus = useAgent(safeAgentId, (agent) => agent.status);
  if (!agentId) return fallbackStatus;
  if (
    liveStatus === "initializing" ||
    liveStatus === "idle" ||
    liveStatus === "running" ||
    liveStatus === "error" ||
    liveStatus === "closed"
  ) {
    return liveStatus;
  }
  return fallbackStatus;
}

export interface RelayPayload {
  action: RelayAction;
  itemId: string;
  clientName: string;
  clientSlug?: string;
  title: string;
  note?: string;
  editedDraft?: string;
  reason?: string;
  customMessage?: string;
  account?: string;
  threadId?: string;
  draftId?: string;
  agentId?: string;
  channel?: string;
  modelHint?: string;
  disposition?: ArchiveDisposition;
  relatedIds?: string[];
  loopId?: string;
  trackedKey?: string;
}

export function useDeskActions() {
  const paseo = usePaseo();
  const relayRpc = useRpc(deskRelayDecisionRpc);
  const undismissRpc = useRpc(deskUndismissRpc);
  const retagRpc = useRpc(deskRetagRpc);
  const canvasRpc = useRpc(deskSaveCanvasRpc);
  const syncRpc = useRpc(deskSyncRpc);
  const snoozeRpc = useRpc(deskSnoozeRpc);
  const parkIdeaRpc = useRpc(deskParkIdeaRpc);

  async function relayDecision(input: RelayPayload) {
    return relayRpc(input);
  }

  async function undismissItems(keys: string[]) {
    return undismissRpc({ keys });
  }

  async function snoozeItems(input: { keys: string[]; untilIso: string | null; title?: string }) {
    return snoozeRpc(input);
  }

  async function parkIdea(input: {
    summary: string;
    owner?: string;
    dueDate: string;
    windowLabel?: string;
  }) {
    return parkIdeaRpc({
      summary: input.summary,
      owner: input.owner ?? "wavedepth",
      dueDate: input.dueDate,
      windowLabel: input.windowLabel,
    });
  }

  async function retagClient(input: {
    itemId: string;
    agentId?: string;
    threadId?: string;
    clientSlug: string;
    clientName?: string;
  }) {
    return retagRpc(input);
  }

  async function saveCanvasLayout(input: {
    positions?: Record<string, { x: number; y: number }>;
    notes?: CanvasNote[];
    reset?: boolean;
    saveLayoutAs?: string;
    loadLayoutId?: string;
    deleteLayoutId?: string;
    expectedLayoutId?: string | null;
    expectedRevision?: number;
  }) {
    return canvasRpc(input);
  }

  /** Fast sync by default; "full" also rebuilds the day brief (slower). */
  async function syncFeeds(force = false, mode: "fast" | "full" = "fast") {
    return syncRpc({ force, mode });
  }

  async function wakeAgent(item: DeskItem, customPrompt?: string): Promise<void> {
    if (!item.agentId || !item.canWake) {
      throw new Error("This item has no wakeable Paseo thread.");
    }
    const prompt =
      customPrompt?.trim() ||
      "Check current status and report in 2 lines what needs a decision next. Do not send external messages.";
    const handle = paseo.agents.ref(item.agentId);
    try {
      await handle.send(prompt, {
        activeTurnBehavior: "queue",
      } as Parameters<typeof handle.send>[1]);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/queue|activeTurnBehavior|unsupported/i.test(msg)) {
        await handle.send(prompt);
      } else {
        throw error;
      }
    }
  }

  async function archiveAgentConfirmed(item: DeskItem): Promise<void> {
    if (!item.agentId) throw new Error("No Paseo thread attached to archive.");
    await paseo.agents.ref(item.agentId).archive();
  }

  return {
    relayDecision,
    undismissItems,
    snoozeItems,
    parkIdea,
    retagClient,
    saveCanvasLayout,
    syncFeeds,
    wakeAgent,
    archiveAgentConfirmed,
  };
}

export function formatRelativeAge(iso: string | null): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const diffSec = Math.floor((Date.now() - ms) / 1000);
  if (diffSec < 0) {
    const daysAhead = Math.ceil(Math.abs(diffSec) / 86_400);
    return daysAhead <= 1 ? "tomorrow" : `in ${daysAhead}d`;
  }
  if (diffSec < 60) return "now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d`;
  return `${Math.floor(days / 30)}mo`;
}

/** "2026-12-15" -> "Dec 15" (adds the year when it isn't this year). */
export function formatDueShort(ymd: string | null | undefined): string {
  if (!ymd) return "";
  const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return ymd;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const label = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return d.getFullYear() === new Date().getFullYear() ? label : `${label}, ${d.getFullYear()}`;
}

export function greetingForHour(hour = new Date().getHours()): string {
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export function bucketLabel(bucket: DeskItem["bucket"]): string {
  switch (bucket) {
    case "needs-you":
      return "Needs you";
    case "working":
      return "Working";
    case "waiting":
      return "Waiting";
    case "parked":
      return "Parked";
    case "backlog":
      return "Backlog";
    case "done":
      return "Done";
  }
}

export function bucketColor(
  bucket: DeskItem["bucket"],
  overdue: boolean,
  theme: PluginHostProps["theme"],
): string {
  if (overdue) return theme.colors.statusDanger;
  switch (bucket) {
    case "needs-you":
      return theme.colors.statusWarning;
    case "working":
      return theme.colors.statusSuccess;
    case "waiting":
    case "parked":
    case "backlog":
    case "done":
      return theme.colors.foregroundMuted;
  }
}
