import type { PluginHostProps, PluginScreenProps } from "@getpaseo/plugin/client";
import { AgentChat, Icon, Modal, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useMemo, useRef, useState } from "react";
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
 * Full-focus Modal hosting live interactive AgentChat for any worker thread.
 * Gives maximum reading/typing comfort on desktop, tablet, and mobile.
 */
export function ThreadChatModal({
  target,
  hostId,
  theme,
  layout,
  navigation,
  onClose,
}: {
  target: ChatModalTarget | null;
  hostId: string;
  theme: PluginHostProps["theme"];
  layout: PluginHostProps["layout"];
  navigation: PluginScreenProps["navigation"];
  onClose: () => void;
}) {
  const canEmbed = typeof AgentChat === "function";
  const liveStatus = useLiveAgentStatus(target?.agentId, hostId, target?.fallbackStatus ?? null);
  const isWorking = liveStatus === "running" || liveStatus === "initializing";

  return (
    <Modal
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={target ? `${target.clientName}: ${target.title}` : "Live agent chat"}
      icon={
        isWorking ? (
          <WorkingPulseIndicator color={theme.colors.statusSuccess} size={15} />
        ) : (
          <Icon name="MessageSquare" size={16} color={theme.colors.accent} />
        )
      }
    >
      <Modal.Content scrollable={false}>
        {target ? (
          <View style={{ height: layout.compact ? 460 : 580, gap: 10 }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                {isWorking ? (
                  <WorkingPulseIndicator color={theme.colors.statusSuccess} size={14} />
                ) : (
                  <View
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: theme.colors.foregroundMuted,
                    }}
                  />
                )}
                <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
                  {isWorking ? "Working now · steer below" : "Live Paseo thread"}
                </Text>
              </View>
              {navigation?.openAgent ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    onClose();
                    navigation.openAgent({
                      agentId: target.agentId,
                      serverId: hostId,
                      ...(navigation.supportsFocusHost ? { focusHost: true } : {}),
                    });
                  }}
                  style={{
                    minHeight: 34,
                    paddingHorizontal: 10,
                    borderRadius: 8,
                    backgroundColor: theme.colors.surface2,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 5,
                  }}
                >
                  <Icon name="ArrowUpRight" size={14} color={theme.colors.foreground} />
                  <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                    Full screen
                  </Text>
                </Pressable>
              ) : null}
            </View>

            <View
              style={{
                flex: 1,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: isWorking ? theme.colors.statusSuccess : theme.colors.border,
                overflow: "hidden",
                backgroundColor: theme.colors.surface0,
              }}
            >
              {canEmbed ? (
                <AgentChat
                  agentId={target.agentId}
                  hostId={hostId}
                  composer={{
                    controls: "none",
                    placeholder: isWorking
                      ? "Steer this running agent..."
                      : "Message this thread...",
                  }}
                />
              ) : (
                <View style={{ padding: 18, gap: 10 }}>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 15 }}>
                    Embedded AgentChat requires Paseo 0.20+. Tap Full screen to open this thread natively.
                  </Text>
                </View>
              )}
            </View>
          </View>
        ) : null}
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
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          {agentId ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Pop out chat into modal"
              onPress={onPopOutModal}
              style={{
                width: 30,
                height: 30,
                borderRadius: 8,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: theme.colors.surface1,
              }}
            >
              <Icon name="Maximize2" size={13} color={theme.colors.foregroundMuted} />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close docked chat column"
            onPress={onSwitchInline}
            style={{
              width: 30,
              height: 30,
              borderRadius: 8,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: theme.colors.surface1,
            }}
          >
            <Icon name="X" size={13} color={theme.colors.foregroundMuted} />
          </Pressable>
        </View>
      </View>

      {agentId && canEmbed ? (
        <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
          <AgentChat
            agentId={agentId}
            hostId={hostId}
            composer={{
              controls: "none",
              placeholder: isWorking ? "Steer this running agent..." : "Reply or steer this thread...",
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
    account,
    threadId,
    draftId: isItem ? target.item.draftId : target.message.draft?.id,
    agentId,
    channel: isItem
      ? target.item.draftChannel ?? target.item.trackedChannel
      : target.message.channel,
    hasDraft,
  });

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
        onClose();
        onOpenChatModal({ agentId, title, clientName, fallbackStatus });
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
        onClose();
        onApprove(makeRelay(hasDraft ? "approve_wait" : "approve"));
      },
    });
  } else {
    rows.push({
      id: "start",
      label: "Start task in Paseo...",
      icon: "Sparkles",
      onPress: () => {
        onClose();
        onStartTask({
          itemId: target.message.id,
          clientName,
          clientSlug,
          title,
          note: `Handle incoming ${target.message.channel} from ${target.message.fromName}: ${target.message.snippet}`,
          account,
          threadId,
          channel: target.message.channel,
        });
      },
    });
  }

  rows.push({
    id: "edit",
    label: hasDraft ? "Edit draft / instructions..." : isItem ? "Edit / queue note..." : "Draft reply...",
    icon: "Pencil",
    onPress: () => {
      onClose();
      onEdit(makeRelay(hasDraft || isItem ? "edit" : "draft_reply"));
    },
  });

  if (hasGmail && account && threadId) {
    rows.push({
      id: "archive-email",
      label: "Archive Gmail thread...",
      hint: "Choose Track reply (Waiting), Close (Done), or Dismiss",
      icon: "Archive",
      onPress: () => {
        onClose();
        onArchiveEmail({
          itemId: isItem ? target.item.id : target.message.id,
          clientName,
          clientSlug,
          title,
          account,
          threadId,
          agentId,
        });
      },
    });
  }

  rows.push({
    id: "retag",
    label: `Change client tag (${clientName})`,
    icon: "Tag",
    onPress: () => {
      onClose();
      onRetag({
        itemId: isItem ? target.item.id : target.message.id,
        title,
        currentSlug: clientSlug,
        currentName: clientName,
        agentId,
        threadId,
      });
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
        onClose();
        onArchiveAgent(target.item);
      },
    });
  }

  rows.push({
    id: "dismiss",
    label: "Dismiss from queue...",
    icon: "X",
    danger: true,
    onPress: () => {
      onClose();
      onDismiss(makeRelay("dismiss"));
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
  onArchiveEmail: (arch: ArchiveEmailTarget) => void;
  onRetag: (retag: RetagTarget) => void;
  onOpenClient: (slug: string) => void;
  onWake: (item: DeskItem) => void;
  onStartTask: (seed: StartTaskSeed) => void;
  onRequestArchive: (item: DeskItem) => void;
  onOpenChatModal: (chat: ChatModalTarget) => void;
}) {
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
              onClose();
              onRelay(r);
            }}
            onArchiveEmail={(a) => {
              onClose();
              onArchiveEmail(a);
            }}
            onRetag={(r) => {
              onClose();
              onRetag(r);
            }}
            onOpenClient={(slug) => {
              onClose();
              onOpenClient(slug);
            }}
            onWake={onWake}
            onRequestArchive={(it) => {
              onClose();
              onRequestArchive(it);
            }}
            onOpenChatModal={onOpenChatModal}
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
              onClose();
              onStartTask(s);
            }}
            onRelay={(r) => {
              onClose();
              onRelay(r);
            }}
            onArchiveEmail={(a) => {
              onClose();
              onArchiveEmail(a);
            }}
            onRetag={(r) => {
              onClose();
              onRetag(r);
            }}
            onOpenClient={(slug) => {
              onClose();
              onOpenClient(slug);
            }}
            onOpenChatModal={onOpenChatModal}
          />
        ) : null}
      </Modal.Content>
    </Modal>
  );
}
