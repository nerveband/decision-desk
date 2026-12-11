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
  type RelayTarget,
} from "./components";
import { formatRelativeAge, useDeskActions, useDeskSnapshot } from "./data";

type SpaceTab = "overview" | "threads" | "loops" | "calendar";

export function ClientSpaceScreen({
  theme,
  host,
  layout,
  params,
  openScreen,
  navigation,
}: PluginScreenProps) {
  const toast = useToast();
  const slug = (params.client ?? "general").toLowerCase();
  const { data, isLoading, refresh } = useDeskSnapshot(host.id);
  const { relayDecision, wakeAgent, archiveAgentConfirmed } = useDeskActions();

  const [tab, setTab] = useState<SpaceTab>("overview");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [relayTarget, setRelayTarget] = useState<RelayTarget | null>(null);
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

  async function handleRelaySend(payload: {
    action: RelayTarget["action"];
    itemId: string;
    clientName: string;
    title: string;
    customMessage: string;
  }) {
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
          payload.action === "approve"
            ? "Approved · relayed"
            : payload.action === "edit"
              ? "Edits relayed"
              : "Dismissed · relayed",
      }));
      setRelayTarget(null);
      toast.show(`Sent to ${res.orchestratorName ?? "orchestrator"}`, { variant: "success" });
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
    { id: "threads", label: "Threads", count: clientItems.filter((i) => Boolean(i.agentId)).length },
    { id: "loops", label: "Open Loops", count: clientItems.filter((i) => Boolean(i.loopId)).length },
    { id: "calendar", label: "Calendar", count: clientCalendar.length },
  ];

  const showMobileThumbBar =
    layout.compact &&
    tab !== "calendar" &&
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
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flex: 1, minWidth: 0 }}>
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
                  {client.needsYouCount} needs you · {client.workingCount} working ·{" "}
                  {client.waitingCount + client.parkedCount} waiting
                </Text>
              ) : null}
            </View>
          </View>
          <DeskButton
            label="Desk"
            icon="ArrowLeft"
            theme={theme}
            onPress={() => {
              if (typeof openScreen === "function") openScreen({ screenId: "home" });
            }}
          />
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0 }}
          contentContainerStyle={{ gap: 6, paddingBottom: 4 }}
        >
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <Pressable
                key={t.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  setTab(t.id);
                  setSelectedId(null);
                }}
                style={{
                  minHeight: 44,
                  paddingHorizontal: 14,
                  borderRadius: 999,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  backgroundColor: active ? theme.colors.accent : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: active ? theme.colors.accent : theme.colors.border,
                }}
              >
                <Text
                  style={{
                    color: active ? theme.colors.accentForeground : theme.colors.foreground,
                    fontSize: 14,
                    fontWeight: active ? "600" : "500",
                  }}
                >
                  {t.label}
                </Text>
                <Text
                  style={{
                    color: active ? theme.colors.accentForeground : theme.colors.foregroundMuted,
                    fontSize: 12,
                  }}
                >
                  {t.count}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {tab === "overview" && client?.latestSummary ? (
          <View
            style={{
              backgroundColor: theme.colors.surface1,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: theme.colors.border,
              padding: 16,
              gap: 8,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
                Latest activity · {formatRelativeAge(client.latestActivityAt) || "recent"}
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
                  style={{ minHeight: 36, justifyContent: "center" }}
                >
                  <Text style={{ color: theme.colors.accent, fontSize: 14, fontWeight: "600" }}>
                    Open lead thread
                  </Text>
                </Pressable>
              ) : null}
            </View>
            <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "500" }}>
              {client.latestSummary}
            </Text>
          </View>
        ) : null}

        {isLoading && !data ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>Loading client...</Text>
        ) : tab === "calendar" ? (
          <View style={{ gap: 14 }}>
            {clientCalendar.length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
                No calendar proposals for this client.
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
              alignItems: "flex-start",
              gap: 24,
            }}
          >
            {layout.compact && selectedItem ? (
              <DecisionCard
                item={selectedItem}
                handedOffLabel={handedOff[selectedItem.id] ?? null}
                theme={theme}
                hostId={host.id}
                layout={layout}
                navigation={navigation}
                showInlineDecisionButtons={false}
                onRelay={setRelayTarget}
                onWake={(item) => void handleWake(item)}
                onRequestArchive={setArchiveTarget}
                waking={wakingId === selectedItem.id}
              />
            ) : null}

            <View
              style={{
                flex: layout.compact ? undefined : 0.92,
                width: layout.compact ? "100%" : undefined,
                gap: 4,
              }}
            >
              {activePool.length === 0 ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
                  Nothing in this view.
                </Text>
              ) : (
                activePool.slice(0, 30).map((item) => (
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
              <View style={{ flex: 1.08 }}>
                <DecisionCard
                  item={selectedItem}
                  handedOffLabel={handedOff[selectedItem.id] ?? null}
                  theme={theme}
                  hostId={host.id}
                  layout={layout}
                  navigation={navigation}
                  showInlineDecisionButtons={true}
                  onRelay={setRelayTarget}
                  onWake={(item) => void handleWake(item)}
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
            borderTopWidth: 1,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface1,
            paddingHorizontal: 14,
            paddingVertical: 10,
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
                action: "approve",
                itemId: selectedItem.id,
                clientName: selectedItem.clientName,
                title: selectedItem.title,
                draft: selectedItem.draft,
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
                title: selectedItem.title,
                draft: selectedItem.draft,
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
                title: selectedItem.title,
                draft: selectedItem.draft,
              })
            }
          />
        </View>
      ) : null}

      <RelaySheetModal
        target={relayTarget}
        orchestratorName={data?.orchestratorName ?? null}
        sending={relaying}
        theme={theme}
        onClose={() => setRelayTarget(null)}
        onSend={(payload) => void handleRelaySend(payload)}
      />

      <ArchiveConfirmModal
        item={archiveTarget}
        theme={theme}
        archiving={archiving}
        onCancel={() => setArchiveTarget(null)}
        onConfirm={(item) => void handleConfirmArchive(item)}
      />
    </View>
  );
}
