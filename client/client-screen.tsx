import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { DeskItem } from "../shared/contracts";
import {
  ArchiveConfirmModal,
  CalendarProposalCard,
  ClientMonogram,
  DecisionCard,
  DeskButton,
  QueueRow,
  RelaySheetModal,
  StartTaskModal,
  type RelayTarget,
  type StartTaskSeed,
} from "./components";
import {
  formatRelativeAge,
  useDeskActions,
  useDeskSnapshot,
  useLiveAgentStatus,
  type RelayPayload,
} from "./data";
import { InboxMessageCard, InboxQueueRow } from "./inbox-components";
import { ThreadChatModal, type ChatModalTarget } from "./layout-primitives";
import {
  ArchiveEmailModal,
  RetagClientModal,
  type ArchiveEmailTarget,
  type RetagTarget,
} from "./modals";

type SpaceTab = "overview" | "inbox" | "threads" | "loops" | "calendar";

export function ClientSpaceScreen({
  theme,
  host,
  layout,
  params,
  openScreen,
  navigation,
}: PluginScreenProps) {
  const toast = useToast();
  const slug = (params.client ?? params.slug ?? "general").toLowerCase();
  const { data, isLoading, prefs, refresh } = useDeskSnapshot(host.id);
  const { relayDecision, retagClient, wakeAgent, archiveAgentConfirmed } = useDeskActions();

  const [tab, setTab] = useState<SpaceTab>("overview");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedInboxId, setSelectedInboxId] = useState<string | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);

  const [relayTarget, setRelayTarget] = useState<RelayTarget | null>(null);
  const [archiveEmailTarget, setArchiveEmailTarget] = useState<ArchiveEmailTarget | null>(null);
  const [retagTarget, setRetagTarget] = useState<RetagTarget | null>(null);
  const [startSeed, setStartSeed] = useState<StartTaskSeed | null>(null);
  const [relaying, setRelaying] = useState(false);
  const [retagging, setRetagging] = useState(false);
  const [handedOff, setHandedOff] = useState<Record<string, string>>({});
  const [clearedKeys, setClearedKeys] = useState<Record<string, true>>({});
  const [archiveTarget, setArchiveTarget] = useState<DeskItem | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [wakingId, setWakingId] = useState<string | null>(null);
  const [chatModalTarget, setChatModalTarget] = useState<ChatModalTarget | null>(null);
  const [chatMinimized, setChatMinimized] = useState(false);

  const openFloatingChat = (target: ChatModalTarget) => {
    setChatModalTarget(target);
    setChatMinimized(false);
  };

  const client = useMemo(
    () => data?.clients.find((c) => c.slug === slug) ?? null,
    [data, slug],
  );
  const clientItems = useMemo(
    () =>
      (data?.items ?? []).filter(
        (i) =>
          i.clientSlug === slug &&
          !clearedKeys[i.id.toLowerCase()] &&
          !(i.sourceThreadId && clearedKeys[i.sourceThreadId.toLowerCase()]) &&
          !(i.draftId && clearedKeys[i.draftId.toLowerCase()]),
      ),
    [data, slug, clearedKeys],
  );
  const clientInbox = useMemo(
    () =>
      (data?.inboxMessages ?? []).filter(
        (m) =>
          m.clientSlug === slug &&
          !clearedKeys[m.id.toLowerCase()] &&
          !(m.threadId && clearedKeys[m.threadId.toLowerCase()]) &&
          !(m.draft?.id && clearedKeys[m.draft.id.toLowerCase()]),
      ),
    [data, slug, clearedKeys],
  );
  const clientCalendar = useMemo(
    () => (data?.calendarProposals ?? []).filter((c) => c.clientSlug === slug),
    [data, slug],
  );

  const activePool = useMemo(() => {
    if (tab === "threads") return clientItems.filter((i) => Boolean(i.agentId));
    if (tab === "loops") return clientItems.filter((i) => Boolean(i.loopId));
    return clientItems;
  }, [clientItems, tab]);

  const selectedItem = useMemo(() => {
    if (activePool.length === 0) return null;
    return activePool.find((i) => i.id === selectedId) ?? activePool[0];
  }, [activePool, selectedId]);

  const selectedInbox = useMemo(() => {
    if (clientInbox.length === 0) return null;
    return clientInbox.find((m) => m.id === selectedInboxId) ?? clientInbox[0];
  }, [clientInbox, selectedInboxId]);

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

  async function handleQuickDismiss(target: RelayTarget) {
    const keys = [
      target.itemId,
      target.threadId,
      target.draftId,
      target.loopId,
      target.loopId ? `loop:${target.loopId}` : null,
      target.trackedKey,
      target.trackedKey ? `state:${target.trackedKey}` : null,
      ...(target.relatedIds ?? []),
    ]
      .filter((k): k is string => Boolean(k && k.trim()))
      .map((k) => k.trim().toLowerCase());

    setClearedKeys((prev) => {
      const next = { ...prev };
      for (const k of keys) next[k] = true;
      return next;
    });
    setHandedOff((prev) => ({ ...prev, [target.itemId]: "Dismissed" }));
    try {
      const res = await relayDecision({
        action: "dismiss",
        itemId: target.itemId,
        clientName: target.clientName,
        clientSlug: target.clientSlug,
        title: target.title,
        reason: "Not needed / already handled.",
        account: target.account ?? undefined,
        threadId: target.threadId ?? undefined,
        draftId: target.draftId ?? undefined,
        agentId: target.agentId ?? undefined,
        channel: target.channel ?? undefined,
        relatedIds: target.relatedIds,
        loopId: target.loopId ?? undefined,
        trackedKey: target.trackedKey ?? undefined,
      });
      if (!res.ok) {
        setClearedKeys((prev) => {
          const next = { ...prev };
          for (const k of keys) delete next[k];
          return next;
        });
        toast.error(res.error ?? "Could not reach orchestrator agent.");
        return;
      }
      toast.show("Dismissed", { variant: "success" });
      await refresh();
    } catch (err) {
      setClearedKeys((prev) => {
        const next = { ...prev };
        for (const k of keys) delete next[k];
        return next;
      });
      toast.error(err instanceof Error ? err.message : "Failed to dismiss.");
    }
  }

  async function handleRelaySend(payload: RelayPayload) {
    if (relaying) return;
    setRelaying(true);
    try {
      const res = await relayDecision(payload);
      if (!res.ok) {
        toast.error(res.error ?? "Could not reach orchestrator agent.");
        return;
      }
      setHandedOff((prev) => ({
        ...prev,
        [payload.itemId]:
          payload.action === "archive_email"
            ? "Email archive · relayed"
            : payload.action === "start_task"
              ? "Task started · relayed"
              : payload.action === "edit"
                ? "Edits relayed"
                : payload.action === "dismiss"
                  ? "Dismissed · relayed"
                  : "Approved · relayed",
      }));
      if (
        payload.action === "approve_close" ||
        payload.action === "approve_wait" ||
        payload.action === "approve" ||
        payload.action === "archive_email" ||
        payload.action === "dismiss"
      ) {
        const nextCleared: Record<string, true> = {};
        for (const k of [
          payload.itemId,
          payload.threadId,
          payload.draftId,
          payload.loopId,
          payload.loopId ? `loop:${payload.loopId}` : null,
          payload.trackedKey,
          payload.trackedKey ? `state:${payload.trackedKey}` : null,
          ...(payload.relatedIds ?? []),
        ]) {
          if (k && k.trim()) nextCleared[k.trim().toLowerCase()] = true;
        }
        setClearedKeys((prev) => ({ ...prev, ...nextCleared }));
      }
      setRelayTarget(null);
      setArchiveEmailTarget(null);
      setStartSeed(null);
      toast.show(`Sent to ${res.orchestratorName ?? "orchestrator"}`, { variant: "success" });
      await refresh();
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

  const tabs: { id: SpaceTab; label: string; count: number }[] = [
    { id: "overview", label: "Overview", count: clientItems.length },
    { id: "inbox", label: "Inbox", count: clientInbox.length },
    { id: "threads", label: "Threads", count: clientItems.filter((i) => Boolean(i.agentId)).length },
    { id: "loops", label: "Open Loops", count: clientItems.filter((i) => Boolean(i.loopId)).length },
    { id: "calendar", label: "Calendar", count: clientCalendar.length },
  ];

  const isMobile = layout.compact || (containerWidth > 0 && containerWidth < 680);
  const isWide = !isMobile && (containerWidth === 0 || containerWidth >= 1020);

  const showMobileThumbBar =
    isMobile &&
    tab !== "calendar" &&
    tab !== "inbox" &&
    Boolean(
      selectedItem &&
        (selectedItem.bucket === "needs-you" || selectedItem.loopState === "needs-me"),
    );

  return (
    <View
      style={[
        { flex: 1, backgroundColor: theme.colors.surface0, overflow: "hidden" },
        Platform.OS === "web" ? ({ overscrollBehavior: "none" } as Record<string, unknown>) : {},
      ]}
      onLayout={(e) => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 0 && Math.abs(w - containerWidth) > 8) {
          setContainerWidth(w);
        }
      }}
    >
      <ScrollView
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        bounces={false}
        overScrollMode="never"
        showsHorizontalScrollIndicator={false}
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingHorizontal: isMobile ? 16 : isWide ? 36 : 24,
          paddingTop: isMobile ? 14 : 26,
          paddingBottom: showMobileThumbBar ? 104 : 48,
          gap: 16,
          maxWidth: isWide ? 1160 : 860,
          width: "100%",
          alignSelf: "center",
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flex: 1, minWidth: 180 }}>
            <ClientMonogram
              monogram={client?.monogram ?? slug.slice(0, 2).toUpperCase()}
              theme={theme}
              size={36}
            />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                numberOfLines={1}
                style={{
                  color: theme.colors.foreground,
                  fontSize: isMobile ? 24 : 30,
                  fontWeight: "600",
                }}
              >
                {client?.name ?? slug}
              </Text>
              {client ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 14 }}>
                  {client.needsYouCount} needs you · {client.inboxCount} inbox ·{" "}
                  {client.workingCount} working · {client.waitingCount + client.parkedCount} waiting
                </Text>
              ) : null}
            </View>
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <DeskButton
              label="Start task"
              icon="Sparkles"
              primary
              theme={theme}
              onPress={() =>
                setStartSeed({
                  clientName: client?.name ?? slug,
                  clientSlug: slug,
                })
              }
            />
            <DeskButton
              label="Desk"
              icon="ArrowLeft"
              theme={theme}
              onPress={() => openScreen({ screenId: "home" })}
            />
          </View>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
        >
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <Pressable
                key={t.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setTab(t.id)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  minHeight: 44,
                  paddingHorizontal: 14,
                  borderRadius: 999,
                  backgroundColor: active ? theme.colors.accent : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: active ? theme.colors.accent : theme.colors.border,
                }}
              >
                <Text
                  style={{
                    color: active ? "#FFFFFF" : theme.colors.foreground,
                    fontSize: 14,
                    fontWeight: active ? "600" : "500",
                  }}
                >
                  {t.label}
                </Text>
                <Text
                  style={{
                    color: active ? "rgba(255,255,255,0.82)" : theme.colors.foregroundMuted,
                    fontSize: 12,
                    fontWeight: "600",
                  }}
                >
                  {t.count}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {client?.latestSummary ? (
          <View
            style={{
              backgroundColor: theme.colors.surface1,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: theme.colors.border,
              padding: 14,
              gap: 6,
            }}
          >
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
                Latest activity
                {client.latestActivityAt ? ` · ${formatRelativeAge(client.latestActivityAt)}` : ""}
              </Text>
              {client.latestAgentId && navigation?.openAgent ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() =>
                    navigation.openAgent({
                      agentId: client.latestAgentId!,
                      serverId: host.id,
                      ...(navigation.supportsFocusHost ? { focusHost: true } : {}),
                    })
                  }
                >
                  <Text style={{ color: theme.colors.accent, fontSize: 13, fontWeight: "600" }}>
                    Open lead thread
                  </Text>
                </Pressable>
              ) : null}
            </View>
            <Text style={{ color: theme.colors.foreground, fontSize: 16, lineHeight: 22 }}>
              {client.latestSummary}
            </Text>
          </View>
        ) : null}

        {isLoading && !data ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>Loading...</Text>
        ) : tab === "inbox" ? (
          clientInbox.length === 0 ? (
            <View
              style={{
                padding: 20,
                borderRadius: 14,
                backgroundColor: theme.colors.surface1,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
                No inbox messages matched to {client?.name ?? slug}.
              </Text>
            </View>
          ) : (
            <View style={{ flexDirection: isWide ? "row" : "column", gap: 18 }}>
              <View style={{ flex: isWide ? 1 : undefined, gap: 4 }}>
                {clientInbox.map((msg) => (
                  <InboxQueueRow
                    key={msg.id}
                    message={msg}
                    selected={selectedInbox?.id === msg.id}
                    handedOff={Boolean(handedOff[msg.id])}
                    showTags={prefs.showListTags}
                    showTimes={prefs.showListTimes}
                    showOriginIcons={prefs.showListOriginIcons}
                    showClientName={prefs.showListClientName}
                    theme={theme}
                    onPress={() => setSelectedInboxId(msg.id)}
                  />
                ))}
              </View>
              {selectedInbox ? (
                <View style={{ flex: isWide ? 1.3 : undefined }}>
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
                    onOpenChatModal={openFloatingChat}
                  />
                </View>
              ) : null}
            </View>
          )
        ) : tab === "calendar" ? (
          <View style={{ gap: 12 }}>
            {clientCalendar.length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
                No calendar holds or proposals for {client?.name ?? slug}.
              </Text>
            ) : (
              clientCalendar.map((proposal) => (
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
        ) : (
          <View
            style={{
              flexDirection: isWide ? "row" : "column",
              gap: 18,
              alignItems: "flex-start",
            }}
          >
            {!isWide && selectedItem ? (
              <View style={{ width: "100%" }}>
                <DecisionCard
                  item={selectedItem}
                  handedOffLabel={handedOff[selectedItem.id] ?? null}
                  theme={theme}
                  hostId={host.id}
                  layout={layout}
                  navigation={navigation}
                  showInlineDecisionButtons={!isMobile}
                  prefs={prefs}
                  onRelay={setRelayTarget}
                  onQuickDismiss={handleQuickDismiss}
                  onArchiveEmail={setArchiveEmailTarget}
                  onRetag={setRetagTarget}
                  onWake={handleWake}
                  onRequestArchive={setArchiveTarget}
                  onOpenChatModal={openFloatingChat}
                  waking={wakingId === selectedItem.id}
                />
              </View>
            ) : null}

            <View style={{ flex: isWide ? 1 : undefined, width: isWide ? undefined : "100%", gap: 4 }}>
              {activePool.length === 0 ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
                  No items in this view.
                </Text>
              ) : (
                activePool.map((item) => (
                  <QueueRow
                    key={item.id}
                    item={item}
                    selected={selectedItem?.id === item.id}
                    handedOff={Boolean(handedOff[item.id])}
                    hostId={host.id}
                    showTags={prefs.showListTags}
                    showTimes={prefs.showListTimes}
                    showOriginIcons={prefs.showListOriginIcons}
                    showClientName={prefs.showListClientName}
                    theme={theme}
                    onPress={() => setSelectedId(item.id)}
                  />
                ))
              )}
            </View>

            {isWide && selectedItem ? (
              <View style={{ flex: 1.3 }}>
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
                  onQuickDismiss={handleQuickDismiss}
                  onArchiveEmail={setArchiveEmailTarget}
                  onRetag={setRetagTarget}
                  onWake={handleWake}
                  onRequestArchive={setArchiveTarget}
                  onOpenChatModal={openFloatingChat}
                  waking={wakingId === selectedItem.id}
                />
              </View>
            ) : null}
          </View>
        )}
      </ScrollView>

      {showMobileThumbBar && selectedItem ? (
        <View
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            paddingHorizontal: 14,
            paddingTop: 10,
            paddingBottom: 22,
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
                agentId: selectedItem.agentId,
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

      <StartTaskModal
        seed={startSeed}
        clients={data?.clients ?? []}
        orchestratorName={data?.orchestratorName ?? null}
        theme={theme}
        sending={relaying}
        onClose={() => setStartSeed(null)}
        onSubmit={handleRelaySend}
      />

      <ThreadChatModal
        target={chatModalTarget}
        hostId={host.id}
        theme={theme}
        layout={layout}
        navigation={navigation}
        wide={prefs.chatModalWide}
        minimized={chatMinimized}
        onMinimizedChange={setChatMinimized}
        onClose={() => {
          setChatModalTarget(null);
          setChatMinimized(false);
        }}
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
