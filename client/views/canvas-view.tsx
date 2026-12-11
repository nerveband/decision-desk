import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, PanResponder, Pressable, Text, View } from "react-native";
import type { DeskDeviceSettingsValues, DeskItem, InboxMessage } from "../../shared/contracts";
import { ClientMonogram, StatePill } from "../components";
import { bucketColor, bucketLabel, formatRelativeAge, useLiveAgentStatus } from "../data";
import type { ContextMenuTarget } from "../layout-primitives";
import { ContextTriggerBox, WorkingPulseIndicator, type ChatModalTarget } from "../motion";

export type CanvasCardEntry =
  | { kind: "item"; id: string; item: DeskItem }
  | { kind: "inbox"; id: string; message: InboxMessage };

const CARD_W = 264;
const CARD_STEP_Y = 208;
const MIN_BOARD_W = 1480;
const MIN_BOARD_H = 980;

function computeDefaultPositions(
  entries: readonly CanvasCardEntry[],
  mode: "client" | "stage",
): Record<string, { x: number; y: number }> {
  const out: Record<string, { x: number; y: number }> = {};
  const buckets = new Map<string, CanvasCardEntry[]>();

  for (const e of entries.slice(0, 24)) {
    const key =
      mode === "client"
        ? e.kind === "item"
          ? e.item.clientSlug
          : e.message.clientSlug
        : e.kind === "item"
          ? e.item.bucket
          : "inbox";
    const list = buckets.get(key) ?? [];
    list.push(e);
    buckets.set(key, list);
  }

  let col = 0;
  for (const list of buckets.values()) {
    list.forEach((e, rowIdx) => {
      out[e.id] = {
        x: 24 + col * (CARD_W + 24),
        y: 28 + rowIdx * CARD_STEP_Y,
      };
    });
    col += 1;
  }
  return out;
}

function DraggableCanvasNode({
  entry,
  point,
  boardWidth,
  boardHeight,
  hostId,
  theme,
  prefs,
  zOrder,
  onBringToFront,
  onCommitPosition,
  onOpenDetail,
  onOpenContextMenu,
  onOpenChatModal,
}: {
  entry: CanvasCardEntry;
  point: { x: number; y: number };
  boardWidth: number;
  boardHeight: number;
  hostId: string;
  theme: PluginHostProps["theme"];
  prefs: DeskDeviceSettingsValues;
  zOrder: number;
  onBringToFront: () => void;
  onCommitPosition: (next: { x: number; y: number }) => void;
  onOpenDetail: () => void;
  onOpenContextMenu: () => void;
  onOpenChatModal: (chat: ChatModalTarget) => void;
}) {
  const isItem = entry.kind === "item";
  const agentId = isItem ? entry.item.agentId : entry.message.linkedAgentId;
  const fallbackStatus = isItem ? entry.item.agentStatus : null;
  const liveStatus = useLiveAgentStatus(agentId, hostId, fallbackStatus);
  const isWorking =
    liveStatus === "running" ||
    liveStatus === "initializing" ||
    (isItem && !entry.item.agentId && entry.item.bucket === "working");

  const clientName = isItem ? entry.item.clientName : entry.message.clientName;
  const monogram = isItem ? entry.item.clientMonogram : entry.message.clientMonogram;
  const title = isItem ? entry.item.title : entry.message.subject;
  const refresher = isItem
    ? entry.item.refresher
    : `${entry.message.fromName}: ${entry.message.snippet}`;
  const age = formatRelativeAge(isItem ? entry.item.timestamp : entry.message.receivedAt);
  const pillColor = isWorking
    ? theme.colors.statusSuccess
    : isItem
      ? bucketColor(entry.item.bucket, entry.item.overdue, theme)
      : entry.message.draft
        ? theme.colors.statusSuccess
        : theme.colors.statusWarning;
  const pillText = isWorking
    ? "Working"
    : isItem
      ? bucketLabel(entry.item.bucket)
      : entry.message.draft
        ? "Draft"
        : entry.message.channel;

  const animPos = useRef(new Animated.ValueXY(point)).current;
  const originRef = useRef(point);
  const movedRef = useRef(false);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!dragging) {
      originRef.current = point;
      Animated.spring(animPos, {
        toValue: point,
        friction: 8,
        tension: 75,
        useNativeDriver: false,
      }).start();
    }
  }, [point.x, point.y, dragging, animPos]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, gs) => Math.abs(gs.dx) > 5 || Math.abs(gs.dy) > 5,
        onPanResponderGrant: () => {
          movedRef.current = false;
          setDragging(true);
          onBringToFront();
        },
        onPanResponderMove: (_, gs) => {
          if (Math.abs(gs.dx) > 5 || Math.abs(gs.dy) > 5) movedRef.current = true;
          const nx = Math.max(12, Math.min(boardWidth - CARD_W - 12, originRef.current.x + gs.dx));
          const ny = Math.max(12, Math.min(boardHeight - CARD_STEP_Y, originRef.current.y + gs.dy));
          animPos.setValue({ x: nx, y: ny });
        },
        onPanResponderRelease: (_, gs) => {
          setDragging(false);
          const nx = Math.round(
            Math.max(12, Math.min(boardWidth - CARD_W - 12, originRef.current.x + gs.dx)),
          );
          const ny = Math.round(
            Math.max(12, Math.min(boardHeight - CARD_STEP_Y, originRef.current.y + gs.dy)),
          );
          originRef.current = { x: nx, y: ny };
          if (movedRef.current) {
            onCommitPosition({ x: nx, y: ny });
          }
        },
        onPanResponderTerminate: () => setDragging(false),
      }),
    [animPos, boardWidth, boardHeight, onBringToFront, onCommitPosition],
  );

  return (
    <Animated.View
      {...panResponder.panHandlers}
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        width: CARD_W,
        zIndex: dragging ? 999 : zOrder,
        transform: [
          { translateX: animPos.x },
          { translateY: animPos.y },
          { scale: dragging ? 1.03 : 1 },
        ],
      }}
    >
      <ContextTriggerBox onOpenMenu={onOpenContextMenu}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Canvas card ${clientName}: ${title}`}
          onPress={() => {
            if (!movedRef.current) onOpenDetail();
          }}
          onLongPress={onOpenContextMenu}
          style={{
            borderRadius: 15,
            backgroundColor: theme.colors.surface0,
            borderWidth: dragging ? 2 : 1,
            borderColor: dragging
              ? theme.colors.accent
              : isWorking
                ? theme.colors.statusSuccess
                : theme.colors.border,
            padding: 13,
            gap: 8,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
              <Icon name="GripVertical" size={13} color={theme.colors.foregroundMuted} />
              {isWorking ? (
                <WorkingPulseIndicator color={theme.colors.statusSuccess} size={13} />
              ) : (
                <ClientMonogram monogram={monogram} theme={theme} size={20} />
              )}
              <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600", flex: 1 }}>
                {clientName}
              </Text>
            </View>
            <StatePill label={pillText} color={pillColor} working={isWorking} theme={theme} />
          </View>

          <Text numberOfLines={2} style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600", lineHeight: 19 }}>
            {title}
          </Text>

          {prefs.showRefresher ? (
            <Text numberOfLines={2} style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 16 }}>
              {refresher}
            </Text>
          ) : null}

          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: 2 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{age}</Text>
            <View style={{ flexDirection: "row", gap: 6 }}>
              {agentId ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() =>
                    onOpenChatModal({
                      agentId,
                      title,
                      clientName,
                      fallbackStatus,
                    })
                  }
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                    borderRadius: 7,
                    backgroundColor: isWorking ? theme.colors.accent : theme.colors.surface2,
                  }}
                >
                  <Text
                    style={{
                      color: isWorking ? "#FFFFFF" : theme.colors.foreground,
                      fontSize: 11,
                      fontWeight: "600",
                    }}
                  >
                    {isWorking ? "Steer" : "Chat"}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                onPress={onOpenDetail}
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 7,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
                  Open
                </Text>
              </Pressable>
            </View>
          </View>
        </Pressable>
      </ContextTriggerBox>
    </Animated.View>
  );
}

export function SpatialCanvasView({
  entries,
  savedPositions,
  hostId,
  theme,
  prefs,
  onSavePositions,
  onOpenDetail,
  onOpenContextMenu,
  onOpenChatModal,
}: {
  entries: readonly CanvasCardEntry[];
  savedPositions: Readonly<Record<string, { x: number; y: number }>>;
  hostId: string;
  theme: PluginHostProps["theme"];
  prefs: DeskDeviceSettingsValues;
  onSavePositions: (positions: Record<string, { x: number; y: number }>, reset?: boolean) => void;
  onOpenDetail: (target: ContextMenuTarget) => void;
  onOpenContextMenu: (target: ContextMenuTarget) => void;
  onOpenChatModal: (chat: ChatModalTarget) => void;
}) {
  const visibleEntries = useMemo(() => entries.slice(0, 24), [entries]);
  const [localPositions, setLocalPositions] = useState<Record<string, { x: number; y: number }>>(
    () => ({ ...computeDefaultPositions(visibleEntries, "client"), ...savedPositions }),
  );
  const [zStack, setZStack] = useState<Record<string, number>>({});
  const topZRef = useRef(10);

  useEffect(() => {
    setLocalPositions((prev) => ({
      ...computeDefaultPositions(visibleEntries, "client"),
      ...prev,
      ...savedPositions,
    }));
  }, [visibleEntries, savedPositions]);

  const boardDims = useMemo(() => {
    let maxX = MIN_BOARD_W;
    let maxY = MIN_BOARD_H;
    for (const pt of Object.values(localPositions)) {
      if (pt.x + CARD_W + 48 > maxX) maxX = pt.x + CARD_W + 48;
      if (pt.y + CARD_STEP_Y + 48 > maxY) maxY = pt.y + CARD_STEP_Y + 48;
    }
    return { width: maxX, height: maxY };
  }, [localPositions]);

  const guideCols = Math.max(5, Math.ceil((boardDims.width - 24) / (CARD_W + 24)));

  function cluster(mode: "client" | "stage") {
    const next = computeDefaultPositions(visibleEntries, mode);
    setLocalPositions(next);
    onSavePositions(next, true);
  }

  return (
    <View style={{ gap: 10 }}>
      {/* Canvas controls */}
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
          Drag cards anywhere to organize · Tap to inspect · Right-click for actions
        </Text>
        <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
          <Pressable
            accessibilityRole="button"
            onPress={() => cluster("client")}
            style={{
              minHeight: 34,
              paddingHorizontal: 11,
              borderRadius: 9,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
              justifyContent: "center",
            }}
          >
            <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
              Cluster by Client
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => cluster("stage")}
            style={{
              minHeight: 34,
              paddingHorizontal: 11,
              borderRadius: 9,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
              justifyContent: "center",
            }}
          >
            <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
              Cluster by Stage
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Scrollable spatial board (works on desktop, tablet, and mobile!) */}
      <View
        style={{
          height: 620,
          borderRadius: 18,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
          overflow: "hidden",
        }}
      >
        <ScrollView horizontal showsHorizontalScrollIndicator>
          <ScrollView showsVerticalScrollIndicator>
            <View
              style={{
                width: boardDims.width,
                height: boardDims.height,
                position: "relative",
                backgroundColor: theme.colors.surface1,
              }}
            >
              {/* Subtle vertical guide columns for spatial orientation */}
              {Array.from({ length: guideCols }, (_, c) => (
                <View
                  key={`guide-${c}`}
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    left: 24 + c * (CARD_W + 24),
                    top: 16,
                    bottom: 16,
                    width: CARD_W,
                    borderRadius: 14,
                    borderWidth: 1,
                    borderStyle: "dashed",
                    borderColor: theme.colors.border,
                    opacity: 0.45,
                  }}
                />
              ))}

              {visibleEntries.map((entry, idx) => {
                const pt = localPositions[entry.id] ?? {
                  x: 24 + (idx % 5) * (CARD_W + 24),
                  y: 28 + Math.floor(idx / 5) * CARD_STEP_Y,
                };
                return (
                  <DraggableCanvasNode
                    key={entry.id}
                    entry={entry}
                    point={pt}
                    boardWidth={boardDims.width}
                    boardHeight={boardDims.height}
                    hostId={hostId}
                    theme={theme}
                    prefs={prefs}
                    zOrder={zStack[entry.id] ?? idx + 1}
                    onBringToFront={() => {
                      topZRef.current += 1;
                      const nextZ = topZRef.current;
                      setZStack((prev) => ({ ...prev, [entry.id]: nextZ }));
                    }}
                    onCommitPosition={(next) => {
                      setLocalPositions((prev) => ({ ...prev, [entry.id]: next }));
                      onSavePositions({ [entry.id]: next }, false);
                    }}
                    onOpenDetail={() =>
                      onOpenDetail(
                        entry.kind === "item"
                          ? { kind: "item", item: entry.item }
                          : { kind: "inbox", message: entry.message },
                      )
                    }
                    onOpenContextMenu={() =>
                      onOpenContextMenu(
                        entry.kind === "item"
                          ? { kind: "item", item: entry.item }
                          : { kind: "inbox", message: entry.message },
                      )
                    }
                    onOpenChatModal={onOpenChatModal}
                  />
                );
              })}
            </View>
          </ScrollView>
        </ScrollView>
      </View>
    </View>
  );
}
