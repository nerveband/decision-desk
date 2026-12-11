import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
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
import { formatRelativeAge, useDeskActions, useDeskSnapshot, type RelayPayload } from "./data";
import { InboxMessageCard, InboxQueueRow } from "./inbox-components";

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
  const { relayDecision, wakeAgent, archiveAgentConfirmed } = useDeskActions();

  const [tab, setTab] = useState<SpaceTab>("overview");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedInboxId, setSelectedInboxId] = useState<string | null>(null);
  const [relayTarget, setRelayTarget] = useState<RelayTarget | null>(null);
  const [startSeed, setStartSeed] = useState<StartTaskSeed | null>(null);
  const [relaying, setRelaying] = useState(false);
  const [handedOff, setHandedOff] = useState<Record<string, string>>({});
  const [archiveTarget, setArchiveTarget] = useState<DeskItem | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [wakingId, setWakingId] = useState<string | null>(null);

  const client = useMemo(
    () => data?.clients.find((c) => c.slug === slug) ?? null,
    [data, slug],
  );
  const clientItems = useMemo(
    () => (data?.items ?? []).filter((i) => i.clientSlug === slug),
    [data, slug],
  );
  const clientInbox = useMemo(
    () => (data?.inboxMessages ?? []).filter((m) => m.clientSlug === slug),
    [data, slug],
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

  async function handleRelaySend(payload: RelayPayload) {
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
          payload.action === "start_task"
            ? "Task started · relayed"
            : payload.action === "edit"
              ? "Edits relayed"
              : payload.action === "dismiss"
                ? "Dismissed · relayed"
                : "Approved · relayed",
      }));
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

  const showMobileThumbBar =
    layout.compact &&
    tab !== "calendar" &&
    tab !== "inbox" &&
    Boolean(selectedItem && selectedItem.bucket === "needs-you");

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingHorizontal: layout.compact ? 16 : 36,
          paddingTop: layout.compact ? 14 : 28,
          paddingBottom: showMobileThumbBar ? 104 : 48,
          gap: 16,
          maxWidth: 1120,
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
                  fontSize: layout.compact ? 24 : 30,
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
            <View style={{ flexDirection: layout.compact ? "column" : "row", gap: 18 }}>
              <View style={{ flex: layout.compact ? undefined : 1, gap: 4 }}>
                {clientInbox.map((msg) => (
                  <InboxQueueRow
                    key={msg.id}
                    message={msg}
                    selected={selectedInbox?.id === msg.id}
                    handedOff={Boolean(handedOff[msg.id])}
                    theme={theme}
                    onPress={() => setSelectedInboxId(msg.id)}
                  />
                ))}
              </View>
              {selectedInbox ? (
                <View style={{ flex: layout.compact ? undefined : 1.25 }}>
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
              flexDirection: layout.compact ? "column" : "row",
              gap: 18,
              alignItems: "flex-start",
            }}
          >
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
                  onWake={handleWake}
                  onRequestArchive={setArchiveTarget}
                  waking={wakingId === selectedItem.id}
                />
              </View>
            ) : null}

            <View style={{ flex: layout.compact ? undefined : 1, width: layout.compact ? "100%" : undefined, gap: 4 }}>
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
                    theme={theme}
                    onPress={() => setSelectedId(item.id)}
                  />
                ))
              )}
            </View>

            {!layout.compact && selectedItem ? (
              <View style={{ flex: 1.2 }}>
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
                  onWake={handleWake}
                  onRequestArchive={setArchiveTarget}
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

      <StartTaskModal
        seed={startSeed}
        clients={data?.clients ?? []}
        orchestratorName={data?.orchestratorName ?? null}
        theme={theme}
        sending={relaying}
        onClose={() => setStartSeed(null)}
        onSubmit={handleRelaySend}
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
