import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, PanResponder, Platform, Pressable, Text, View } from "react-native";
import type {
  CanvasNote,
  CanvasNoteColor,
  DeskDeviceSettingsValues,
  DeskItem,
  DeskSnapshot,
  InboxMessage,
} from "../../shared/contracts";
import { ClientMonogram, StatePill } from "../components";
import { bucketColor, bucketLabel, formatRelativeAge, useLiveAgentStatus } from "../data";
import type { ContextMenuTarget } from "../layout-primitives";
import { ContextTriggerBox, WorkingPulseIndicator, type ChatModalTarget } from "../motion";
import { OriginBadgeStrip, originInputForInbox, originInputForItem } from "../origin-icons";

export type CanvasCardEntry =
  | { kind: "item"; id: string; item: DeskItem }
  | { kind: "inbox"; id: string; message: InboxMessage };

const CARD_W = 264;
const CARD_STEP_Y = 204;
const MIN_BOARD_W = 1480;
const MIN_BOARD_H = 920;

const NOTE_PALETTES: Record<
  CanvasNoteColor,
  { bg: string; border: string; header: string; swatch: string; ink: string }
> = {
  sand: {
    bg: "#FCF8EC",
    border: "#E5D8B3",
    header: "#F6EED6",
    swatch: "#E3C87D",
    ink: "#262118",
  },
  sage: {
    bg: "#EEF6F0",
    border: "#BFD8C5",
    header: "#E1EFE4",
    swatch: "#6EA37D",
    ink: "#18261C",
  },
  amber: {
    bg: "#FEF3E7",
    border: "#ECCBA7",
    header: "#FBE5CD",
    swatch: "#DF9A57",
    ink: "#2B1E12",
  },
  sky: {
    bg: "#EEF4FA",
    border: "#C2D5E8",
    header: "#E0ECF7",
    swatch: "#6B9CC9",
    ink: "#16212C",
  },
};

function computeClusterPositions(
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
  onDragStateChange,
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
  onDragStateChange: (dragging: boolean) => void;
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
  const draggingRef = useRef(false);
  const lastDragEndRef = useRef(0);
  const [dragging, setDragging] = useState(false);

  // Sync smoothly ONLY when external layout changes (e.g., Cluster or Load Layout), never fighting drag
  useEffect(() => {
    if (draggingRef.current) return;
    if (
      Math.abs(originRef.current.x - point.x) > 1 ||
      Math.abs(originRef.current.y - point.y) > 1
    ) {
      originRef.current = point;
      animPos.setValue(point);
    }
  }, [point.x, point.y, animPos]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, gs) => Math.abs(gs.dx) > 6 || Math.abs(gs.dy) > 6,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          draggingRef.current = true;
          setDragging(true);
          onDragStateChange(true);
          onBringToFront();
        },
        onPanResponderMove: (_, gs) => {
          const nx = Math.max(12, Math.min(boardWidth - CARD_W - 12, originRef.current.x + gs.dx));
          const ny = Math.max(12, Math.min(boardHeight - CARD_STEP_Y, originRef.current.y + gs.dy));
          animPos.setValue({ x: nx, y: ny });
        },
        onPanResponderRelease: (_, gs) => {
          draggingRef.current = false;
          setDragging(false);
          onDragStateChange(false);
          lastDragEndRef.current = Date.now();
          const nx = Math.round(
            Math.max(12, Math.min(boardWidth - CARD_W - 12, originRef.current.x + gs.dx)),
          );
          const ny = Math.round(
            Math.max(12, Math.min(boardHeight - CARD_STEP_Y, originRef.current.y + gs.dy)),
          );
          originRef.current = { x: nx, y: ny };
          animPos.setValue({ x: nx, y: ny });
          onCommitPosition({ x: nx, y: ny });
        },
        onPanResponderTerminate: () => {
          draggingRef.current = false;
          setDragging(false);
          onDragStateChange(false);
          animPos.setValue(originRef.current);
        },
      }),
    [animPos, boardWidth, boardHeight, onDragStateChange, onBringToFront, onCommitPosition],
  );

  return (
    <Animated.View
      {...panResponder.panHandlers}
      style={[
        {
          position: "absolute",
          left: 0,
          top: 0,
          width: CARD_W,
          zIndex: dragging ? 999 : zOrder,
          transform: [
            { translateX: animPos.x },
            { translateY: animPos.y },
            { scale: dragging ? 1.02 : 1 },
          ],
        },
        Platform.OS === "web"
          ? ({ touchAction: "none", userSelect: "none", WebkitUserSelect: "none" } as Record<
              string,
              unknown
            >)
          : {},
      ]}
    >
      <ContextTriggerBox onOpenMenu={onOpenContextMenu}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Canvas card ${clientName}: ${title}`}
          onPress={() => {
            if (Date.now() - lastDragEndRef.current < 260) return;
            onOpenDetail();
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
            shadowColor: "#000000",
            shadowOpacity: dragging ? 0.14 : 0.04,
            shadowRadius: dragging ? 16 : 6,
            shadowOffset: { width: 0, height: dragging ? 8 : 2 },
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
              <Text
                numberOfLines={1}
                style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600", flex: 1 }}
              >
                {clientName}
              </Text>
            </View>
            <StatePill label={pillText} color={pillColor} working={isWorking} theme={theme} />
          </View>

          <Text
            numberOfLines={2}
            style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600", lineHeight: 19 }}
          >
            {title}
          </Text>

          {prefs.showRefresher ? (
            <Text
              numberOfLines={2}
              style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 16 }}
            >
              {refresher}
            </Text>
          ) : null}

          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
              <OriginBadgeStrip
                input={isItem ? originInputForItem(entry.item) : originInputForInbox(entry.message)}
                theme={theme}
                mode="compact"
              />
              {age ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{age}</Text> : null}
            </View>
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

function DraggableStickyNote({
  note,
  boardWidth,
  boardHeight,
  zOrder,
  autoEdit,
  onDragStateChange,
  onBringToFront,
  onUpdate,
  onDelete,
  onFocusChange,
}: {
  note: CanvasNote;
  boardWidth: number;
  boardHeight: number;
  zOrder: number;
  autoEdit?: boolean;
  onDragStateChange: (dragging: boolean) => void;
  onBringToFront: () => void;
  onUpdate: (patch: Partial<CanvasNote>) => void;
  onDelete: () => void;
  onFocusChange?: (focused: boolean) => void;
}) {
  const palette = NOTE_PALETTES[note.color] ?? NOTE_PALETTES.sand;
  const [editing, setEditing] = useState(Boolean(autoEdit || !note.text.trim()));
  const [draftText, setDraftText] = useState(note.text);
  const [dragging, setDragging] = useState(false);

  const animPos = useRef(new Animated.ValueXY({ x: note.x, y: note.y })).current;
  const originRef = useRef({ x: note.x, y: note.y });
  const draggingRef = useRef(false);

  useEffect(() => {
    setDraftText(note.text);
  }, [note.text]);

  useEffect(() => {
    return () => {
      onFocusChange?.(false);
    };
  }, [onFocusChange]);

  useEffect(() => {
    if (draggingRef.current) return;
    if (Math.abs(originRef.current.x - note.x) > 1 || Math.abs(originRef.current.y - note.y) > 1) {
      originRef.current = { x: note.x, y: note.y };
      animPos.setValue({ x: note.x, y: note.y });
    }
  }, [note.x, note.y, animPos]);

  // Drag only from the note's top header bar so text selection/editing inside the note stays silky!
  const headerPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, gs) => Math.abs(gs.dx) > 4 || Math.abs(gs.dy) > 4,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          draggingRef.current = true;
          setDragging(true);
          onDragStateChange(true);
          onBringToFront();
        },
        onPanResponderMove: (_, gs) => {
          const nx = Math.max(12, Math.min(boardWidth - note.width - 12, originRef.current.x + gs.dx));
          const ny = Math.max(12, Math.min(boardHeight - 140, originRef.current.y + gs.dy));
          animPos.setValue({ x: nx, y: ny });
        },
        onPanResponderRelease: (_, gs) => {
          draggingRef.current = false;
          setDragging(false);
          onDragStateChange(false);
          const nx = Math.round(
            Math.max(12, Math.min(boardWidth - note.width - 12, originRef.current.x + gs.dx)),
          );
          const ny = Math.round(
            Math.max(12, Math.min(boardHeight - 140, originRef.current.y + gs.dy)),
          );
          originRef.current = { x: nx, y: ny };
          animPos.setValue({ x: nx, y: ny });
          onUpdate({ x: nx, y: ny });
        },
        onPanResponderTerminate: () => {
          draggingRef.current = false;
          setDragging(false);
          onDragStateChange(false);
          animPos.setValue(originRef.current);
        },
      }),
    [animPos, boardWidth, boardHeight, note.width, onDragStateChange, onBringToFront, onUpdate],
  );

  return (
    <Animated.View
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        width: note.width,
        zIndex: dragging ? 999 : zOrder,
        transform: [
          { translateX: animPos.x },
          { translateY: animPos.y },
          { scale: dragging ? 1.02 : 1 },
        ],
      }}
    >
      <View
        style={{
          borderRadius: 14,
          backgroundColor: palette.bg,
          borderWidth: dragging ? 2 : 1,
          borderColor: palette.border,
          overflow: "hidden",
          shadowColor: "#000000",
          shadowOpacity: dragging ? 0.14 : 0.06,
          shadowRadius: dragging ? 16 : 8,
          shadowOffset: { width: 0, height: dragging ? 8 : 3 },
        }}
      >
        {/* Note drag header + color swatches + delete */}
        <View
          {...headerPan.panHandlers}
          style={[
            {
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 10,
              paddingVertical: 7,
              backgroundColor: palette.header,
              borderBottomWidth: 1,
              borderColor: palette.border,
            },
            Platform.OS === "web"
              ? ({ touchAction: "none", userSelect: "none", WebkitUserSelect: "none" } as Record<
                  string,
                  unknown
                >)
              : {},
          ]}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <Icon name="GripVertical" size={13} color={palette.ink} />
            {(["sand", "sage", "amber", "sky"] as const).map((c) => (
              <Pressable
                key={c}
                accessibilityRole="button"
                accessibilityLabel={`Note color ${c}`}
                onPress={() => onUpdate({ color: c })}
                style={{
                  width: 14,
                  height: 14,
                  borderRadius: 7,
                  backgroundColor: NOTE_PALETTES[c].swatch,
                  borderWidth: note.color === c ? 2 : 1,
                  borderColor: note.color === c ? palette.ink : "rgba(0,0,0,0.15)",
                }}
              />
            ))}
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={editing ? "Save note" : "Edit note"}
              onPress={() => {
                if (editing) {
                  onUpdate({ text: draftText });
                  onFocusChange?.(false);
                }
                setEditing((v) => !v);
              }}
              style={{
                paddingHorizontal: 7,
                paddingVertical: 3,
                borderRadius: 6,
                backgroundColor: "rgba(0,0,0,0.06)",
              }}
            >
              <Text style={{ color: palette.ink, fontSize: 11, fontWeight: "600" }}>
                {editing ? "Done" : "Edit"}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Delete note"
              onPress={() => {
                onFocusChange?.(false);
                onDelete();
              }}
              style={{
                width: 22,
                height: 22,
                borderRadius: 6,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="X" size={13} color={palette.ink} />
            </Pressable>
          </View>
        </View>

        {/* Note body */}
        <View style={{ padding: 11, minHeight: 86 }}>
          {editing ? (
            <TextInput
              multiline
              autoFocus={Boolean(autoEdit)}
              value={draftText}
              onChangeText={(txt) => {
                setDraftText(txt);
                onUpdate({ text: txt });
              }}
              onFocus={() => onFocusChange?.(true)}
              onBlur={() => onFocusChange?.(false)}
              placeholder="Write a note, priority, or reminder..."
              placeholderTextColor="rgba(38,33,24,0.45)"
              style={{
                minHeight: 74,
                color: palette.ink,
                fontSize: 14,
                lineHeight: 20,
                textAlignVertical: "top",
              }}
            />
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                onBringToFront();
                setEditing(true);
              }}
            >
              <Text style={{ color: palette.ink, fontSize: 14, lineHeight: 20 }}>
                {note.text.trim() || "Tap to write a note..."}
              </Text>
            </Pressable>
          )}
        </View>
      </View>
    </Animated.View>
  );
}

export function SpatialCanvasView({
  entries,
  canvasState,
  hostId,
  theme,
  prefs,
  onSaveCanvas,
  onOpenDetail,
  onOpenContextMenu,
  onOpenChatModal,
  onTextInputFocusChange,
  onDragStateChange,
}: {
  entries: readonly CanvasCardEntry[];
  canvasState: NonNullable<DeskSnapshot["canvas"]>;
  hostId: string;
  theme: PluginHostProps["theme"];
  prefs: DeskDeviceSettingsValues;
  onSaveCanvas: (input: {
    positions?: Record<string, { x: number; y: number }>;
    notes?: CanvasNote[];
    reset?: boolean;
    saveLayoutAs?: string;
    loadLayoutId?: string;
    deleteLayoutId?: string;
    expectedLayoutId?: string | null;
    expectedRevision?: number;
  }) => Promise<{
    ok: boolean;
    rejectedStale?: boolean;
    revision?: number;
    activeLayoutId?: string | null;
    activeLayoutName?: string;
    positions?: Record<string, { x: number; y: number }>;
    notes?: CanvasNote[];
    savedLayouts?: NonNullable<DeskSnapshot["canvas"]>["savedLayouts"];
  }>;
  onOpenDetail: (target: ContextMenuTarget) => void;
  onOpenContextMenu: (target: ContextMenuTarget) => void;
  onOpenChatModal: (chat: ChatModalTarget) => void;
  onTextInputFocusChange?: (focused: boolean) => void;
  onDragStateChange?: (dragging: boolean) => void;
}) {
  const [visibleLimit, setVisibleLimit] = useState(24);
  const visibleEntries = useMemo(() => entries.slice(0, visibleLimit), [entries, visibleLimit]);
  const [localPositions, setLocalPositions] = useState<Record<string, { x: number; y: number }>>(
    () => ({ ...computeClusterPositions(visibleEntries, "client"), ...canvasState.positions }),
  );
  const [localNotes, setLocalNotes] = useState<CanvasNote[]>(() => canvasState.notes ?? []);
  const [activeLayoutId, setActiveLayoutId] = useState<string | null>(
    canvasState.activeLayoutId ?? null,
  );
  const [activeLayoutName, setActiveLayoutName] = useState(
    canvasState.activeLayoutName || "Workspace",
  );
  const [savedLayouts, setSavedLayouts] = useState(canvasState.savedLayouts ?? []);
  const [newNoteId, setNewNoteId] = useState<string | null>(null);
  const [saveInputOpen, setSaveInputOpen] = useState(false);
  const [layoutNameDraft, setLayoutNameDraft] = useState("");
  const [saveBadge, setSaveBadge] = useState<"idle" | "saving" | "saved" | "retry">("saved");
  const [isDraggingAny, setIsDraggingAny] = useState(false);

  useEffect(() => {
    onDragStateChange?.(isDraggingAny);
    return () => {
      onDragStateChange?.(false);
    };
  }, [isDraggingAny, onDragStateChange]);
  const [zStack, setZStack] = useState<Record<string, number>>({});
  const topZRef = useRef(20);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initializedLayoutRef = useRef<string | null>(canvasState.activeLayoutId);
  const revisionRef = useRef<number>(canvasState.revision ?? 0);
  const activeLayoutIdRef = useRef<string | null>(canvasState.activeLayoutId ?? null);
  const onSaveCanvasRef = useRef(onSaveCanvas);
  onSaveCanvasRef.current = onSaveCanvas;

  // Merged pending patch prevents concurrent card drags and sticky note edits from overwriting each other
  const pendingRef = useRef<{
    positions?: Record<string, { x: number; y: number }>;
    notes?: CanvasNote[];
    reset?: boolean;
    expectedLayoutId: string | null;
    baseRevision: number;
  } | null>(null);
  const inFlightSaveRef = useRef<Promise<void> | null>(null);
  const focusedInputKeyRef = useRef<string | null>(null);

  const reportInputFocus = (ownerKey: string, focused: boolean) => {
    if (focused) {
      focusedInputKeyRef.current = ownerKey;
      onTextInputFocusChange?.(true);
    } else if (focusedInputKeyRef.current === ownerKey) {
      focusedInputKeyRef.current = null;
      onTextInputFocusChange?.(false);
    }
  };

  // Merge newly appeared cards without clobbering user's local dragged positions
  useEffect(() => {
    setLocalPositions((prev) => {
      const defaults = computeClusterPositions(visibleEntries, "client");
      const merged: Record<string, { x: number; y: number }> = { ...defaults, ...prev };
      return merged;
    });
  }, [visibleEntries]);

  // Sync savedLayouts list and clean server revisions without overwriting active local edits
  useEffect(() => {
    setSavedLayouts(canvasState.savedLayouts ?? []);
    const incomingRev = typeof canvasState.revision === "number" ? canvasState.revision : 0;
    const layoutChanged = canvasState.activeLayoutId !== initializedLayoutRef.current;
    const isCleanLocally = !pendingRef.current && !inFlightSaveRef.current;

    if (layoutChanged || (isCleanLocally && incomingRev > revisionRef.current)) {
      initializedLayoutRef.current = canvasState.activeLayoutId;
      activeLayoutIdRef.current = canvasState.activeLayoutId ?? null;
      revisionRef.current = incomingRev;
      setActiveLayoutId(canvasState.activeLayoutId ?? null);
      setActiveLayoutName(canvasState.activeLayoutName || "Workspace");
      setLocalPositions({
        ...computeClusterPositions(visibleEntries, "client"),
        ...canvasState.positions,
      });
      setLocalNotes(canvasState.notes ?? []);
    }
  }, [canvasState, visibleEntries]);

  async function flushPendingSave(): Promise<void> {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (inFlightSaveRef.current) {
      try {
        await inFlightSaveRef.current;
      } catch {
        // Ignore prior failure and continue with latest pending state
      }
    }
    const payload = pendingRef.current;
    if (!payload) return;
    pendingRef.current = null;

    const req = {
      ...(payload.positions ? { positions: payload.positions } : {}),
      ...(payload.notes ? { notes: payload.notes } : {}),
      ...(payload.reset ? { reset: true } : {}),
      expectedLayoutId: payload.expectedLayoutId,
      expectedRevision: payload.baseRevision,
    };

    const run = onSaveCanvasRef
      .current(req)
      .then((res) => {
        if (res.savedLayouts) setSavedLayouts(res.savedLayouts);
        if (res.rejectedStale) {
          // Discard any stale queued full-note replacements rooted in the rejected revision
          const authRev = typeof res.revision === "number" ? res.revision : revisionRef.current;
          if (pendingRef.current && pendingRef.current.baseRevision < authRev) {
            if (pendingRef.current.notes !== undefined) {
              pendingRef.current = pendingRef.current.positions
                ? {
                    positions: pendingRef.current.positions,
                    expectedLayoutId: res.activeLayoutId ?? null,
                    baseRevision: authRev,
                  }
                : null;
            } else {
              pendingRef.current.baseRevision = authRev;
            }
          }
          revisionRef.current = authRev;
          const authLayoutId = res.activeLayoutId ?? null;
          activeLayoutIdRef.current = authLayoutId;
          initializedLayoutRef.current = authLayoutId;
          setActiveLayoutId(authLayoutId);
          if (res.activeLayoutName) setActiveLayoutName(res.activeLayoutName);
          if (res.positions) {
            setLocalPositions({
              ...computeClusterPositions(visibleEntries, "client"),
              ...res.positions,
            });
          }
          if (res.notes) setLocalNotes(res.notes);
          setSaveBadge("idle");
        } else {
          if (typeof res.revision === "number") {
            revisionRef.current = res.revision;
            if (pendingRef.current && pendingRef.current.baseRevision < res.revision) {
              pendingRef.current.baseRevision = res.revision;
            }
          }
          setSaveBadge(pendingRef.current ? "saving" : "saved");
        }
      })
      .catch(() => {
        // Retain failed mutation merged under any newer pending edits for automatic retry
        const newer = pendingRef.current;
        pendingRef.current = {
          expectedLayoutId: newer?.expectedLayoutId ?? payload.expectedLayoutId,
          baseRevision: Math.min(payload.baseRevision, newer?.baseRevision ?? payload.baseRevision),
          positions:
            payload.positions || newer?.positions
              ? { ...(payload.positions ?? {}), ...(newer?.positions ?? {}) }
              : undefined,
          notes: newer?.notes ?? payload.notes,
          reset: Boolean(payload.reset || newer?.reset),
        };
        setSaveBadge("retry");
      })
      .finally(() => {
        inFlightSaveRef.current = null;
      });

    inFlightSaveRef.current = run;
    await run;
  }

  useEffect(() => {
    return () => {
      onTextInputFocusChange?.(false);
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (pendingRef.current) {
        void flushPendingSave();
      }
    };
  }, [onTextInputFocusChange]);

  function scheduleAutoSave(next: {
    positions?: Record<string, { x: number; y: number }>;
    notes?: CanvasNote[];
    reset?: boolean;
  }) {
    setSaveBadge("saving");
    const prev = pendingRef.current;
    pendingRef.current = {
      expectedLayoutId: activeLayoutIdRef.current,
      baseRevision: prev ? prev.baseRevision : revisionRef.current,
      positions: next.reset
        ? { ...(next.positions ?? {}) }
        : prev?.positions || next.positions
          ? { ...(prev?.positions ?? {}), ...(next.positions ?? {}) }
          : undefined,
      notes: next.notes !== undefined ? next.notes : prev?.notes,
      reset: Boolean(next.reset || prev?.reset),
    };

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      void flushPendingSave();
    }, 320);
  }

  function cluster(mode: "client" | "stage") {
    const next = computeClusterPositions(visibleEntries, mode);
    setLocalPositions(next);
    scheduleAutoSave({ positions: next, notes: localNotes, reset: true });
  }

  function addStickyNote() {
    const id = `note-${Date.now()}`;
    const offset = (localNotes.length % 5) * 28;
    const created: CanvasNote = {
      id,
      text: "",
      x: 42 + offset,
      y: 36 + offset,
      color: (["sand", "sage", "amber", "sky"] as const)[localNotes.length % 4],
      width: 248,
      updatedAt: new Date().toISOString(),
    };
    const nextNotes = [...localNotes, created];
    topZRef.current += 1;
    setZStack((prev) => ({ ...prev, [id]: topZRef.current }));
    setNewNoteId(id);
    setLocalNotes(nextNotes);
    scheduleAutoSave({ notes: nextNotes });
  }

  function updateNote(id: string, patch: Partial<CanvasNote>) {
    setLocalNotes((prev) => {
      const nextNotes = prev.map((n) =>
        n.id === id ? { ...n, ...patch, updatedAt: new Date().toISOString() } : n,
      );
      scheduleAutoSave({ notes: nextNotes });
      return nextNotes;
    });
  }

  function deleteNote(id: string) {
    setLocalNotes((prev) => {
      const nextNotes = prev.filter((n) => n.id !== id);
      scheduleAutoSave({ notes: nextNotes });
      return nextNotes;
    });
  }

  async function handleSaveNamedLayout() {
    const name = layoutNameDraft.trim();
    if (!name) return;
    await flushPendingSave();
    setSaveBadge("saving");
    const res = await onSaveCanvas({
      positions: localPositions,
      notes: localNotes,
      saveLayoutAs: name,
    });
    if (res.ok) {
      if (typeof res.revision === "number") revisionRef.current = res.revision;
      const nextId = res.activeLayoutId ?? null;
      activeLayoutIdRef.current = nextId;
      initializedLayoutRef.current = nextId;
      setActiveLayoutId(nextId);
      setActiveLayoutName(res.activeLayoutName ?? name);
      if (res.savedLayouts) setSavedLayouts(res.savedLayouts);
      setLayoutNameDraft("");
      setSaveInputOpen(false);
      onTextInputFocusChange?.(false);
      setSaveBadge("saved");
    }
  }

  async function handleLoadLayout(id: string) {
    await flushPendingSave();
    setSaveBadge("saving");
    const res = await onSaveCanvas({ loadLayoutId: id });
    if (res.ok) {
      if (typeof res.revision === "number") revisionRef.current = res.revision;
      const nextId = res.activeLayoutId ?? id;
      activeLayoutIdRef.current = nextId;
      initializedLayoutRef.current = nextId;
      setActiveLayoutId(nextId);
      if (res.activeLayoutName) setActiveLayoutName(res.activeLayoutName);
      if (res.positions) {
        setLocalPositions({
          ...computeClusterPositions(visibleEntries, "client"),
          ...res.positions,
        });
      }
      if (res.notes) setLocalNotes(res.notes);
      if (res.savedLayouts) setSavedLayouts(res.savedLayouts);
      setSaveBadge("saved");
    }
  }

  async function handleDeleteLayout(id: string) {
    await flushPendingSave();
    const res = await onSaveCanvas({ deleteLayoutId: id });
    if (res.ok && res.savedLayouts) {
      if (typeof res.revision === "number") revisionRef.current = res.revision;
      const nextId = res.activeLayoutId ?? null;
      activeLayoutIdRef.current = nextId;
      initializedLayoutRef.current = nextId;
      setActiveLayoutId(nextId);
      setSavedLayouts(res.savedLayouts);
      if (res.activeLayoutName) setActiveLayoutName(res.activeLayoutName);
    }
  }

  const boardDims = useMemo(() => {
    let maxX = MIN_BOARD_W;
    let maxY = MIN_BOARD_H;
    for (const pt of Object.values(localPositions)) {
      if (pt.x + CARD_W + 48 > maxX) maxX = pt.x + CARD_W + 48;
      if (pt.y + CARD_STEP_Y + 48 > maxY) maxY = pt.y + CARD_STEP_Y + 48;
    }
    for (const n of localNotes) {
      if (n.x + n.width + 48 > maxX) maxX = n.x + n.width + 48;
      if (n.y + 220 > maxY) maxY = n.y + 220;
    }
    return { width: maxX, height: maxY };
  }, [localPositions, localNotes]);

  const guideCols = Math.max(5, Math.ceil((boardDims.width - 24) / (CARD_W + 24)));

  return (
    <View style={{ gap: 10 }}>
      {/* Canvas action toolbar: Add note, Cluster presets, Auto-save badge, Named layouts */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add sticky note to canvas"
            onPress={addStickyNote}
            style={({ pressed }) => ({
              minHeight: 44,
              paddingHorizontal: 14,
              borderRadius: 10,
              backgroundColor: theme.colors.accent,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              opacity: pressed ? 0.85 : 1,
            })}
          >
            <Icon name="StickyNote" size={14} color="#FFFFFF" />
            <Text style={{ color: "#FFFFFF", fontSize: 13, fontWeight: "600" }}>Add note</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            onPress={() => cluster("client")}
            style={{
              minHeight: 44,
              paddingHorizontal: 12,
              borderRadius: 10,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
              justifyContent: "center",
            }}
          >
            <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
              Cluster by Client
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            onPress={() => cluster("stage")}
            style={{
              minHeight: 44,
              paddingHorizontal: 12,
              borderRadius: 10,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
              justifyContent: "center",
            }}
          >
            <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
              Cluster by Stage
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Save named canvas layout"
            onPress={() => setSaveInputOpen((v) => !v)}
            style={{
              minHeight: 44,
              paddingHorizontal: 12,
              borderRadius: 10,
              backgroundColor: saveInputOpen ? theme.colors.surface2 : theme.colors.surface1,
              borderWidth: 1,
              borderColor: saveInputOpen ? theme.colors.accent : theme.colors.border,
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
            }}
          >
            <Icon name="Bookmark" size={13} color={theme.colors.foregroundMuted} />
            <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
              Save layout
            </Text>
          </Pressable>
        </View>

        <Pressable
          accessibilityRole="button"
          onPress={() => {
            if (saveBadge === "retry") void flushPendingSave();
          }}
          style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
        >
          <View
            style={{
              width: 7,
              height: 7,
              borderRadius: 4,
              backgroundColor:
                saveBadge === "retry"
                  ? theme.colors.statusDanger
                  : saveBadge === "saving"
                    ? theme.colors.statusWarning
                    : theme.colors.statusSuccess,
            }}
          />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "500" }}>
            {activeLayoutName} ·{" "}
            {saveBadge === "retry"
              ? "Save failed, tap to retry"
              : saveBadge === "saving"
                ? "Saving..."
                : "Auto-saved"}
            {visibleEntries.length < entries.length
              ? ` · ${visibleEntries.length}/${entries.length} cards`
              : ""}
          </Text>
        </Pressable>
      </View>

      {/* Inline Save Layout form + saved layout chips */}
      {saveInputOpen || savedLayouts.length > 0 ? (
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          {saveInputOpen ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <TextInput
                value={layoutNameDraft}
                onChangeText={setLayoutNameDraft}
                onFocus={() => reportInputFocus("layout-name", true)}
                onBlur={() => reportInputFocus("layout-name", false)}
                placeholder="Layout name (e.g. Morning Blitz)..."
                placeholderTextColor={theme.colors.foregroundMuted}
                style={{
                  minWidth: 210,
                  minHeight: 36,
                  paddingHorizontal: 10,
                  borderRadius: 9,
                  borderWidth: 1,
                  borderColor: theme.colors.accent,
                  backgroundColor: theme.colors.surface0,
                  color: theme.colors.foreground,
                  fontSize: 13,
                }}
              />
              <Pressable
                accessibilityRole="button"
                onPress={() => void handleSaveNamedLayout()}
                style={{
                  minHeight: 36,
                  paddingHorizontal: 12,
                  borderRadius: 9,
                  backgroundColor: theme.colors.accent,
                  justifyContent: "center",
                }}
              >
                <Text style={{ color: "#FFFFFF", fontSize: 12, fontWeight: "600" }}>Save</Text>
              </Pressable>
            </View>
          ) : null}

          {savedLayouts.map((layoutItem) => {
            const isCurrent = layoutItem.name === activeLayoutName;
            return (
              <View
                key={layoutItem.id}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  borderRadius: 999,
                  backgroundColor: isCurrent ? theme.colors.foreground : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: isCurrent ? theme.colors.foreground : theme.colors.border,
                  paddingLeft: 10,
                  paddingRight: 6,
                  minHeight: 32,
                  gap: 5,
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void handleLoadLayout(layoutItem.id)}
                >
                  <Text
                    style={{
                      color: isCurrent ? theme.colors.surface0 : theme.colors.foreground,
                      fontSize: 12,
                      fontWeight: "600",
                    }}
                  >
                    {layoutItem.name} ({layoutItem.noteCount}n)
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Delete layout ${layoutItem.name}`}
                  onPress={() => void handleDeleteLayout(layoutItem.id)}
                  style={{ padding: 2 }}
                >
                  <Icon
                    name="X"
                    size={12}
                    color={isCurrent ? theme.colors.surface0 : theme.colors.foregroundMuted}
                  />
                </Pressable>
              </View>
            );
          })}
        </View>
      ) : null}

      {/* Scrollable spatial board (scroll pauses while actively dragging any card or note!) */}
      <View
        style={{
          height: 640,
          borderRadius: 18,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
          overflow: "hidden",
        }}
      >
        <ScrollView horizontal scrollEnabled={!isDraggingAny} showsHorizontalScrollIndicator>
          <ScrollView scrollEnabled={!isDraggingAny} showsVerticalScrollIndicator>
            <View
              style={{
                width: boardDims.width,
                height: boardDims.height,
                position: "relative",
                backgroundColor: theme.colors.surface1,
              }}
            >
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

              {/* Thread & inbox cards */}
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
                    onDragStateChange={setIsDraggingAny}
                    onBringToFront={() => {
                      topZRef.current += 1;
                      const nextZ = topZRef.current;
                      setZStack((prev) => ({ ...prev, [entry.id]: nextZ }));
                    }}
                    onCommitPosition={(next) => {
                      const updated = { ...localPositions, [entry.id]: next };
                      setLocalPositions(updated);
                      scheduleAutoSave({ positions: { [entry.id]: next } });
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

              {/* Freeform editable sticky notes */}
              {localNotes.map((note, idx) => (
                <DraggableStickyNote
                  key={note.id}
                  note={note}
                  boardWidth={boardDims.width}
                  boardHeight={boardDims.height}
                  zOrder={zStack[note.id] ?? 100 + idx}
                  autoEdit={note.id === newNoteId}
                  onDragStateChange={setIsDraggingAny}
                  onBringToFront={() => {
                    topZRef.current += 1;
                    const nextZ = topZRef.current;
                    setZStack((prev) => ({ ...prev, [note.id]: nextZ }));
                  }}
                  onUpdate={(patch) => updateNote(note.id, patch)}
                  onDelete={() => deleteNote(note.id)}
                  onFocusChange={(focused) => reportInputFocus(`note:${note.id}`, focused)}
                />
              ))}
            </View>
          </ScrollView>
        </ScrollView>
      </View>

      {visibleEntries.length < entries.length ? (
        <View style={{ alignItems: "center", paddingTop: 2 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Load more cards onto canvas"
            onPress={() => setVisibleLimit((n) => n + 24)}
            style={({ pressed }) => ({
              minHeight: 44,
              paddingHorizontal: 18,
              borderRadius: 10,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
              justifyContent: "center",
              opacity: pressed ? 0.78 : 1,
            })}
          >
            <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
              Show more cards on canvas ({visibleEntries.length} of {entries.length} shown)
            </Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
