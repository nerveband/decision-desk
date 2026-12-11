import {
  useAgent,
  useAgents,
  useWorkspace,
  useWorkspaces,
  type AgentRef,
  type PluginSidebarItemProps,
  type PluginSidebarViewProps,
  type PluginWorkspaceRowBadgeItemProps,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { ScrollView, SidebarRow, WorkspaceRowBadge } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import { useDeskSnapshot } from "./data";

export function DeskSidebarHeaderItem({
  theme,
  host,
  currentScreen,
  openScreen,
}: PluginSidebarItemProps) {
  const { data, prefs } = useDeskSnapshot(host.id);
  const needsCount = data?.counts.needsYou ?? 0;
  const stagedDrafts = data?.counts.stagedDrafts ?? 0;
  const inboxCount = data?.counts.inboxActionable ?? 0;

  const badgeCount = (() => {
    switch (prefs.sidebarBadgeMode) {
      case "off":
        return 0;
      case "drafts-only":
        return stagedDrafts;
      case "needs-and-inbox":
        return needsCount + inboxCount;
      case "needs-you":
      default:
        return needsCount;
    }
  })();

  const isDeskHome =
    currentScreen?.screenId === "home" && currentScreen.params?.section !== "inbox";
  const isInboxScreen =
    currentScreen?.screenId === "home" && currentScreen.params?.section === "inbox";

  return (
    <>
      <SidebarRow
        id="desk-home"
        icon="Layers"
        label="Decision Desk"
        active={isDeskHome || currentScreen?.screenId === "client"}
        onPress={() => openScreen({ screenId: "home", params: { section: "needs-you" } })}
        trailing={
          badgeCount > 0 ? (
            <View
              style={{
                minWidth: 22,
                height: 20,
                paddingHorizontal: 6,
                borderRadius: 999,
                backgroundColor: theme.colors.statusWarning,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ color: theme.colors.surface0, fontSize: 11, fontWeight: "700" }}>
                {badgeCount > 99 ? "99+" : String(badgeCount)}
              </Text>
            </View>
          ) : null
        }
      />
      {prefs.showInboxSidebarRow && inboxCount > 0 ? (
        <SidebarRow
          id="desk-inbox"
          icon="Inbox"
          label="Inbox"
          active={isInboxScreen}
          onPress={() => openScreen({ screenId: "home", params: { section: "inbox" } })}
          trailing={
            prefs.sidebarBadgeMode !== "off" ? (
              <View
                style={{
                  minWidth: 22,
                  height: 20,
                  paddingHorizontal: 6,
                  borderRadius: 999,
                  backgroundColor: theme.colors.surface2,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "700" }}>
                  {inboxCount > 99 ? "99+" : String(inboxCount)}
                </Text>
              </View>
            ) : null
          }
        />
      ) : null}
    </>
  );
}

export function DeskWorkspaceRowBadge({
  host,
  workspaceId,
}: PluginWorkspaceRowBadgeItemProps) {
  const { data, prefs } = useDeskSnapshot(host.id);
  if (prefs.workspaceBadgeMode === "off" || prefs.sidebarBadgeMode === "off") return null;

  const badge = data?.workspaceBadges[workspaceId];
  if (!badge) return null;

  if (prefs.workspaceBadgeMode === "actionable-only") {
    if ((badge.overdue ?? 0) > 0) {
      return (
        <WorkspaceRowBadge
          icon="Clock"
          label={`${badge.overdue} overdue`}
          tone="danger"
        />
      );
    }
    if ((badge.drafts ?? 0) > 0) {
      return (
        <WorkspaceRowBadge
          icon="MailCheck"
          label={badge.drafts === 1 ? "Draft ready" : `${badge.drafts} drafts`}
          tone="info"
        />
      );
    }
    if ((badge.decisions ?? 0) > 0) {
      return (
        <WorkspaceRowBadge
          icon="CircleAlert"
          label={badge.decisions === 1 ? "Decision" : `${badge.decisions} decisions`}
          tone="warning"
        />
      );
    }
    return null;
  }

  if (badge.needsYou > 0) {
    return (
      <WorkspaceRowBadge
        icon="CircleAlert"
        label={`${badge.needsYou} needs you`}
        tone="warning"
      />
    );
  }
  if (badge.inbox > 0) {
    return (
      <WorkspaceRowBadge
        icon="Inbox"
        label={`${badge.inbox} inbox`}
        tone="info"
      />
    );
  }
  if (badge.waiting > 0) {
    return (
      <WorkspaceRowBadge
        icon="Clock"
        label={`${badge.waiting} waiting`}
        tone="info"
      />
    );
  }
  return null;
}

function SidebarAgentRow({
  agentRef,
  active,
  theme,
  navigation,
}: {
  agentRef: AgentRef;
  active: boolean;
  theme: PluginSidebarViewProps["theme"];
  navigation: PluginSidebarViewProps["navigation"];
}) {
  const agent = useAgent(agentRef, (a) => ({
    title: a.title,
    status: a.status,
    client: a.labels.client ?? null,
    requiresAttention: a.requiresAttention,
    attentionReason: a.attentionReason,
  }));

  if (!agent) return null;

  const dotColor =
    agent.requiresAttention || agent.attentionReason
      ? theme.colors.statusWarning
      : agent.status === "running"
        ? theme.colors.statusSuccess
        : theme.colors.foregroundMuted;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={agent.title ?? agentRef.id}
      onPress={() => navigation.openAgent(agentRef)}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: 40,
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 7,
        backgroundColor: active || pressed ? theme.colors.surface2 : "transparent",
      })}
    >
      <View style={{ width: 7, height: 7, borderRadius: 999, backgroundColor: dotColor }} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          style={{
            color: theme.colors.foreground,
            fontSize: 12,
            lineHeight: 16,
            fontWeight: active ? "600" : "500",
          }}
        >
          {agent.title ?? agentRef.id.slice(0, 7)}
        </Text>
        {agent.client ? (
          <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
            {agent.client} · {agent.status}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

function SidebarWorkspaceRow({
  workspaceRef,
  active,
  theme,
  navigation,
}: {
  workspaceRef: WorkspaceRef;
  active: boolean;
  theme: PluginSidebarViewProps["theme"];
  navigation: PluginSidebarViewProps["navigation"];
}) {
  const workspace = useWorkspace(workspaceRef, (w) => ({
    title: w.title ?? w.name,
    indicator: w.indicator,
  }));

  if (!workspace) return null;

  const dotColor =
    workspace.indicator === "needs_input" || workspace.indicator === "attention"
      ? theme.colors.statusWarning
      : workspace.indicator === "running"
        ? theme.colors.statusSuccess
        : workspace.indicator === "failed"
          ? theme.colors.statusDanger
          : theme.colors.foregroundMuted;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={workspace.title}
      onPress={() => navigation.openWorkspace(workspaceRef)}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: 40,
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 7,
        backgroundColor: active || pressed ? theme.colors.surface2 : "transparent",
      })}
    >
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          color: theme.colors.foreground,
          fontSize: 12,
          lineHeight: 16,
          fontWeight: active ? "600" : "400",
        }}
      >
        {workspace.title}
      </Text>
      <View style={{ width: 7, height: 7, borderRadius: 999, backgroundColor: dotColor }} />
    </Pressable>
  );
}

export function DeskSidebarView({ active, navigation, theme }: PluginSidebarViewProps) {
  const needsAgents = useAgents({
    where: (a) =>
      !a.background &&
      (a.requiresAttention || a.attentionReason !== null || a.status === "running"),
    orderBy: ["lastActivityAt", "desc"],
  });

  const groups = useWorkspaces({
    where: (w) => !w.background,
    orderBy: ["lastPromptAt", "desc"],
    groupBy: (w) => w.labels[0] || w.projectDisplayName || "Workspaces",
  });

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingVertical: 8, gap: 14 }}>
      <View style={{ gap: 2 }}>
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            paddingHorizontal: 12,
            paddingVertical: 4,
          }}
        >
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
            Needs you &amp; active
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
            {needsAgents.length}
          </Text>
        </View>
        {needsAgents.length === 0 ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, paddingHorizontal: 12 }}>
            All caught up
          </Text>
        ) : (
          needsAgents.slice(0, 12).map((ref) => (
            <SidebarAgentRow
              key={ref.key}
              agentRef={ref}
              active={active.agent?.key === ref.key}
              theme={theme}
              navigation={navigation}
            />
          ))
        )}
      </View>

      {groups.map((group) => (
        <View key={group.key} style={{ gap: 2 }}>
          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              paddingHorizontal: 12,
              paddingVertical: 4,
            }}
          >
            <Text
              numberOfLines={1}
              style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}
            >
              {group.title ?? group.key}
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {group.items.length}
            </Text>
          </View>
          {group.items.slice(0, 10).map((wsRef) => (
            <SidebarWorkspaceRow
              key={wsRef.key}
              workspaceRef={wsRef}
              active={active.workspace?.key === wsRef.key}
              theme={theme}
              navigation={navigation}
            />
          ))}
        </View>
      ))}
    </ScrollView>
  );
}
