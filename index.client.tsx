import type { PluginClientContext } from "@getpaseo/plugin/client";
import { ClientSpaceScreen } from "./client/client-screen";
import { DecisionDeskHomeScreen } from "./client/home-screen";
import {
  DeskDisplaySettingsScreen,
  DeskSourcesSettingsScreen,
} from "./client/settings-screen";
import {
  DeskSidebarHeaderItem,
  DeskSidebarView,
  DeskWorkspaceRowBadge,
} from "./client/sidebar";
import { DeskTimelineCard } from "./client/timeline-card";
import { deskTimelineSchema } from "./shared/contracts";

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
  "working",
  "waiting",
  "briefs",
  "calendar",
  "open-loops",
]);

export default function contribute(client: PluginClientContext) {
  const cleanups: (() => void)[] = [];

  // 1. Cross-platform screens (iOS, Android, web, desktop)
  cleanups.push(
    client.addScreen({
      id: "home",
      title: "Decision Desk",
      Component: DecisionDeskHomeScreen,
    }),
  );

  cleanups.push(
    client.addScreen({
      id: "client",
      title: (params) => formatSlugTitle(params.client),
      Component: ClientSpaceScreen,
    }),
  );

  // 2. Sidebar header row with live Needs-you count badge
  cleanups.push(
    client.addSidebarHeaderItem({
      id: "desk-home",
      title: "Decision Desk",
      Component: DeskSidebarHeaderItem,
    }),
  );

  // 3. Optional sidebar view (selectable in Settings > Sidebar on desktop and mobile)
  if (typeof client.addSidebarView === "function") {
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
  if (typeof client.addWorkspaceRowBadgeItem === "function") {
    cleanups.push(
      client.addWorkspaceRowBadgeItem({
        id: "desk-queue-badge",
        title: "Decision Desk status",
        icon: "Layers",
        Component: DeskWorkspaceRowBadge,
      }),
    );
  }

  // 5. Command Center actions and optional desktop keyboard shortcuts
  if (typeof client.addAction === "function") {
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
    cleanups.push(
      client.addAction({
        id: "refresh",
        title: "Decision Desk: Refresh",
        icon: "RefreshCw",
        context: "global",
      }),
    );

    if (typeof client.addKeybinding === "function") {
      cleanups.push(client.addKeybinding({ action: "open-desk", combo: "Mod+Shift+D" }));
      cleanups.push(
        client.addKeybinding({ action: "refresh", combo: "R", when: { scope: "desk-screen" } }),
      );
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
    cleanups.push(
      client.addCommandCenterItem({
        id: "cc-open-desk",
        title: "Decision Desk: Open",
        icon: "Layers",
        keywords: ["decision", "desk", "needs you", "approvals"],
        context: "global",
        onSelect({ openScreen }) {
          openScreen({ screenId: "home" });
        },
      }),
    );
  }

  // 6. Slash command (/desk [section|client])
  cleanups.push(
    client.addSlashCommand({
      name: "desk",
      description: "Open Decision Desk, a section (briefs, calendar, waiting), or a client",
      argumentHint: "[section|client]",
      context: "workspace",
      onSubmit({ args, openScreen }) {
        const arg = args.trim().toLowerCase();
        if (!arg) {
          openScreen({ screenId: "home" });
        } else if (VALID_SECTIONS.has(arg)) {
          openScreen({ screenId: "home", params: { section: arg } });
        } else {
          openScreen({ screenId: "client", params: { client: arg } });
        }
      },
    }),
  );

  // 7. Settings screens (device preferences + host local feed paths)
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
      id: "sources",
      title: "Data feeds",
      icon: "FolderCog",
      Component: DeskSourcesSettingsScreen,
    }),
  );

  // 8. Timeline summary card renderer
  cleanups.push(
    client.addTimelineRenderer({
      kind: "decision-desk-summary",
      version: 1,
      schema: deskTimelineSchema,
      Component: DeskTimelineCard,
    }),
  );

  // 9. Optional warm Glasshouse light and dark themes
  if (typeof client.addTheme === "function") {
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
