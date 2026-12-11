import type { PluginClientContext } from "@getpaseo/plugin/client";
import { ClientSpaceScreen } from "./client/client-screen";
import { DeskHomeScreen } from "./client/home-screen";
import {
  DeskDisplaySettingsScreen,
  DeskPwaSettingsScreen,
  DeskShortcutsSettingsScreen,
  DeskSourcesSettingsScreen,
} from "./client/settings-screen";
import {
  DeskSidebarHeaderItem,
  DeskSidebarView,
  DeskWorkspaceRowBadge,
} from "./client/sidebar";
import {
  DeskAgentContextPanel,
  DeskChatFooterItem,
  DeskComposerPill,
  DeskWorkspacePanel,
} from "./client/surfaces";
import { DeskTimelineCard } from "./client/timeline-card";
import { deskAttachmentSource, deskTimelineSchema } from "./shared/contracts";

function formatSlugTitle(slug?: string): string {
  if (!slug) return "Client";
  return slug
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join(" ");
}

const VALID_SECTIONS = new Set([
  "needs-you",
  "inbox",
  "working",
  "waiting",
  "calendar",
  "briefs",
  "open-loops",
]);

export default function contribute(client: PluginClientContext) {
  const cleanups: (() => void)[] = [];

  // 1. Cross-platform full screens (iOS, Android, web, desktop)
  cleanups.push(
    client.addScreen({
      id: "home",
      title: "Decision Desk",
      Component: DeskHomeScreen,
    }),
  );

  cleanups.push(
    client.addScreen({
      id: "client",
      title: (params) => formatSlugTitle(params.client ?? params.slug),
      Component: ClientSpaceScreen,
    }),
  );

  // 2. Sidebar header rows (Decision Desk + Inbox badges)
  cleanups.push(
    client.addSidebarHeaderItem({
      id: "desk-home",
      title: "Decision Desk",
      Component: DeskSidebarHeaderItem,
    }),
  );

  // 3. Optional sidebar view (Settings > Sidebar on desktop & mobile)
  if (client.addSidebarView) {
    cleanups.push(
      client.addSidebarView({
        id: "desk-by-client",
        title: "Decision Desk by Client",
        description: "Needs-you threads on top with client-grouped workspaces below.",
        Component: DeskSidebarView,
      }),
    );
  }

  // 4. Subtle workspace row badges in the default sidebar
  if (client.addWorkspaceRowBadgeItem) {
    cleanups.push(
      client.addWorkspaceRowBadgeItem({
        id: "desk-queue-badge",
        title: "Decision Desk status",
        icon: "Layers",
        Component: DeskWorkspaceRowBadge,
      }),
    );
  }

  // 5. Workspace panel ("Decision Desk") and Agent panel ("Inbox & Draft")
  if (client.addWorkspacePanel) {
    cleanups.push(
      client.addWorkspacePanel({
        id: "client-desk",
        title: "Decision Desk",
        icon: "Layers",
        locations: ["workspace", "explorer"],
        minWidth: 380,
        Component: DeskWorkspacePanel,
      }),
    );
  }

  if (typeof (client as { addAgentPanel?: unknown }).addAgentPanel === "function") {
    cleanups.push(
      client.addAgentPanel({
        id: "thread-context",
        title: "Inbox & Draft",
        icon: "Mail",
        locations: ["workspace", "explorer"],
        minWidth: 380,
        Component: DeskAgentContextPanel,
      }),
    );
  }

  // 6. Scrolling chat footer item (live Decision Desk status / quick Approve inside chats)
  if (client.addChatFooterItem) {
    cleanups.push(
      client.addChatFooterItem({
        id: "desk-chat-footer",
        Component: DeskChatFooterItem,
      }),
    );
  }

  // 7. Declarative composer pill above active agent composers
  if (client.addComposerPillItem) {
    cleanups.push(
      client.addComposerPillItem({
        id: "desk-composer-pill",
        title: "Decision Desk",
        Component: DeskComposerPill,
      }),
    );
  }

  // 8. Native composer attachment source (attach live emails, drafts, decisions, open loops)
  if (client.addAttachmentSource) {
    cleanups.push(client.addAttachmentSource(deskAttachmentSource));
  }

  // 9. Actions, rebindable shortcuts, and Command Center items (global, workspace, agent)
  const supportsActions = typeof (client as { addAction?: unknown }).addAction === "function";
  if (supportsActions) {
    cleanups.push(
      client.addAction({
        id: "open-desk",
        title: "Decision Desk: Open",
        icon: "Layers",
        context: "global",
        run: ({ openScreen }) => openScreen({ screenId: "home" }),
      }),
    );
    cleanups.push(
      client.addAction({
        id: "open-inbox",
        title: "Decision Desk: Open Unified Inbox",
        icon: "Inbox",
        context: "global",
        run: ({ openScreen }) =>
          openScreen({ screenId: "home", params: { section: "inbox" } }),
      }),
    );
    cleanups.push(
      client.addAction({
        id: "task.start",
        title: "Decision Desk: Start Task",
        icon: "Sparkles",
        context: "global",
        run: ({ openScreen }) =>
          openScreen({ screenId: "home", params: { startTask: "1" } }),
      }),
    );
    cleanups.push(
      client.addAction({
        id: "open-briefs",
        title: "Decision Desk: Open Briefs",
        icon: "Newspaper",
        context: "global",
        run: ({ openScreen }) =>
          openScreen({ screenId: "home", params: { section: "briefs" } }),
      }),
    );
    cleanups.push(
      client.addAction({
        id: "open-calendar",
        title: "Decision Desk: Open Calendar Holds",
        icon: "Calendar",
        context: "global",
        run: ({ openScreen }) =>
          openScreen({ screenId: "home", params: { section: "calendar" } }),
      }),
    );
    const scopedActions: ReadonlyArray<{ id: string; title: string; icon: string; combo: string }> = [
      { id: "item.next", title: "Decision Desk: Next Item", icon: "ChevronDown", combo: "J" },
      { id: "item.prev", title: "Decision Desk: Previous Item", icon: "ChevronUp", combo: "K" },
      { id: "item.approve", title: "Decision Desk: Approve Active Item", icon: "Check", combo: "A" },
      { id: "item.archive", title: "Decision Desk: Archive Email or Dismiss", icon: "Archive", combo: "E" },
      { id: "item.chat", title: "Decision Desk: Open or Toggle Live Chat", icon: "MessageSquare", combo: "C" },
      { id: "item.chat.minimize", title: "Decision Desk: Minimize or Restore Chat", icon: "Minus", combo: "M" },
      { id: "item.edit", title: "Decision Desk: Edit Draft or Queue Note", icon: "Pencil", combo: "R" },
      { id: "item.retag", title: "Decision Desk: Change Client Tag", icon: "Tag", combo: "T" },
      { id: "item.menu", title: "Decision Desk: Open Quick Actions Menu", icon: "MoreHorizontal", combo: "." },
      { id: "desk.search", title: "Decision Desk: Focus Search Bar", icon: "Search", combo: "/" },
      { id: "desk.clients", title: "Decision Desk: Open Clients Filter", icon: "Building2", combo: "F" },
      { id: "view.split", title: "Decision Desk: Switch to Split View", icon: "Columns2", combo: "1" },
      { id: "view.deck", title: "Decision Desk: Switch to Swipe Deck", icon: "Layers", combo: "2" },
      { id: "view.kanban", title: "Decision Desk: Switch to Kanban Board", icon: "Columns3", combo: "3" },
      { id: "view.grid", title: "Decision Desk: Switch to Bento Grid", icon: "LayoutGrid", combo: "4" },
      { id: "view.canvas", title: "Decision Desk: Switch to Spatial Canvas", icon: "Move", combo: "5" },
      { id: "desk.shortcuts", title: "Decision Desk: Show Shortcuts Guide", icon: "Keyboard", combo: "Shift+/" },
    ];

    for (const act of scopedActions) {
      cleanups.push(
        client.addAction({
          id: act.id,
          title: act.title,
          icon: act.icon,
          context: "global",
        }),
      );
    }

    if (typeof (client as { addKeybinding?: unknown }).addKeybinding === "function") {
      cleanups.push(client.addKeybinding({ action: "open-desk", combo: "Mod+Shift+D" }));
      cleanups.push(client.addKeybinding({ action: "open-inbox", combo: "Mod+Shift+I" }));
      cleanups.push(
        client.addKeybinding({ action: "task.start", combo: "N", when: { scope: "decision-desk" } }),
      );
      cleanups.push(
        client.addKeybinding({
          id: "item.chat.minimize.overlay",
          action: "item.chat.minimize",
          combo: "Mod+Shift+M",
          when: { scope: "decision-desk-chat" },
        }),
      );
      for (const act of scopedActions) {
        cleanups.push(
          client.addKeybinding({
            action: act.id,
            combo: act.combo,
            when: { scope: "decision-desk" },
          }),
        );
      }
    }

    cleanups.push(
      client.addCommandCenterItem({
        id: "cc-open-desk",
        action: "open-desk",
        keywords: ["decision", "desk", "needs you", "approvals", "drafts", "tasks"],
      }),
    );
    cleanups.push(
      client.addCommandCenterItem({
        id: "cc-open-inbox",
        action: "open-inbox",
        keywords: ["inbox", "email", "gmail", "whatsapp", "messages", "drafts"],
      }),
    );
    cleanups.push(
      client.addCommandCenterItem({
        id: "cc-start-task",
        action: "task.start",
        keywords: ["start", "new", "task", "thread", "agent", "launch"],
      }),
    );
    cleanups.push(
      client.addCommandCenterItem({
        id: "cc-open-briefs",
        action: "open-briefs",
        keywords: ["brief", "morning", "afternoon", "summary"],
      }),
    );
    cleanups.push(
      client.addCommandCenterItem({
        id: "cc-open-calendar",
        action: "open-calendar",
        keywords: ["calendar", "holds", "proposals", "schedule"],
      }),
    );
  } else {
    // Paseo 0.19.x fallback (e.g. mobile apps predating addAction)
    cleanups.push(
      client.addCommandCenterItem({
        id: "cc-open-desk",
        title: "Decision Desk: Open",
        icon: "Layers",
        keywords: ["decision", "desk", "needs you", "approvals", "drafts"],
        context: "global",
        onSelect({ openScreen }) {
          openScreen({ screenId: "home" });
        },
      }),
    );
    cleanups.push(
      client.addCommandCenterItem({
        id: "cc-open-inbox",
        title: "Decision Desk: Open Unified Inbox",
        icon: "Inbox",
        keywords: ["inbox", "email", "whatsapp", "slack", "imessage"],
        context: "global",
        onSelect({ openScreen }) {
          openScreen({ screenId: "home", params: { section: "inbox" } });
        },
      }),
    );
    cleanups.push(
      client.addCommandCenterItem({
        id: "cc-start-task",
        title: "Decision Desk: Start Task",
        icon: "Sparkles",
        keywords: ["start", "new", "task", "thread", "agent"],
        context: "global",
        onSelect({ openScreen }) {
          openScreen({ screenId: "home", params: { startTask: "1" } });
        },
      }),
    );
  }

  // Workspace & Agent Command Center launchers for panels (guarded by runtime host capability)
  if (typeof (client as { addWorkspacePanel?: unknown }).addWorkspacePanel === "function") {
    cleanups.push(
      client.addCommandCenterItem({
        id: "cc-ws-desk-panel",
        title: "Decision Desk: Open Workspace Panel",
        icon: "Layers",
        keywords: ["desk", "client", "inbox", "panel"],
        context: "workspace",
        onSelect({ workspaceLayout, openScreen }) {
          if (workspaceLayout && typeof workspaceLayout.open === "function") {
            workspaceLayout.open({ panelId: "client-desk" });
          } else {
            openScreen({ screenId: "home" });
          }
        },
      }),
    );
  }

  if (typeof (client as { addAgentPanel?: unknown }).addAgentPanel === "function") {
    cleanups.push(
      client.addCommandCenterItem({
        id: "cc-agent-inbox-panel",
        title: "Decision Desk: Open Inbox & Draft Panel",
        icon: "Mail",
        keywords: ["email", "draft", "inbox", "html", "context"],
        context: "agent",
        onSelect({ workspaceLayout, agent, openScreen }) {
          if (workspaceLayout && typeof workspaceLayout.open === "function") {
            workspaceLayout.open({ panelId: "thread-context", params: { agentId: agent.id } });
          } else {
            openScreen({ screenId: "home" });
          }
        },
      }),
    );
  }

  // 10. Slash command (/desk [inbox|briefs|calendar|waiting|start <idea>|client])
  cleanups.push(
    client.addSlashCommand({
      name: "desk",
      description: "Open Decision Desk, Inbox, a client space, or start a task",
      argumentHint: "[inbox|briefs|calendar|start <task>|client]",
      context: "workspace",
      onSubmit({ args, openScreen }) {
        const trimmed = args.trim();
        const lower = trimmed.toLowerCase();
        if (!trimmed) {
          openScreen({ screenId: "home" });
        } else if (lower === "start" || lower.startsWith("start ")) {
          openScreen({
            screenId: "home",
            params: { startTask: "1", taskTitle: trimmed.slice(5).trim() },
          });
        } else if (VALID_SECTIONS.has(lower)) {
          openScreen({ screenId: "home", params: { section: lower } });
        } else {
          openScreen({ screenId: "client", params: { client: lower } });
        }
      },
    }),
  );

  // 11. Settings screens (device preferences + host local feed paths)
  cleanups.push(
    client.addSettingsScreen({
      id: "preferences",
      title: "Display",
      icon: "SlidersHorizontal",
      Component: DeskDisplaySettingsScreen,
    }),
  );
  cleanups.push(
    client.addSettingsScreen({
      id: "shortcuts",
      title: "Shortcuts",
      icon: "Keyboard",
      Component: DeskShortcutsSettingsScreen,
    }),
  );
  cleanups.push(
    client.addSettingsScreen({
      id: "sources",
      title: "Data feeds",
      icon: "FolderCog",
      Component: DeskSourcesSettingsScreen,
    }),
  );
  cleanups.push(
    client.addSettingsScreen({
      id: "pwa",
      title: "PWA",
      icon: "Smartphone",
      Component: DeskPwaSettingsScreen,
    }),
  );

  // 12. Timeline summary card renderer
  cleanups.push(
    client.addTimelineRenderer({
      kind: "decision-desk-summary",
      version: 1,
      schema: deskTimelineSchema,
      Component: DeskTimelineCard,
    }),
  );

  // 13. Warm Glasshouse light and dark themes
  if (client.addTheme) {
    cleanups.push(
      client.addTheme({
        id: "glasshouse-paper",
        name: "Glasshouse Paper",
        appearance: "light",
        colors: {
          background: "#f8f7f4",
          foreground: "#191815",
          raised: "#ffffff",
          control: "#ece9e1",
          border: "#e3dfd5",
          accent: "#191815",
          mutedForeground: "#5d5951",
          ring: "#125882",
          sidebar: "#f1efe9",
          sidebarHover: "#e7e4dc",
          sidebarSelected: "#dfdcd3",
          surface3: "#f5f3ee",
          surface4: "#e5e1d8",
          foregroundExtraMuted: "#858077",
        },
      }),
    );

    cleanups.push(
      client.addTheme({
        id: "glasshouse-charcoal",
        name: "Glasshouse Charcoal",
        appearance: "dark",
        colors: {
          background: "#111110",
          foreground: "#efeee9",
          raised: "#1b1b19",
          control: "#242421",
          border: "#2c2c28",
          accent: "#f2f1ec",
          mutedForeground: "#a6a298",
          ring: "#60b4e8",
          sidebar: "#171715",
          sidebarHover: "#232320",
          sidebarSelected: "#2c2c28",
          surface3: "#232320",
          surface4: "#32322d",
          foregroundExtraMuted: "#7f7b73",
        },
      }),
    );
  }

  return () => {
    for (const stop of cleanups) {
      try {
        stop();
      } catch {}
    }
  };
}
