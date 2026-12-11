import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, PanResponder, Platform, Pressable, Text, View } from "react-native";
import type { DeskDeviceSettingsValues, DeskItem, InboxMessage } from "../../shared/contracts";
import { ClientMonogram, TagPillRow, type RelayTarget, type StartTaskSeed } from "../components";
import { formatRelativeAge, useLiveAgentStatus } from "../data";
import type { ContextMenuTarget } from "../layout-primitives";
import type { ArchiveEmailTarget } from "../modals";
import { ContextTriggerBox, WorkingPulseIndicator, type ChatModalTarget } from "../motion";
import { OriginBadgeStrip, originInputForInbox, originInputForItem } from "../origin-icons";

type KanbanColumnId = "needs-you" | "working" | "waiting" | "inbox";

function KanbanItemCard({
  item,
  hostId,
  theme,
  prefs,
  onOpenDetail,
  onOpenContextMenu,
  onOpenChatModal,
  onRelay,
  onArchiveEmail,
  onWake,
  onDragMove,
  onDragDrop,
  onDragStateChange,
}: {
  item: DeskItem;
  hostId: string;
  theme: PluginHostProps["theme"];
  prefs: DeskDeviceSettingsValues;
  onOpenDetail: () => void;
  onOpenContextMenu: () => void;
  onOpenChatModal: (chat: ChatModalTarget) => void;
  onRelay: (target: RelayTarget) => void;
  onArchiveEmail: (target: ArchiveEmailTarget) => void;
  onWake: (item: DeskItem) => void;
  onDragMove: (dx: number, isWorkingLive: boolean) => void;
  onDragDrop: (dx: number, isWorkingLive: boolean) => void;
  onDragStateChange?: (dragging: boolean) => void;
}) {
  const liveStatus = useLiveAgentStatus(item.agentId, hostId, item.agentStatus);
  const isWorking =
    liveStatus === "running" ||
    liveStatus === "initializing" ||
    (!item.agentId && item.bucket === "working");
  const isWorkingRef = useRef(isWorking);
  isWorkingRef.current = isWorking;
  const drag = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const [dragging, setDragging] = useState(false);
  const useNative = Platform.OS !== "web";
  const onDragStateChangeRef = useRef(onDragStateChange);
  onDragStateChangeRef.current = onDragStateChange;

  useEffect(() => {
    return () => {
      onDragStateChangeRef.current?.(false);
    };
  }, []);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gs) =>
          gs.numberActiveTouches <= 1 &&
          Math.abs(gs.dx) > 16 &&
          Math.abs(gs.dx) > Math.abs(gs.dy) * 1.8,
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: () => {
          setDragging(true);
          onDragStateChangeRef.current?.(true);
        },
        onPanResponderMove: (_, gs) => {
          if (gs.numberActiveTouches > 1) return;
          drag.setValue({ x: gs.dx * 0.45, y: 0 });
          onDragMove(gs.dx, isWorkingRef.current);
        },
        onPanResponderRelease: (_, gs) => {
          setDragging(false);
          onDragStateChangeRef.current?.(false);
          Animated.spring(drag, {
            toValue: { x: 0, y: 0 },
            velocity: gs.vx,
            friction: 8,
            tension: 100,
            useNativeDriver: useNative,
          }).start();
          onDragDrop(gs.dx, isWorkingRef.current);
        },
        onPanResponderTerminate: () => {
          setDragging(false);
          onDragStateChangeRef.current?.(false);
          drag.setValue({ x: 0, y: 0 });
          onDragMove(0, isWorkingRef.current);
        },
      }),
    [drag, onDragMove, onDragDrop, useNative],
  );

  return (
    <Animated.View
      {...panResponder.panHandlers}
      style={[
        {
          transform: [{ translateX: drag.x }, { translateY: drag.y }, { scale: dragging ? 0.98 : 1 }],
          zIndex: dragging ? 20 : 1,
        },
        Platform.OS === "web" ? ({ touchAction: "pan-y" } as Record<string, unknown>) : {},
      ]}
    >
      <ContextTriggerBox onOpenMenu={onOpenContextMenu}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${item.clientName}: ${item.title}`}
          onPress={onOpenDetail}
          onLongPress={onOpenContextMenu}
          style={({ pressed }) => ({
            padding: 13,
            borderRadius: 14,
            backgroundColor: theme.colors.surface0,
            borderWidth: 1,
            borderColor: isWorking
              ? theme.colors.statusSuccess
              : dragging
                ? theme.colors.accent
                : theme.colors.border,
            gap: 8,
            opacity: pressed ? 0.92 : 1,
          })}
        >
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 7, flex: 1, minWidth: 0 }}>
              {isWorking ? (
                <WorkingPulseIndicator color={theme.colors.statusSuccess} size={14} />
              ) : (
                <ClientMonogram monogram={item.clientMonogram} theme={theme} size={22} />
              )}
              <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
                {item.clientName}
              </Text>
            </View>
            <Text
              style={{
                color: isWorking
                  ? theme.colors.statusSuccess
                  : item.overdue
                    ? theme.colors.statusDanger
                    : theme.colors.foregroundMuted,
                fontSize: 11,
                fontWeight: isWorking || item.overdue ? "600" : "400",
              }}
            >
              {isWorking ? "working" : item.overdue ? `${item.overdueDays}d late` : formatRelativeAge(item.timestamp)}
            </Text>
          </View>

          <Text
            numberOfLines={2}
            style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600", lineHeight: 19 }}
          >
            {item.title}
          </Text>

          {prefs.showRefresher && item.refresher.trim() !== item.title.trim() ? (
            <Text
              numberOfLines={2}
              style={{ color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 18 }}
            >
              {item.refresher}
            </Text>
          ) : null}

          <OriginBadgeStrip input={originInputForItem(item)} theme={theme} mode="compact" />

          {prefs.showThreadTags && item.tags.length > 0 ? (
            <TagPillRow tags={item.tags.slice(0, 3)} theme={theme} />
          ) : null}

          {/* Quick 1-tap row */}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingTop: 2 }}>
            {item.bucket === "needs-you" ? (
              <Pressable
                disabled={isWorking}
                accessibilityRole="button"
                onPress={() =>
                  onRelay({
                    action: item.draft ? "approve_wait" : "approve",
                    itemId: item.id,
                    clientName: item.clientName,
                    clientSlug: item.clientSlug,
                    title: item.title,
                    draft: item.draft,
                    account: item.sourceAccount,
                    threadId: item.sourceThreadId,
                    draftId: item.draftId,
                    agentId: item.agentId,
                    channel: item.draftChannel ?? item.trackedChannel,
                    hasDraft: Boolean(item.draft),
                  })
                }
                style={{
                  minHeight: 32,
                  paddingHorizontal: 10,
                  borderRadius: 8,
                  backgroundColor: isWorking ? theme.colors.surface2 : theme.colors.accent,
                  opacity: isWorking ? 0.5 : 1,
                  justifyContent: "center",
                }}
              >
                <Text
                  style={{
                    color: isWorking ? theme.colors.foregroundMuted : "#FFFFFF",
                    fontSize: 12,
                    fontWeight: "600",
                  }}
                >
                  {isWorking ? "Working..." : item.draft ? "Approve" : "Done"}
                </Text>
              </Pressable>
            ) : null}

            {item.agentId ? (
              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  onOpenChatModal({
                    agentId: item.agentId!,
                    title: item.title,
                    clientName: item.clientName,
                    fallbackStatus: item.agentStatus,
                  })
                }
                style={{
                  minHeight: 32,
                  paddingHorizontal: 9,
                  borderRadius: 8,
                  backgroundColor: isWorking ? theme.colors.accent : theme.colors.surface2,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <Icon
                  name="MessageSquare"
                  size={12}
                  color={isWorking ? "#FFFFFF" : theme.colors.foreground}
                />
                <Text
                  style={{
                    color: isWorking ? "#FFFFFF" : theme.colors.foreground,
                    fontSize: 12,
                    fontWeight: "600",
                  }}
                >
                  {isWorking ? "Steer" : "Chat"}
                </Text>
              </Pressable>
            ) : null}

            {item.bucket === "waiting" && item.canWake && !isWorking ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => onWake(item)}
                style={{
                  minHeight: 32,
                  paddingHorizontal: 9,
                  borderRadius: 8,
                  backgroundColor: theme.colors.surface2,
                  justifyContent: "center",
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                  Wake
                </Text>
              </Pressable>
            ) : null}

            {item.sourceAccount && item.sourceThreadId ? (
              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  onArchiveEmail({
                    itemId: item.id,
                    clientName: item.clientName,
                    clientSlug: item.clientSlug,
                    title: item.title,
                    account: item.sourceAccount!,
                    threadId: item.sourceThreadId!,
                    agentId: item.agentId,
                  })
                }
                style={{
                  minHeight: 32,
                  paddingHorizontal: 9,
                  borderRadius: 8,
                  backgroundColor: theme.colors.surface2,
                  justifyContent: "center",
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
                  Archive
                </Text>
              </Pressable>
            ) : null}
          </View>
        </Pressable>
      </ContextTriggerBox>
    </Animated.View>
  );
}

export function KanbanBoardView({
  needsItems,
  workingItems,
  waitingItems,
  inboxMessages,
  hostId,
  theme,
  prefs,
  isMobile,
  onOpenDetail,
  onOpenContextMenu,
  onOpenChatModal,
  onRelay,
  onArchiveEmail,
  onStartTask,
  onWake,
  onDragStateChange,
}: {
  needsItems: readonly DeskItem[];
  workingItems: readonly DeskItem[];
  waitingItems: readonly DeskItem[];
  inboxMessages: readonly InboxMessage[];
  hostId: string;
  theme: PluginHostProps["theme"];
  prefs: DeskDeviceSettingsValues;
  isMobile: boolean;
  onOpenDetail: (target: ContextMenuTarget) => void;
  onOpenContextMenu: (target: ContextMenuTarget) => void;
  onOpenChatModal: (chat: ChatModalTarget) => void;
  onRelay: (target: RelayTarget) => void;
  onArchiveEmail: (target: ArchiveEmailTarget) => void;
  onStartTask: (seed: StartTaskSeed) => void;
  onWake: (item: DeskItem) => void;
  onDragStateChange?: (dragging: boolean) => void;
}) {
  const [mobileColumn, setMobileColumn] = useState<KanbanColumnId>("needs-you");
  const [dragHint, setDragHint] = useState<string | null>(null);

  const columns: {
    id: KanbanColumnId;
    title: string;
    color: string;
    count: number;
  }[] = [
    { id: "needs-you", title: "Needs you", color: theme.colors.statusWarning, count: needsItems.length },
    { id: "working", title: "Working", color: theme.colors.statusSuccess, count: workingItems.length },
    { id: "waiting", title: "Waiting", color: theme.colors.foregroundMuted, count: waitingItems.length },
    { id: "inbox", title: "Inbox", color: theme.colors.accent, count: inboxMessages.length },
  ];

  function handleItemDragDrop(item: DeskItem, dx: number, isWorkingLive: boolean) {
    setDragHint(null);
    if (dx > 95) {
      // Dragged right -> Waiting / Archive email or Wake
      if (item.sourceAccount && item.sourceThreadId) {
        onArchiveEmail({
          itemId: item.id,
          clientName: item.clientName,
          clientSlug: item.clientSlug,
          title: item.title,
          account: item.sourceAccount,
          threadId: item.sourceThreadId,
          agentId: item.agentId,
        });
      } else if (item.canWake && !isWorkingLive) {
        onWake(item);
      }
    } else if (dx < -95 && item.bucket === "needs-you") {
      // Respect live working lock: steer in chat instead of approving a running agent
      if (isWorkingLive) {
        if (item.agentId) {
          onOpenChatModal({
            agentId: item.agentId,
            title: item.title,
            clientName: item.clientName,
            fallbackStatus: item.agentStatus,
          });
        }
        return;
      }
      // Dragged left -> Approve
      onRelay({
        action: item.draft ? "approve_wait" : "approve",
        itemId: item.id,
        clientName: item.clientName,
        clientSlug: item.clientSlug,
        title: item.title,
        draft: item.draft,
        account: item.sourceAccount,
        threadId: item.sourceThreadId,
        draftId: item.draftId,
        agentId: item.agentId,
        channel: item.draftChannel ?? item.trackedChannel,
        hasDraft: Boolean(item.draft),
      });
    }
  }

  function renderColumn(col: (typeof columns)[number]) {
    const colWidth = isMobile ? undefined : 316;
    const itemsForCol =
      col.id === "needs-you"
        ? needsItems
        : col.id === "working"
          ? workingItems
          : col.id === "waiting"
            ? waitingItems
            : [];

    return (
      <View
        key={col.id}
        style={{
          width: isMobile ? "100%" : colWidth,
          borderRadius: 16,
          backgroundColor: theme.colors.surface1,
          borderWidth: 1,
          borderColor: theme.colors.border,
          padding: 12,
          gap: 10,
          minHeight: 320,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 4 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            {col.id === "working" && col.count > 0 ? (
              <WorkingPulseIndicator color={col.color} size={14} />
            ) : (
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: col.color }} />
            )}
            <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
              {col.title}
            </Text>
          </View>
          <View
            style={{
              paddingHorizontal: 8,
              paddingVertical: 2,
              borderRadius: 999,
              backgroundColor: theme.colors.surface2,
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
              {col.count}
            </Text>
          </View>
        </View>

        {col.id === "inbox" ? (
          inboxMessages.length === 0 ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 14, padding: 8 }}>
              Inbox clear.
            </Text>
          ) : (
            <View style={{ gap: 8 }}>
              {inboxMessages.slice(0, 14).map((msg) => (
                <ContextTriggerBox
                  key={msg.id}
                  onOpenMenu={() => onOpenContextMenu({ kind: "inbox", message: msg })}
                >
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => onOpenDetail({ kind: "inbox", message: msg })}
                    onLongPress={() => onOpenContextMenu({ kind: "inbox", message: msg })}
                    style={{
                      padding: 13,
                      borderRadius: 14,
                      backgroundColor: theme.colors.surface0,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                      gap: 7,
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600", flex: 1 }}>
                        {msg.clientName} · {msg.fromName}
                      </Text>
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                        {formatRelativeAge(msg.receivedAt)}
                      </Text>
                    </View>
                    <Text numberOfLines={2} style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600", lineHeight: 19 }}>
                      {msg.subject}
                    </Text>
                    <OriginBadgeStrip input={originInputForInbox(msg)} theme={theme} mode="compact" />
                    {prefs.showThreadTags ? <TagPillRow tags={msg.tags.slice(0, 3)} theme={theme} /> : null}
                    <View style={{ flexDirection: "row", gap: 6, paddingTop: 2 }}>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() =>
                          msg.draft
                            ? onRelay({
                                action: "approve_wait",
                                itemId: msg.id,
                                clientName: msg.clientName,
                                clientSlug: msg.clientSlug,
                                title: msg.subject,
                                draft: msg.draft.bodyText,
                                account: msg.account,
                                threadId: msg.threadId,
                                draftId: msg.draft.id,
                                agentId: msg.linkedAgentId,
                                channel: msg.channel,
                                hasDraft: true,
                              })
                            : onStartTask({
                                itemId: msg.id,
                                clientName: msg.clientName,
                                clientSlug: msg.clientSlug,
                                title: msg.subject,
                                note: `Handle incoming ${msg.channel} from ${msg.fromName}: ${msg.snippet}`,
                                account: msg.account,
                                threadId: msg.threadId,
                                channel: msg.channel,
                              })
                        }
                        style={{
                          minHeight: 32,
                          paddingHorizontal: 10,
                          borderRadius: 8,
                          backgroundColor: theme.colors.accent,
                          justifyContent: "center",
                        }}
                      >
                        <Text style={{ color: "#FFFFFF", fontSize: 12, fontWeight: "600" }}>
                          {msg.draft ? "Approve" : "Start task"}
                        </Text>
                      </Pressable>
                      {msg.channel === "gmail" && msg.account && msg.threadId ? (
                        <Pressable
                          accessibilityRole="button"
                          onPress={() =>
                            onArchiveEmail({
                              itemId: msg.id,
                              clientName: msg.clientName,
                              clientSlug: msg.clientSlug,
                              title: msg.subject,
                              account: msg.account!,
                              threadId: msg.threadId!,
                              agentId: msg.linkedAgentId,
                            })
                          }
                          style={{
                            minHeight: 32,
                            paddingHorizontal: 9,
                            borderRadius: 8,
                            backgroundColor: theme.colors.surface2,
                            justifyContent: "center",
                          }}
                        >
                          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
                            Archive
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </Pressable>
                </ContextTriggerBox>
              ))}
            </View>
          )
        ) : itemsForCol.length === 0 ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 14, padding: 8 }}>
            Clear.
          </Text>
        ) : (
          <View style={{ gap: 8, overflow: "hidden" }}>
            {itemsForCol.slice(0, 14).map((item) => (
              <KanbanItemCard
                key={item.id}
                item={item}
                hostId={hostId}
                theme={theme}
                prefs={prefs}
                onOpenDetail={() => onOpenDetail({ kind: "item", item })}
                onOpenContextMenu={() => onOpenContextMenu({ kind: "item", item })}
                onOpenChatModal={onOpenChatModal}
                onRelay={onRelay}
                onArchiveEmail={onArchiveEmail}
                onWake={onWake}
                onDragStateChange={onDragStateChange}
                onDragMove={(dx, isWorkingLive) => {
                  if (dx > 60) setDragHint("Release to archive / transition ->");
                  else if (dx < -60) {
                    setDragHint(
                      isWorkingLive ? "<- Release to steer running agent" : "<- Release to approve",
                    );
                  } else setDragHint(null);
                }}
                onDragDrop={(dx, isWorkingLive) => handleItemDragDrop(item, dx, isWorkingLive)}
              />
            ))}
          </View>
        )}
      </View>
    );
  }

  return (
    <View style={{ gap: 12 }}>
      {dragHint ? (
        <View
          style={{
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 10,
            backgroundColor: theme.colors.surface2,
            borderWidth: 1,
            borderColor: theme.colors.accent,
          }}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
            {dragHint}
          </Text>
        </View>
      ) : null}

      {isMobile ? (
        <>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0 }}
            contentContainerStyle={{ gap: 6, paddingVertical: 2, alignItems: "center" }}
          >
            {columns.map((c) => {
              const active = mobileColumn === c.id;
              return (
                <Pressable
                  key={c.id}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  onPress={() => setMobileColumn(c.id)}
                  style={{
                    height: 40,
                    paddingHorizontal: 13,
                    borderRadius: 999,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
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
                    {c.title}
                  </Text>
                  <Text
                    style={{
                      color: active ? theme.colors.surface0 : theme.colors.foregroundMuted,
                      fontSize: 12,
                    }}
                  >
                    {c.count}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
          {renderColumn(columns.find((c) => c.id === mobileColumn) ?? columns[0])}
        </>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator
          contentContainerStyle={{ gap: 14, paddingBottom: 8, alignItems: "flex-start" }}
        >
          {columns.map((c) => renderColumn(c))}
        </ScrollView>
      )}
    </View>
  );
}
