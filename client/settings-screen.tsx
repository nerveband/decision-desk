import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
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
import { useRef, useState } from "react";
import { Text, View } from "react-native";
import {
  deskDeviceSettings,
  deskHostSettings,
  type DeskDeviceSettingsValues,
  type DeskHostSettingsValues,
} from "../shared/contracts";
import { DESK_SHORTCUT_CATALOG } from "./layout-primitives";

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
    <View style={{ gap: 16 }}>
      <SettingsSection title="Navigation & sidebar counter (this device)">
        <SettingsCard>
          <SettingsSelect
            label="Default section"
            value={settings.values.defaultSection}
            options={[
              { label: "Needs you", value: "needs-you" },
              { label: "Inbox", value: "inbox" },
              { label: "Working", value: "working" },
              { label: "Waiting", value: "waiting" },
              { label: "Calendar", value: "calendar" },
              { label: "Briefs", value: "briefs" },
              { label: "Open loops", value: "open-loops" },
            ]}
            onValueChange={(defaultSection) => void patch({ defaultSection })}
          />
          <SettingsSelect
            label="Default view mode"
            hint="Switch anytime in the Decision Desk toolbar."
            value={settings.values.viewMode}
            options={[
              { label: "Split (resizable columns)", value: "split" },
              { label: "Triage Deck (swipe cards)", value: "deck" },
              { label: "Kanban board", value: "kanban" },
              { label: "Bento Grid", value: "grid" },
              { label: "Spatial Canvas (drag & drop)", value: "canvas" },
            ]}
            onValueChange={(viewMode) => void patch({ viewMode })}
          />
          <SettingsSelect
            label="Live agent chat layout"
            hint="Where live thread chats open from Decision Desk."
            value={settings.values.chatPlacement}
            options={[
              { label: "Inline inside card", value: "inline" },
              { label: "Focused modal sheet", value: "modal" },
              { label: "3-Column docked chat", value: "column" },
            ]}
            onValueChange={(chatPlacement) => void patch({ chatPlacement })}
          />
          <SettingsSelect
            label="Sidebar counter badge"
            hint="Controls what the number next to Decision Desk counts, or hides it."
            value={settings.values.sidebarBadgeMode}
            options={[
              { label: "Needs you items", value: "needs-you" },
              { label: "Staged drafts ready to approve", value: "drafts-only" },
              { label: "Needs you + actionable Inbox", value: "needs-and-inbox" },
              { label: "Off (hide counters)", value: "off" },
            ]}
            onValueChange={(sidebarBadgeMode) => void patch({ sidebarBadgeMode })}
          />
          <SettingsSwitch
            label="Wide floating chat sheet"
            hint="Use up to 94% screen width over a light veil instead of a narrow dark modal."
            value={settings.values.chatModalWide}
            onValueChange={(chatModalWide) => void patch({ chatModalWide })}
          />
          <SettingsSwitch
            label="Enable Decision Desk keyboard shortcuts"
            hint="Single-key shortcuts (J/K, A, E, C, M, 1-5) while inside Decision Desk. Rebind any key in Settings > Shortcuts."
            value={settings.values.enableKeyboardShortcuts}
            onValueChange={(enableKeyboardShortcuts) => void patch({ enableKeyboardShortcuts })}
          />
          <SettingsSwitch
            label="Show separate Inbox row in sidebar"
            hint="Turn off to keep a single Decision Desk row (Inbox stays a tab inside)."
            value={settings.values.showInboxSidebarRow}
            onValueChange={(showInboxSidebarRow) => void patch({ showInboxSidebarRow })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="What appears inside each thread">
        <SettingsCard>
          <SettingsSelect
            label="Embedded thread chat default"
            hint="Controls whether the live Paseo thread opens closed, as a read-only peek, or ready to type."
            value={settings.values.defaultChatMode}
            options={[
              { label: "Closed (tap to open)", value: "closed" },
              { label: "Read-only peek", value: "peek" },
              { label: "Live chat open", value: "live" },
            ]}
            onValueChange={(defaultChatMode) => void patch({ defaultChatMode })}
          />
          <SettingsSwitch
            label="Show tags on each thread"
            hint="Displays channel, source, draft status, loop ID, and provider pills."
            value={settings.values.showThreadTags}
            onValueChange={(showThreadTags) => void patch({ showThreadTags })}
          />
          <SettingsSwitch
            label="Show 1-line refresher"
            hint="Plain-English context above the decision question."
            value={settings.values.showRefresher}
            onValueChange={(showRefresher) => void patch({ showRefresher })}
          />
          <SettingsSwitch
            label="Show word-for-word outgoing draft"
            hint="Displays the staged email or reply draft inline on the card."
            value={settings.values.showDraftInline}
            onValueChange={(showDraftInline) => void patch({ showDraftInline })}
          />
          <SettingsSwitch
            label="Show preview links"
            hint="Clickable share, doc, and meeting links attached to the thread."
            value={settings.values.showPreviewLinks}
            onValueChange={(showPreviewLinks) => void patch({ showPreviewLinks })}
          />
          <SettingsSwitch
            label="Auto-expand HTML email previews"
            hint="Render incoming HTML emails and drafts inline via Paseo's sandboxed HtmlFrame."
            value={settings.values.autoShowHtml}
            onValueChange={(autoShowHtml) => void patch({ autoShowHtml })}
          />
          <SettingsSwitch
            label="Expand source & thread details by default"
            hint="Keep account, thread ID, and open-loop metadata expanded."
            value={settings.values.showSourceDetailsByDefault}
            onValueChange={(showSourceDetailsByDefault) =>
              void patch({ showSourceDetailsByDefault })
            }
          />
          <SettingsSwitch
            label="Hide FYI messages in Inbox"
            hint="Focus the Inbox tab on actionable requests, drafts, and replies."
            value={settings.values.hideFyiInbox}
            onValueChange={(hideFyiInbox) => void patch({ hideFyiInbox })}
          />
          <SettingsSwitch
            label="Show done loops"
            hint="Include completed open-loop rows."
            value={settings.values.showDoneLoops}
            onValueChange={(showDoneLoops) => void patch({ showDoneLoops })}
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
