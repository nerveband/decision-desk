import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, PanResponder, Platform, Pressable, Text, View } from "react-native";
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
import {
  OriginBadgeStrip,
  filterNonOriginTags,
  originInputForInbox,
  originInputForItem,
} from "../origin-icons";

export type DeckCardEntry =
  | { kind: "item"; id: string; item: DeskItem }
  | { kind: "inbox"; id: string; message: InboxMessage };

export function buildEntryVoiceContext(entry: DeckCardEntry): {
  contextLabel: string;
  contextPrompt: string;
} {
  if (entry.kind === "item") {
    const it = entry.item;
    const shortTitle = it.title.length > 36 ? `${it.title.slice(0, 35)}...` : it.title;
    const refs = [
      it.sourceThreadId ? `thread=${it.sourceThreadId}` : null,
      it.draftId ? `draft=${it.draftId}` : null,
      it.sourceAccount ? `account=${it.sourceAccount}` : null,
    ]
      .filter(Boolean)
      .join(" | ");
    return {
      contextLabel: `${it.clientName}: ${shortTitle}`,
      contextPrompt: [
        `[Decision Desk context] Client: ${it.clientName} | Item: ${it.title}${refs ? ` | ${refs}` : ""}`,
        it.refresher ? `Summary: ${it.refresher.slice(0, 180)}` : null,
        "I am sending my next voice or text instruction for this item.",
      ]
        .filter(Boolean)
        .join("\n"),
    };
  }
  const m = entry.message;
  const shortSubject = m.subject.length > 36 ? `${m.subject.slice(0, 35)}...` : m.subject;
  const refs = [
    m.threadId ? `thread=${m.threadId}` : null,
    m.draft?.id ? `draft=${m.draft.id}` : null,
    m.account ? `account=${m.account}` : null,
  ]
    .filter(Boolean)
    .join(" | ");
  return {
    contextLabel: `${m.clientName}: ${shortSubject}`,
    contextPrompt: [
      `[Decision Desk context] Client: ${m.clientName} | ${m.channel} from ${m.fromName}: ${m.subject}${refs ? ` | ${refs}` : ""}`,
      m.snippet ? `Snippet: ${m.snippet.slice(0, 180)}` : null,
      "I am sending my next voice or text instruction for this thread.",
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

const SWIPE_X_DISTANCE = 78;
const SWIPE_X_FLICK_MIN = 32;
const SWIPE_UP_DISTANCE = 64;
const SWIPE_UP_FLICK_MIN = 28;
const SWIPE_VELOCITY = 0.35;
const USE_NATIVE_DRIVER = Platform.OS !== "web";

const WEB_SWIPE_SURFACE_STYLE =
  Platform.OS === "web"
    ? ({ touchAction: "none", userSelect: "none", WebkitUserSelect: "none" } as Record<
        string,
        unknown
      >)
    : {};

const WEB_DRAFT_SCROLL_STYLE =
  Platform.OS === "web"
    ? ({ touchAction: "pan-y", overscrollBehavior: "contain" } as Record<string, unknown>)
    : {};

export function TriageDeckView({
  entries,
  hostId,
  theme,
  prefs,
  isMobile,
  orchestratorId = null,
  orchestratorName = null,
  skippedIds: controlledSkippedIds,
  onSkipId,
  onUndoSkip,
  onResetSkipped,
  hideInlineActionBar = false,
  onRelay,
  onQuickDismiss,
  onArchiveEmail,
  onRetag,
  onStartTask,
  onOpenChatModal,
  onOpenDetail,
  onOpenContextMenu,
  onActiveEntryChange,
  onDragStateChange,
}: {
  entries: readonly DeckCardEntry[];
  hostId: string;
  theme: PluginHostProps["theme"];
  prefs: DeskDeviceSettingsValues;
  isMobile: boolean;
  orchestratorId?: string | null;
  orchestratorName?: string | null;
  skippedIds?: readonly string[];
  onSkipId?: (id: string) => void;
  onUndoSkip?: () => void;
  onResetSkipped?: () => void;
  hideInlineActionBar?: boolean;
  onRelay: (target: RelayTarget) => void;
  onQuickDismiss?: (target: RelayTarget) => void;
  onArchiveEmail: (target: ArchiveEmailTarget) => void;
  onRetag: (target: RetagTarget) => void;
  onStartTask: (seed: StartTaskSeed) => void;
  onOpenChatModal: (chat: ChatModalTarget) => void;
  onOpenDetail: (target: ContextMenuTarget) => void;
  onOpenContextMenu: (target: ContextMenuTarget) => void;
  onActiveEntryChange?: (entry: DeckCardEntry | null) => void;
  onDragStateChange?: (dragging: boolean) => void;
}) {
  const [internalSkippedIds, setInternalSkippedIds] = useState<string[]>([]);
  const [leftSwipeAction, setLeftSwipeAction] = useState<"skip" | "archive">("skip");

  const skippedIds = controlledSkippedIds ?? internalSkippedIds;

  function recordSkipId(id: string) {
    if (onSkipId) {
      onSkipId(id);
    } else {
      setInternalSkippedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    }
  }

  function undoLastSkip() {
    if (onUndoSkip) {
      onUndoSkip();
    } else {
      setInternalSkippedIds((prev) => prev.slice(0, -1));
    }
  }

  function resetAllSkipped() {
    if (onResetSkipped) {
      onResetSkipped();
    } else {
      setInternalSkippedIds([]);
    }
  }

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
  const effectiveChatAgentId = currentAgentId ?? orchestratorId ?? null;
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
  const dragMovedRef = useRef(false);
  const lastDragEndRef = useRef(0);
  const draftTouchingRef = useRef(false);
  const webDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    lastTime: number;
    vx: number;
    vy: number;
    active: boolean;
    startedInDraft: boolean;
  } | null>(null);
  const onDragStateChangeRef = useRef(onDragStateChange);
  const triggerApproveRef = useRef<(entry: DeckCardEntry) => void>(() => {});
  const triggerArchiveRef = useRef<(entry: DeckCardEntry) => void>(() => {});
  const triggerChatOrEditRef = useRef<(entry: DeckCardEntry) => void>(() => {});

  currentRef.current = current;
  isWorkingRef.current = isWorking;
  leftModeRef.current = leftSwipeAction;
  onDragStateChangeRef.current = onDragStateChange;

  useEffect(() => {
    onActiveEntryChange?.(current);
  }, [current, onActiveEntryChange]);

  useEffect(() => {
    return () => {
      onActiveEntryChange?.(null);
      onDragStateChangeRef.current?.(false);
    };
  }, [onActiveEntryChange]);

  useEffect(() => {
    pos.stopAnimation();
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
        relatedIds: it.dedupeKeys,
        loopId: it.loopId,
        trackedKey: it.trackedKey,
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
        const dismissTarget: RelayTarget = {
          action: "dismiss",
          itemId: it.id,
          clientName: it.clientName,
          clientSlug: it.clientSlug,
          title: it.title,
          draft: null,
          agentId: it.agentId,
          threadId: it.sourceThreadId,
          channel: it.draftChannel ?? it.trackedChannel,
          relatedIds: it.dedupeKeys,
          loopId: it.loopId,
          trackedKey: it.trackedKey,
        };
        if (onQuickDismiss) onQuickDismiss(dismissTarget);
        else onRelay(dismissTarget);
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
        const dismissTarget: RelayTarget = {
          action: "dismiss",
          itemId: m.id,
          clientName: m.clientName,
          clientSlug: m.clientSlug,
          title: m.subject,
          draft: null,
          account: m.account,
          threadId: m.threadId,
          channel: m.channel,
        };
        if (onQuickDismiss) onQuickDismiss(dismissTarget);
        else onRelay(dismissTarget);
      }
    }
  }

  function triggerChatOrEdit(entry: DeckCardEntry) {
    if (entry.kind === "item") {
      const it = entry.item;
      if (it.agentId) {
        onOpenChatModal({
          agentId: it.agentId,
          title: it.title,
          clientName: it.clientName,
          fallbackStatus: it.agentStatus,
        });
        return;
      }
      if (orchestratorId) {
        const voiceCtx = buildEntryVoiceContext(entry);
        onOpenChatModal({
          agentId: orchestratorId,
          title: orchestratorName ?? "Orchestrator",
          clientName: it.clientName,
          fallbackStatus: null,
          ...voiceCtx,
        });
        return;
      }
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
    } else {
      const m = entry.message;
      if (m.linkedAgentId) {
        onOpenChatModal({
          agentId: m.linkedAgentId,
          title: m.subject,
          clientName: m.clientName,
          fallbackStatus: null,
        });
        return;
      }
      if (orchestratorId) {
        const voiceCtx = buildEntryVoiceContext(entry);
        onOpenChatModal({
          agentId: orchestratorId,
          title: orchestratorName ?? "Orchestrator",
          clientName: m.clientName,
          fallbackStatus: null,
          ...voiceCtx,
        });
        return;
      }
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

  triggerApproveRef.current = triggerApprove;
  triggerArchiveRef.current = triggerArchiveOrDismiss;
  triggerChatOrEditRef.current = triggerChatOrEdit;

  function flyOutAndRun(dirX: number, dirY: number, onComplete: () => void) {
    Animated.timing(pos, {
      toValue: { x: dirX, y: dirY },
      duration: 165,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start(() => {
      pos.setValue({ x: 0, y: 0 });
      onComplete();
    });
  }

  function skipCurrent(entry: DeckCardEntry) {
    flyOutAndRun(-380, 12, () => {
      recordSkipId(entry.id);
    });
  }

  function snapBack(vx = 0) {
    Animated.spring(pos, {
      toValue: { x: 0, y: 0 },
      velocity: vx,
      friction: 9,
      tension: 110,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }

  function finishDrag(dx: number, dy: number, vx: number, vy: number) {
    onDragStateChangeRef.current?.(false);
    draftTouchingRef.current = false;
    const entry = currentRef.current;
    const startedId = dragStartCardIdRef.current;
    dragStartCardIdRef.current = null;
    dragMovedRef.current = false;

    if (!entry || (startedId && entry.id !== startedId)) {
      snapBack(vx);
      return;
    }

    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    // Swipe right -> Approve (or Steer if agent is actively working)
    if (
      absX >= absY * 0.8 &&
      (dx >= SWIPE_X_DISTANCE || (dx > SWIPE_X_FLICK_MIN && vx > SWIPE_VELOCITY))
    ) {
      if (isWorkingRef.current) {
        snapBack(vx);
        triggerChatOrEditRef.current(entry);
        return;
      }
      flyOutAndRun(380, 14, () => triggerApproveRef.current(entry));
      return;
    }

    // Swipe left -> Skip or Archive/Dismiss
    if (
      absX >= absY * 0.8 &&
      (dx <= -SWIPE_X_DISTANCE || (dx < -SWIPE_X_FLICK_MIN && vx < -SWIPE_VELOCITY))
    ) {
      if (leftModeRef.current === "skip") {
        skipCurrent(entry);
      } else {
        flyOutAndRun(-380, 14, () => triggerArchiveRef.current(entry));
      }
      return;
    }

    // Swipe up -> Live chat (or Orchestrator / Edit)
    if (dy <= -SWIPE_UP_DISTANCE || (dy < -SWIPE_UP_FLICK_MIN && vy < -SWIPE_VELOCITY)) {
      snapBack(0);
      triggerChatOrEditRef.current(entry);
      return;
    }

    snapBack(vx);
  }

  const finishDragRef = useRef(finishDrag);
  finishDragRef.current = finishDrag;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponderCapture: (_, gs) => {
          if (Platform.OS === "web") return false;
          if (gs.numberActiveTouches > 1) return false;
          const absX = Math.abs(gs.dx);
          const absY = Math.abs(gs.dy);
          // Horizontal swipe always wins even over scrollable draft so left/right triage feels effortless
          if (absX > 14 && absX > absY * 1.45) return true;
          // Upward swipe wins outside the scrollable draft area so swipe-up opens chat cleanly
          if (!draftTouchingRef.current && gs.dy < -14 && absY > absX * 1.2) return true;
          return false;
        },
        onMoveShouldSetPanResponder: (_, gs) => {
          if (Platform.OS === "web") return false;
          if (gs.numberActiveTouches > 1) return false;
          const absX = Math.abs(gs.dx);
          const absY = Math.abs(gs.dy);
          if (absX > 10 && absX > absY * 1.2) return true;
          if (!draftTouchingRef.current && gs.dy < -12 && absY > absX * 1.1) return true;
          return false;
        },
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: () => {
          pos.stopAnimation();
          dragStartCardIdRef.current = currentRef.current?.id ?? null;
          dragMovedRef.current = false;
          onDragStateChangeRef.current?.(true);
        },
        onPanResponderMove: (_, gs) => {
          if (gs.numberActiveTouches > 1) return;
          if (Math.abs(gs.dx) > 6 || Math.abs(gs.dy) > 6) {
            dragMovedRef.current = true;
          }
          // 1:1 horizontal tracking; responsive upward tracking; soft rubber-band resistance downward
          const y = gs.dy < 0 ? gs.dy * 0.78 : Math.min(28, gs.dy * 0.14);
          pos.setValue({ x: gs.dx, y });
        },
        onPanResponderRelease: (_, gs) => {
          if (dragMovedRef.current) {
            lastDragEndRef.current = Date.now();
          }
          finishDragRef.current(gs.dx, gs.dy, gs.vx, gs.vy);
        },
        onPanResponderTerminate: () => {
          onDragStateChangeRef.current?.(false);
          draftTouchingRef.current = false;
          dragStartCardIdRef.current = null;
          dragMovedRef.current = false;
          snapBack(0);
        },
      }),
    [pos],
  );

  // Direct pointer-capture drag handlers on Web/Mobile-Web/PWA so iOS Safari & Chrome touch swipes track 1:1
  const webCardPointerHandlers =
    Platform.OS === "web"
      ? ({
          onPointerDown: (e: {
            pointerId: number;
            clientX: number;
            clientY: number;
            button?: number;
            isPrimary?: boolean;
          }) => {
            if (e.isPrimary === false || (typeof e.button === "number" && e.button > 0)) return;
            const now = Date.now();
            webDragRef.current = {
              pointerId: e.pointerId,
              startX: e.clientX,
              startY: e.clientY,
              lastX: e.clientX,
              lastY: e.clientY,
              lastTime: now,
              vx: 0,
              vy: 0,
              active: false,
              startedInDraft: draftTouchingRef.current,
            };
          },
          onPointerMove: (e: {
            pointerId: number;
            clientX: number;
            clientY: number;
            currentTarget?: { setPointerCapture?: (id: number) => void };
          }) => {
            const st = webDragRef.current;
            if (!st || st.pointerId !== e.pointerId) return;
            const dx = e.clientX - st.startX;
            const dy = e.clientY - st.startY;
            const absX = Math.abs(dx);
            const absY = Math.abs(dy);

            if (!st.active) {
              const horiz = st.startedInDraft
                ? absX > 14 && absX > absY * 1.45
                : absX > 10 && absX > absY * 1.15;
              const up = !st.startedInDraft && dy < -12 && absY > absX * 1.15;
              if (!horiz && !up) return;
              st.active = true;
              dragMovedRef.current = true;
              dragStartCardIdRef.current = currentRef.current?.id ?? null;
              pos.stopAnimation();
              onDragStateChangeRef.current?.(true);
              try {
                e.currentTarget?.setPointerCapture?.(e.pointerId);
              } catch {}
            }

            const now = Date.now();
            const dt = Math.max(8, now - st.lastTime);
            st.vx = (e.clientX - st.lastX) / dt;
            st.vy = (e.clientY - st.lastY) / dt;
            st.lastX = e.clientX;
            st.lastY = e.clientY;
            st.lastTime = now;

            const y = dy < 0 ? dy * 0.78 : Math.min(28, dy * 0.14);
            pos.setValue({ x: dx, y });
          },
          onPointerUp: (e: {
            pointerId: number;
            clientX: number;
            clientY: number;
            currentTarget?: { releasePointerCapture?: (id: number) => void };
          }) => {
            const st = webDragRef.current;
            if (!st || st.pointerId !== e.pointerId) return;
            webDragRef.current = null;
            if (!st.active) {
              draftTouchingRef.current = false;
              return;
            }
            try {
              e.currentTarget?.releasePointerCapture?.(e.pointerId);
            } catch {}
            lastDragEndRef.current = Date.now();
            const dx = e.clientX - st.startX;
            const dy = e.clientY - st.startY;
            finishDragRef.current(dx, dy, st.vx, st.vy);
          },
          onPointerCancel: (e: {
            pointerId: number;
            currentTarget?: { releasePointerCapture?: (id: number) => void };
          }) => {
            const st = webDragRef.current;
            if (!st || st.pointerId !== e.pointerId) return;
            webDragRef.current = null;
            if (st.active) {
              try {
                e.currentTarget?.releasePointerCapture?.(e.pointerId);
              } catch {}
              onDragStateChangeRef.current?.(false);
              dragStartCardIdRef.current = null;
              dragMovedRef.current = false;
              snapBack(0);
            }
            draftTouchingRef.current = false;
          },
        } as Record<string, unknown>)
      : {};

  const rotate = pos.x.interpolate({
    inputRange: [-220, 0, 220],
    outputRange: ["-7deg", "0deg", "7deg"],
    extrapolate: "clamp",
  });
  const approveOpacity = pos.x.interpolate({
    inputRange: [20, 82],
    outputRange: [0, 1],
    extrapolate: "clamp",
  });
  const leftOpacity = pos.x.interpolate({
    inputRange: [-82, -20],
    outputRange: [1, 0],
    extrapolate: "clamp",
  });
  const upOpacity = pos.y.interpolate({
    inputRange: [-68, -18],
    outputRange: [1, 0],
    extrapolate: "clamp",
  });
  const nextCardScale = pos.x.interpolate({
    inputRange: [-140, 0, 140],
    outputRange: [0.99, 0.96, 0.99],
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
            onPress={resetAllSkipped}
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
  const tags = filterNonOriginTags(isItem ? current.item.tags : current.message.tags);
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

  function handleTapReadDetails() {
    if (Date.now() - lastDragEndRef.current < 240) return;
    onOpenDetail(contextTarget);
  }

  const draftPointerProps =
    Platform.OS === "web"
      ? ({
          onPointerDown: () => {
            draftTouchingRef.current = true;
          },
          onPointerUp: () => {
            draftTouchingRef.current = false;
          },
          onPointerCancel: () => {
            draftTouchingRef.current = false;
          },
        } as Record<string, unknown>)
      : {};

  return (
    <View
      style={{
        width: "100%",
        maxWidth: 660,
        alignSelf: "center",
        gap: isMobile ? 6 : 12,
        overflow: "hidden",
      }}
    >
      {/* Deck top status + swipe behavior toggle */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 6,
        }}
      >
        <Text
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: isMobile ? 12 : 13,
            fontWeight: "600",
          }}
        >
          Card 1 of {activeDeck.length}
          {skippedIds.length > 0 ? ` · ${skippedIds.length} skipped` : ""}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pressable
            accessibilityRole="button"
            onPress={() => setLeftSwipeAction((m) => (m === "skip" ? "archive" : "skip"))}
            style={({ pressed }) => ({
              minHeight: isMobile ? 30 : 38,
              paddingHorizontal: isMobile ? 10 : 12,
              borderRadius: 999,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
              justifyContent: "center",
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <Text
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: isMobile ? 11 : 12,
                fontWeight: "600",
              }}
            >
              Swipe ←: {leftSwipeAction === "skip" ? "Next" : "Archive"}
            </Text>
          </Pressable>
          {skippedIds.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Undo last skip"
              onPress={undoLastSkip}
              style={({ pressed }) => ({
                minHeight: isMobile ? 30 : 38,
                paddingHorizontal: isMobile ? 10 : 12,
                borderRadius: 999,
                backgroundColor: theme.colors.surface2,
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Icon name="RotateCcw" size={12} color={theme.colors.foreground} />
              <Text
                style={{
                  color: theme.colors.foreground,
                  fontSize: isMobile ? 11 : 12,
                  fontWeight: "600",
                }}
              >
                Undo
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* Stacked Deck Card Stage (strict overflow clip prevents any sideways screen wobble!) */}
      <View
        style={{
          position: "relative",
          overflow: "hidden",
          paddingTop: isMobile ? 2 : 6,
          paddingBottom: isMobile ? 8 : 14,
          paddingHorizontal: 2,
        }}
      >
        {nextUp ? (
          <Animated.View
            pointerEvents="none"
            style={{
              position: "absolute",
              top: 16,
              left: 12,
              right: 12,
              bottom: 6,
              borderRadius: 20,
              backgroundColor: theme.colors.surface2,
              borderWidth: 1,
              borderColor: theme.colors.border,
              opacity: 0.72,
              transform: [{ scale: nextCardScale }],
            }}
          />
        ) : null}

        <Animated.View
          {...(Platform.OS === "web" ? webCardPointerHandlers : panResponder.panHandlers)}
          style={[
            {
              transform: [{ translateX: pos.x }, { translateY: pos.y }, { rotate }],
            },
            WEB_SWIPE_SURFACE_STYLE,
          ]}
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
                    leftSwipeAction === "skip"
                      ? theme.colors.statusWarning
                      : theme.colors.statusDanger,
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
                  {effectiveChatAgentId ? "VOICE / LIVE CHAT" : "EDIT DRAFT"}
                </Text>
              </Animated.View>

              {/* Card header (Client tag, Voice/Chat, and Full Details) */}
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 6,
                  paddingHorizontal: isMobile ? 12 : 14,
                  paddingVertical: isMobile ? 7 : 10,
                  backgroundColor: theme.colors.surface2,
                  borderBottomWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Change client tag for ${clientName}`}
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
                  style={({ pressed }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    gap: isMobile ? 6 : 8,
                    flex: 1,
                    minWidth: 0,
                    minHeight: isMobile ? 34 : 40,
                    opacity: pressed ? 0.75 : 1,
                  })}
                >
                  <ClientMonogram monogram={monogram} theme={theme} size={isMobile ? 22 : 26} />
                  <Text
                    numberOfLines={1}
                    style={{
                      color: theme.colors.foreground,
                      fontSize: isMobile ? 13 : 14,
                      fontWeight: "600",
                      flexShrink: 1,
                    }}
                  >
                    {clientName}
                  </Text>
                  {age ? (
                    <Text
                      style={{
                        color: theme.colors.foregroundMuted,
                        fontSize: isMobile ? 11 : 12,
                      }}
                    >
                      · {age}
                    </Text>
                  ) : null}
                </Pressable>

                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  {!isMobile ? (
                    <StatePill label={pillText} color={pillColor} working={isWorking} theme={theme} />
                  ) : null}

                  {!isMobile && effectiveChatAgentId ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={isWorking ? "Steer live chat" : "Voice and live chat"}
                      onPress={() => triggerChatOrEdit(current)}
                      style={({ pressed }) => ({
                        width: 40,
                        height: 40,
                        borderRadius: 9,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: isWorking ? theme.colors.accent : theme.colors.surface1,
                        borderWidth: 1,
                        borderColor: isWorking ? theme.colors.accent : theme.colors.border,
                        opacity: pressed ? 0.8 : 1,
                      })}
                    >
                      <Icon
                        name="Mic"
                        size={16}
                        color={isWorking ? "#FFFFFF" : theme.colors.accent}
                      />
                    </Pressable>
                  ) : null}

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Open full details"
                    onPress={() => onOpenDetail(contextTarget)}
                    style={({ pressed }) => ({
                      minWidth: isMobile ? 34 : 40,
                      minHeight: isMobile ? 34 : 40,
                      paddingHorizontal: isMobile ? 8 : 10,
                      borderRadius: 9,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: theme.colors.surface1,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                      opacity: pressed ? 0.8 : 1,
                    })}
                  >
                    <Icon name="Maximize2" size={isMobile ? 14 : 16} color={theme.colors.foreground} />
                  </Pressable>
                </View>
              </View>

              {/* Card body: Tapping summary opens full Details; Draft scrolls smoothly inside! */}
              <View style={{ padding: isMobile ? 12 : 20, gap: isMobile ? 8 : 12 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Read full details for ${title}`}
                  onPress={handleTapReadDetails}
                  style={({ pressed }) => ({
                    gap: isMobile ? 6 : 10,
                    opacity: pressed ? 0.86 : 1,
                  })}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                    <OriginBadgeStrip
                      input={
                        isItem ? originInputForItem(current.item) : originInputForInbox(current.message)
                      }
                      theme={theme}
                      mode="labeled"
                    />
                    {isMobile ? (
                      <StatePill label={pillText} color={pillColor} working={isWorking} theme={theme} compact />
                    ) : null}
                  </View>

                  <Text
                    style={{
                      color: theme.colors.foreground,
                      fontSize: isMobile ? 16 : 21,
                      fontWeight: "600",
                      lineHeight: isMobile ? 21 : 28,
                    }}
                  >
                    {title}
                  </Text>

                  {isItem && (current.item.who || current.item.stateLabel) ? (
                    <Text
                      numberOfLines={2}
                      style={{
                        color: theme.colors.foregroundMuted,
                        fontSize: isMobile ? 12 : 13,
                        fontWeight: "600",
                      }}
                    >
                      {[current.item.who, current.item.stateLabel].filter(Boolean).join(" · ")}
                    </Text>
                  ) : null}

                  {prefs.showThreadTags && tags.length > 0 ? (
                    <TagPillRow tags={tags} theme={theme} />
                  ) : null}

                  {prefs.showRefresher &&
                  ((isItem ? current.item.ask || refresher : refresher).trim() !== title.trim()) ? (
                    <Text
                      numberOfLines={isMobile ? 3 : 4}
                      style={{
                        color: theme.colors.foregroundMuted,
                        fontSize: isMobile ? 13 : 15,
                        lineHeight: isMobile ? 18 : 22,
                      }}
                    >
                      {isItem ? current.item.ask || refresher : refresher}
                    </Text>
                  ) : null}

                  {(isItem ? current.item.suggestedAction || question : question) ? (
                    <Text
                      style={{
                        color: theme.colors.foreground,
                        fontSize: isMobile ? 13.5 : 15,
                        fontWeight: "600",
                        lineHeight: isMobile ? 18 : 22,
                      }}
                    >
                      {isItem ? current.item.suggestedAction || question : question}
                    </Text>
                  ) : null}
                </Pressable>

                {isWorking ? (
                  <WorkingStatusBanner
                    theme={theme}
                    onSteer={() => triggerChatOrEdit(current)}
                  />
                ) : null}

                {/* Independently scrollable full word-for-word draft (never truncated!) */}
                {prefs.showDraftInline && draftText ? (
                  <View
                    {...draftPointerProps}
                    onTouchStart={() => {
                      draftTouchingRef.current = true;
                    }}
                    onTouchEnd={() => {
                      draftTouchingRef.current = false;
                    }}
                    onTouchCancel={() => {
                      draftTouchingRef.current = false;
                    }}
                    style={{
                      borderRadius: 11,
                      backgroundColor: theme.colors.surface0,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                      overflow: "hidden",
                    }}
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Expand full draft and source email"
                      onPress={handleTapReadDetails}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        paddingHorizontal: isMobile ? 10 : 13,
                        paddingVertical: isMobile ? 6 : 9,
                        borderBottomWidth: 1,
                        borderColor: theme.colors.border,
                        backgroundColor: theme.colors.surface2,
                      }}
                    >
                      <Text
                        style={{
                          color: theme.colors.foregroundMuted,
                          fontSize: isMobile ? 11 : 12,
                          fontWeight: "600",
                        }}
                      >
                        Draft · scroll to read
                      </Text>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                        <Text
                          style={{
                            color: theme.colors.accent,
                            fontSize: isMobile ? 11 : 12,
                            fontWeight: "600",
                          }}
                        >
                          Full view
                        </Text>
                        <Icon name="ChevronRight" size={12} color={theme.colors.accent} />
                      </View>
                    </Pressable>

                    <ScrollView
                      nestedScrollEnabled
                      showsVerticalScrollIndicator
                      style={[
                        { maxHeight: isMobile ? 180 : 250 },
                        WEB_DRAFT_SCROLL_STYLE,
                      ]}
                      contentContainerStyle={{ padding: isMobile ? 10 : 13 }}
                    >
                      <Text
                        selectable
                        style={{
                          color: theme.colors.foreground,
                          fontSize: isMobile ? 13.5 : 15,
                          lineHeight: isMobile ? 19 : 22,
                        }}
                      >
                        {draftText}
                      </Text>
                    </ScrollView>
                  </View>
                ) : null}

                {/* Clear tap affordance for reading details + swipe cue */}
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    paddingTop: 2,
                  }}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Read full details"
                    onPress={handleTapReadDetails}
                    style={({ pressed }) => ({
                      minHeight: isMobile ? 32 : 38,
                      paddingHorizontal: isMobile ? 9 : 10,
                      borderRadius: 8,
                      backgroundColor: theme.colors.surface2,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      opacity: pressed ? 0.78 : 1,
                    })}
                  >
                    <Icon name="FileText" size={isMobile ? 12 : 14} color={theme.colors.foregroundMuted} />
                    <Text
                      style={{
                        color: theme.colors.foreground,
                        fontSize: isMobile ? 12 : 13,
                        fontWeight: "600",
                      }}
                    >
                      Details
                    </Text>
                  </Pressable>

                  <Text
                    numberOfLines={1}
                    style={{
                      color: theme.colors.foregroundMuted,
                      fontSize: isMobile ? 11 : 12,
                      flexShrink: 1,
                    }}
                  >
                    Swipe ← {leftSwipeAction === "skip" ? "next" : "archive"} · → approve · ↑ voice
                  </Text>
                </View>
              </View>
            </View>
          </ContextTriggerBox>
        </Animated.View>
      </View>

      {/* Clean tactile action bar beneath deck (hidden on mobile when HomeScreen renders the pinned bottom dock) */}
      {!hideInlineActionBar ? (
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 8,
            justifyContent: "center",
          }}
        >
          <DeskButton
            label="Next"
            icon="SkipForward"
            theme={theme}
            onPress={() => skipCurrent(current)}
          />
          <DeskButton
            label={
              (isItem && current.item.sourceAccount && current.item.sourceThreadId) ||
              (!isItem && current.message.channel === "gmail" && current.message.account && current.message.threadId)
                ? "Archive"
                : "Dismiss"
            }
            icon="Archive"
            theme={theme}
            onPress={() => triggerArchiveOrDismiss(current)}
          />
          <DeskButton
            label={effectiveChatAgentId ? (isWorking ? "Steer" : "Voice") : "Edit"}
            icon={effectiveChatAgentId ? "Mic" : "Pencil"}
            theme={theme}
            onPress={() => triggerChatOrEdit(current)}
          />
          <DeskButton
            label={
              isWorking
                ? "Working..."
                : draftText
                  ? "Approve"
                  : isItem
                    ? "Approve"
                    : "Start"
            }
            icon={isWorking ? "Loader" : draftText || isItem ? "Check" : "Sparkles"}
            primary
            disabled={isWorking}
            theme={theme}
            onPress={() => triggerApprove(current)}
          />
        </View>
      ) : null}
    </View>
  );
}
