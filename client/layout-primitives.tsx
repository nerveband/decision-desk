import { usePaseo, type PluginHostProps, type PluginScreenProps } from "@getpaseo/plugin/client";
import { AgentChat, Icon, Modal, Shortcut, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { PanResponder, Pressable, Text, View } from "react-native";
import type {
  DeskDeviceSettingsValues,
  DeskItem,
  InboxMessage,
} from "../shared/contracts";
import {
  ClientMonogram,
  DecisionCard,
  DeskButton,
  type RelayTarget,
  type StartTaskSeed,
} from "./components";
import { DEFAULT_DEVICE_PREFS, useLiveAgentStatus } from "./data";
import { InboxMessageCard } from "./inbox-components";
import type { ArchiveEmailTarget, RetagTarget } from "./modals";
import {
  ContextTriggerBox,
  WorkingPulseIndicator,
  type ChatModalTarget,
} from "./motion";

export { ContextTriggerBox, type ChatModalTarget };

/**
 * Cross-platform draggable column divider built on React Native PanResponder.
 * Works with mouse drag on desktop and finger drag on iPad/tablet.
 * Double-tap resets to the default width.
 */
export function ResizableSplitter({
  value,
  min,
  max,
  defaultValue,
  invertDelta = false,
  theme,
  accessibilityLabel = "Resize column",
  onChange,
  onCommit,
}: {
  value: number;
  min: number;
  max: number;
  defaultValue: number;
  invertDelta?: boolean;
  theme: PluginHostProps["theme"];
  accessibilityLabel?: string;
  onChange: (next: number) => void;
  onCommit: (next: number) => void;
}) {
  const [active, setActive] = useState(false);
  const [hovered, setHovered] = useState(false);
  const startWidthRef = useRef(value);
  const latestWidthRef = useRef(value);
  const lastTapRef = useRef(0);
  latestWidthRef.current = value;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, gs) => Math.abs(gs.dx) > 2,
        onPanResponderGrant: () => {
          const now = Date.now();
          if (now - lastTapRef.current < 320) {
            onChange(defaultValue);
            onCommit(defaultValue);
          }
          lastTapRef.current = now;
          startWidthRef.current = latestWidthRef.current;
          setActive(true);
        },
        onPanResponderMove: (_, gs) => {
          const delta = invertDelta ? -gs.dx : gs.dx;
          const clamped = Math.round(Math.max(min, Math.min(max, startWidthRef.current + delta)));
          latestWidthRef.current = clamped;
          onChange(clamped);
        },
        onPanResponderRelease: () => {
          setActive(false);
          onCommit(latestWidthRef.current);
        },
        onPanResponderTerminate: () => {
          setActive(false);
          onCommit(latestWidthRef.current);
        },
      }),
    [min, max, defaultValue, invertDelta, onChange, onCommit],
  );

  return (
    <View
      {...panResponder.panHandlers}
      accessibilityLabel={accessibilityLabel}
      style={{
        width: 14,
        alignSelf: "stretch",
        alignItems: "center",
        justifyContent: "center",
        paddingVertical: 12,
      }}
    >
      <Pressable
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        style={{
          flex: 1,
          width: 14,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <View
          style={{
            width: active || hovered ? 4 : 2,
            flex: 1,
            maxHeight: 160,
            minHeight: 48,
            borderRadius: 999,
            backgroundColor: active
              ? theme.colors.accent
              : hovered
                ? theme.colors.foregroundMuted
                : theme.colors.border,
          }}
        />
      </Pressable>
    </View>
  );
}

/**
 * Wide, bright, minimizable floating AgentChat overlay.
 * Avoids narrow modal widths and heavy dark scrims: expands up to 1140px (92% viewport)
 * over a soft translucent veil, collapses to a persistent bottom-right pill without
 * unmounting the live chat composer, and works cleanly on desktop, tablet, and mobile.
 */
export function ThreadChatModal({
  target,
  hostId,
  theme,
  layout,
  navigation,
  wide = true,
  minimized = false,
  onToggleWide,
  onMinimizedChange,
  onClose,
}: {
  target: ChatModalTarget | null;
  hostId: string;
  theme: PluginHostProps["theme"];
  layout: PluginHostProps["layout"];
  navigation: PluginScreenProps["navigation"];
  wide?: boolean;
  minimized?: boolean;
  onToggleWide?: () => void;
  onMinimizedChange?: (next: boolean) => void;
  onClose: () => void;
}) {
  const canEmbed = typeof AgentChat === "function";
  const paseo = usePaseo();
  const toast = useToast();
  const liveStatus = useLiveAgentStatus(target?.agentId, hostId, target?.fallbackStatus ?? null);
  const isWorking = liveStatus === "running" || liveStatus === "initializing";
  const [localMin, setLocalMin] = useState(minimized);
  const [contextSent, setContextSent] = useState(false);
  const [sendingContext, setSendingContext] = useState(false);

  useEffect(() => {
    setLocalMin(minimized);
  }, [minimized]);

  useEffect(() => {
    setContextSent(false);
    setSendingContext(false);
  }, [target?.agentId, target?.contextPrompt]);

  async function sendContextToThread() {
    if (!target?.contextPrompt || sendingContext) return;
    setSendingContext(true);
    try {
      const handle = paseo.agents.ref(target.agentId);
      try {
        await handle.send(target.contextPrompt, {
          activeTurnBehavior: "queue",
        } as Parameters<typeof handle.send>[1]);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (/queue|activeTurnBehavior|unsupported/i.test(msg)) {
          await handle.send(target.contextPrompt);
        } else {
          throw error;
        }
      }
      setContextSent(true);
      toast.show("Sent item context to thread", { variant: "success" });
    } catch {
      toast.error("Could not send context to thread.");
    } finally {
      setSendingContext(false);
    }
  }

  const isMinimized = onMinimizedChange ? minimized : localMin;
  const setMinimized = (next: boolean) => {
    setLocalMin(next);
    onMinimizedChange?.(next);
  };

  if (!target) return null;

  const hiddenChatA11y = isMinimized
    ? ({
        "aria-hidden": true,
        inert: true,
        importantForAccessibility: "no-hide-descendants",
      } as Record<string, unknown>)
    : {};

  if (layout.compact) {
    return (
      <>
        <Modal
          open={Boolean(target) && !isMinimized}
          onOpenChange={(open) => {
            if (!open) onClose();
          }}
          title={`${target.clientName}: ${target.title}`}
          icon={
            isWorking ? (
              <WorkingPulseIndicator color={theme.colors.statusSuccess} size={15} />
            ) : (
              <Icon name="MessageSquare" size={16} color={theme.colors.accent} />
            )
          }
        >
          <Modal.Content
            scrollable={false}
            style={{ flex: 1, minHeight: 0 }}
            contentContainerStyle={{ padding: 0, gap: 0, flex: 1, minHeight: 0 }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 6,
                paddingHorizontal: 12,
                paddingVertical: 6,
                backgroundColor: theme.colors.surface1,
                borderBottomWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              {target.contextPrompt ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Send card context to thread"
                  disabled={sendingContext || contextSent}
                  onPress={() => void sendContextToThread()}
                  style={({ pressed }) => ({
                    flex: 1,
                    minWidth: 0,
                    minHeight: 34,
                    paddingHorizontal: 10,
                    borderRadius: 8,
                    backgroundColor: contextSent ? theme.colors.surface2 : theme.colors.accent,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    opacity: sendingContext ? 0.6 : pressed ? 0.85 : 1,
                  })}
                >
                  <Icon
                    name={contextSent ? "Check" : "Send"}
                    size={13}
                    color={contextSent ? theme.colors.statusSuccess : "#FFFFFF"}
                  />
                  <Text
                    numberOfLines={1}
                    style={{
                      flex: 1,
                      flexShrink: 1,
                      color: contextSent ? theme.colors.foregroundMuted : "#FFFFFF",
                      fontSize: 12,
                      fontWeight: "600",
                    }}
                  >
                    {contextSent
                      ? "Context sent · dictate or type below"
                      : `Attach: ${target.contextLabel ?? target.title}`}
                  </Text>
                </Pressable>
              ) : (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                  <Icon name="Mic" size={13} color={theme.colors.accent} />
                  <Text
                    numberOfLines={1}
                    style={{ flex: 1, flexShrink: 1, color: theme.colors.foregroundMuted, fontSize: 12 }}
                  >
                    {isWorking
                      ? "Working · tap mic or type to steer"
                      : "Tap mic in composer to dictate reply"}
                  </Text>
                </View>
              )}

              <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 0 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Minimize chat to corner pill"
                  onPress={() => setMinimized(true)}
                  style={({ pressed }) => ({
                    width: 34,
                    height: 34,
                    borderRadius: 8,
                    backgroundColor: theme.colors.surface2,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: pressed ? 0.78 : 1,
                  })}
                >
                  <Icon name="Minus" size={14} color={theme.colors.foreground} />
                </Pressable>
                {navigation?.openAgent ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Open agent full screen"
                    onPress={() => {
                      onClose();
                      navigation.openAgent({
                        agentId: target.agentId,
                        serverId: hostId,
                        ...(navigation.supportsFocusHost ? { focusHost: true } : {}),
                      });
                    }}
                    style={({ pressed }) => ({
                      width: 34,
                      height: 34,
                      borderRadius: 8,
                      backgroundColor: theme.colors.surface2,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                      alignItems: "center",
                      justifyContent: "center",
                      opacity: pressed ? 0.78 : 1,
                    })}
                  >
                    <Icon name="ArrowUpRight" size={14} color={theme.colors.foreground} />
                  </Pressable>
                ) : null}
              </View>
            </View>
            <View style={{ flex: 1, minHeight: 420, backgroundColor: theme.colors.surface0 }}>
              {canEmbed ? (
                <AgentChat
                  agentId={target.agentId}
                  hostId={hostId}
                  composer={{
                    controls: "all",
                    placeholder: isWorking
                      ? "Steer this running agent..."
                      : "Dictate or type your reply...",
                  }}
                />
              ) : (
                <View style={{ padding: 20, gap: 10 }}>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 15 }}>
                    Embedded AgentChat requires Paseo 0.20+. Tap Full tab to open this thread natively.
                  </Text>
                </View>
              )}
            </View>
          </Modal.Content>
        </Modal>

        {isMinimized ? (
          <View
            style={{
              position: "absolute",
              right: 12,
              bottom: 94,
              zIndex: 85,
              maxWidth: 320,
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              paddingLeft: 14,
              paddingRight: 6,
              paddingVertical: 6,
              borderRadius: 999,
              backgroundColor: theme.colors.surface0,
              borderWidth: 1,
              borderColor: isWorking ? theme.colors.statusSuccess : theme.colors.accent,
              shadowColor: "#000000",
              shadowOpacity: 0.14,
              shadowRadius: 14,
              shadowOffset: { width: 0, height: 6 },
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Restore minimized chat"
              onPress={() => setMinimized(false)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                flexShrink: 1,
                minHeight: 44,
              }}
            >
              {isWorking ? (
                <WorkingPulseIndicator color={theme.colors.statusSuccess} size={15} />
              ) : (
                <Icon name="MessageSquare" size={15} color={theme.colors.accent} />
              )}
              <Text
                numberOfLines={1}
                style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600", maxWidth: 200 }}
              >
                {target.clientName}: {target.title}
              </Text>
              <Icon name="Maximize2" size={13} color={theme.colors.foregroundMuted} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close minimized chat"
              onPress={onClose}
              style={{
                width: 44,
                height: 44,
                borderRadius: 999,
                backgroundColor: theme.colors.surface2,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
        ) : null}
      </>
    );
  }

  return (
    <>
      {/* Soft light scrim + wide floating panel (hidden & inert when minimized to preserve draft/scroll) */}
      <View
        {...hiddenChatA11y}
        pointerEvents={isMinimized ? "none" : "box-none"}
        style={
          isMinimized
            ? {
                position: "absolute",
                width: 0,
                height: 0,
                opacity: 0,
                overflow: "hidden",
              }
            : {
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                zIndex: 80,
                justifyContent: "center",
                alignItems: "center",
                padding: layout.compact ? 8 : 20,
              }
        }
      >
        {/* Ultra-light translucent backdrop (clicking outside minimizes instead of losing chat) */}
        {!isMinimized ? (
          <Pressable
            accessibilityLabel="Minimize floating chat"
            onPress={() => setMinimized(true)}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: "rgba(24, 24, 22, 0.14)",
            }}
          />
        ) : null}

        <View
          style={{
            width: layout.compact ? "100%" : wide ? "94%" : "72%",
            maxWidth: layout.compact ? 640 : wide ? 1160 : 780,
            height: layout.compact ? "90%" : wide ? "88%" : "78%",
            minHeight: 420,
            borderRadius: 18,
            backgroundColor: theme.colors.surface0,
            borderWidth: 1,
            borderColor: isWorking ? theme.colors.statusSuccess : theme.colors.border,
            overflow: "hidden",
            shadowColor: "#000000",
            shadowOpacity: 0.14,
            shadowRadius: 24,
            shadowOffset: { width: 0, height: 10 },
          }}
        >
          {/* Floating chat header */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              paddingHorizontal: 16,
              paddingVertical: 11,
              backgroundColor: theme.colors.surface1,
              borderBottomWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1, minWidth: 0 }}>
              {isWorking ? (
                <WorkingPulseIndicator color={theme.colors.statusSuccess} size={16} />
              ) : (
                <Icon name="MessageSquare" size={16} color={theme.colors.accent} />
              )}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  numberOfLines={1}
                  style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}
                >
                  {target.clientName}: {target.title}
                </Text>
                <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                  {isWorking
                    ? "Agent is working · steer live below"
                    : "Live Paseo conversation · click outside or press M to minimize"}
                </Text>
              </View>
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              {!layout.compact && onToggleWide ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={wide ? "Use standard chat width" : "Expand chat wide"}
                  onPress={onToggleWide}
                  style={{
                    minHeight: 34,
                    paddingHorizontal: 10,
                    borderRadius: 9,
                    backgroundColor: theme.colors.surface2,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 5,
                  }}
                >
                  <Icon
                    name={wide ? "Minimize2" : "Maximize2"}
                    size={13}
                    color={theme.colors.foreground}
                  />
                  <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                    {wide ? "Compact" : "Wide"}
                  </Text>
                </Pressable>
              ) : null}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Minimize chat to corner pill"
                onPress={() => setMinimized(true)}
                style={{
                  minHeight: layout.compact ? 44 : 36,
                  minWidth: layout.compact ? 44 : undefined,
                  paddingHorizontal: layout.compact ? 12 : 10,
                  borderRadius: 9,
                  backgroundColor: theme.colors.surface2,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 5,
                }}
              >
                <Icon name="Minus" size={14} color={theme.colors.foreground} />
                {!layout.compact ? (
                  <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                    Minimize
                  </Text>
                ) : null}
              </Pressable>

              {navigation?.openAgent ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open agent full screen"
                  onPress={() => {
                    onClose();
                    navigation.openAgent({
                      agentId: target.agentId,
                      serverId: hostId,
                      ...(navigation.supportsFocusHost ? { focusHost: true } : {}),
                    });
                  }}
                  style={{
                    minHeight: layout.compact ? 44 : 36,
                    minWidth: layout.compact ? 44 : undefined,
                    paddingHorizontal: layout.compact ? 12 : 10,
                    borderRadius: 9,
                    backgroundColor: theme.colors.surface2,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 5,
                  }}
                >
                  <Icon name="ArrowUpRight" size={14} color={theme.colors.foreground} />
                  {!layout.compact ? (
                    <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                      Full tab
                    </Text>
                  ) : null}
                </Pressable>
              ) : null}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close floating chat"
                onPress={onClose}
                style={{
                  width: layout.compact ? 44 : 36,
                  height: layout.compact ? 44 : 36,
                  borderRadius: 9,
                  backgroundColor: theme.colors.surface2,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="X" size={15} color={theme.colors.foreground} />
              </Pressable>
            </View>
          </View>

          {target.contextPrompt ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                paddingHorizontal: 16,
                paddingVertical: 8,
                backgroundColor: theme.colors.surface2,
                borderBottomWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <Text
                numberOfLines={1}
                style={{ flex: 1, flexShrink: 1, color: theme.colors.foregroundMuted, fontSize: 12 }}
              >
                Item context: {target.contextLabel ?? target.title}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Send card context to thread"
                disabled={sendingContext || contextSent}
                onPress={() => void sendContextToThread()}
                style={({ pressed }) => ({
                  minHeight: 32,
                  paddingHorizontal: 10,
                  borderRadius: 8,
                  backgroundColor: contextSent ? theme.colors.surface1 : theme.colors.accent,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  opacity: sendingContext ? 0.6 : pressed ? 0.85 : 1,
                })}
              >
                <Icon
                  name={contextSent ? "Check" : "Send"}
                  size={12}
                  color={contextSent ? theme.colors.statusSuccess : "#FFFFFF"}
                />
                <Text
                  style={{
                    color: contextSent ? theme.colors.foregroundMuted : "#FFFFFF",
                    fontSize: 12,
                    fontWeight: "600",
                  }}
                >
                  {contextSent ? "Context sent" : "Attach context"}
                </Text>
              </Pressable>
            </View>
          ) : null}

          <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
            {canEmbed ? (
              <AgentChat
                agentId={target.agentId}
                hostId={hostId}
                composer={{
                  controls: "all",
                  placeholder: isWorking
                    ? "Steer this running agent..."
                    : "Dictate or type your reply...",
                }}
              />
            ) : (
              <View style={{ padding: 20, gap: 10 }}>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 15 }}>
                  Embedded AgentChat requires Paseo 0.20+. Tap Full tab to open this thread natively.
                </Text>
              </View>
            )}
          </View>
        </View>
      </View>

      {/* Persistent minimized corner pill (stays live while you keep working in Decision Desk!) */}
      {isMinimized ? (
        <View
          style={{
            position: "absolute",
            right: layout.compact ? 12 : 22,
            bottom: layout.compact ? 94 : 20,
            zIndex: 85,
            maxWidth: layout.compact ? 320 : 400,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingLeft: 14,
            paddingRight: 6,
            paddingVertical: 6,
            borderRadius: 999,
            backgroundColor: theme.colors.surface0,
            borderWidth: 1,
            borderColor: isWorking ? theme.colors.statusSuccess : theme.colors.accent,
            shadowColor: "#000000",
            shadowOpacity: 0.14,
            shadowRadius: 14,
            shadowOffset: { width: 0, height: 6 },
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Restore minimized chat"
            onPress={() => setMinimized(false)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              flexShrink: 1,
              minHeight: layout.compact ? 44 : 36,
            }}
          >
            {isWorking ? (
              <WorkingPulseIndicator color={theme.colors.statusSuccess} size={15} />
            ) : (
              <Icon name="MessageSquare" size={15} color={theme.colors.accent} />
            )}
            <Text
              numberOfLines={1}
              style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600", maxWidth: 220 }}
            >
              {target.clientName}: {target.title}
            </Text>
            <Icon name="Maximize2" size={13} color={theme.colors.foregroundMuted} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close minimized chat"
            onPress={onClose}
            style={{
              width: layout.compact ? 44 : 36,
              height: layout.compact ? 44 : 36,
              borderRadius: 999,
              backgroundColor: theme.colors.surface2,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
          </Pressable>
        </View>
      ) : null}
    </>
  );
}

export const DESK_SHORTCUT_CATALOG: ReadonlyArray<{
  action: string;
  defaultKey: string;
  label: string;
  group: "Navigation" | "Actions" | "Views";
}> = [
  { action: "item.next", defaultKey: "J", label: "Next thread / message", group: "Navigation" },
  { action: "item.prev", defaultKey: "K", label: "Previous thread / message", group: "Navigation" },
  { action: "desk.search", defaultKey: "/", label: "Focus search bar", group: "Navigation" },
  { action: "desk.clients", defaultKey: "F", label: "Open Clients filter", group: "Navigation" },
  { action: "item.approve", defaultKey: "A", label: "Approve & send active item", group: "Actions" },
  { action: "item.archive", defaultKey: "E", label: "Archive email / Dismiss item", group: "Actions" },
  { action: "item.chat", defaultKey: "C", label: "Open / toggle live chat", group: "Actions" },
  { action: "item.chat.minimize", defaultKey: "M", label: "Minimize / restore floating chat", group: "Actions" },
  { action: "item.edit", defaultKey: "R", label: "Edit draft or queue note", group: "Actions" },
  { action: "item.retag", defaultKey: "T", label: "Change client tag", group: "Actions" },
  { action: "item.menu", defaultKey: ".", label: "Open Quick Actions menu", group: "Actions" },
  { action: "task.start", defaultKey: "N", label: "Start new task", group: "Actions" },
  { action: "view.split", defaultKey: "1", label: "Split view", group: "Views" },
  { action: "view.deck", defaultKey: "2", label: "Swipe Triage Deck", group: "Views" },
  { action: "view.kanban", defaultKey: "3", label: "Kanban board", group: "Views" },
  { action: "view.grid", defaultKey: "4", label: "Bento Grid", group: "Views" },
  { action: "view.canvas", defaultKey: "5", label: "Spatial Canvas", group: "Views" },
  { action: "desk.shortcuts", defaultKey: "Shift+/", label: "Show shortcuts guide", group: "Navigation" },
];

export function ShortcutsHelpModal({
  open,
  enabled,
  theme,
  onToggleEnabled,
  onClose,
}: {
  open: boolean;
  enabled: boolean;
  theme: PluginHostProps["theme"];
  onToggleEnabled: () => void;
  onClose: () => void;
}) {
  const canRenderNativeShortcut = typeof Shortcut === "function";

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Decision Desk Keyboard Shortcuts"
      icon={<Icon name="Keyboard" size={16} color={theme.colors.accent} />}
    >
      <Modal.Content>
        <View style={{ gap: 14 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              padding: 12,
              borderRadius: 12,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>
                Single-key shortcuts in Decision Desk
              </Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
                Rebind any key anytime in Paseo Settings &gt; Shortcuts (search "Decision Desk").
              </Text>
            </View>
            <Pressable
              accessibilityRole="switch"
              accessibilityState={{ checked: enabled }}
              onPress={onToggleEnabled}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 999,
                backgroundColor: enabled ? theme.colors.accent : theme.colors.surface2,
              }}
            >
              <Text
                style={{
                  color: enabled ? "#FFFFFF" : theme.colors.foregroundMuted,
                  fontSize: 12,
                  fontWeight: "600",
                }}
              >
                {enabled ? "On" : "Off"}
              </Text>
            </Pressable>
          </View>

          {(["Navigation", "Actions", "Views"] as const).map((group) => (
            <View key={group} style={{ gap: 6 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
                {group}
              </Text>
              {DESK_SHORTCUT_CATALOG.filter((s) => s.group === group).map((s) => (
                <View
                  key={s.action}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingHorizontal: 10,
                    paddingVertical: 7,
                    borderRadius: 9,
                    backgroundColor: theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{s.label}</Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    {canRenderNativeShortcut ? (
                      <Shortcut action={s.action} />
                    ) : (
                      <View
                        style={{
                          paddingHorizontal: 7,
                          paddingVertical: 3,
                          borderRadius: 6,
                          backgroundColor: theme.colors.surface2,
                          borderWidth: 1,
                          borderColor: theme.colors.border,
                        }}
                      >
                        <Text
                          style={{
                            color: theme.colors.foregroundMuted,
                            fontSize: 11,
                            fontWeight: "600",
                          }}
                        >
                          {s.defaultKey}
                        </Text>
                      </View>
                    )}
                  </View>
                </View>
              ))}
            </View>
          ))}
        </View>
      </Modal.Content>
    </Modal>
  );
}

/**
 * Dedicated 3rd column docked on the right in 3-Column mode (Queue | Thread | Live Chat).
 */
export function DockedChatColumn({
  agentId,
  title,
  clientName,
  fallbackStatus,
  hostId,
  width,
  theme,
  navigation,
  suspendedByModal,
  onDockBack,
  onPopOutModal,
  onSwitchInline,
}: {
  agentId: string | null;
  title: string;
  clientName: string;
  fallbackStatus: DeskItem["agentStatus"];
  hostId: string;
  width: number;
  theme: PluginHostProps["theme"];
  navigation: PluginScreenProps["navigation"];
  suspendedByModal?: boolean;
  onDockBack?: () => void;
  onPopOutModal: () => void;
  onSwitchInline: () => void;
}) {
  const canEmbed = typeof AgentChat === "function";
  const liveStatus = useLiveAgentStatus(agentId, hostId, fallbackStatus);
  const isWorking = liveStatus === "running" || liveStatus === "initializing";

  return (
    <View
      style={{
        width,
        minHeight: 560,
        maxHeight: 760,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: isWorking ? theme.colors.statusSuccess : theme.colors.border,
        backgroundColor: theme.colors.surface1,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          paddingHorizontal: 14,
          paddingVertical: 11,
          backgroundColor: theme.colors.surface2,
          borderBottomWidth: 1,
          borderColor: theme.colors.border,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
          {isWorking ? (
            <WorkingPulseIndicator color={theme.colors.statusSuccess} size={15} />
          ) : (
            <Icon name="MessageSquare" size={15} color={theme.colors.accent} />
          )}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
              {isWorking ? "Working · Live chat" : "Live agent chat"}
            </Text>
            <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {clientName} · {title}
            </Text>
          </View>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {agentId ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Pop out chat into modal"
              onPress={onPopOutModal}
              style={{
                width: 44,
                height: 44,
                borderRadius: 10,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: theme.colors.surface1,
              }}
            >
              <Icon name="Maximize2" size={14} color={theme.colors.foregroundMuted} />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close docked chat column"
            onPress={onSwitchInline}
            style={{
              width: 44,
              height: 44,
              borderRadius: 10,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: theme.colors.surface1,
            }}
          >
            <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
          </Pressable>
        </View>
      </View>

      {suspendedByModal ? (
        <View style={{ flex: 1, padding: 20, justifyContent: "center", alignItems: "center", gap: 12 }}>
          <Icon name="Maximize2" size={20} color={theme.colors.accent} />
          <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600", textAlign: "center" }}>
            Open in wide floating sheet
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 19, textAlign: "center" }}>
            Docked chat pauses while this conversation is popped out so only one composer is active.
          </Text>
          {onDockBack ? (
            <DeskButton
              label="Dock back here"
              icon="Minimize2"
              theme={theme}
              onPress={onDockBack}
            />
          ) : null}
        </View>
      ) : agentId && canEmbed ? (
        <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
          <AgentChat
            agentId={agentId}
            hostId={hostId}
            composer={{
              controls: "all",
              placeholder: isWorking ? "Steer this running agent..." : "Dictate or reply to this thread...",
            }}
          />
        </View>
      ) : (
        <View style={{ flex: 1, padding: 20, justifyContent: "center", gap: 10 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
            No live Paseo thread linked yet
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 14, lineHeight: 20 }}>
            Select any item with a Paseo worker, or tap Start task to launch a live thread right here.
          </Text>
          {agentId && navigation?.openAgent ? (
            <DeskButton
              label="Open in Paseo"
              icon="ArrowUpRight"
              theme={theme}
              onPress={() => navigation.openAgent({ agentId, serverId: hostId })}
            />
          ) : null}
        </View>
      )}
    </View>
  );
}

export type ContextMenuTarget =
  | { kind: "item"; item: DeskItem }
  | { kind: "inbox"; message: InboxMessage };

/**
 * Right-click (desktop/web) and long-press (tablet/mobile) quick action menu.
 */
export function ItemActionMenuModal({
  target,
  hostId,
  theme,
  navigation,
  onClose,
  onApprove,
  onEdit,
  onArchiveEmail,
  onRetag,
  onOpenChatModal,
  onWake,
  onStartTask,
  onOpenClient,
  onArchiveAgent,
  onDismiss,
}: {
  target: ContextMenuTarget | null;
  hostId: string;
  theme: PluginHostProps["theme"];
  navigation: PluginScreenProps["navigation"];
  onClose: () => void;
  onApprove: (relay: RelayTarget) => void;
  onEdit: (relay: RelayTarget) => void;
  onArchiveEmail: (arch: ArchiveEmailTarget) => void;
  onRetag: (retag: RetagTarget) => void;
  onOpenChatModal: (chat: ChatModalTarget) => void;
  onWake: (item: DeskItem) => void;
  onStartTask: (seed: StartTaskSeed) => void;
  onOpenClient: (slug: string) => void;
  onArchiveAgent: (item: DeskItem) => void;
  onDismiss: (relay: RelayTarget) => void;
}) {
  const toast = useToast();
  const agentId =
    target?.kind === "item"
      ? target.item.agentId
      : target?.kind === "inbox"
        ? target.message.linkedAgentId
        : null;
  const fallbackStatus = target?.kind === "item" ? target.item.agentStatus : null;
  const liveStatus = useLiveAgentStatus(agentId, hostId, fallbackStatus);
  const isWorking =
    liveStatus === "running" ||
    liveStatus === "initializing" ||
    (target?.kind === "item" && !target.item.agentId && target.item.bucket === "working");

  if (!target) {
    return (
      <Modal open={false} onOpenChange={() => {}} title="Actions">
        <Modal.Content>{null}</Modal.Content>
      </Modal>
    );
  }

  const isItem = target.kind === "item";
  const title = isItem ? target.item.title : target.message.subject;
  const clientName = isItem ? target.item.clientName : target.message.clientName;
  const clientSlug = isItem ? target.item.clientSlug : target.message.clientSlug;
  const monogram = isItem ? target.item.clientMonogram : target.message.clientMonogram;
  const hasDraft = isItem ? Boolean(target.item.draft) : Boolean(target.message.draft);
  const draftText = isItem ? target.item.draft : target.message.draft?.bodyText ?? null;
  const account = isItem ? target.item.sourceAccount : target.message.account;
  const threadId = isItem ? target.item.sourceThreadId : target.message.threadId;
  const hasGmail = isItem
    ? Boolean(account && threadId)
    : Boolean(target.message.channel === "gmail" && account && threadId);

  const makeRelay = (action: RelayTarget["action"]): RelayTarget => ({
    action,
    itemId: isItem ? target.item.id : target.message.id,
    clientName,
    clientSlug,
    title,
    draft: draftText,
    recipient: isItem ? target.item.draftRecipient : null,
    question: isItem ? target.item.question : null,
    account,
    threadId,
    draftId: isItem ? target.item.draftId : target.message.draft?.id,
    agentId,
    channel: isItem
      ? target.item.draftChannel ?? target.item.trackedChannel
      : target.message.channel,
    hasDraft,
    relatedIds: isItem ? target.item.dedupeKeys : undefined,
    loopId: isItem ? target.item.loopId : null,
    trackedKey: isItem ? target.item.trackedKey : null,
  });

  const closeThen = (fn: () => void) => {
    onClose();
    setTimeout(fn, 60);
  };

  type MenuRow = {
    id: string;
    label: string;
    hint?: string;
    icon: string;
    disabled?: boolean;
    danger?: boolean;
    onPress: () => void;
  };

  const rows: MenuRow[] = [];

  if (agentId) {
    rows.push({
      id: "chat",
      label: isWorking ? "Steer in live chat modal" : "Open live chat modal",
      icon: "MessageSquare",
      onPress: () => {
        closeThen(() => onOpenChatModal({ agentId, title, clientName, fallbackStatus }));
      },
    });
  }

  if (hasDraft || isItem) {
    rows.push({
      id: "approve",
      label: isWorking
        ? "Approve locked (agent working)"
        : hasDraft
          ? "Approve & send (track reply)..."
          : "Approve next step...",
      icon: isWorking ? "Loader" : "Check",
      disabled: isWorking,
      onPress: () => {
        closeThen(() => onApprove(makeRelay(hasDraft ? "approve_wait" : "approve")));
      },
    });
  } else {
    rows.push({
      id: "start",
      label: "Start task in Paseo...",
      icon: "Sparkles",
      onPress: () => {
        closeThen(() =>
          onStartTask({
            itemId: target.message.id,
            clientName,
            clientSlug,
            title,
            note: `Handle incoming ${target.message.channel} from ${target.message.fromName}: ${target.message.snippet}`,
            account,
            threadId,
            channel: target.message.channel,
          }),
        );
      },
    });
  }

  rows.push({
    id: "edit",
    label: hasDraft ? "Edit draft / instructions..." : isItem ? "Edit / queue note..." : "Draft reply...",
    icon: "Pencil",
    onPress: () => {
      closeThen(() => onEdit(makeRelay(hasDraft || isItem ? "edit" : "draft_reply")));
    },
  });

  if (hasGmail && account && threadId) {
    rows.push({
      id: "archive-email",
      label: "Archive Gmail thread...",
      hint: "Choose Track reply (Waiting), Close (Done), or Dismiss",
      icon: "Archive",
      onPress: () => {
        closeThen(() =>
          onArchiveEmail({
            itemId: isItem ? target.item.id : target.message.id,
            clientName,
            clientSlug,
            title,
            account,
            threadId,
            agentId,
          }),
        );
      },
    });
  }

  rows.push({
    id: "retag",
    label: `Change client tag (${clientName})`,
    icon: "Tag",
    onPress: () => {
      closeThen(() =>
        onRetag({
          itemId: isItem ? target.item.id : target.message.id,
          title,
          currentSlug: clientSlug,
          currentName: clientName,
          agentId,
          threadId,
        }),
      );
    },
  });

  if (isItem && target.item.canWake && !isWorking) {
    rows.push({
      id: "wake",
      label: "Wake idle thread",
      hint: "Asks for a 2-line status check without sending external messages",
      icon: "Zap",
      onPress: () => {
        onClose();
        onWake(target.item);
      },
    });
  }

  if (agentId && navigation?.openAgent) {
    rows.push({
      id: "open-agent",
      label: "Open full Paseo thread",
      icon: "ArrowUpRight",
      onPress: () => {
        onClose();
        navigation.openAgent({
          agentId,
          serverId: hostId,
          ...(navigation.supportsFocusHost ? { focusHost: true } : {}),
        });
      },
    });
  }

  rows.push({
    id: "client-space",
    label: `Open ${clientName} Space`,
    icon: "FolderOpen",
    onPress: () => {
      onClose();
      onOpenClient(clientSlug);
    },
  });

  rows.push({
    id: "copy",
    label: draftText ? "Copy outgoing draft" : "Copy title & summary",
    icon: "Copy",
    onPress: () => {
      const text =
        draftText ?? (isItem ? `${title}\n\n${target.item.refresher}` : `${title}\n\n${target.message.bodyText}`);
      void copyText(text)
        .then(() => toast.show("Copied", { variant: "success" }))
        .catch(() => toast.error("Could not copy."));
      onClose();
    },
  });

  if (isItem && target.item.agentId && !target.item.agentArchived) {
    rows.push({
      id: "archive-agent",
      label: "Archive Paseo agent...",
      icon: "ArchiveX",
      danger: true,
      onPress: () => {
        closeThen(() => onArchiveAgent(target.item));
      },
    });
  }

  rows.push({
    id: "dismiss",
    label: "Dismiss from queue",
    icon: "X",
    danger: true,
    onPress: () => {
      closeThen(() => onDismiss(makeRelay("dismiss")));
    },
  });

  return (
    <Modal
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Quick actions"
      icon={<Icon name="MoreHorizontal" size={16} color={theme.colors.accent} />}
    >
      <Modal.Content>
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingBottom: 4 }}>
            <ClientMonogram monogram={monogram} theme={theme} size={28} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
                {title}
              </Text>
              <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                {clientName}
                {isWorking ? " · Working now" : ""}
              </Text>
            </View>
          </View>

          <View style={{ gap: 4 }}>
            {rows.map((row) => (
              <Pressable
                key={row.id}
                disabled={row.disabled}
                accessibilityRole="button"
                accessibilityLabel={row.label}
                onPress={row.onPress}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  minHeight: 46,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 10,
                  backgroundColor: pressed ? theme.colors.surface2 : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  opacity: row.disabled ? 0.45 : 1,
                })}
              >
                <Icon
                  name={row.icon}
                  size={16}
                  color={row.danger ? theme.colors.statusDanger : theme.colors.foreground}
                />
                <View style={{ flex: 1, gap: 1 }}>
                  <Text
                    style={{
                      color: row.danger ? theme.colors.statusDanger : theme.colors.foreground,
                      fontSize: 14,
                      fontWeight: "600",
                    }}
                  >
                    {row.label}
                  </Text>
                  {row.hint ? (
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                      {row.hint}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            ))}
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}

/**
 * Full-card inspection modal opened when tapping any card in Kanban, Bento Grid, or Spatial Canvas.
 */
export function DetailFocusModal({
  target,
  handedOffLabel,
  theme,
  hostId,
  layout,
  navigation,
  prefs = DEFAULT_DEVICE_PREFS,
  waking,
  onClose,
  onRelay,
  onQuickDismiss,
  onArchiveEmail,
  onRetag,
  onOpenClient,
  onWake,
  onStartTask,
  onRequestArchive,
  onOpenChatModal,
}: {
  target: ContextMenuTarget | null;
  handedOffLabel: string | null;
  theme: PluginHostProps["theme"];
  hostId: string;
  layout: PluginHostProps["layout"];
  navigation: PluginScreenProps["navigation"];
  prefs?: DeskDeviceSettingsValues;
  waking: boolean;
  onClose: () => void;
  onRelay: (relay: RelayTarget) => void;
  onQuickDismiss?: (relay: RelayTarget) => void;
  onArchiveEmail: (arch: ArchiveEmailTarget) => void;
  onRetag: (retag: RetagTarget) => void;
  onOpenClient: (slug: string) => void;
  onWake: (item: DeskItem) => void;
  onStartTask: (seed: StartTaskSeed) => void;
  onRequestArchive: (item: DeskItem) => void;
  onOpenChatModal: (chat: ChatModalTarget) => void;
}) {
  const closeThen = (fn: () => void) => {
    onClose();
    setTimeout(fn, 60);
  };
  return (
    <Modal
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={
        target
          ? target.kind === "item"
            ? `${target.item.clientName} · Thread`
            : `${target.message.clientName} · Inbox`
          : "Details"
      }
      icon={<Icon name="Layers" size={16} color={theme.colors.accent} />}
    >
      <Modal.Content>
        {target?.kind === "item" ? (
          <DecisionCard
            item={target.item}
            handedOffLabel={handedOffLabel}
            theme={theme}
            hostId={hostId}
            layout={layout}
            navigation={navigation}
            showInlineDecisionButtons
            prefs={prefs}
            onRelay={(r) => {
              closeThen(() => onRelay(r));
            }}
            onQuickDismiss={
              onQuickDismiss
                ? (r) => {
                    onClose();
                    onQuickDismiss(r);
                  }
                : undefined
            }
            onArchiveEmail={(a) => {
              closeThen(() => onArchiveEmail(a));
            }}
            onRetag={(r) => {
              closeThen(() => onRetag(r));
            }}
            onOpenClient={(slug) => {
              onClose();
              onOpenClient(slug);
            }}
            onWake={onWake}
            onRequestArchive={(it) => {
              closeThen(() => onRequestArchive(it));
            }}
            onOpenChatModal={(chat) => {
              closeThen(() => onOpenChatModal(chat));
            }}
            waking={waking}
          />
        ) : target?.kind === "inbox" ? (
          <InboxMessageCard
            message={target.message}
            handedOffLabel={handedOffLabel}
            theme={theme}
            hostId={hostId}
            layout={layout}
            navigation={navigation}
            showInlineActionBar
            prefs={prefs}
            onStartTask={(s) => {
              closeThen(() => onStartTask(s));
            }}
            onRelay={(r) => {
              closeThen(() => onRelay(r));
            }}
            onArchiveEmail={(a) => {
              closeThen(() => onArchiveEmail(a));
            }}
            onRetag={(r) => {
              closeThen(() => onRetag(r));
            }}
            onOpenClient={(slug) => {
              onClose();
              onOpenClient(slug);
            }}
            onOpenChatModal={(chat) => {
              closeThen(() => onOpenChatModal(chat));
            }}
          />
        ) : null}
      </Modal.Content>
    </Modal>
  );
}
