import { useRpc, useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  Shortcut,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import {
  deskDeviceSettings,
  deskHostSettings,
  deskPwaStatusRpc,
  type DeskDeviceSettingsValues,
  type DeskHostSettingsValues,
} from "../shared/contracts";
import { DESK_SHORTCUT_CATALOG } from "./layout-primitives";
import { DeskSettingsLivePreview } from "./modals";

export function DeskDisplaySettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(deskDeviceSettings);
  const toast = useToast();

  if (settings.status === "loading") {
    return <Text style={{ color: theme.colors.foregroundMuted }}>Loading settings...</Text>;
  }
  if (settings.status !== "ready") {
    return (
      <SettingsSection title="Display">
        <SettingsCard>
          <SettingsRow label="Status" error={settings.error} />
          <SettingsAction
            label="Reset display settings to defaults"
            actionLabel="Reset"
            onPress={() => {
              void settings.reset().then((ok) => {
                if (ok) toast.show("Display settings reset", { variant: "success" });
              });
            }}
          />
        </SettingsCard>
      </SettingsSection>
    );
  }

  async function patch(next: Partial<DeskDeviceSettingsValues>) {
    if (settings.status !== "ready") return;
    const ok = await settings.save({ ...settings.values, ...next }, settings.revision);
    if (!ok) toast.error(settings.saveError ?? "Could not save display preferences.");
  }

  return (
    <View style={{ gap: 18 }}>
      <DeskSettingsLivePreview values={settings.values} theme={theme} />

      <SettingsSection title="1. Layout & Daily Forecast">
        <SettingsCard>
          <SettingsSelect
            label="Default section"
            value={settings.values.defaultSection}
            options={[
              { label: "Needs you", value: "needs-you" },
              { label: "Briefs", value: "briefs" },
              { label: "Inbox", value: "inbox" },
              { label: "Working", value: "working" },
              { label: "Waiting", value: "waiting" },
              { label: "Calendar", value: "calendar" },
              { label: "Follow-ups", value: "open-loops" },
            ]}
            onValueChange={(defaultSection) => void patch({ defaultSection })}
          />
          <SettingsSelect
            label="Default view mode"
            hint="Switch anytime in the Decision Desk toolbar."
            value={settings.values.viewMode}
            options={[
              { label: "List / Split", value: "split" },
              { label: "Triage Deck (swipe cards)", value: "deck" },
              { label: "Kanban board", value: "kanban" },
              { label: "Bento Grid", value: "grid" },
              { label: "Spatial Canvas", value: "canvas" },
            ]}
            onValueChange={(viewMode) => void patch({ viewMode })}
          />
          <SettingsSwitch
            label="Show day forecast up front"
            hint="Displays your weather-style morning forecast expanded at the top of Needs you."
            value={settings.values.showBriefUpFront !== false}
            onValueChange={(showBriefUpFront) => void patch({ showBriefUpFront })}
          />
          <SettingsSelect
            label="Live agent chat layout"
            hint="Where live thread chats open from Decision Desk."
            value={settings.values.chatPlacement}
            options={[
              { label: "Inline inside card", value: "inline" },
              { label: "Floating sheet", value: "modal" },
              { label: "3-Column docked chat", value: "column" },
            ]}
            onValueChange={(chatPlacement) => void patch({ chatPlacement })}
          />
          <SettingsSelect
            label="Embedded thread chat default"
            hint="Controls whether live agent chat opens closed, read-only peek, or ready to type."
            value={settings.values.defaultChatMode}
            options={[
              { label: "Closed (tap to open)", value: "closed" },
              { label: "Read-only peek", value: "peek" },
              { label: "Live chat open", value: "live" },
            ]}
            onValueChange={(defaultChatMode) => void patch({ defaultChatMode })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="2. List Rows">
        <SettingsCard>
          <SettingsSwitch
            label="Show origin & draft icons"
            hint="Display Gmail, WhatsApp, Slack, Paseo, Follow-up, and Draft icons on list rows."
            value={settings.values.showListOriginIcons}
            onValueChange={(showListOriginIcons) => void patch({ showListOriginIcons })}
          />
          <SettingsSwitch
            label="Show client & sender subtitle"
            hint="Display the client or sender beneath each list item title."
            value={settings.values.showListClientName}
            onValueChange={(showListClientName) => void patch({ showListClientName })}
          />
          <SettingsSwitch
            label="Show times, ages & overdue labels"
            hint="Display right-side timestamps (4h, 1d late) and due dates on rows."
            value={settings.values.showListTimes}
            onValueChange={(showListTimes) => void patch({ showListTimes })}
          />
          <SettingsSwitch
            label="Show extra metadata tags on rows"
            hint="Display follow-up IDs, source tags, and provider labels inline in the list."
            value={settings.values.showListTags}
            onValueChange={(showListTags) => void patch({ showListTags })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="3. Inside Each Card">
        <SettingsCard>
          <SettingsSwitch
            label="Show 1-line summary"
            hint="Plain-English summary of what they asked below the headline."
            value={settings.values.showRefresher}
            onValueChange={(showRefresher) => void patch({ showRefresher })}
          />
          <SettingsSwitch
            label="Show visual proof links & attachments"
            hint="2-column grid for share previews, PDFs, docs, and Figma links with Copy and Share."
            value={settings.values.showPreviewLinks}
            onValueChange={(showPreviewLinks) => void patch({ showPreviewLinks })}
          />
          <SettingsSwitch
            label="Show staged outgoing draft"
            hint="Includes the prepared email or reply draft on the card."
            value={settings.values.showDraftInline}
            onValueChange={(showDraftInline) => void patch({ showDraftInline })}
          />
          <SettingsSwitch
            label="Auto-expand HTML email previews"
            hint="Render incoming HTML emails inline automatically."
            value={settings.values.autoShowHtml}
            onValueChange={(autoShowHtml) => void patch({ autoShowHtml })}
          />
          <SettingsSwitch
            label="Show extra tags on detail cards"
            hint="Displays channel, source, and provider pills on desktop detail cards."
            value={settings.values.showThreadTags}
            onValueChange={(showThreadTags) => void patch({ showThreadTags })}
          />
          <SettingsSwitch
            label="Expand technical source details by default"
            hint="Keep account, thread ID, and follow-up metadata expanded."
            value={settings.values.showSourceDetailsByDefault}
            onValueChange={(showSourceDetailsByDefault) =>
              void patch({ showSourceDetailsByDefault })
            }
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="4. Sidebar & Noise Filters">
        <SettingsCard>
          <SettingsSelect
            label="Sidebar counter badge"
            hint="Controls what the number next to Decision Desk counts."
            value={settings.values.sidebarBadgeMode}
            options={[
              { label: "Needs you items", value: "needs-you" },
              { label: "Ready drafts only", value: "drafts-only" },
              { label: "Needs you + actionable Inbox", value: "needs-and-inbox" },
              { label: "Off (hide counters)", value: "off" },
            ]}
            onValueChange={(sidebarBadgeMode) => void patch({ sidebarBadgeMode })}
          />
          <SettingsSelect
            label="Workspace row badges in sidebar"
            hint="Keep Paseo's sidebar calm by showing only ready drafts and overdue deadlines."
            value={settings.values.workspaceBadgeMode}
            options={[
              { label: "Drafts, decisions & overdue only", value: "actionable-only" },
              { label: "Off (cleanest sidebar)", value: "off" },
              { label: "All counts", value: "all" },
            ]}
            onValueChange={(workspaceBadgeMode) => void patch({ workspaceBadgeMode })}
          />
          <SettingsSelect
            label="In-chat Decision Desk banner"
            hint="Show the footer inside Paseo chats only when a draft or decision is ready."
            value={settings.values.chatFooterMode}
            options={[
              { label: "Actionable drafts & decisions only", value: "actionable-only" },
              { label: "Off", value: "off" },
              { label: "All linked threads", value: "all" },
            ]}
            onValueChange={(chatFooterMode) => void patch({ chatFooterMode })}
          />
          <SettingsSwitch
            label="Hide FYI noise in Inbox"
            hint="Focus the Inbox tab on client requests, drafts, and replies."
            value={settings.values.hideFyiInbox}
            onValueChange={(hideFyiInbox) => void patch({ hideFyiInbox })}
          />
          <SettingsSwitch
            label="Show completed follow-ups"
            hint="Include completed follow-up rows."
            value={settings.values.showDoneLoops}
            onValueChange={(showDoneLoops) => void patch({ showDoneLoops })}
          />
          <SettingsSwitch
            label="Show separate Inbox row in sidebar"
            hint="Turn off to keep a single Decision Desk row in the sidebar."
            value={settings.values.showInboxSidebarRow}
            onValueChange={(showInboxSidebarRow) => void patch({ showInboxSidebarRow })}
          />
          <SettingsSwitch
            label="Wide floating chat sheet"
            hint="Use up to 94% screen width over a light backdrop."
            value={settings.values.chatModalWide}
            onValueChange={(chatModalWide) => void patch({ chatModalWide })}
          />
          <SettingsSwitch
            label="Enable keyboard shortcuts"
            hint="Single-key shortcuts (J/K, A, E, C, M, 1-5) while inside Decision Desk."
            value={settings.values.enableKeyboardShortcuts}
            onValueChange={(enableKeyboardShortcuts) => void patch({ enableKeyboardShortcuts })}
          />
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}

export function DeskShortcutsSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(deskDeviceSettings);
  const toast = useToast();
  const canShowShortcut = typeof Shortcut === "function";

  if (settings.status === "loading") {
    return <Text style={{ color: theme.colors.foregroundMuted }}>Loading shortcuts...</Text>;
  }
  if (settings.status !== "ready") {
    return (
      <SettingsSection title="Keyboard Shortcuts">
        <SettingsCard>
          <SettingsRow label="Status" error={settings.error} />
        </SettingsCard>
      </SettingsSection>
    );
  }

  async function toggleEnabled(enableKeyboardShortcuts: boolean) {
    if (settings.status !== "ready") return;
    const ok = await settings.save({ ...settings.values, enableKeyboardShortcuts }, settings.revision);
    if (!ok) toast.error(settings.saveError ?? "Could not update shortcut preference.");
  }

  return (
    <View style={{ gap: 16 }}>
      <SettingsSection title="Decision Desk Shortcuts (this device)">
        <SettingsCard>
          <SettingsSwitch
            label="Enable single-key shortcuts in Decision Desk"
            hint="To customize any key combo, open Paseo Settings > Shortcuts and search 'Decision Desk'."
            value={settings.values.enableKeyboardShortcuts}
            onValueChange={(v) => void toggleEnabled(v)}
          />
        </SettingsCard>
      </SettingsSection>

      {(["Navigation", "Actions", "Views"] as const).map((group) => (
        <SettingsSection key={group} title={group}>
          <SettingsCard>
            {DESK_SHORTCUT_CATALOG.filter((s) => s.group === group).map((s) => (
              <SettingsRow key={s.action} label={s.label} hint={`Default: ${s.defaultKey}`}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  {canShowShortcut ? (
                    <Shortcut action={s.action} />
                  ) : (
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
                      {s.defaultKey}
                    </Text>
                  )}
                </View>
              </SettingsRow>
            ))}
          </SettingsCard>
        </SettingsSection>
      ))}
    </View>
  );
}

export function DeskSourcesSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(deskHostSettings);
  const toast = useToast();
  const [draft, setDraft] = useState<Partial<DeskHostSettingsValues>>({});
  const seeded = useRef(false);

  if (settings.status === "loading") {
    return <Text style={{ color: theme.colors.foregroundMuted }}>Loading host sources...</Text>;
  }
  if (settings.status !== "ready") {
    return (
      <SettingsSection title="Local data feeds">
        <SettingsCard>
          <SettingsRow label="Status" error={settings.error} />
        </SettingsCard>
      </SettingsSection>
    );
  }

  const values: DeskHostSettingsValues = { ...settings.values, ...draft };
  if (!seeded.current) seeded.current = true;

  async function handleSave() {
    if (settings.status !== "ready") return;
    const ok = await settings.save(values, settings.revision);
    if (ok) {
      setDraft({});
      toast.show("Saved host data paths", { variant: "success" });
    } else {
      toast.error(settings.saveError ?? "Could not save host settings.");
    }
  }

  return (
    <View style={{ gap: 16 }}>
      <SettingsSection title="Local feeds (optional, read-only)">
        <SettingsCard>
          <SettingsInput
            label="Config JSON path"
            hint="Defaults to ~/.config/decision-desk/config.json if present."
            initialValue={values.configPath}
            placeholder="~/.config/decision-desk/config.json"
            onChangeText={(configPath) => setDraft((d) => ({ ...d, configPath }))}
          />
          <SettingsInput
            label="Greeting name"
            initialValue={values.userName}
            placeholder="Optional display name"
            onChangeText={(userName) => setDraft((d) => ({ ...d, userName }))}
          />
          <SettingsInput
            label="Orchestrator label"
            hint="Approve, Edit, Start task, and Dismiss relay only to the active Paseo agent with this label."
            initialValue={values.orchestratorLabel}
            placeholder="role=orchestrator"
            onChangeText={(orchestratorLabel) => setDraft((d) => ({ ...d, orchestratorLabel }))}
          />
          <SettingsInput
            label="Unified inbox feed JSON"
            hint="Sanitized emails, drafts, WhatsApp, and Slack items."
            initialValue={values.inboxFeedPath}
            placeholder="~/.orchestrator/inbox-feed.json"
            onChangeText={(inboxFeedPath) => setDraft((d) => ({ ...d, inboxFeedPath }))}
          />
          <SettingsInput
            label="Gmail triage log JSON"
            hint="Optional fallback email feed when inbox-feed.json is absent."
            initialValue={values.gmailTriageLogPath}
            placeholder="~/.orchestrator/gmail-triage-log.json"
            onChangeText={(gmailTriageLogPath) => setDraft((d) => ({ ...d, gmailTriageLogPath }))}
          />
          <SettingsInput
            label="Decisions JSON"
            initialValue={values.decisionsJsonPath}
            placeholder="~/.orchestrator/decisions.json"
            onChangeText={(decisionsJsonPath) => setDraft((d) => ({ ...d, decisionsJsonPath }))}
          />
          <SettingsInput
            label="Open loops markdown"
            initialValue={values.openLoopsPath}
            placeholder="~/notes/open-loops.md"
            onChangeText={(openLoopsPath) => setDraft((d) => ({ ...d, openLoopsPath }))}
          />
          <SettingsInput
            label="Tracked state JSON"
            initialValue={values.stateJsonPath}
            placeholder="~/.orchestrator/state.json"
            onChangeText={(stateJsonPath) => setDraft((d) => ({ ...d, stateJsonPath }))}
          />
          <SettingsInput
            label="Calendar proposals JSON"
            initialValue={values.calendarProposalsPath}
            placeholder="~/.orchestrator/calendar-proposals.json"
            onChangeText={(calendarProposalsPath) =>
              setDraft((d) => ({ ...d, calendarProposalsPath }))
            }
          />
          <SettingsInput
            label="Briefs file or directory"
            initialValue={values.briefsPath}
            placeholder="~/.orchestrator/briefs.json"
            onChangeText={(briefsPath) => setDraft((d) => ({ ...d, briefsPath }))}
          />
          <SettingsInput
            label="Optional sync command"
            hint="Local executable run when tapping Sync in Decision Desk."
            initialValue={values.refreshCommand}
            placeholder="~/.local/bin/decision-desk-sync"
            onChangeText={(refreshCommand) => setDraft((d) => ({ ...d, refreshCommand }))}
          />
          <SettingsAction
            label="Save host feed paths"
            actionLabel={settings.saving ? "Saving..." : "Save"}
            disabled={settings.saving}
            onPress={() => void handleSave()}
          />
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}

export function DeskPwaSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(deskHostSettings);
  const fetchPwaStatus = useRpc(deskPwaStatusRpc);
  const toast = useToast();
  const [draft, setDraft] = useState<Partial<DeskHostSettingsValues>>({});
  const [revealToken, setRevealToken] = useState(false);
  const [liveStatus, setLiveStatus] = useState<{
    running: boolean;
    url: string | null;
    authRequired: boolean;
    warning: string | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void fetchPwaStatus({})
      .then((res) => {
        if (active) setLiveStatus(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [fetchPwaStatus]);

  if (settings.status === "loading") {
    return <Text style={{ color: theme.colors.foregroundMuted }}>Loading PWA settings...</Text>;
  }
  if (settings.status !== "ready") {
    return (
      <SettingsSection title="PWA Companion">
        <SettingsCard>
          <SettingsRow label="Status" error={settings.error} />
        </SettingsCard>
      </SettingsSection>
    );
  }

  const values: DeskHostSettingsValues = { ...settings.values, ...draft };

  async function savePwa(next: DeskHostSettingsValues) {
    if (settings.status !== "ready") return;
    const ok = await settings.save(next, settings.revision);
    if (!ok) {
      toast.error(settings.saveError ?? "Could not save PWA settings.");
      return;
    }
    setDraft({});
    try {
      const updated = await fetchPwaStatus({ sync: true });
      setLiveStatus(updated);
      toast.show(
        updated.running && updated.url
          ? `PWA companion running at ${updated.url}`
          : "Saved PWA settings",
        { variant: "success" },
      );
    } catch {
      toast.show("Saved PWA settings", { variant: "success" });
    }
  }

  return (
    <View style={{ gap: 16 }}>
      <SettingsSection title="Option 1: Paseo built-in PWA (always ready)">
        <SettingsCard>
          <SettingsRow
            label="Install Paseo on iOS, Android, or Desktop"
            hint="Paseo Web already ships a full PWA manifest. Open your Paseo URL in Safari or Chrome and tap Add to Home Screen / Install App to use Decision Desk with safe-area padding and offline snapshot caching."
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Option 2: Standalone Decision Desk PWA (opt-in)">
        <SettingsCard>
          <SettingsSwitch
            label="Enable standalone Decision Desk PWA server"
            hint="Serves a lightweight, installable Decision Desk web app with its own icon, manifest, and Service Worker offline cache. Off by default."
            value={values.pwaEnabled}
            onValueChange={(pwaEnabled) => void savePwa({ ...values, pwaEnabled })}
          />
          <SettingsRow
            label="Companion status"
            hint={
              liveStatus?.error
                ? `Error: ${liveStatus.error}`
                : liveStatus?.warning
                  ? liveStatus.warning
                  : liveStatus?.running && liveStatus.url
                    ? `Running at ${liveStatus.url}${liveStatus.authRequired ? " (token protected)" : " (localhost only)"}. For HTTPS on iOS/Android, proxy via tailscale serve.`
                    : values.pwaEnabled
                      ? "Starting companion server..."
                      : "Stopped (opt-in disabled)"
            }
          />
          <SettingsInput
            label="Bind host"
            hint="Direct HTTP is restricted to loopback (127.0.0.1) so credentials never travel in cleartext. Expose remotely over HTTPS via tailscale serve."
            initialValue={values.pwaHost}
            placeholder="127.0.0.1"
            onChangeText={(pwaHost) => setDraft((d) => ({ ...d, pwaHost }))}
          />
          <SettingsInput
            label="Port"
            hint="Default 6777 (valid range 1024 to 65535)."
            initialValue={String(values.pwaPort)}
            placeholder="6777"
            onChangeText={(raw) => {
              const n = Number(raw);
              if (Number.isInteger(n) && n >= 1024 && n <= 65535) {
                setDraft((d) => ({ ...d, pwaPort: n }));
              }
            }}
          />
          <SettingsInput
            label="Access token (optional on localhost, recommended behind HTTPS proxy)"
            hint="Protects the standalone PWA with an HttpOnly session cookie login gate when set."
            initialValue={values.pwaAuthToken}
            placeholder="Leave empty for localhost-only"
            secureTextEntry={!revealToken}
            onChangeText={(pwaAuthToken) => setDraft((d) => ({ ...d, pwaAuthToken }))}
          />
          <SettingsSwitch
            label="Reveal access token while editing"
            value={revealToken}
            onValueChange={setRevealToken}
          />
          <SettingsInput
            label="Public HTTPS origin (optional, for reverse proxy / Tailscale Serve)"
            hint="If exposing the PWA through HTTPS (e.g. https://desk.your-host.ts.net), enter its origin here for Host validation and Secure cookies."
            initialValue={values.pwaPublicOrigin}
            placeholder="https://desk.your-host.ts.net"
            onChangeText={(pwaPublicOrigin) => setDraft((d) => ({ ...d, pwaPublicOrigin }))}
          />
          <SettingsInput
            label="Paseo Web URL (optional)"
            hint="Adds an Open Paseo link button in the standalone PWA header."
            initialValue={values.pwaPaseoUrl}
            placeholder="https://your-host.ts.net/"
            onChangeText={(pwaPaseoUrl) => setDraft((d) => ({ ...d, pwaPaseoUrl }))}
          />
          <SettingsAction
            label="Apply PWA companion settings"
            actionLabel={settings.saving ? "Saving..." : "Apply"}
            disabled={settings.saving}
            onPress={() => void savePwa(values)}
          />
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}
