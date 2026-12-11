import {
  useActionHandler,
  useActionScope,
  type PluginScreenProps,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { DeskItem, DeskSection, InboxChannel, InboxMessage } from "../shared/contracts";
import {
  ArchiveConfirmModal,
  BriefSummaryCard,
  CalendarProposalCard,
  DecisionCard,
  DeskButton,
  OrchestratorChatModal,
  QueueRow,
  RelaySheetModal,
  StartTaskModal,
  type RelayTarget,
  type StartTaskSeed,
} from "./components";
import {
  bucketColor,
  formatRelativeAge,
  greetingForHour,
  useDeskActions,
  useDeskSnapshot,
  useLiveAgentStatus,
  type RelayPayload,
} from "./data";
import { InboxMessageCard, InboxQueueRow } from "./inbox-components";
import {
  ArchiveEmailModal,
  ClientFilterModal,
  CustomizeViewModal,
  RetagClientModal,
  type ArchiveEmailTarget,
  type RetagTarget,
} from "./modals";
import { WorkingPulseIndicator } from "./motion";

const MAX_DEFAULT_ROWS = 10;

const SUPPORTS_ACTION_HOOKS =
  typeof useActionScope === "function" && typeof useActionHandler === "function";

function DeskKeyboardShortcuts({
  onNext,
  onPrev,
  onStartTask,
}: {
  onNext: () => void;
  onPrev: () => void;
  onStartTask: () => void;
}) {
  const deskScope = useActionScope("decision-desk");
  useActionHandler("item.next", onNext, { scope: deskScope });
  useActionHandler("item.prev", onPrev, { scope: deskScope });
  useActionHandler("task.start", onStartTask, { scope: deskScope });
  return null;
}

function itemMatchesQuery(item: DeskItem, q: string): boolean {
  if (!q) return true;
  const hay = [
    item.title,
    item.clientName,
    item.clientSlug,
    item.refresher,
    item.question,
    item.draft,
    item.draftRecipient,
    item.sourceBodyText,
    item.sourceAccount,
    item.loopId,
    item.trackedChannel,
    ...item.tags,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

function inboxMatchesQuery(msg: InboxMessage, q: string): boolean {
  if (!q) return true;
  const hay = [
    msg.subject,
    msg.clientName,
    msg.clientSlug,
    msg.fromName,
    msg.fromAddress,
    msg.snippet,
    msg.bodyText,
    msg.draft?.bodyText,
    msg.channel,
    ...msg.tags,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

function MediumQueueChip({
  label,
  sublabel,
  selected,
  working,
  dotColor,
  theme,
  onPress,
}: {
  label: string;
  sublabel: string;
  selected: boolean;
  working: boolean;
  dotColor: string;
  theme: PluginScreenProps["theme"];
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${sublabel}: ${label}`}
      onPress={onPress}
      style={({ pressed }) => ({
        maxWidth: 230,
        minHeight: 48,
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 12,
        backgroundColor: selected ? theme.colors.surface2 : theme.colors.surface1,
        borderWidth: 1,
        borderColor: selected ? theme.colors.accent : theme.colors.border,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      {working ? (
        <WorkingPulseIndicator color={dotColor} size={6} />
      ) : (
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: dotColor }} />
      )}
      <View style={{ flexShrink: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          style={{
            color: theme.colors.foreground,
            fontSize: 13,
            fontWeight: selected ? "600" : "500",
          }}
        >
          {label}
        </Text>
        <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
          {sublabel}
        </Text>
      </View>
    </Pressable>
  );
}

function MediumQueueItemChip({
  item,
  hostId,
  selected,
  theme,
  onPress,
}: {
  item: DeskItem;
  hostId: string;
  selected: boolean;
  theme: PluginScreenProps["theme"];
  onPress: () => void;
}) {
  const liveStatus = useLiveAgentStatus(item.agentId, hostId, item.agentStatus);
  const working =
    liveStatus === "running" ||
    liveStatus === "initializing" ||
    (!item.agentId && item.bucket === "working");
  return (
    <MediumQueueChip
      label={item.title}
      sublabel={item.clientName}
      selected={selected}
      working={working}
      dotColor={bucketColor(working ? "working" : item.bucket, item.overdue, theme)}
      theme={theme}
      onPress={onPress}
    />
  );
}

export function DeskHomeScreen({
  theme,
  host,
  layout,
  params,
  openScreen,
  navigation,
}: PluginScreenProps) {
  const toast = useToast();
  const { data, isLoading, isStaleOffline, error, prefs, refresh } = useDeskSnapshot(host.id);
  const { relayDecision, retagClient, syncFeeds, wakeAgent, archiveAgentConfirmed } =
    useDeskActions();

  const initialSection = (params.section as DeskSection | undefined) ?? prefs.defaultSection;
  const [section, setSection] = useState<DeskSection>(initialSection);
  const [clientFilter, setClientFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [inboxChannelFilter, setInboxChannelFilter] = useState<"all" | "drafts" | InboxChannel>(
    "all",
  );
  const [showFyi, setShowFyi] = useState<boolean>(!prefs.hideFyiInbox);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedInboxId, setSelectedInboxId] = useState<string | null>(null);
  const [showAllRows, setShowAllRows] = useState(false);
  const [mediumListOpen, setMediumListOpen] = useState(false);
  const [containerWidth, setContainerWidth] = useState(0);

  const [relayTarget, setRelayTarget] = useState<RelayTarget | null>(null);
  const [archiveEmailTarget, setArchiveEmailTarget] = useState<ArchiveEmailTarget | null>(null);
  const [retagTarget, setRetagTarget] = useState<RetagTarget | null>(null);
  const [clientsModalOpen, setClientsModalOpen] = useState(false);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [relaying, setRelaying] = useState(false);
  const [retagging, setRetagging] = useState(false);
  const [handedOff, setHandedOff] = useState<Record<string, string>>({});
  const [clearedKeys, setClearedKeys] = useState<Record<string, true>>({});
  const [showHandled, setShowHandled] = useState(false);
  const refreshTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    return () => {
      for (const t of refreshTimersRef.current) clearTimeout(t);
    };
  }, []);

  const [startSeed, setStartSeed] = useState<StartTaskSeed | null>(null);
  const [bossChatOpen, setBossChatOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const [archiveTarget, setArchiveTarget] = useState<DeskItem | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [wakingId, setWakingId] = useState<string | null>(null);

  useEffect(() => {
    if (params.section) {
      setSection(params.section as DeskSection);
    }
  }, [params.section]);

  useEffect(() => {
    if (params.startTask === "1") {
      setStartSeed({ title: params.taskTitle ?? "" });
    }
  }, [params.startTask, params.taskTitle]);

  useEffect(() => {
    setShowAllRows(false);
  }, [section, clientFilter, inboxChannelFilter, searchQuery]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const isItemCleared = (i: DeskItem): boolean => {
    if (showHandled) return false;
    return Boolean(
      clearedKeys[i.id.toLowerCase()] ||
        (i.sourceThreadId && clearedKeys[i.sourceThreadId.toLowerCase()]) ||
        (i.draftId && clearedKeys[i.draftId.toLowerCase()]),
    );
  };

  const isInboxCleared = (m: InboxMessage): boolean => {
    if (showHandled) return false;
    return Boolean(
      clearedKeys[m.id.toLowerCase()] ||
        (m.threadId && clearedKeys[m.threadId.toLowerCase()]) ||
        (m.draft?.id && clearedKeys[m.draft.id.toLowerCase()]),
    );
  };

  const filteredItems = useMemo(() => {
    const items = (data?.items ?? []).filter((i) => !isItemCleared(i));
    const byClient =
      clientFilter === "all" ? items : items.filter((i) => i.clientSlug === clientFilter);
    const bySection = (() => {
      switch (section) {
        case "needs-you":
          return byClient.filter((i) => i.bucket === "needs-you");
        case "working":
          return byClient.filter((i) => i.bucket === "working");
        case "waiting":
          return byClient.filter((i) => i.bucket === "waiting" || i.bucket === "parked");
        case "open-loops":
          return byClient.filter((i) => Boolean(i.loopId));
        default:
          return [];
      }
    })();
    return normalizedQuery
      ? bySection.filter((i) => itemMatchesQuery(i, normalizedQuery))
      : bySection;
  }, [data, section, clientFilter, normalizedQuery, clearedKeys, showHandled]);

  const filteredInbox = useMemo(() => {
    const all = (data?.inboxMessages ?? []).filter((m) => !isInboxCleared(m));
    return all.filter((m) => {
      if (clientFilter !== "all" && m.clientSlug !== clientFilter) return false;
      if (!showFyi && m.bucket === "fyi" && !m.draft) return false;
      if (inboxChannelFilter === "drafts" && !m.draft) return false;
      if (inboxChannelFilter !== "all" && inboxChannelFilter !== "drafts" && m.channel !== inboxChannelFilter) {
        return false;
      }
      if (normalizedQuery && !inboxMatchesQuery(m, normalizedQuery)) return false;
      return true;
    });
  }, [data, clientFilter, showFyi, inboxChannelFilter, normalizedQuery, clearedKeys, showHandled]);

  const filteredCalendar = useMemo(() => {
    const all = (data?.calendarProposals ?? []).filter(
      (c) => showHandled || !clearedKeys[c.id.toLowerCase()],
    );
    return all.filter((c) => {
      if (clientFilter !== "all" && c.clientSlug !== clientFilter) return false;
      if (!normalizedQuery) return true;
      const hay = [c.summary, c.clientName, c.who, c.proposedTime].filter(Boolean).join(" ").toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [data, clientFilter, normalizedQuery, clearedKeys, showHandled]);

  const filteredBriefs = useMemo(() => {
    const all = data?.briefs ?? [];
    if (!normalizedQuery) return all;
    return all.filter((b) =>
      [b.title, b.headline, ...b.bullets].join(" ").toLowerCase().includes(normalizedQuery),
    );
  }, [data, normalizedQuery]);

  const selectedItem = useMemo(() => {
    if (filteredItems.length === 0) return null;
    return filteredItems.find((i) => i.id === selectedId) ?? filteredItems[0];
  }, [filteredItems, selectedId]);

  const selectedInbox = useMemo(() => {
    if (filteredInbox.length === 0) return null;
    return filteredInbox.find((m) => m.id === selectedInboxId) ?? filteredInbox[0];
  }, [filteredInbox, selectedInboxId]);

  // Live Paseo agent status for mobile thumb bar Approve lock
  const selectedItemLiveStatus = useLiveAgentStatus(
    selectedItem?.agentId,
    host.id,
    selectedItem?.agentStatus ?? null,
  );
  const selectedItemWorking = Boolean(
    selectedItem &&
      (wakingId === selectedItem.id ||
        selectedItemLiveStatus === "running" ||
        selectedItemLiveStatus === "initializing" ||
        (!selectedItem.agentId && selectedItem.bucket === "working")),
  );

  const selectedInboxLiveStatus = useLiveAgentStatus(
    selectedInbox?.linkedAgentId,
    host.id,
    null,
  );
  const selectedInboxWorking =
    selectedInboxLiveStatus === "running" || selectedInboxLiveStatus === "initializing";

  const visibleRows = showAllRows ? filteredItems : filteredItems.slice(0, MAX_DEFAULT_ROWS);
  const visibleInboxRows = showAllRows ? filteredInbox : filteredInbox.slice(0, MAX_DEFAULT_ROWS);

  function selectNextItem() {
    if (section === "inbox") {
      if (filteredInbox.length === 0) return;
      const idx = filteredInbox.findIndex((m) => m.id === selectedInbox?.id);
      const next = filteredInbox[(idx + 1) % filteredInbox.length];
      if (next) setSelectedInboxId(next.id);
      return;
    }
    if (filteredItems.length === 0) return;
    const idx = filteredItems.findIndex((i) => i.id === selectedItem?.id);
    const next = filteredItems[(idx + 1) % filteredItems.length];
    if (next) setSelectedId(next.id);
  }

  function selectPrevItem() {
    if (section === "inbox") {
      if (filteredInbox.length === 0) return;
      const idx = filteredInbox.findIndex((m) => m.id === selectedInbox?.id);
      const prev = filteredInbox[(idx - 1 + filteredInbox.length) % filteredInbox.length];
      if (prev) setSelectedInboxId(prev.id);
      return;
    }
    if (filteredItems.length === 0) return;
    const idx = filteredItems.findIndex((i) => i.id === selectedItem?.id);
    const prev = filteredItems[(idx - 1 + filteredItems.length) % filteredItems.length];
    if (prev) setSelectedId(prev.id);
  }

  async function handleRelaySend(payload: RelayPayload) {
    setRelaying(true);
    try {
      const res = await relayDecision(payload);
      if (!res.ok) {
        toast.error(res.error ?? "Could not reach orchestrator agent.");
        return;
      }
      const badgeText =
        payload.action === "archive_email"
          ? "Email archive · relayed"
          : payload.action === "approve_close"
            ? "Sent & closed · relayed"
            : payload.action === "approve_wait"
              ? "Sent, archived & tracking reply"
              : payload.action === "approve"
                ? "Approved · relayed"
                : payload.action === "edit"
                  ? "Edits relayed"
                  : payload.action === "start_task"
                    ? "Task started · relayed"
                    : payload.action === "draft_reply"
                      ? "Draft requested"
                      : "Dismissed · relayed";
      setHandedOff((prev) => ({ ...prev, [payload.itemId]: badgeText }));

      // Optimistically clear handled items from active queues right away
      const clearsQueue =
        payload.action === "approve_close" ||
        payload.action === "approve_wait" ||
        payload.action === "approve" ||
        payload.action === "archive_email" ||
        payload.action === "dismiss";
      if (clearsQueue) {
        const nextCleared: Record<string, true> = {};
        for (const k of [payload.itemId, payload.threadId, payload.draftId]) {
          if (k && k.trim()) nextCleared[k.trim().toLowerCase()] = true;
        }
        setClearedKeys((prev) => ({ ...prev, ...nextCleared }));
      }

      setRelayTarget(null);
      setArchiveEmailTarget(null);
      setStartSeed(null);
      toast.show(
        clearsQueue
          ? `Sent to ${res.orchestratorName ?? "orchestrator"} · cleared from queue`
          : `Sent to ${res.orchestratorName ?? "orchestrator"}`,
        { variant: "success" },
      );
      await refresh();
      // Catch up after orchestrator finishes send-and-archive + feed prune
      for (const delay of [4000, 12000]) {
        const t = setTimeout(() => {
          void refresh();
        }, delay);
        refreshTimersRef.current.push(t);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to relay decision.");
    } finally {
      setRelaying(false);
    }
  }

  async function handleRetag(input: {
    itemId: string;
    agentId?: string;
    threadId?: string;
    clientSlug: string;
    clientName?: string;
  }) {
    setRetagging(true);
    try {
      const res = await retagClient(input);
      if (!res.ok) {
        toast.error(res.error ?? "Could not change client tag.");
        return;
      }
      setRetagTarget(null);
      toast.show(`Moved to ${input.clientName ?? input.clientSlug}`, { variant: "success" });
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to change client tag.");
    } finally {
      setRetagging(false);
    }
  }

  async function handleSyncPress() {
    setSyncing(true);
    try {
      if (data?.sources.canRefreshNow) {
        const res = await syncFeeds(true);
        if (!res.ok) {
          toast.error(res.message);
        } else {
          toast.show(res.message, { variant: "success" });
        }
      }
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sync failed.");
    } finally {
      setSyncing(false);
    }
  }

  async function handleWake(item: DeskItem) {
    setWakingId(item.id);
    try {
      await wakeAgent(item);
      toast.show(`Woke ${item.clientName} thread`, { variant: "success" });
      void refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not wake thread.");
    } finally {
      setWakingId(null);
    }
  }

  async function handleConfirmArchive(item: DeskItem) {
    setArchiving(true);
    try {
      await archiveAgentConfirmed(item);
      toast.show("Archived Paseo thread", { variant: "success" });
      setArchiveTarget(null);
      void refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not archive thread.");
    } finally {
      setArchiving(false);
    }
  }

  async function copyRunningList() {
    if (!data?.runningList.plainText) return;
    try {
      await copyText(data.runningList.plainText);
      toast.show("Copied running list", { variant: "success" });
    } catch {
      toast.error("Could not copy running list.");
    }
  }

  // 3-tier measured responsive layout:
  // - Mobile (<680px content): sticky bottom thumb bar, card over queue
  // - Medium (680-1019px content, e.g. 1117px desktop window beside Paseo sidebar):
  //   spacious single-column focus view with compact queue switcher rail above card
  // - Wide (>=1020px content, e.g. 1440px+ desktop): roomy 2-column Glasshouse split
  const isMobile = layout.compact || (containerWidth > 0 && containerWidth < 680);
  const isWide = !isMobile && (containerWidth === 0 || containerWidth >= 1020);
  const isMedium = !isMobile && !isWide;

  const handledCount = Object.keys(handedOff).length;
  const liveNeedsCount = (data?.items ?? []).filter(
    (i) => i.bucket === "needs-you" && !isItemCleared(i),
  ).length;
  const liveInboxCount = (data?.inboxMessages ?? []).filter(
    (m) => (m.bucket !== "fyi" || Boolean(m.draft)) && !isInboxCleared(m),
  ).length;

  const sectionPills: { id: DeskSection; label: string; count: number }[] = [
    { id: "needs-you", label: "Needs you", count: data ? liveNeedsCount : 0 },
    { id: "inbox", label: "Inbox", count: data ? liveInboxCount : 0 },
    { id: "working", label: "Working", count: data?.counts.working ?? 0 },
    {
      id: "waiting",
      label: "Waiting",
      count: (data?.counts.waiting ?? 0) + (data?.counts.parked ?? 0),
    },
    { id: "calendar", label: "Calendar", count: data?.counts.calendar ?? 0 },
    { id: "briefs", label: "Briefs", count: data?.counts.briefs ?? 0 },
    { id: "open-loops", label: "Open loops", count: data?.counts.openLoops ?? 0 },
  ];

  const showMobileDecisionThumbBar =
    isMobile && section === "needs-you" && Boolean(selectedItem);
  const showMobileInboxThumbBar =
    isMobile && section === "inbox" && Boolean(selectedInbox);
  const hasMobileThumbBar = showMobileDecisionThumbBar || showMobileInboxThumbBar;

  const greetingName = data?.userName?.trim() || "";
  const activeClientLabel =
    clientFilter === "all"
      ? "Clients"
      : data?.clients.find((c) => c.slug === clientFilter)?.name ?? clientFilter;

  const activeItemIndex = selectedItem
    ? Math.max(0, filteredItems.findIndex((i) => i.id === selectedItem.id))
    : 0;
  const activeInboxIndex = selectedInbox
    ? Math.max(0, filteredInbox.findIndex((m) => m.id === selectedInbox.id))
    : 0;

  return (
    <View
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      onLayout={(e) => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 0 && Math.abs(w - containerWidth) > 8) {
          setContainerWidth(w);
        }
      }}
    >
      {SUPPORTS_ACTION_HOOKS ? (
        <DeskKeyboardShortcuts
          onNext={selectNextItem}
          onPrev={selectPrevItem}
          onStartTask={() => setStartSeed({})}
        />
      ) : null}
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingHorizontal: isMobile ? 16 : isMedium ? 24 : 36,
          paddingTop: isMobile ? 14 : 26,
          paddingBottom: hasMobileThumbBar ? 104 : 48,
          gap: 14,
          maxWidth: isMedium ? 860 : 1220,
          width: "100%",
          alignSelf: "center",
        }}
      >
        {/* Top Greeting + Quick Action Row */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <View style={{ flex: 1, minWidth: 180 }}>
            <Text
              style={{
                color: theme.colors.foreground,
                fontSize: isMobile ? 26 : isMedium ? 30 : 34,
                fontWeight: "300",
                lineHeight: isMobile ? 32 : isMedium ? 36 : 40,
              }}
            >
              {greetingForHour()}
              {greetingName ? "," : ""}
            </Text>
            {greetingName ? (
              <Text
                style={{
                  color: theme.colors.foregroundMuted,
                  fontSize: isMobile ? 26 : isMedium ? 30 : 34,
                  fontWeight: "300",
                  lineHeight: isMobile ? 32 : isMedium ? 36 : 40,
                }}
              >
                {greetingName}
              </Text>
            ) : null}
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <DeskButton
              label="Start task"
              icon="Sparkles"
              primary
              theme={theme}
              onPress={() => setStartSeed({})}
            />
            {data?.orchestratorId ? (
              <DeskButton
                label={isMobile ? "Boss" : data.orchestratorName ?? "Orchestrator"}
                icon="MessageSquare"
                theme={theme}
                onPress={() => setBossChatOpen(true)}
              />
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Sync Decision Desk"
              disabled={syncing}
              onPress={() => void handleSyncPress()}
              style={({ pressed }) => ({
                minHeight: 44,
                paddingHorizontal: 12,
                borderRadius: 11,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface1,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                opacity: syncing ? 0.5 : pressed ? 0.75 : 1,
              })}
            >
              <Icon name="RefreshCw" size={15} color={theme.colors.foregroundMuted} />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "500" }}>
                {syncing
                  ? "Syncing..."
                  : data?.generatedAt
                    ? formatRelativeAge(data.generatedAt)
                    : "Sync"}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Offline / stale cache banner */}
        {isStaleOffline ? (
          <View
            style={{
              paddingHorizontal: 14,
              paddingVertical: 10,
              borderRadius: 12,
              backgroundColor: theme.colors.surface2,
              borderWidth: 1,
              borderColor: theme.colors.statusWarning,
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
            }}
          >
            <Icon name="WifiOff" size={16} color={theme.colors.statusWarning} />
            <Text style={{ color: theme.colors.foreground, fontSize: 14, flex: 1 }}>
              Showing cached snapshot while reconnecting.
            </Text>
          </View>
        ) : null}

        {/* Section pills */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
        >
          {sectionPills.map((pill) => {
            const active = section === pill.id;
            return (
              <Pressable
                key={pill.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setSection(pill.id)}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  minHeight: 44,
                  paddingHorizontal: 14,
                  borderRadius: 999,
                  backgroundColor: active ? theme.colors.accent : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: active ? theme.colors.accent : theme.colors.border,
                  opacity: pressed ? 0.85 : 1,
                })}
              >
                <Text
                  style={{
                    color: active ? "#FFFFFF" : theme.colors.foreground,
                    fontSize: 14,
                    fontWeight: active ? "600" : "500",
                  }}
                >
                  {pill.label}
                </Text>
                <Text
                  style={{
                    color: active ? "rgba(255,255,255,0.82)" : theme.colors.foregroundMuted,
                    fontSize: 12,
                    fontWeight: "600",
                  }}
                >
                  {pill.count}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Top Utility Toolbar: Search + Clients Quick-Filter + Customize + Copy list */}
        <View
          style={{
            flexDirection: isMobile ? "column" : "row",
            flexWrap: isMobile ? "nowrap" : "wrap",
            alignItems: isMobile ? "stretch" : "center",
            gap: 8,
          }}
        >
          <View
            style={{
              flex: isMobile ? undefined : 1,
              width: isMobile ? "100%" : undefined,
              minWidth: isMobile ? undefined : 240,
              minHeight: 44,
              paddingHorizontal: 12,
              borderRadius: 11,
              borderWidth: 1,
              borderColor: searchQuery ? theme.colors.accent : theme.colors.border,
              backgroundColor: theme.colors.surface1,
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
            }}
          >
            <Icon name="Search" size={16} color={theme.colors.foregroundMuted} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              accessibilityLabel="Search Decision Desk"
              placeholder="Search threads, clients, drafts, tags..."
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                flex: 1,
                minHeight: 40,
                color: theme.colors.foreground,
                fontSize: 15,
              }}
            />
            {searchQuery.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear search"
                onPress={() => setSearchQuery("")}
                style={{ padding: 4 }}
              >
                <Icon name="X" size={15} color={theme.colors.foregroundMuted} />
              </Pressable>
            ) : null}
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Filter by client"
              onPress={() => setClientsModalOpen(true)}
              style={({ pressed }) => ({
                flex: isMobile ? 1 : undefined,
                minHeight: 44,
                paddingHorizontal: 13,
                borderRadius: 11,
                borderWidth: 1,
                borderColor: clientFilter !== "all" ? theme.colors.accent : theme.colors.border,
                backgroundColor: clientFilter !== "all" ? theme.colors.accent : theme.colors.surface1,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: isMobile ? "space-between" : "flex-start",
                gap: 6,
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
                <Icon
                  name="Building2"
                  size={15}
                  color={clientFilter !== "all" ? "#FFFFFF" : theme.colors.foregroundMuted}
                />
                <Text
                  numberOfLines={1}
                  style={{
                    color: clientFilter !== "all" ? "#FFFFFF" : theme.colors.foreground,
                    fontSize: 14,
                    fontWeight: "600",
                    maxWidth: 140,
                  }}
                >
                  {activeClientLabel}
                </Text>
              </View>
              <Icon
                name="ChevronDown"
                size={14}
                color={clientFilter !== "all" ? "rgba(255,255,255,0.85)" : theme.colors.foregroundMuted}
              />
            </Pressable>

            {clientFilter !== "all" ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear client filter"
                onPress={() => setClientFilter("all")}
                style={{
                  minHeight: 44,
                  paddingHorizontal: 10,
                  borderRadius: 11,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surface2,
                  justifyContent: "center",
                }}
              >
                <Icon name="X" size={15} color={theme.colors.foregroundMuted} />
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Customize view and thread fields"
              onPress={() => setCustomizeOpen(true)}
              style={({ pressed }) => ({
                minHeight: 44,
                paddingHorizontal: 12,
                borderRadius: 11,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface1,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Icon name="SlidersHorizontal" size={15} color={theme.colors.foregroundMuted} />
              <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "500" }}>
                Customize
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Copy running list"
              onPress={() => void copyRunningList()}
              style={({ pressed }) => ({
                minHeight: 44,
                paddingHorizontal: 11,
                borderRadius: 11,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface1,
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Icon name="Copy" size={14} color={theme.colors.foregroundMuted} />
              {isWide ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "500" }}>
                  Copy list
                </Text>
              ) : null}
            </Pressable>

            {handledCount > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={showHandled ? "Hide handled items" : "Show handled items"}
                onPress={() => setShowHandled((v) => !v)}
                style={({ pressed }) => ({
                  minHeight: 44,
                  paddingHorizontal: 11,
                  borderRadius: 11,
                  borderWidth: 1,
                  borderColor: showHandled ? theme.colors.accent : theme.colors.border,
                  backgroundColor: showHandled ? theme.colors.surface2 : theme.colors.surface1,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <Icon name="CheckCircle2" size={14} color={theme.colors.statusSuccess} />
                <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "500" }}>
                  {showHandled ? "Hide handled" : `${handledCount} handled`}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        {/* Loading / hard error state */}
        {isLoading && !data ? (
          <View style={{ paddingVertical: 32, alignItems: "center" }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
              Loading Decision Desk...
            </Text>
          </View>
        ) : error && !data ? (
          <View
            style={{
              padding: 18,
              borderRadius: 14,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.statusDanger,
              gap: 10,
            }}
          >
            <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600" }}>
              Could not load Decision Desk
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 15 }}>
              {error instanceof Error ? error.message : String(error)}
            </Text>
            <DeskButton label="Retry" icon="RefreshCw" theme={theme} onPress={() => void refresh()} />
          </View>
        ) : null}

        {/* === UNIFIED INBOX VIEW (Email + WhatsApp + Slack + iMessage + Drafts) === */}
        {data && section === "inbox" ? (
          <View style={{ gap: 14 }}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
            >
              {(
                [
                  ["all", "All actionable"],
                  ["drafts", "Drafts ready"],
                  ["gmail", "Email"],
                  ["whatsapp", "WhatsApp"],
                  ["slack", "Slack"],
                  ["imessage", "iMessage"],
                ] as const
              ).map(([key, label]) => {
                const active = inboxChannelFilter === key;
                return (
                  <Pressable
                    key={key}
                    accessibilityRole="button"
                    accessibilityLabel={`Filter inbox ${label}`}
                    onPress={() => setInboxChannelFilter(key)}
                    style={{
                      minHeight: 38,
                      paddingHorizontal: 12,
                      borderRadius: 999,
                      justifyContent: "center",
                      backgroundColor: active ? theme.colors.foreground : theme.colors.surface1,
                      borderWidth: 1,
                      borderColor: active ? theme.colors.foreground : theme.colors.border,
                    }}
                  >
                    <Text
                      style={{
                        color: active ? theme.colors.surface0 : theme.colors.foreground,
                        fontSize: 13,
                        fontWeight: "600",
                      }}
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Toggle FYI messages"
                onPress={() => setShowFyi((v) => !v)}
                style={{
                  minHeight: 38,
                  paddingHorizontal: 12,
                  borderRadius: 999,
                  justifyContent: "center",
                  backgroundColor: showFyi ? theme.colors.surface2 : "transparent",
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "500" }}>
                  {showFyi ? "Hiding noise only" : "Include FYI"}
                </Text>
              </Pressable>
            </ScrollView>

            {filteredInbox.length === 0 ? (
              <View
                style={{
                  padding: 24,
                  borderRadius: 16,
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  gap: 10,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 17, fontWeight: "600" }}>
                  {normalizedQuery ? "No matching messages" : "Inbox clear"}
                </Text>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
                  {normalizedQuery
                    ? `No inbox items matched "${searchQuery.trim()}".`
                    : data.sources.inboxLoaded
                      ? "No actionable emails or messages match this filter right now."
                      : "Configure inboxFeedPath or gmailTriageLogPath in Settings to stream your inbox here."}
                </Text>
              </View>
            ) : isMedium ? (
              /* Medium desktop (e.g. 1117px window): compact switcher rail + spacious full-width card */
              <View style={{ gap: 14 }}>
                <View style={{ gap: 8 }}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
                      Message {activeInboxIndex + 1} of {filteredInbox.length}
                    </Text>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Previous message"
                        onPress={selectPrevItem}
                        style={{
                          minHeight: 34,
                          minWidth: 34,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: theme.colors.border,
                          backgroundColor: theme.colors.surface1,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Icon name="ChevronLeft" size={16} color={theme.colors.foreground} />
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Next message"
                        onPress={selectNextItem}
                        style={{
                          minHeight: 34,
                          minWidth: 34,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: theme.colors.border,
                          backgroundColor: theme.colors.surface1,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Icon name="ChevronRight" size={16} color={theme.colors.foreground} />
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => setMediumListOpen((v) => !v)}
                        style={{
                          minHeight: 34,
                          paddingHorizontal: 10,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: theme.colors.border,
                          backgroundColor: mediumListOpen ? theme.colors.surface2 : theme.colors.surface1,
                          justifyContent: "center",
                        }}
                      >
                        <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                          {mediumListOpen ? "Compact rail" : `All ${filteredInbox.length}`}
                        </Text>
                      </Pressable>
                    </View>
                  </View>

                  {mediumListOpen ? (
                    <View style={{ gap: 4 }}>
                      {visibleInboxRows.map((msg) => (
                        <InboxQueueRow
                          key={msg.id}
                          message={msg}
                          selected={selectedInbox?.id === msg.id}
                          handedOff={Boolean(handedOff[msg.id])}
                          showTags={prefs.showThreadTags}
                          theme={theme}
                          onPress={() => {
                            setSelectedInboxId(msg.id);
                            setMediumListOpen(false);
                          }}
                        />
                      ))}
                    </View>
                  ) : (
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
                    >
                      {filteredInbox.slice(0, 14).map((msg) => (
                        <MediumQueueChip
                          key={msg.id}
                          label={msg.subject}
                          sublabel={`${msg.clientName} · ${msg.fromName}`}
                          selected={selectedInbox?.id === msg.id}
                          working={false}
                          dotColor={
                            msg.draft
                              ? theme.colors.statusSuccess
                              : msg.urgency === "high"
                                ? theme.colors.statusDanger
                                : theme.colors.statusWarning
                          }
                          theme={theme}
                          onPress={() => setSelectedInboxId(msg.id)}
                        />
                      ))}
                    </ScrollView>
                  )}
                </View>

                {selectedInbox ? (
                  <InboxMessageCard
                    message={selectedInbox}
                    handedOffLabel={handedOff[selectedInbox.id] ?? null}
                    theme={theme}
                    hostId={host.id}
                    layout={layout}
                    navigation={navigation}
                    showInlineActionBar
                    prefs={prefs}
                    onStartTask={setStartSeed}
                    onRelay={setRelayTarget}
                    onArchiveEmail={setArchiveEmailTarget}
                    onRetag={setRetagTarget}
                    onOpenClient={(slug) =>
                      openScreen({ screenId: "client", params: { client: slug } })
                    }
                  />
                ) : null}
              </View>
            ) : (
              /* Mobile or Wide 2-column */
              <View
                style={{
                  flexDirection: isWide ? "row" : "column",
                  gap: 18,
                  alignItems: "flex-start",
                }}
              >
                {isMobile && selectedInbox ? (
                  <View style={{ width: "100%" }}>
                    <InboxMessageCard
                      message={selectedInbox}
                      handedOffLabel={handedOff[selectedInbox.id] ?? null}
                      theme={theme}
                      hostId={host.id}
                      layout={layout}
                      navigation={navigation}
                      showInlineActionBar={false}
                      prefs={prefs}
                      onStartTask={setStartSeed}
                      onRelay={setRelayTarget}
                      onArchiveEmail={setArchiveEmailTarget}
                      onRetag={setRetagTarget}
                      onOpenClient={(slug) =>
                        openScreen({ screenId: "client", params: { client: slug } })
                      }
                    />
                  </View>
                ) : null}

                <View style={{ flex: isWide ? 1 : undefined, width: isWide ? undefined : "100%", gap: 4 }}>
                  {visibleInboxRows.map((msg) => (
                    <InboxQueueRow
                      key={msg.id}
                      message={msg}
                      selected={selectedInbox?.id === msg.id}
                      handedOff={Boolean(handedOff[msg.id])}
                      showTags={prefs.showThreadTags}
                      theme={theme}
                      onPress={() => setSelectedInboxId(msg.id)}
                    />
                  ))}
                  {filteredInbox.length > MAX_DEFAULT_ROWS ? (
                    <DeskButton
                      label={
                        showAllRows
                          ? "Show fewer"
                          : `Show all ${filteredInbox.length} messages`
                      }
                      icon={showAllRows ? "ChevronUp" : "ChevronDown"}
                      theme={theme}
                      onPress={() => setShowAllRows((v) => !v)}
                    />
                  ) : null}
                </View>

                {isWide && selectedInbox ? (
                  <View style={{ flex: 1.35 }}>
                    <InboxMessageCard
                      message={selectedInbox}
                      handedOffLabel={handedOff[selectedInbox.id] ?? null}
                      theme={theme}
                      hostId={host.id}
                      layout={layout}
                      navigation={navigation}
                      showInlineActionBar
                      prefs={prefs}
                      onStartTask={setStartSeed}
                      onRelay={setRelayTarget}
                      onArchiveEmail={setArchiveEmailTarget}
                      onRetag={setRetagTarget}
                      onOpenClient={(slug) =>
                        openScreen({ screenId: "client", params: { client: slug } })
                      }
                    />
                  </View>
                ) : null}
              </View>
            )}
          </View>
        ) : null}

        {/* === BRIEFS VIEW === */}
        {data && section === "briefs" ? (
          <View style={{ gap: 14 }}>
            {filteredBriefs.length === 0 ? (
              <View
                style={{
                  padding: 24,
                  borderRadius: 16,
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
                  {normalizedQuery ? `No briefs matched "${searchQuery.trim()}".` : "No briefs available yet."}
                </Text>
              </View>
            ) : (
              filteredBriefs.map((brief) => (
                <BriefSummaryCard key={brief.id} brief={brief} theme={theme} />
              ))
            )}
          </View>
        ) : null}

        {/* === CALENDAR HOLDS & PROPOSALS VIEW === */}
        {data && section === "calendar" ? (
          <View style={{ gap: 14 }}>
            {filteredCalendar.length === 0 ? (
              <View
                style={{
                  padding: 24,
                  borderRadius: 16,
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
                  {normalizedQuery
                    ? `No calendar items matched "${searchQuery.trim()}".`
                    : "No pending calendar holds or proposals."}
                </Text>
              </View>
            ) : (
              filteredCalendar.map((proposal) => (
                <CalendarProposalCard
                  key={proposal.id}
                  proposal={proposal}
                  handedOffLabel={handedOff[proposal.id] ?? null}
                  theme={theme}
                  onRelay={setRelayTarget}
                />
              ))
            )}
          </View>
        ) : null}

        {/* === QUEUE + ACTIVE DECISION VIEW (Needs you / Working / Waiting / Open loops) === */}
        {data && section !== "inbox" && section !== "briefs" && section !== "calendar" ? (
          filteredItems.length === 0 ? (
            <View
              style={{
                padding: 24,
                borderRadius: 16,
                backgroundColor: theme.colors.surface1,
                borderWidth: 1,
                borderColor: theme.colors.border,
                gap: 6,
              }}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: 17, fontWeight: "600" }}>
                {normalizedQuery ? "No matching threads" : "All clear here"}
              </Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
                {normalizedQuery
                  ? `Nothing in this tab matched "${searchQuery.trim()}".`
                  : data.runningList.closingPrompt}
              </Text>
            </View>
          ) : isMedium ? (
            /* Medium desktop (e.g. 1117px): uncramped single-column focus with compact switcher rail */
            <View style={{ gap: 14 }}>
              <View style={{ gap: 8 }}>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
                    Item {activeItemIndex + 1} of {filteredItems.length}
                  </Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Previous item"
                      onPress={selectPrevItem}
                      style={{
                        minHeight: 34,
                        minWidth: 34,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                        backgroundColor: theme.colors.surface1,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Icon name="ChevronLeft" size={16} color={theme.colors.foreground} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Next item"
                      onPress={selectNextItem}
                      style={{
                        minHeight: 34,
                        minWidth: 34,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                        backgroundColor: theme.colors.surface1,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Icon name="ChevronRight" size={16} color={theme.colors.foreground} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setMediumListOpen((v) => !v)}
                      style={{
                        minHeight: 34,
                        paddingHorizontal: 10,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                        backgroundColor: mediumListOpen ? theme.colors.surface2 : theme.colors.surface1,
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                        {mediumListOpen ? "Compact rail" : `All ${filteredItems.length}`}
                      </Text>
                    </Pressable>
                  </View>
                </View>

                {mediumListOpen ? (
                  <View style={{ gap: 4 }}>
                    {visibleRows.map((item) => (
                      <QueueRow
                        key={item.id}
                        item={item}
                        selected={selectedItem?.id === item.id}
                        handedOff={Boolean(handedOff[item.id])}
                        hostId={host.id}
                        showTags={prefs.showThreadTags}
                        theme={theme}
                        onPress={() => {
                          setSelectedId(item.id);
                          setMediumListOpen(false);
                        }}
                      />
                    ))}
                  </View>
                ) : (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
                  >
                    {filteredItems.slice(0, 14).map((item) => (
                      <MediumQueueItemChip
                        key={item.id}
                        item={item}
                        hostId={host.id}
                        selected={selectedItem?.id === item.id}
                        theme={theme}
                        onPress={() => setSelectedId(item.id)}
                      />
                    ))}
                  </ScrollView>
                )}
              </View>

              {selectedItem ? (
                <DecisionCard
                  item={selectedItem}
                  handedOffLabel={handedOff[selectedItem.id] ?? null}
                  theme={theme}
                  hostId={host.id}
                  layout={layout}
                  navigation={navigation}
                  showInlineDecisionButtons
                  prefs={prefs}
                  onRelay={setRelayTarget}
                  onArchiveEmail={setArchiveEmailTarget}
                  onRetag={setRetagTarget}
                  onOpenClient={(slug) =>
                    openScreen({ screenId: "client", params: { client: slug } })
                  }
                  onWake={handleWake}
                  onRequestArchive={setArchiveTarget}
                  waking={wakingId === selectedItem.id}
                />
              ) : null}
            </View>
          ) : (
            /* Mobile or Wide 2-column */
            <View
              style={{
                flexDirection: isWide ? "row" : "column",
                gap: 18,
                alignItems: "flex-start",
              }}
            >
              {isMobile && selectedItem ? (
                <View style={{ width: "100%" }}>
                  <DecisionCard
                    item={selectedItem}
                    handedOffLabel={handedOff[selectedItem.id] ?? null}
                    theme={theme}
                    hostId={host.id}
                    layout={layout}
                    navigation={navigation}
                    showInlineDecisionButtons={false}
                    prefs={prefs}
                    onRelay={setRelayTarget}
                    onArchiveEmail={setArchiveEmailTarget}
                    onRetag={setRetagTarget}
                    onOpenClient={(slug) =>
                      openScreen({ screenId: "client", params: { client: slug } })
                    }
                    onWake={handleWake}
                    onRequestArchive={setArchiveTarget}
                    waking={wakingId === selectedItem.id}
                  />
                </View>
              ) : null}

              <View
                style={{
                  flex: isWide ? 1 : undefined,
                  width: isWide ? undefined : "100%",
                  gap: 4,
                }}
              >
                {visibleRows.map((item) => (
                  <QueueRow
                    key={item.id}
                    item={item}
                    selected={selectedItem?.id === item.id}
                    handedOff={Boolean(handedOff[item.id])}
                    hostId={host.id}
                    showTags={prefs.showThreadTags}
                    theme={theme}
                    onPress={() => setSelectedId(item.id)}
                  />
                ))}
                {filteredItems.length > MAX_DEFAULT_ROWS ? (
                  <DeskButton
                    label={
                      showAllRows
                        ? "Show fewer"
                        : `Show all ${filteredItems.length} items`
                    }
                    icon={showAllRows ? "ChevronUp" : "ChevronDown"}
                    theme={theme}
                    onPress={() => setShowAllRows((v) => !v)}
                  />
                ) : null}
              </View>

              {isWide && selectedItem ? (
                <View style={{ flex: 1.35 }}>
                  <DecisionCard
                    item={selectedItem}
                    handedOffLabel={handedOff[selectedItem.id] ?? null}
                    theme={theme}
                    hostId={host.id}
                    layout={layout}
                    navigation={navigation}
                    showInlineDecisionButtons
                    prefs={prefs}
                    onRelay={setRelayTarget}
                    onArchiveEmail={setArchiveEmailTarget}
                    onRetag={setRetagTarget}
                    onOpenClient={(slug) =>
                      openScreen({ screenId: "client", params: { client: slug } })
                    }
                    onWake={handleWake}
                    onRequestArchive={setArchiveTarget}
                    waking={wakingId === selectedItem.id}
                  />
                </View>
              ) : null}
            </View>
          )
        ) : null}
      </ScrollView>

      {/* Sticky mobile bottom thumb-reach bar (Needs you) */}
      {showMobileDecisionThumbBar && selectedItem ? (
        <View
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            paddingHorizontal: 14,
            paddingTop: 10,
            paddingBottom: 14,
            backgroundColor: theme.colors.surface1,
            borderTopWidth: 1,
            borderColor: theme.colors.border,
            flexDirection: "row",
            gap: 8,
          }}
        >
          <DeskButton
            label={selectedItemWorking ? "Working..." : "Approve"}
            icon={selectedItemWorking ? "Loader" : "Check"}
            primary
            disabled={selectedItemWorking}
            fullWidth
            theme={theme}
            onPress={() =>
              setRelayTarget({
                action: selectedItem.draft ? "approve_wait" : "approve",
                itemId: selectedItem.id,
                clientName: selectedItem.clientName,
                clientSlug: selectedItem.clientSlug,
                title: selectedItem.title,
                draft: selectedItem.draft,
                account: selectedItem.sourceAccount,
                threadId: selectedItem.sourceThreadId,
                draftId: selectedItem.draftId,
                agentId: selectedItem.agentId,
                channel: selectedItem.draftChannel ?? selectedItem.trackedChannel,
                hasDraft: Boolean(selectedItem.draft),
              })
            }
          />
          <DeskButton
            label="Edit"
            icon="Pencil"
            fullWidth
            theme={theme}
            onPress={() =>
              setRelayTarget({
                action: "edit",
                itemId: selectedItem.id,
                clientName: selectedItem.clientName,
                clientSlug: selectedItem.clientSlug,
                title: selectedItem.title,
                draft: selectedItem.draft,
                account: selectedItem.sourceAccount,
                threadId: selectedItem.sourceThreadId,
                draftId: selectedItem.draftId,
                agentId: selectedItem.agentId,
                channel: selectedItem.draftChannel ?? selectedItem.trackedChannel,
                hasDraft: Boolean(selectedItem.draft),
              })
            }
          />
          <DeskButton
            label="Dismiss"
            icon="X"
            fullWidth
            theme={theme}
            onPress={() =>
              setRelayTarget({
                action: "dismiss",
                itemId: selectedItem.id,
                clientName: selectedItem.clientName,
                clientSlug: selectedItem.clientSlug,
                title: selectedItem.title,
                draft: null,
                account: selectedItem.sourceAccount,
                threadId: selectedItem.sourceThreadId,
                agentId: selectedItem.agentId,
              })
            }
          />
        </View>
      ) : null}

      {/* Sticky mobile bottom thumb-reach bar (Unified Inbox) */}
      {showMobileInboxThumbBar && selectedInbox ? (
        <View
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            paddingHorizontal: 14,
            paddingTop: 10,
            paddingBottom: 14,
            backgroundColor: theme.colors.surface1,
            borderTopWidth: 1,
            borderColor: theme.colors.border,
            flexDirection: "row",
            gap: 8,
          }}
        >
          {selectedInbox.draft ? (
            <DeskButton
              label={selectedInboxWorking ? "Working..." : "Approve"}
              icon={selectedInboxWorking ? "Loader" : "Check"}
              primary
              disabled={selectedInboxWorking}
              fullWidth
              theme={theme}
              onPress={() =>
                setRelayTarget({
                  action: "approve_wait",
                  itemId: selectedInbox.id,
                  clientName: selectedInbox.clientName,
                  clientSlug: selectedInbox.clientSlug,
                  title: selectedInbox.subject,
                  draft: selectedInbox.draft?.bodyText ?? null,
                  account: selectedInbox.account,
                  threadId: selectedInbox.threadId,
                  draftId: selectedInbox.draft?.id,
                  agentId: selectedInbox.linkedAgentId,
                  channel: selectedInbox.channel,
                  hasDraft: true,
                })
              }
            />
          ) : (
            <DeskButton
              label="Start"
              icon="Sparkles"
              primary
              fullWidth
              theme={theme}
              onPress={() =>
                setStartSeed({
                  itemId: selectedInbox.id,
                  clientName: selectedInbox.clientName,
                  clientSlug: selectedInbox.clientSlug,
                  title: selectedInbox.subject,
                  note: `Handle incoming ${selectedInbox.channel} from ${selectedInbox.fromName}: ${selectedInbox.snippet}`,
                  account: selectedInbox.account,
                  threadId: selectedInbox.threadId,
                  channel: selectedInbox.channel,
                })
              }
            />
          )}
          <DeskButton
            label={selectedInbox.draft ? "Edit" : "Draft"}
            icon="Pencil"
            fullWidth
            theme={theme}
            onPress={() =>
              setRelayTarget({
                action: selectedInbox.draft ? "edit" : "draft_reply",
                itemId: selectedInbox.id,
                clientName: selectedInbox.clientName,
                clientSlug: selectedInbox.clientSlug,
                title: selectedInbox.subject,
                draft: selectedInbox.draft?.bodyText ?? null,
                account: selectedInbox.account,
                threadId: selectedInbox.threadId,
                draftId: selectedInbox.draft?.id,
                agentId: selectedInbox.linkedAgentId,
                channel: selectedInbox.channel,
                hasDraft: Boolean(selectedInbox.draft),
              })
            }
          />
          <DeskButton
            label="Dismiss"
            icon="X"
            fullWidth
            theme={theme}
            onPress={() =>
              setRelayTarget({
                action: "dismiss",
                itemId: selectedInbox.id,
                clientName: selectedInbox.clientName,
                clientSlug: selectedInbox.clientSlug,
                title: selectedInbox.subject,
                draft: null,
                account: selectedInbox.account,
                threadId: selectedInbox.threadId,
                channel: selectedInbox.channel,
              })
            }
          />
        </View>
      ) : null}

      <RelaySheetModal
        target={relayTarget}
        orchestratorName={data?.orchestratorName ?? null}
        theme={theme}
        sending={relaying}
        onClose={() => setRelayTarget(null)}
        onSubmit={handleRelaySend}
      />

      <ArchiveEmailModal
        target={archiveEmailTarget}
        orchestratorName={data?.orchestratorName ?? null}
        theme={theme}
        sending={relaying}
        onClose={() => setArchiveEmailTarget(null)}
        onSubmit={handleRelaySend}
      />

      <RetagClientModal
        target={retagTarget}
        clients={data?.clients ?? []}
        theme={theme}
        saving={retagging}
        onClose={() => setRetagTarget(null)}
        onSave={handleRetag}
      />

      <ClientFilterModal
        open={clientsModalOpen}
        clients={data?.clients ?? []}
        selectedSlug={clientFilter}
        theme={theme}
        onClose={() => setClientsModalOpen(false)}
        onSelectFilter={setClientFilter}
        onOpenSpace={(slug) => openScreen({ screenId: "client", params: { client: slug } })}
      />

      <CustomizeViewModal
        open={customizeOpen}
        theme={theme}
        onClose={() => setCustomizeOpen(false)}
      />

      <StartTaskModal
        seed={startSeed}
        clients={data?.clients ?? []}
        orchestratorName={data?.orchestratorName ?? null}
        theme={theme}
        sending={relaying}
        onClose={() => setStartSeed(null)}
        onSubmit={handleRelaySend}
      />

      <OrchestratorChatModal
        open={bossChatOpen}
        orchestratorId={data?.orchestratorId ?? null}
        orchestratorName={data?.orchestratorName ?? null}
        hostId={host.id}
        theme={theme}
        layout={layout}
        onClose={() => setBossChatOpen(false)}
      />

      <ArchiveConfirmModal
        item={archiveTarget}
        theme={theme}
        archiving={archiving}
        onClose={() => setArchiveTarget(null)}
        onConfirm={handleConfirmArchive}
      />
    </View>
  );
}
