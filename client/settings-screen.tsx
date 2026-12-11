import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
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
    <SettingsSection title="Display (this device)">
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
        <SettingsSwitch
          label="Hide FYI messages in Inbox"
          hint="Focus the Inbox tab on actionable requests, drafts, and replies."
          value={settings.values.hideFyiInbox}
          onValueChange={(hideFyiInbox) => void patch({ hideFyiInbox })}
        />
        <SettingsSwitch
          label="Auto-expand HTML email previews"
          hint="Render incoming HTML emails and drafts inline via Paseo's sandboxed HtmlFrame."
          value={settings.values.autoShowHtml}
          onValueChange={(autoShowHtml) => void patch({ autoShowHtml })}
        />
        <SettingsSwitch
          label="Show done loops"
          hint="Include completed open-loop rows."
          value={settings.values.showDoneLoops}
          onValueChange={(showDoneLoops) => void patch({ showDoneLoops })}
        />
      </SettingsCard>
    </SettingsSection>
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
