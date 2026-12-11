import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, PanResponder, Pressable, Text, View } from "react-native";
import type { DeskDeviceSettingsValues, DeskItem, InboxMessage } from "../../shared/contracts";
import {
  ClientMonogram,
  DeskButton,
  StatePill,
  TagPillRow,
  type RelayTarget,
  type StartTaskSeed,
} from "../components";
import { bucketColor, bucketLabel, formatRelativeAge, useLiveAgentStatus } from "../data";
import type { ContextMenuTarget } from "../layout-primitives";
import type { ArchiveEmailTarget, RetagTarget } from "../modals";
import {
  ContextTriggerBox,
  WorkingStatusBanner,
  type ChatModalTarget,
} from "../motion";
import { OriginBadgeStrip, originInputForInbox, originInputForItem } from "../origin-icons";

export type DeckCardEntry =
  | { kind: "item"; id: string; item: DeskItem }
  | { kind: "inbox"; id: string; message: InboxMessage };

const SWIPE_DISTANCE = 108;
const SWIPE_VELOCITY = 0.55;

export function TriageDeckView({
  entries,
  hostId,
  theme,
  prefs,
  isMobile,
  onRelay,
  onArchiveEmail,
  onRetag,
  onStartTask,
  onOpenChatModal,
  onOpenDetail,
  onOpenContextMenu,
  onActiveEntryChange,
}: {
  entries: readonly DeckCardEntry[];
  hostId: string;
  theme: PluginHostProps["theme"];
  prefs: DeskDeviceSettingsValues;
  isMobile: boolean;
  onRelay: (target: RelayTarget) => void;
  onArchiveEmail: (target: ArchiveEmailTarget) => void;
  onRetag: (target: RetagTarget) => void;
  onStartTask: (seed: StartTaskSeed) => void;
  onOpenChatModal: (chat: ChatModalTarget) => void;
  onOpenDetail: (target: ContextMenuTarget) => void;
  onOpenContextMenu: (target: ContextMenuTarget) => void;
  onActiveEntryChange?: (entry: DeckCardEntry | null) => void;
}) {
  const [skippedIds, setSkippedIds] = useState<string[]>([]);
  const [leftSwipeAction, setLeftSwipeAction] = useState<"skip" | "archive">("skip");

  const activeDeck = useMemo(() => {
    const skipSet = new Set(skippedIds);
    return entries.filter((e) => !skipSet.has(e.id));
  }, [entries, skippedIds]);

  const current = activeDeck[0] ?? null;
  const nextUp = activeDeck[1] ?? null;

  const currentAgentId =
    current?.kind === "item"
      ? current.item.agentId
      : current?.kind === "inbox"
        ? current.message.linkedAgentId
        : null;
  const currentFallbackStatus = current?.kind === "item" ? current.item.agentStatus : null;
  const liveStatus = useLiveAgentStatus(currentAgentId, hostId, currentFallbackStatus);
  const isWorking = Boolean(
    current &&
      (liveStatus === "running" ||
        liveStatus === "initializing" ||
        (current.kind === "item" && !current.item.agentId && current.item.bucket === "working")),
  );

  const pos = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const currentRef = useRef(current);
  const isWorkingRef = useRef(isWorking);
  const leftModeRef = useRef(leftSwipeAction);
  const dragStartCardIdRef = useRef<string | null>(null);
  currentRef.current = current;
  isWorkingRef.current = isWorking;
  leftModeRef.current = leftSwipeAction;

  useEffect(() => {
    onActiveEntryChange?.(current);
  }, [current, onActiveEntryChange]);

  useEffect(() => {
    return () => {
      onActiveEntryChange?.(null);
    };
  }, [onActiveEntryChange]);

  useEffect(() => {
    pos.setValue({ x: 0, y: 0 });
  }, [current?.id, pos]);

  function triggerApprove(entry: DeckCardEntry) {
    if (entry.kind === "item") {
      const it = entry.item;
      onRelay({
        action: it.draft ? "approve_wait" : "approve",
        itemId: it.id,
        clientName: it.clientName,
        clientSlug: it.clientSlug,
        title: it.title,
        draft: it.draft,
        account: it.sourceAccount,
        threadId: it.sourceThreadId,
        draftId: it.draftId,
        agentId: it.agentId,
        channel: it.draftChannel ?? it.trackedChannel,
        hasDraft: Boolean(it.draft),
      });
    } else {
      const m = entry.message;
      if (m.draft) {
        onRelay({
          action: "approve_wait",
          itemId: m.id,
          clientName: m.clientName,
          clientSlug: m.clientSlug,
          title: m.subject,
          draft: m.draft.bodyText,
          account: m.account,
          threadId: m.threadId,
          draftId: m.draft.id,
          agentId: m.linkedAgentId,
          channel: m.channel,
          hasDraft: true,
        });
      } else {
        onStartTask({
          itemId: m.id,
          clientName: m.clientName,
          clientSlug: m.clientSlug,
          title: m.subject,
          note: `Handle incoming ${m.channel} from ${m.fromName}: ${m.snippet}`,
          account: m.account,
          threadId: m.threadId,
          channel: m.channel,
        });
      }
    }
  }

  function triggerArchiveOrDismiss(entry: DeckCardEntry) {
    if (entry.kind === "item") {
      const it = entry.item;
      if (it.sourceAccount && it.sourceThreadId) {
        onArchiveEmail({
          itemId: it.id,
          clientName: it.clientName,
          clientSlug: it.clientSlug,
          title: it.title,
          account: it.sourceAccount,
          threadId: it.sourceThreadId,
          agentId: it.agentId,
        });
      } else {
        onRelay({
          action: "dismiss",
          itemId: it.id,
          clientName: it.clientName,
          clientSlug: it.clientSlug,
          title: it.title,
          draft: null,
          agentId: it.agentId,
        });
      }
    } else {
      const m = entry.message;
      if (m.channel === "gmail" && m.account && m.threadId) {
        onArchiveEmail({
          itemId: m.id,
          clientName: m.clientName,
          clientSlug: m.clientSlug,
          title: m.subject,
          account: m.account,
          threadId: m.threadId,
          agentId: m.linkedAgentId,
        });
      } else {
        onRelay({
          action: "dismiss",
          itemId: m.id,
          clientName: m.clientName,
          clientSlug: m.clientSlug,
          title: m.subject,
          draft: null,
          account: m.account,
          threadId: m.threadId,
          channel: m.channel,
        });
      }
    }
  }

  function triggerEditOrSteer(entry: DeckCardEntry) {
    if (entry.kind === "item") {
      const it = entry.item;
      if (it.agentId) {
        onOpenChatModal({
          agentId: it.agentId,
          title: it.title,
          clientName: it.clientName,
          fallbackStatus: it.agentStatus,
        });
      } else {
        onRelay({
          action: "edit",
          itemId: it.id,
          clientName: it.clientName,
          clientSlug: it.clientSlug,
          title: it.title,
          draft: it.draft,
          account: it.sourceAccount,
          threadId: it.sourceThreadId,
          draftId: it.draftId,
          hasDraft: Boolean(it.draft),
        });
      }
    } else {
      const m = entry.message;
      if (m.linkedAgentId) {
        onOpenChatModal({
          agentId: m.linkedAgentId,
          title: m.subject,
          clientName: m.clientName,
          fallbackStatus: null,
        });
      } else {
        onRelay({
          action: m.draft ? "edit" : "draft_reply",
          itemId: m.id,
          clientName: m.clientName,
          clientSlug: m.clientSlug,
          title: m.subject,
          draft: m.draft?.bodyText ?? null,
          account: m.account,
          threadId: m.threadId,
          draftId: m.draft?.id,
          channel: m.channel,
          hasDraft: Boolean(m.draft),
        });
      }
    }
  }

  function skipCurrent(entry: DeckCardEntry) {
    Animated.timing(pos, {
      toValue: { x: -340, y: 12 },
      duration: 180,
      useNativeDriver: false,
    }).start(() => {
      setSkippedIds((prev) => [...prev, entry.id]);
      pos.setValue({ x: 0, y: 0 });
    });
  }

  function snapBack() {
    Animated.spring(pos, {
      toValue: { x: 0, y: 0 },
      friction: 7,
      tension: 85,
      useNativeDriver: false,
    }).start();
  }

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gs) =>
          Math.abs(gs.dx) > 10 || (gs.dy < -14 && Math.abs(gs.dy) > Math.abs(gs.dx)),
        onPanResponderGrant: () => {
          dragStartCardIdRef.current = currentRef.current?.id ?? null;
        },
        onPanResponderMove: (_, gs) => {
          // Apply gentle upward friction
          const y = gs.dy < 0 ? gs.dy * 0.65 : gs.dy * 0.2;
          pos.setValue({ x: gs.dx, y });
        },
        onPanResponderRelease: (_, gs) => {
          const entry = currentRef.current;
          const startedId = dragStartCardIdRef.current;
          dragStartCardIdRef.current = null;
          if (!entry || (startedId && entry.id !== startedId)) {
            snapBack();
            return;
          }
          // Swipe right -> Approve (locked if working!)
          if (gs.dx >= SWIPE_DISTANCE || (gs.dx > 40 && gs.vx > SWIPE_VELOCITY)) {
            if (isWorkingRef.current) {
              snapBack();
              triggerEditOrSteer(entry);
              return;
            }
            snapBack();
            triggerApprove(entry);
            return;
          }
          // Swipe left -> Skip or Archive/Dismiss
          if (gs.dx <= -SWIPE_DISTANCE || (gs.dx < -40 && gs.vx < -SWIPE_VELOCITY)) {
            if (leftModeRef.current === "skip") {
              skipCurrent(entry);
            } else {
              snapBack();
              triggerArchiveOrDismiss(entry);
            }
            return;
          }
          // Swipe up -> Live chat / Edit
          if (gs.dy <= -85 || (gs.dy < -40 && gs.vy < -SWIPE_VELOCITY)) {
            snapBack();
            triggerEditOrSteer(entry);
            return;
          }
          snapBack();
        },
        onPanResponderTerminate: () => snapBack(),
      }),
    [pos],
  );

  const rotate = pos.x.interpolate({
    inputRange: [-220, 0, 220],
    outputRange: ["-9deg", "0deg", "9deg"],
    extrapolate: "clamp",
  });
  const approveOpacity = pos.x.interpolate({
    inputRange: [24, 110],
    outputRange: [0, 1],
    extrapolate: "clamp",
  });
  const leftOpacity = pos.x.interpolate({
    inputRange: [-110, -24],
    outputRange: [1, 0],
    extrapolate: "clamp",
  });
  const upOpacity = pos.y.interpolate({
    inputRange: [-90, -24],
    outputRange: [1, 0],
    extrapolate: "clamp",
  });

  if (!current) {
    return (
      <View
        style={{
          padding: 28,
          borderRadius: 18,
          backgroundColor: theme.colors.surface1,
          borderWidth: 1,
          borderColor: theme.colors.border,
          alignItems: "center",
          gap: 12,
          maxWidth: 620,
          width: "100%",
          alignSelf: "center",
        }}
      >
        <Icon name="CheckCircle2" size={32} color={theme.colors.statusSuccess} />
        <Text style={{ color: theme.colors.foreground, fontSize: 20, fontWeight: "600" }}>
          Deck cleared
        </Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 15, textAlign: "center" }}>
          {skippedIds.length > 0
            ? `You skipped ${skippedIds.length} card${skippedIds.length === 1 ? "" : "s"} in this session.`
            : "Every item in this view is handled."}
        </Text>
        {skippedIds.length > 0 ? (
          <DeskButton
            label={`Review ${skippedIds.length} skipped`}
            icon="RotateCcw"
            primary
            theme={theme}
            onPress={() => setSkippedIds([])}
          />
        ) : null}
      </View>
    );
  }

  const isItem = current.kind === "item";
  const clientName = isItem ? current.item.clientName : current.message.clientName;
  const clientSlug = isItem ? current.item.clientSlug : current.message.clientSlug;
  const monogram = isItem ? current.item.clientMonogram : current.message.clientMonogram;
  const title = isItem ? current.item.title : current.message.subject;
  const refresher = isItem
    ? current.item.refresher
    : `${current.message.fromName}: ${current.message.snippet}`;
  const question = isItem ? current.item.question : null;
  const draftText = isItem ? current.item.draft : current.message.draft?.bodyText ?? null;
  const tags = isItem ? current.item.tags : current.message.tags;
  const age = formatRelativeAge(isItem ? current.item.timestamp : current.message.receivedAt);
  const pillColor = isWorking
    ? theme.colors.statusSuccess
    : isItem
      ? bucketColor(current.item.bucket, current.item.overdue, theme)
      : draftText
        ? theme.colors.statusSuccess
        : theme.colors.statusWarning;
  const pillText = isWorking
    ? "Working"
    : isItem
      ? bucketLabel(current.item.bucket)
      : draftText
        ? "Draft ready"
        : current.message.channel;

  const contextTarget: ContextMenuTarget =
    current.kind === "item"
      ? { kind: "item", item: current.item }
      : { kind: "inbox", message: current.message };

  return (
    <View style={{ width: "100%", maxWidth: 660, alignSelf: "center", gap: 14 }}>
      {/* Deck top status + swipe behavior toggle */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
          Card 1 of {activeDeck.length}
          {skippedIds.length > 0 ? ` · ${skippedIds.length} skipped` : ""}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pressable
            accessibilityRole="button"
            onPress={() => setLeftSwipeAction((m) => (m === "skip" ? "archive" : "skip"))}
            style={{
              minHeight: 34,
              paddingHorizontal: 10,
              borderRadius: 999,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
              justifyContent: "center",
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
              Left swipe: {leftSwipeAction === "skip" ? "Skip" : "Archive"}
            </Text>
          </Pressable>
          {skippedIds.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Undo last skip"
              onPress={() => setSkippedIds((prev) => prev.slice(0, -1))}
              style={{
                minHeight: 34,
                paddingHorizontal: 10,
                borderRadius: 999,
                backgroundColor: theme.colors.surface2,
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
              }}
            >
              <Icon name="RotateCcw" size={13} color={theme.colors.foreground} />
              <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                Undo
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* Stacked physics deck */}
      <View style={{ position: "relative", paddingBottom: nextUp ? 16 : 0 }}>
        {/* Next card peeking underneath for physical deck depth */}
        {nextUp ? (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: 12,
              right: 12,
              top: 14,
              bottom: 0,
              borderRadius: 20,
              backgroundColor: theme.colors.surface2,
              borderWidth: 1,
              borderColor: theme.colors.border,
              opacity: 0.72,
            }}
          />
        ) : null}

        <Animated.View
          {...panResponder.panHandlers}
          style={{
            transform: [{ translateX: pos.x }, { translateY: pos.y }, { rotate }],
          }}
        >
          <ContextTriggerBox onOpenMenu={() => onOpenContextMenu(contextTarget)}>
            <View
              style={{
                borderRadius: 20,
                backgroundColor: theme.colors.surface1,
                borderWidth: 1,
                borderColor: isWorking ? theme.colors.statusSuccess : theme.colors.border,
                overflow: "hidden",
              }}
            >
              {/* Directional swipe stamps */}
              <Animated.View
                pointerEvents="none"
                style={{
                  position: "absolute",
                  top: 18,
                  left: 18,
                  zIndex: 20,
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                  borderRadius: 10,
                  borderWidth: 2,
                  borderColor: theme.colors.statusSuccess,
                  backgroundColor: theme.colors.surface0,
                  opacity: approveOpacity,
                }}
              >
                <Text style={{ color: theme.colors.statusSuccess, fontSize: 13, fontWeight: "700" }}>
                  {isWorking ? "STEER CHAT" : draftText ? "APPROVE & TRACK" : "APPROVE / START"}
                </Text>
              </Animated.View>

              <Animated.View
                pointerEvents="none"
                style={{
                  position: "absolute",
                  top: 18,
                  right: 18,
                  zIndex: 20,
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                  borderRadius: 10,
                  borderWidth: 2,
                  borderColor:
                    leftSwipeAction === "skip" ? theme.colors.statusWarning : theme.colors.statusDanger,
                  backgroundColor: theme.colors.surface0,
                  opacity: leftOpacity,
                }}
              >
                <Text
                  style={{
                    color:
                      leftSwipeAction === "skip"
                        ? theme.colors.statusWarning
                        : theme.colors.statusDanger,
                    fontSize: 13,
                    fontWeight: "700",
                  }}
                >
                  {leftSwipeAction === "skip" ? "SKIP FOR NOW" : "ARCHIVE / DISMISS"}
                </Text>
              </Animated.View>

              <Animated.View
                pointerEvents="none"
                style={{
                  position: "absolute",
                  bottom: 18,
                  alignSelf: "center",
                  zIndex: 20,
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                  borderRadius: 10,
                  borderWidth: 2,
                  borderColor: theme.colors.accent,
                  backgroundColor: theme.colors.surface0,
                  opacity: upOpacity,
                }}
              >
                <Text style={{ color: theme.colors.accent, fontSize: 13, fontWeight: "700" }}>
                  OPEN LIVE CHAT / EDIT
                </Text>
              </Animated.View>

              {/* Card header */}
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  paddingHorizontal: 18,
                  paddingVertical: 12,
                  backgroundColor: theme.colors.surface2,
                  borderBottomWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  onPress={() =>
                    onRetag({
                      itemId: current.id,
                      title,
                      currentSlug: clientSlug,
                      currentName: clientName,
                      agentId: currentAgentId,
                      threadId: isItem ? current.item.sourceThreadId : current.message.threadId,
                    })
                  }
                  style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}
                >
                  <ClientMonogram monogram={monogram} theme={theme} size={26} />
                  <Text
                    numberOfLines={1}
                    style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}
                  >
                    {clientName}
                  </Text>
                  {age ? (
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                      · {age}
                    </Text>
                  ) : null}
                </Pressable>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <StatePill label={pillText} color={pillColor} working={isWorking} theme={theme} />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Open full details"
                    onPress={() => onOpenDetail(contextTarget)}
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: 8,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: theme.colors.surface1,
                    }}
                  >
                    <Icon name="Maximize2" size={14} color={theme.colors.foregroundMuted} />
                  </Pressable>
                </View>
              </View>

              {/* Card body */}
              <View style={{ padding: isMobile ? 18 : 24, gap: 14 }}>
                <View style={{ gap: 8 }}>
                  <Text
                    style={{
                      color: theme.colors.foreground,
                      fontSize: isMobile ? 21 : 24,
                      fontWeight: "600",
                      lineHeight: isMobile ? 27 : 31,
                    }}
                  >
                    {title}
                  </Text>
                  <OriginBadgeStrip
                    input={
                      isItem ? originInputForItem(current.item) : originInputForInbox(current.message)
                    }
                    theme={theme}
                    mode="labeled"
                  />
                  {prefs.showThreadTags ? <TagPillRow tags={tags} theme={theme} /> : null}
                </View>

                {isWorking ? (
                  <WorkingStatusBanner
                    theme={theme}
                    onSteer={() => triggerEditOrSteer(current)}
                  />
                ) : null}

                {prefs.showRefresher && refresher.trim() !== title.trim() ? (
                  <Text
                    numberOfLines={4}
                    style={{ color: theme.colors.foregroundMuted, fontSize: 16, lineHeight: 23 }}
                  >
                    {refresher}
                  </Text>
                ) : null}

                {question ? (
                  <Text
                    style={{
                      color: theme.colors.foreground,
                      fontSize: 16,
                      fontWeight: "600",
                      lineHeight: 23,
                    }}
                  >
                    {question}
                  </Text>
                ) : null}

                {prefs.showDraftInline && draftText ? (
                  <View
                    style={{
                      padding: 14,
                      borderRadius: 12,
                      backgroundColor: theme.colors.surface0,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                      gap: 6,
                    }}
                  >
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
                      Word-for-word outgoing draft
                    </Text>
                    <Text
                      numberOfLines={8}
                      style={{ color: theme.colors.foreground, fontSize: 15, lineHeight: 22 }}
                    >
                      {draftText}
                    </Text>
                  </View>
                ) : null}

                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                  Swipe right to approve, left to {leftSwipeAction}, up for chat/edit, or right-click for all actions.
                </Text>
              </View>
            </View>
          </ContextTriggerBox>
        </Animated.View>
      </View>

      {/* Tactile action bar beneath deck (works great on desktop mouse + mobile thumbs) */}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center" }}>
        <DeskButton
          label="Skip"
          icon="SkipForward"
          theme={theme}
          onPress={() => skipCurrent(current)}
        />
        <DeskButton
          label="Archive"
          icon="Archive"
          theme={theme}
          onPress={() => triggerArchiveOrDismiss(current)}
        />
        <DeskButton
          label={currentAgentId ? "Chat / Steer" : "Edit"}
          icon="MessageSquare"
          theme={theme}
          onPress={() => triggerEditOrSteer(current)}
        />
        <DeskButton
          label={isWorking ? "Working..." : draftText ? "Approve & send" : isItem ? "Approve" : "Start task"}
          icon={isWorking ? "Loader" : "Check"}
          primary
          disabled={isWorking}
          theme={theme}
          onPress={() => triggerApprove(current)}
        />
      </View>
    </View>
  );
}
