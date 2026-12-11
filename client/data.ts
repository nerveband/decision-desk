import {
  usePaseo,
  useRpc,
  useSettings,
  useSubscription,
  type PluginHostProps,
} from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import {
  deskDeviceSettings,
  deskRelayDecisionRpc,
  deskSnapshotRpc,
  deskSyncRpc,
  deskWatchSub,
  type DeskDeviceSettingsValues,
  type DeskItem,
  type RelayAction,
} from "../shared/contracts";

export const DEFAULT_DEVICE_PREFS: DeskDeviceSettingsValues = {
  defaultSection: "needs-you",
  showDoneLoops: false,
  hideFyiInbox: true,
  autoShowHtml: true,
};

export function useDeskPreferences(): DeskDeviceSettingsValues {
  const settings = useSettings(deskDeviceSettings);
  return useMemo(() => {
    if (settings.status === "ready") return settings.values;
    return DEFAULT_DEVICE_PREFS;
  }, [settings]);
}

/**
 * Offline-tolerant TanStack Query snapshot hook:
 * keeps the last successful snapshot visible when reconnecting or offline on mobile.
 */
export function useDeskSnapshot(hostId: string) {
  const prefs = useDeskPreferences();
  const fetchSnapshot = useRpc(deskSnapshotRpc);
  const queryClient = useQueryClient();

  const queryKey = useMemo(
    () => ["decision-desk-snapshot", hostId, prefs.showDoneLoops],
    [hostId, prefs.showDoneLoops],
  );

  useSubscription(deskWatchSub, {}, () => {
    void queryClient.invalidateQueries({ queryKey: ["decision-desk-snapshot", hostId] });
  });

  const query = useQuery({
    queryKey,
    queryFn: () => fetchSnapshot({ includeDone: prefs.showDoneLoops }),
    staleTime: 15_000,
    gcTime: 1000 * 60 * 60 * 24,
    refetchInterval: 25_000,
    retry: 1,
    placeholderData: (prev) => prev,
  });

  return {
    ...query,
    prefs,
    isStaleOffline: Boolean(query.data && query.isError),
    refresh: () => queryClient.invalidateQueries({ queryKey: ["decision-desk-snapshot", hostId] }),
  };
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
}

export function useDeskActions() {
  const paseo = usePaseo();
  const relayRpc = useRpc(deskRelayDecisionRpc);
  const syncRpc = useRpc(deskSyncRpc);

  async function relayDecision(input: RelayPayload) {
    return relayRpc(input);
  }

  async function syncFeeds(force = false) {
    return syncRpc({ force });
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

  return { relayDecision, syncFeeds, wakeAgent, archiveAgentConfirmed };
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
    case "done":
      return theme.colors.foregroundMuted;
  }
}
