import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type {
  DeskDeviceSettingsValues,
  DeskItem,
  GridGroupBy,
  InboxMessage,
} from "../../shared/contracts";
import { ClientMonogram, StatePill, TagPillRow, type RelayTarget, type StartTaskSeed } from "../components";
import { bucketColor, bucketLabel, formatRelativeAge, useLiveAgentStatus } from "../data";
import type { ContextMenuTarget } from "../layout-primitives";
import type { ArchiveEmailTarget, RetagTarget } from "../modals";
import { ContextTriggerBox, WorkingPulseIndicator, type ChatModalTarget } from "../motion";
import { OriginBadgeStrip, originInputForInbox, originInputForItem } from "../origin-icons";

export type GridCardEntry =
  | { kind: "item"; id: string; item: DeskItem }
  | { kind: "inbox"; id: string; message: InboxMessage };

function BentoCard({
  entry,
  cardWidth,
  hostId,
  theme,
  prefs,
  onOpenDetail,
  onOpenContextMenu,
  onOpenChatModal,
  onRelay,
  onArchiveEmail,
  onRetag,
  onStartTask,
}: {
  entry: GridCardEntry;
  cardWidth: string | number;
  hostId: string;
  theme: PluginHostProps["theme"];
  prefs: DeskDeviceSettingsValues;
  onOpenDetail: () => void;
  onOpenContextMenu: () => void;
  onOpenChatModal: (chat: ChatModalTarget) => void;
  onRelay: (target: RelayTarget) => void;
  onArchiveEmail: (target: ArchiveEmailTarget) => void;
  onRetag: (target: RetagTarget) => void;
  onStartTask: (seed: StartTaskSeed) => void;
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
  const clientSlug = isItem ? entry.item.clientSlug : entry.message.clientSlug;
  const monogram = isItem ? entry.item.clientMonogram : entry.message.clientMonogram;
  const title = isItem ? entry.item.title : entry.message.subject;
  const refresher = isItem
    ? entry.item.refresher
    : `${entry.message.fromName}: ${entry.message.snippet}`;
  const draftText = isItem ? entry.item.draft : entry.message.draft?.bodyText ?? null;
  const tags = isItem ? entry.item.tags : entry.message.tags;
  const age = formatRelativeAge(isItem ? entry.item.timestamp : entry.message.receivedAt);
  const account = isItem ? entry.item.sourceAccount : entry.message.account;
  const threadId = isItem ? entry.item.sourceThreadId : entry.message.threadId;
  const hasGmail = isItem
    ? Boolean(account && threadId)
    : Boolean(entry.message.channel === "gmail" && account && threadId);

  const pillColor = isWorking
    ? theme.colors.statusSuccess
    : isItem
      ? bucketColor(entry.item.bucket, entry.item.overdue, theme)
      : draftText
        ? theme.colors.statusSuccess
        : theme.colors.statusWarning;
  const pillText = isWorking
    ? "Working"
    : isItem
      ? bucketLabel(entry.item.bucket)
      : draftText
        ? "Draft ready"
        : entry.message.channel;

  return (
    <View style={{ width: cardWidth as number }}>
      <ContextTriggerBox onOpenMenu={onOpenContextMenu}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${clientName}: ${title}`}
          onPress={onOpenDetail}
          onLongPress={onOpenContextMenu}
          style={({ pressed }) => ({
            borderRadius: 16,
            backgroundColor: theme.colors.surface1,
            borderWidth: 1,
            borderColor: isWorking ? theme.colors.statusSuccess : theme.colors.border,
            padding: 15,
            gap: 10,
            opacity: pressed ? 0.92 : 1,
          })}
        >
          {/* Card top bar */}
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                onRetag({
                  itemId: entry.id,
                  title,
                  currentSlug: clientSlug,
                  currentName: clientName,
                  agentId,
                  threadId,
                })
              }
              style={{ flexDirection: "row", alignItems: "center", gap: 7, flex: 1, minWidth: 0 }}
            >
              {isWorking ? (
                <WorkingPulseIndicator color={theme.colors.statusSuccess} size={15} />
              ) : (
                <ClientMonogram monogram={monogram} theme={theme} size={24} />
              )}
              <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
                {clientName}
              </Text>
              {age ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>· {age}</Text>
              ) : null}
            </Pressable>
            <StatePill label={pillText} color={pillColor} working={isWorking} theme={theme} />
          </View>

          <Text
            numberOfLines={2}
            style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600", lineHeight: 21 }}
          >
            {title}
          </Text>

          {prefs.showRefresher && refresher.trim() !== title.trim() ? (
            <Text
              numberOfLines={2}
              style={{ color: theme.colors.foregroundMuted, fontSize: 14, lineHeight: 20 }}
            >
              {refresher}
            </Text>
          ) : null}

          {prefs.showDraftInline && draftText ? (
            <View
              style={{
                padding: 10,
                borderRadius: 10,
                backgroundColor: theme.colors.surface0,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <Text numberOfLines={3} style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 18 }}>
                {draftText}
              </Text>
            </View>
          ) : null}

          <OriginBadgeStrip
            input={isItem ? originInputForItem(entry.item) : originInputForInbox(entry.message)}
            theme={theme}
            mode="compact"
          />

          {prefs.showThreadTags && tags.length > 0 ? (
            <TagPillRow tags={tags.slice(0, 3)} theme={theme} />
          ) : null}

          {/* Footer actions */}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingTop: 2 }}>
            {draftText || isItem ? (
              <Pressable
                disabled={isWorking}
                accessibilityRole="button"
                onPress={() =>
                  onRelay({
                    action: draftText ? "approve_wait" : "approve",
                    itemId: entry.id,
                    clientName,
                    clientSlug,
                    title,
                    draft: draftText,
                    account,
                    threadId,
                    draftId: isItem ? entry.item.draftId : entry.message.draft?.id,
                    agentId,
                    channel: isItem
                      ? entry.item.draftChannel ?? entry.item.trackedChannel
                      : entry.message.channel,
                    hasDraft: Boolean(draftText),
                  })
                }
                style={{
                  minHeight: 34,
                  paddingHorizontal: 10,
                  borderRadius: 9,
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
                  {isWorking ? "Working..." : draftText ? "Approve & send" : "Approve"}
                </Text>
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  onStartTask({
                    itemId: entry.message.id,
                    clientName,
                    clientSlug,
                    title,
                    note: `Handle incoming ${entry.message.channel} from ${entry.message.fromName}: ${entry.message.snippet}`,
                    account,
                    threadId,
                    channel: entry.message.channel,
                  })
                }
                style={{
                  minHeight: 34,
                  paddingHorizontal: 10,
                  borderRadius: 9,
                  backgroundColor: theme.colors.accent,
                  justifyContent: "center",
                }}
              >
                <Text style={{ color: "#FFFFFF", fontSize: 12, fontWeight: "600" }}>Start task</Text>
              </Pressable>
            )}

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
                  minHeight: 34,
                  paddingHorizontal: 10,
                  borderRadius: 9,
                  backgroundColor: isWorking ? theme.colors.accent : theme.colors.surface2,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <Icon name="MessageSquare" size={13} color={isWorking ? "#FFFFFF" : theme.colors.foreground} />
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

            {hasGmail && account && threadId ? (
              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  onArchiveEmail({
                    itemId: entry.id,
                    clientName,
                    clientSlug,
                    title,
                    account,
                    threadId,
                    agentId,
                  })
                }
                style={{
                  minHeight: 34,
                  paddingHorizontal: 10,
                  borderRadius: 9,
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
    </View>
  );
}

export function BentoGridView({
  entries,
  containerWidth,
  groupBy,
  onChangeGroupBy,
  hostId,
  theme,
  prefs,
  onOpenDetail,
  onOpenContextMenu,
  onOpenChatModal,
  onOpenClient,
  onRelay,
  onArchiveEmail,
  onRetag,
  onStartTask,
}: {
  entries: readonly GridCardEntry[];
  containerWidth: number;
  groupBy: GridGroupBy;
  onChangeGroupBy: (next: GridGroupBy) => void;
  hostId: string;
  theme: PluginHostProps["theme"];
  prefs: DeskDeviceSettingsValues;
  onOpenDetail: (target: ContextMenuTarget) => void;
  onOpenContextMenu: (target: ContextMenuTarget) => void;
  onOpenChatModal: (chat: ChatModalTarget) => void;
  onOpenClient: (slug: string) => void;
  onRelay: (target: RelayTarget) => void;
  onArchiveEmail: (target: ArchiveEmailTarget) => void;
  onRetag: (target: RetagTarget) => void;
  onStartTask: (seed: StartTaskSeed) => void;
}) {
  const [visibleLimit, setVisibleLimit] = useState(36);
  const cols =
    containerWidth > 0 && containerWidth < 640
      ? 1
      : containerWidth < 960
        ? 2
        : containerWidth < 1340
          ? 3
          : 4;
  const cardWidth = cols === 1 ? "100%" : cols === 2 ? "48.6%" : cols === 3 ? "32%" : "23.8%";

  const displayedCount = Math.min(entries.length, visibleLimit);
  const groups = useMemo(() => {
    const slice = entries.slice(0, visibleLimit);
    if (groupBy === "none") {
      return [{ key: "all", label: `All (${slice.length})`, slug: null as string | null, items: slice }];
    }
    const map = new Map<string, { key: string; label: string; slug: string | null; items: GridCardEntry[] }>();
    for (const e of slice) {
      if (groupBy === "client") {
        const slug = e.kind === "item" ? e.item.clientSlug : e.message.clientSlug;
        const label = e.kind === "item" ? e.item.clientName : e.message.clientName;
        const g = map.get(slug) ?? { key: slug, label, slug, items: [] };
        g.items.push(e);
        map.set(slug, g);
      } else {
        const key = e.kind === "item" ? e.item.bucket : e.message.draft ? "draft" : "inbox";
        const label =
          e.kind === "item"
            ? bucketLabel(e.item.bucket)
            : e.message.draft
              ? "Drafts ready"
              : "Inbox";
        const g = map.get(key) ?? { key, label, slug: null, items: [] };
        g.items.push(e);
        map.set(key, g);
      }
    }
    return Array.from(map.values());
  }, [entries, groupBy, visibleLimit]);

  return (
    <View style={{ gap: 16 }}>
      {/* Grid grouping bar */}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
          {displayedCount < entries.length
            ? `Showing ${displayedCount} of ${entries.length} cards`
            : `${entries.length} cards`}{" "}
          · Tap to inspect, right-click or long-press for actions
        </Text>
        <View style={{ flexDirection: "row", gap: 6 }}>
          {(
            [
              ["client", "By Client"],
              ["bucket", "By Status"],
              ["none", "Flat Grid"],
            ] as const
          ).map(([val, label]) => {
            const active = groupBy === val;
            return (
              <Pressable
                key={val}
                accessibilityRole="button"
                onPress={() => onChangeGroupBy(val)}
                style={{
                  minHeight: 34,
                  paddingHorizontal: 11,
                  borderRadius: 9,
                  justifyContent: "center",
                  backgroundColor: active ? theme.colors.foreground : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: active ? theme.colors.foreground : theme.colors.border,
                }}
              >
                <Text
                  style={{
                    color: active ? theme.colors.surface0 : theme.colors.foreground,
                    fontSize: 12,
                    fontWeight: "600",
                  }}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {entries.length === 0 ? (
        <View
          style={{
            padding: 24,
            borderRadius: 16,
            backgroundColor: theme.colors.surface1,
            borderWidth: 1,
            borderColor: theme.colors.border,
          }}
        >
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
            No cards match this filter.
          </Text>
        </View>
      ) : (
        groups.map((group) => (
          <View key={group.key} style={{ gap: 10 }}>
            {groupBy !== "none" ? (
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
                  {group.label}{" "}
                  <Text style={{ color: theme.colors.foregroundMuted, fontWeight: "500" }}>
                    ({group.items.length})
                  </Text>
                </Text>
                {group.slug ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => onOpenClient(group.slug!)}
                    style={{ paddingHorizontal: 8, paddingVertical: 4 }}
                  >
                    <Text style={{ color: theme.colors.accent, fontSize: 13, fontWeight: "600" }}>
                      Open space
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
              {group.items.map((entry) => (
                <BentoCard
                  key={entry.id}
                  entry={entry}
                  cardWidth={cardWidth}
                  hostId={hostId}
                  theme={theme}
                  prefs={prefs}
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
                  onRelay={onRelay}
                  onArchiveEmail={onArchiveEmail}
                  onRetag={onRetag}
                  onStartTask={onStartTask}
                />
              ))}
            </View>
          </View>
        ))
      )}

      {displayedCount < entries.length ? (
        <View style={{ alignItems: "center", paddingTop: 4 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Show more cards in grid"
            onPress={() => setVisibleLimit((n) => n + 36)}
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
            <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>
              Show more ({entries.length - displayedCount} remaining)
            </Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
