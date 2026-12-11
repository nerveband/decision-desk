import {
  useActionHandler,
  useActionScope,
  type PluginScreenProps,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { DeskItem, DeskSection, InboxChannel } from "../shared/contracts";
import {
  ArchiveConfirmModal,
  BriefSummaryCard,
  CalendarProposalCard,
  ClientMonogram,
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
  formatRelativeAge,
  greetingForHour,
  useDeskActions,
  useDeskSnapshot,
  type RelayPayload,
} from "./data";
import { InboxMessageCard, InboxQueueRow } from "./inbox-components";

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
  const { relayDecision, syncFeeds, wakeAgent, archiveAgentConfirmed } = useDeskActions();

  const initialSection = (params.section as DeskSection | undefined) ?? prefs.defaultSection;
  const [section, setSection] = useState<DeskSection>(initialSection);
  const [clientFilter, setClientFilter] = useState<string>("all");
  const [inboxChannelFilter, setInboxChannelFilter] = useState<"all" | "drafts" | InboxChannel>("all");
  const [showFyi, setShowFyi] = useState<boolean>(!prefs.hideFyiInbox);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedInboxId, setSelectedInboxId] = useState<string | null>(null);
  const [showAllRows, setShowAllRows] = useState(false);

  const [relayTarget, setRelayTarget] = useState<RelayTarget | null>(null);
  const [relaying, setRelaying] = useState(false);
  const [handedOff, setHandedOff] = useState<Record<string, string>>({});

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
  }, [section, clientFilter, inboxChannelFilter]);

  const filteredItems = useMemo(() => {
    const items = data?.items ?? [];
    const byClient =
      clientFilter === "all" ? items : items.filter((i) => i.clientSlug === clientFilter);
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
  }, [data, section, clientFilter]);

  const filteredInbox = useMemo(() => {
    const all = data?.inboxMessages ?? [];
    return all.filter((m) => {
      if (clientFilter !== "all" && m.clientSlug !== clientFilter) return false;
      if (!showFyi && m.bucket === "fyi" && !m.draft) return false;
      if (inboxChannelFilter === "drafts") return Boolean(m.draft);
      if (inboxChannelFilter !== "all" && m.channel !== inboxChannelFilter) return false;
      return true;
    });
  }, [data, clientFilter, showFyi, inboxChannelFilter]);

  const selectedItem = useMemo(() => {
    if (filteredItems.length === 0) return null;
    return filteredItems.find((i) => i.id === selectedId) ?? filteredItems[0];
  }, [filteredItems, selectedId]);

  const selectedInbox = useMemo(() => {
    if (filteredInbox.length === 0) return null;
    return filteredInbox.find((m) => m.id === selectedInboxId) ?? filteredInbox[0];
  }, [filteredInbox, selectedInboxId]);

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

  const filteredCalendar = useMemo(() => {
    const all = data?.calendarProposals ?? [];
    return clientFilter === "all" ? all : all.filter((c) => c.clientSlug === clientFilter);
  }, [data, clientFilter]);

  async function handleRelaySend(payload: RelayPayload) {
    setRelaying(true);
    try {
      const res = await relayDecision(payload);
      if (!res.ok) {
        toast.error(res.error ?? "Could not reach orchestrator agent.");
        return;
      }
      const badgeText =
        payload.action === "approve_close"
          ? "Sent & archived · relayed"
          : payload.action === "approve_wait"
            ? "Sent & waiting · relayed"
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
      setRelayTarget(null);
      setStartSeed(null);
      toast.show(`Sent to ${res.orchestratorName ?? "orchestrator"}`, { variant: "success" });
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to relay decision.");
    } finally {
      setRelaying(false);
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

  const sectionPills: { id: DeskSection; label: string; count: number }[] = [
    { id: "needs-you", label: "Needs you", count: data?.counts.needsYou ?? 0 },
    { id: "inbox", label: "Inbox", count: data?.counts.inboxActionable ?? 0 },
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
    layout.compact && section === "needs-you" && Boolean(selectedItem);
  const showMobileInboxThumbBar =
    layout.compact && section === "inbox" && Boolean(selectedInbox);
  const hasMobileThumbBar = showMobileDecisionThumbBar || showMobileInboxThumbBar;

  const greetingName = data?.userName?.trim() || "";
  const isTwoColumn = !layout.compact;

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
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
          paddingHorizontal: layout.compact ? 16 : 36,
          paddingTop: layout.compact ? 14 : 28,
          paddingBottom: hasMobileThumbBar ? 104 : 48,
          gap: 16,
          maxWidth: 1180,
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
                fontSize: layout.compact ? 26 : 34,
                fontWeight: "300",
                lineHeight: layout.compact ? 32 : 40,
              }}
            >
              {greetingForHour()}
              {greetingName ? "," : ""}
            </Text>
            {greetingName ? (
              <Text
                style={{
                  color: theme.colors.foregroundMuted,
                  fontSize: layout.compact ? 26 : 34,
                  fontWeight: "300",
                  lineHeight: layout.compact ? 32 : 40,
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
                label={layout.compact ? "Boss" : data.orchestratorName ?? "Orchestrator"}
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

        {/* Section pills (horizontally scrollable on mobile, zero overflow) */}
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

        {/* Active client filter chip */}
        {clientFilter !== "all" ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 14 }}>
              Filtered: {data?.clients.find((c) => c.slug === clientFilter)?.name ?? clientFilter}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setClientFilter("all")}
              style={{
                minHeight: 36,
                paddingHorizontal: 10,
                borderRadius: 999,
                backgroundColor: theme.colors.surface2,
                justifyContent: "center",
              }}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
                Clear
              </Text>
            </Pressable>
          </View>
        ) : null}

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
            {/* Channel & FYI filters */}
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
                  Inbox clear
                </Text>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
                  {data.sources.inboxLoaded
                    ? "No actionable emails or messages match this filter right now."
                    : "Configure inboxFeedPath or gmailTriageLogPath in Settings to stream your inbox here."}
                </Text>
              </View>
            ) : (
              <View
                style={{
                  flexDirection: isTwoColumn ? "row" : "column",
                  gap: 18,
                  alignItems: "flex-start",
                }}
              >
                {layout.compact && selectedInbox ? (
                  <View style={{ width: "100%" }}>
                    <InboxMessageCard
                      message={selectedInbox}
                      handedOffLabel={handedOff[selectedInbox.id] ?? null}
                      theme={theme}
                      hostId={host.id}
                      layout={layout}
                      navigation={navigation}
                      showInlineActionBar={false}
                      onStartTask={setStartSeed}
                      onRelay={setRelayTarget}
                      onOpenClient={(slug) =>
                        openScreen({ screenId: "client", params: { client: slug } })
                      }
                    />
                  </View>
                ) : null}

                {/* Queue list */}
                <View style={{ flex: isTwoColumn ? 1 : undefined, width: isTwoColumn ? undefined : "100%", gap: 4 }}>
                  {visibleInboxRows.map((msg) => (
                    <InboxQueueRow
                      key={msg.id}
                      message={msg}
                      selected={selectedInbox?.id === msg.id}
                      handedOff={Boolean(handedOff[msg.id])}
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

                {/* Desktop detail reader */}
                {isTwoColumn && selectedInbox ? (
                  <View style={{ flex: 1.25 }}>
                    <InboxMessageCard
                      message={selectedInbox}
                      handedOffLabel={handedOff[selectedInbox.id] ?? null}
                      theme={theme}
                      hostId={host.id}
                      layout={layout}
                      navigation={navigation}
                      showInlineActionBar
                      onStartTask={setStartSeed}
                      onRelay={setRelayTarget}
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
            {data.briefs.map((brief) => (
              <BriefSummaryCard key={brief.id} brief={brief} theme={theme} />
            ))}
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
                  No pending calendar holds or proposals.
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
          <View
            style={{
              flexDirection: isTwoColumn ? "row" : "column",
              gap: 18,
              alignItems: "flex-start",
            }}
          >
            {/* On mobile, active decision card renders ABOVE queue rows */}
            {layout.compact && selectedItem ? (
              <View style={{ width: "100%" }}>
                <DecisionCard
                  item={selectedItem}
                  handedOffLabel={handedOff[selectedItem.id] ?? null}
                  theme={theme}
                  hostId={host.id}
                  layout={layout}
                  navigation={navigation}
                  showInlineDecisionButtons={false}
                  autoShowHtml={prefs.autoShowHtml}
                  onRelay={setRelayTarget}
                  onOpenClient={(slug) =>
                    openScreen({ screenId: "client", params: { client: slug } })
                  }
                  onWake={handleWake}
                  onRequestArchive={setArchiveTarget}
                  waking={wakingId === selectedItem.id}
                />
              </View>
            ) : null}

            {/* Left / Lower queue list */}
            <View
              style={{
                flex: isTwoColumn ? 1 : undefined,
                width: isTwoColumn ? undefined : "100%",
                gap: 4,
              }}
            >
              {filteredItems.length === 0 ? (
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
                    All clear here
                  </Text>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
                    {data.runningList.closingPrompt}
                  </Text>
                </View>
              ) : (
                <>
                  {visibleRows.map((item) => (
                    <QueueRow
                      key={item.id}
                      item={item}
                      selected={selectedItem?.id === item.id}
                      handedOff={Boolean(handedOff[item.id])}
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
                </>
              )}
            </View>

            {/* Right column on desktop: active DecisionCard + Client Spaces */}
            {isTwoColumn ? (
              <View style={{ flex: 1.2, gap: 16 }}>
                {selectedItem ? (
                  <DecisionCard
                    item={selectedItem}
                    handedOffLabel={handedOff[selectedItem.id] ?? null}
                    theme={theme}
                    hostId={host.id}
                    layout={layout}
                    navigation={navigation}
                    showInlineDecisionButtons
                    autoShowHtml={prefs.autoShowHtml}
                    onRelay={setRelayTarget}
                    onOpenClient={(slug) =>
                      openScreen({ screenId: "client", params: { client: slug } })
                    }
                    onWake={handleWake}
                    onRequestArchive={setArchiveTarget}
                    waking={wakingId === selectedItem.id}
                  />
                ) : null}

                {data.clients.length > 0 ? (
                  <View
                    style={{
                      backgroundColor: theme.colors.surface1,
                      borderRadius: 16,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                      padding: 16,
                      gap: 10,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                      }}
                    >
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
                        Clients ({data.clients.length})
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => void copyRunningList()}
                        style={{ paddingHorizontal: 8, paddingVertical: 4 }}
                      >
                        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
                          Copy running list
                        </Text>
                      </Pressable>
                    </View>
                    <View style={{ gap: 4 }}>
                      {data.clients.slice(0, 8).map((c) => (
                        <Pressable
                          key={c.slug}
                          accessibilityRole="button"
                          accessibilityLabel={`Open ${c.name} space`}
                          onPress={() => openScreen({ screenId: "client", params: { client: c.slug } })}
                          style={({ pressed }) => ({
                            flexDirection: "row",
                            alignItems: "center",
                            justifyContent: "space-between",
                            minHeight: 44,
                            paddingHorizontal: 8,
                            borderRadius: 10,
                            backgroundColor: pressed ? theme.colors.surface2 : "transparent",
                          })}
                        >
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1 }}>
                            <ClientMonogram monogram={c.monogram} theme={theme} size={24} />
                            <Text
                              numberOfLines={1}
                              style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "500" }}
                            >
                              {c.name}
                            </Text>
                          </View>
                          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                            {c.needsYouCount > 0 ? `${c.needsYouCount} needs you` : ""}
                            {c.needsYouCount > 0 && c.inboxCount > 0 ? " · " : ""}
                            {c.inboxCount > 0 ? `${c.inboxCount} inbox` : ""}
                            {c.needsYouCount === 0 && c.inboxCount === 0
                              ? `${c.workingCount} working`
                              : ""}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Mobile Clients strip */}
        {layout.compact && data && data.clients.length > 0 ? (
          <View style={{ gap: 8, paddingTop: 4 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
                Client Spaces ({data.clients.length})
              </Text>
              <Pressable accessibilityRole="button" onPress={() => void copyRunningList()}>
                <Text style={{ color: theme.colors.accent, fontSize: 13, fontWeight: "600" }}>
                  Copy list
                </Text>
              </Pressable>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {data.clients.slice(0, 10).map((c) => (
                <Pressable
                  key={c.slug}
                  accessibilityRole="button"
                  onPress={() => openScreen({ screenId: "client", params: { client: c.slug } })}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    minHeight: 44,
                    paddingHorizontal: 12,
                    borderRadius: 12,
                    backgroundColor: theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                  }}
                >
                  <ClientMonogram monogram={c.monogram} theme={theme} size={22} />
                  <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "500" }}>
                    {c.name}
                  </Text>
                  {c.needsYouCount + c.inboxCount > 0 ? (
                    <Text style={{ color: theme.colors.statusWarning, fontSize: 12, fontWeight: "600" }}>
                      {c.needsYouCount + c.inboxCount}
                    </Text>
                  ) : null}
                </Pressable>
              ))}
            </ScrollView>
          </View>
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
            label="Approve"
            icon="Check"
            primary
            fullWidth
            theme={theme}
            onPress={() =>
              setRelayTarget({
                action: selectedItem.draft ? "approve_close" : "approve",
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
              label="Approve"
              icon="Check"
              primary
              fullWidth
              theme={theme}
              onPress={() =>
                setRelayTarget({
                  action: "approve_close",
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
