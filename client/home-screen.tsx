import {
  useActionHandler,
  useActionScope,
  type PluginScreenProps,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { DeskItem, DeskSection } from "../shared/contracts";
import {
  ArchiveConfirmModal,
  BriefSummaryCard,
  CalendarProposalCard,
  ClientMonogram,
  DecisionCard,
  DeskButton,
  QueueRow,
  RelaySheetModal,
  type RelayTarget,
} from "./components";
import {
  formatRelativeAge,
  greetingForHour,
  useDeskActions,
  useDeskSnapshot,
} from "./data";

function parseSectionParam(value: string | undefined, fallback: DeskSection): DeskSection {
  if (
    value === "needs-you" ||
    value === "working" ||
    value === "waiting" ||
    value === "briefs" ||
    value === "calendar" ||
    value === "open-loops"
  ) {
    return value;
  }
  return fallback;
}

export function DecisionDeskHomeScreen({
  theme,
  host,
  layout,
  params,
  openScreen,
  navigation,
}: PluginScreenProps) {
  const toast = useToast();
  const { data, isLoading, isStaleOffline, error, prefs, refresh } = useDeskSnapshot(host.id);
  const { relayDecision, wakeAgent, archiveAgentConfirmed } = useDeskActions();

  const [section, setSection] = useState<DeskSection>(() =>
    parseSectionParam(params.section, prefs.defaultSection),
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showAllQueue, setShowAllQueue] = useState(false);
  const [relayTarget, setRelayTarget] = useState<RelayTarget | null>(null);
  const [relaying, setRelaying] = useState(false);
  const [handedOff, setHandedOff] = useState<Record<string, string>>({});
  const [archiveTarget, setArchiveTarget] = useState<DeskItem | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [wakingId, setWakingId] = useState<string | null>(null);

  useEffect(() => {
    if (params.section) {
      setSection(parseSectionParam(params.section, prefs.defaultSection));
      setSelectedId(null);
    }
  }, [params.section, prefs.defaultSection]);

  const scope = useActionScope("desk-screen");
  useActionHandler(
    "refresh",
    () => {
      void refresh();
      toast.show("Refreshed Decision Desk", { variant: "info" });
    },
    { scope },
  );

  const visibleItems = useMemo(() => {
    if (!data) return [];
    if (section === "needs-you") return data.items.filter((i) => i.bucket === "needs-you");
    if (section === "working") return data.items.filter((i) => i.bucket === "working");
    if (section === "waiting") {
      return data.items.filter((i) => i.bucket === "waiting" || i.bucket === "parked");
    }
    if (section === "open-loops") {
      return data.items.filter((i) => Boolean(i.loopId));
    }
    return [];
  }, [data, section]);

  const selectedItem = useMemo(() => {
    if (visibleItems.length === 0) return null;
    return visibleItems.find((i) => i.id === selectedId) ?? visibleItems[0];
  }, [visibleItems, selectedId]);

  function openClientSpace(slug: string) {
    if (typeof openScreen === "function") {
      openScreen({ screenId: "client", params: { client: slug } });
    }
  }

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
      const badgeText =
        payload.action === "approve"
          ? "Approved · relayed"
          : payload.action === "edit"
            ? "Edits relayed"
            : "Dismissed · relayed";
      setHandedOff((prev) => ({ ...prev, [payload.itemId]: badgeText }));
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

  const sectionPills: { id: DeskSection; label: string; count?: number }[] = [
    { id: "needs-you", label: "Needs you", count: data?.counts.needsYou },
    { id: "working", label: "Working", count: data?.counts.working },
    {
      id: "waiting",
      label: "Waiting",
      count: data ? data.counts.waiting + data.counts.parked : undefined,
    },
    { id: "briefs", label: "Briefs", count: data?.counts.briefs },
    { id: "calendar", label: "Calendar", count: data?.counts.calendar },
    { id: "open-loops", label: "Open loops", count: data?.counts.openLoops },
  ];

  const showMobileThumbBar =
    layout.compact && section === "needs-you" && Boolean(selectedItem);

  const greetingText = greetingForHour();
  const userName = data?.userName || "";

  if (isLoading && !data) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: theme.colors.surface0,
          padding: layout.compact ? 16 : 32,
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
          Loading Decision Desk...
        </Text>
      </View>
    );
  }

  if (error && !data) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: theme.colors.surface0,
          padding: layout.compact ? 16 : 32,
          gap: 12,
        }}
      >
        <Text style={{ color: theme.colors.statusDanger, fontSize: 17, fontWeight: "600" }}>
          Could not reach host snapshot
        </Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
          {error instanceof Error ? error.message : String(error)}
        </Text>
        <DeskButton label="Retry" icon="RefreshCw" theme={theme} onPress={() => void refresh()} />
      </View>
    );
  }

  const renderClientStrip = () => {
    if (!data || data.clients.length === 0) return null;
    return (
      <View
        style={{
          backgroundColor: theme.colors.surface1,
          borderRadius: 16,
          borderWidth: 1,
          borderColor: theme.colors.border,
          paddingHorizontal: 14,
          paddingVertical: 12,
          gap: 4,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 4,
            paddingBottom: 6,
          }}
        >
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
            Clients ({data.clients.length})
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void copyText(data.runningList.plainText)
                .then(() => toast.show("Copied running list", { variant: "success" }))
                .catch(() => toast.error("Could not copy running list."));
            }}
            style={{ minHeight: 36, justifyContent: "center", paddingHorizontal: 6 }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
              Copy running list
            </Text>
          </Pressable>
        </View>
        {data.clients.slice(0, 8).map((c) => (
          <Pressable
            key={c.slug}
            accessibilityRole="button"
            accessibilityLabel={`Open ${c.name} client space`}
            onPress={() => openClientSpace(c.slug)}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              minHeight: 46,
              paddingHorizontal: 8,
              borderRadius: 10,
              backgroundColor: pressed ? theme.colors.surface2 : "transparent",
            })}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1, minWidth: 0 }}>
              <ClientMonogram monogram={c.monogram} theme={theme} size={26} />
              <Text
                numberOfLines={1}
                style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "500" }}
              >
                {c.name}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
                {c.needsYouCount > 0
                  ? `${c.needsYouCount} needs you`
                  : c.workingCount > 0
                    ? `${c.workingCount} working`
                    : `${c.waitingCount + c.parkedCount} waiting`}
              </Text>
              <View
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 999,
                  backgroundColor:
                    c.needsYouCount > 0
                      ? theme.colors.statusWarning
                      : c.workingCount > 0
                        ? theme.colors.statusSuccess
                        : theme.colors.foregroundMuted,
                }}
              />
            </View>
          </Pressable>
        ))}
      </View>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingHorizontal: layout.compact ? 16 : 36,
          paddingTop: layout.compact ? 14 : 28,
          paddingBottom: showMobileThumbBar ? 104 : 48,
          gap: 18,
          maxWidth: 1220,
          width: "100%",
          alignSelf: "center",
        }}
      >
        {/* Offline-tolerant stale cache indicator */}
        {isStaleOffline && data ? (
          <View
            style={{
              backgroundColor: theme.colors.surface2,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: theme.colors.border,
              paddingHorizontal: 14,
              paddingVertical: 10,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 14, flex: 1 }}>
              Offline or reconnecting · showing cached snapshot ({formatRelativeAge(data.generatedAt)})
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void refresh()}
              style={{ minHeight: 36, justifyContent: "center", paddingHorizontal: 8 }}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>
                Retry
              </Text>
            </Pressable>
          </View>
        ) : null}

        {/* Editorial Header */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              style={{
                color: theme.colors.foreground,
                fontSize: layout.compact ? 26 : 36,
                fontWeight: "300",
                letterSpacing: -0.6,
                lineHeight: layout.compact ? 31 : 42,
              }}
            >
              {userName ? `${greetingText},` : greetingText}
            </Text>
            {userName ? (
              <Text
                style={{
                  color: theme.colors.foregroundMuted,
                  fontSize: layout.compact ? 26 : 36,
                  fontWeight: "300",
                  letterSpacing: -0.6,
                  lineHeight: layout.compact ? 31 : 42,
                }}
              >
                {userName}
              </Text>
            ) : null}
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh Decision Desk"
            onPress={() => {
              void refresh();
              toast.show("Refreshed", { variant: "info" });
            }}
            style={({ pressed }) => ({
              minHeight: 44,
              paddingHorizontal: 12,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: pressed ? theme.colors.surface2 : theme.colors.surface1,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
            })}
          >
            <Icon name="RefreshCw" size={15} color={theme.colors.foregroundMuted} />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "500" }}>
              {data ? formatRelativeAge(data.generatedAt) : "Refresh"}
            </Text>
          </Pressable>
        </View>

        {/* Horizontal scrollable section pills (sheet & drawer gesture safe) */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0 }}
          contentContainerStyle={{ gap: 6, paddingBottom: 4 }}
        >
          {sectionPills.map((pill) => {
            const active = section === pill.id;
            return (
              <Pressable
                key={pill.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  setSection(pill.id);
                  setSelectedId(null);
                  setShowAllQueue(false);
                }}
                style={({ pressed }) => ({
                  minHeight: 44,
                  paddingHorizontal: 14,
                  borderRadius: 999,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  backgroundColor: active
                    ? theme.colors.accent
                    : pressed
                      ? theme.colors.surface2
                      : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: active ? theme.colors.accent : theme.colors.border,
                })}
              >
                <Text
                  style={{
                    color: active ? theme.colors.accentForeground : theme.colors.foreground,
                    fontSize: 14,
                    fontWeight: active ? "600" : "500",
                  }}
                >
                  {pill.label}
                </Text>
                {typeof pill.count === "number" ? (
                  <Text
                    style={{
                      color: active ? theme.colors.accentForeground : theme.colors.foregroundMuted,
                      fontSize: 12,
                      fontWeight: "600",
                      opacity: active ? 0.9 : 1,
                    }}
                  >
                    {pill.count}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>

        {/* BRIEFS VIEW */}
        {section === "briefs" && data ? (
          <View style={{ gap: 14, maxWidth: 820 }}>
            {data.briefs.map((brief) => (
              <BriefSummaryCard key={brief.id} brief={brief} theme={theme} />
            ))}
          </View>
        ) : section === "calendar" && data ? (
          /* CALENDAR HOLDS & PROPOSALS VIEW */
          <View style={{ gap: 14, maxWidth: 820 }}>
            {data.calendarProposals.length === 0 ? (
              <View
                style={{
                  backgroundColor: theme.colors.surface1,
                  borderRadius: 16,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  padding: 20,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
                  No calendar holds or proposals waiting for review.
                </Text>
              </View>
            ) : (
              data.calendarProposals.slice(0, 25).map((proposal) => (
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
        ) : layout.compact ? (
          /* MOBILE-FIRST SINGLE-COLUMN FLOW */
          <View style={{ gap: 16 }}>
            {selectedItem ? (
              <DecisionCard
                item={selectedItem}
                handedOffLabel={handedOff[selectedItem.id] ?? null}
                theme={theme}
                hostId={host.id}
                layout={layout}
                navigation={navigation}
                showInlineDecisionButtons={false}
                onRelay={setRelayTarget}
                onOpenClient={openClientSpace}
                onWake={(item) => void handleWake(item)}
                onRequestArchive={setArchiveTarget}
                waking={wakingId === selectedItem.id}
              />
            ) : (
              <View
                style={{
                  backgroundColor: theme.colors.surface1,
                  borderRadius: 16,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  padding: 20,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
                  All caught up in this section.
                </Text>
              </View>
            )}

            <View style={{ gap: 4 }}>
              {(showAllQueue ? visibleItems : visibleItems.slice(0, 12)).map((item) => (
                <QueueRow
                  key={item.id}
                  item={item}
                  selected={selectedItem?.id === item.id}
                  handedOff={Boolean(handedOff[item.id])}
                  theme={theme}
                  onPress={() => setSelectedId(item.id)}
                />
              ))}
              {visibleItems.length > 12 ? (
                <DeskButton
                  label={showAllQueue ? "Show fewer" : `Show all ${visibleItems.length}`}
                  icon={showAllQueue ? "ChevronUp" : "ChevronDown"}
                  theme={theme}
                  onPress={() => setShowAllQueue((v) => !v)}
                />
              ) : null}
            </View>

            {renderClientStrip()}
          </View>
        ) : (
          /* DESKTOP TWO-COLUMN GLASSHOUSE SPLIT */
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 32 }}>
            <View style={{ flex: 0.9, minWidth: 290, gap: 10 }}>
              <View style={{ gap: 4 }}>
                {visibleItems.length === 0 ? (
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16, paddingVertical: 12 }}>
                    All caught up in this section.
                  </Text>
                ) : (
                  (showAllQueue ? visibleItems : visibleItems.slice(0, 9)).map((item) => (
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
              {visibleItems.length > 9 ? (
                <DeskButton
                  label={showAllQueue ? "Show fewer" : `Show all ${visibleItems.length} items`}
                  icon={showAllQueue ? "ChevronUp" : "ChevronDown"}
                  theme={theme}
                  onPress={() => setShowAllQueue((v) => !v)}
                />
              ) : null}
            </View>

            <View style={{ flex: 1.1, minWidth: 360, gap: 16 }}>
              {selectedItem ? (
                <DecisionCard
                  item={selectedItem}
                  handedOffLabel={handedOff[selectedItem.id] ?? null}
                  theme={theme}
                  hostId={host.id}
                  layout={layout}
                  navigation={navigation}
                  showInlineDecisionButtons={true}
                  onRelay={setRelayTarget}
                  onOpenClient={openClientSpace}
                  onWake={(item) => void handleWake(item)}
                  onRequestArchive={setArchiveTarget}
                  waking={wakingId === selectedItem.id}
                />
              ) : null}

              {renderClientStrip()}
            </View>
          </View>
        )}
      </ScrollView>

      {/* Sticky mobile thumb-reach Approve / Edit / Dismiss bar */}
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
