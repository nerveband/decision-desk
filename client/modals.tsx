import { useSettings, type PluginHostProps } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  deskDeviceSettings,
  type ArchiveDisposition,
  type ChatFooterMode,
  type ChatPlacement,
  type ClientSummary,
  type DefaultChatMode,
  type DeskDeviceSettingsValues,
  type DeskViewMode,
  type SidebarBadgeMode,
  type WorkspaceBadgeMode,
} from "../shared/contracts";
import { ClientMonogram, DeskButton } from "./components";
import { DEFAULT_DEVICE_PREFS, type RelayPayload } from "./data";

export interface ArchiveEmailTarget {
  itemId: string;
  clientName: string;
  clientSlug: string;
  title: string;
  account: string;
  threadId: string;
  agentId?: string | null;
}

/**
 * Signals to the orchestrator how to close/archive an associated Gmail thread
 * (Done & archive, Mark waiting on reply, or Dismiss / not needed).
 * Never mutates Gmail directly from the plugin.
 */
export function ArchiveEmailModal({
  target,
  orchestratorName,
  theme,
  sending,
  onClose,
  onSubmit,
}: {
  target: ArchiveEmailTarget | null;
  orchestratorName: string | null;
  theme: PluginHostProps["theme"];
  sending: boolean;
  onClose: () => void;
  onSubmit: (payload: RelayPayload) => Promise<void>;
}) {
  const [disposition, setDisposition] = useState<ArchiveDisposition>("waiting");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!target) return;
    setDisposition("waiting");
    setNote("");
  }, [target]);

  const choices: { id: ArchiveDisposition; title: string; hint: string; icon: string }[] = [
    {
      id: "waiting",
      title: "Archive & track reply (Waiting)",
      hint: "Archives Gmail out of inbox + archives Paseo agent, and keeps 3-day follow-up tracking active.",
      icon: "Clock",
    },
    {
      id: "done",
      title: "Archive & close (Done)",
      hint: "Archives Gmail + Paseo agent and stops follow-up reminders (new replies still return to Inbox).",
      icon: "CheckCircle2",
    },
    {
      id: "dismiss",
      title: "Not needed / Dismiss",
      hint: "Archives Gmail without action and teaches your radar to skip similar noise.",
      icon: "ArchiveX",
    },
  ];

  return (
    <Modal
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Archive associated email"
      icon={<Icon name="Archive" size={16} color={theme.colors.accent} />}
    >
      <Modal.Content>
        {target ? (
          <View style={{ gap: 14 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600" }}>
              {target.title}
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 14, lineHeight: 20 }}>
              Account: {target.account} · Signals {orchestratorName ?? "your orchestrator"} to update
              Gmail state and clean up this thread.
            </Text>

            <View style={{ gap: 8 }}>
              {choices.map((c) => {
                const active = disposition === c.id;
                return (
                  <Pressable
                    key={c.id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active }}
                    onPress={() => setDisposition(c.id)}
                    style={{
                      flexDirection: "row",
                      alignItems: "flex-start",
                      gap: 10,
                      padding: 12,
                      borderRadius: 12,
                      backgroundColor: active ? theme.colors.surface2 : theme.colors.surface0,
                      borderWidth: 1,
                      borderColor: active ? theme.colors.accent : theme.colors.border,
                    }}
                  >
                    <Icon
                      name={c.icon}
                      size={18}
                      color={active ? theme.colors.accent : theme.colors.foregroundMuted}
                    />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
                        {c.title}
                      </Text>
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 18 }}>
                        {c.hint}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>

            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder="Optional note (e.g. follow up next Tuesday)..."
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                minHeight: 44,
                paddingHorizontal: 12,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface0,
                color: theme.colors.foreground,
                fontSize: 16,
              }}
            />

            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 10 }}>
              <DeskButton label="Cancel" theme={theme} onPress={onClose} disabled={sending} />
              <DeskButton
                label={sending ? "Sending..." : "Archive via orchestrator"}
                icon="Archive"
                primary
                disabled={sending}
                theme={theme}
                onPress={() => {
                  void onSubmit({
                    action: "archive_email",
                    itemId: target.itemId,
                    clientName: target.clientName,
                    clientSlug: target.clientSlug,
                    title: target.title,
                    account: target.account,
                    threadId: target.threadId,
                    agentId: target.agentId ?? undefined,
                    channel: "gmail",
                    disposition,
                    note: note.trim() || undefined,
                  });
                }}
              />
            </View>
          </View>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

export interface RetagTarget {
  itemId: string;
  title: string;
  currentSlug: string;
  currentName: string;
  agentId?: string | null;
  threadId?: string | null;
}

/**
 * Re-tags any mistagged thread, email, WhatsApp, or open loop to the right client.
 * Saves to local overrides and updates the live Paseo agent's client label when present.
 */
export function RetagClientModal({
  target,
  clients,
  theme,
  saving,
  onClose,
  onSave,
}: {
  target: RetagTarget | null;
  clients: readonly ClientSummary[];
  theme: PluginHostProps["theme"];
  saving: boolean;
  onClose: () => void;
  onSave: (input: {
    itemId: string;
    agentId?: string;
    threadId?: string;
    clientSlug: string;
    clientName?: string;
  }) => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [customName, setCustomName] = useState("");

  useEffect(() => {
    if (!target) return;
    setQuery("");
    setCustomName("");
  }, [target]);

  const dedupedClients = useMemo(() => {
    const seen = new Set<string>();
    const q = query.trim().toLowerCase();
    return clients.filter((c) => {
      const k = c.name.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      if (!q) return true;
      return k.includes(q) || c.slug.includes(q);
    });
  }, [clients, query]);

  return (
    <Modal
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Change client tag"
      icon={<Icon name="Tag" size={16} color={theme.colors.accent} />}
    >
      <Modal.Content>
        {target ? (
          <View style={{ gap: 12 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 14, lineHeight: 20 }}>
              Move "{target.title}" from {target.currentName} to another client.
            </Text>

            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search existing clients..."
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                minHeight: 44,
                paddingHorizontal: 12,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface0,
                color: theme.colors.foreground,
                fontSize: 16,
              }}
            />

            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {dedupedClients.slice(0, 14).map((c) => {
                const isCurrent = c.slug === target.currentSlug;
                return (
                  <Pressable
                    key={c.slug}
                    disabled={saving}
                    accessibilityRole="button"
                    accessibilityLabel={`Assign to ${c.name}`}
                    onPress={() =>
                      void onSave({
                        itemId: target.itemId,
                        agentId: target.agentId ?? undefined,
                        threadId: target.threadId ?? undefined,
                        clientSlug: c.slug,
                        clientName: c.name,
                      })
                    }
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 7,
                      minHeight: 42,
                      paddingHorizontal: 11,
                      borderRadius: 10,
                      backgroundColor: isCurrent ? theme.colors.accent : theme.colors.surface2,
                      borderWidth: 1,
                      borderColor: isCurrent ? theme.colors.accent : theme.colors.border,
                    }}
                  >
                    <ClientMonogram monogram={c.monogram} theme={theme} size={20} />
                    <Text
                      style={{
                        color: isCurrent ? "#FFFFFF" : theme.colors.foreground,
                        fontSize: 14,
                        fontWeight: "600",
                      }}
                    >
                      {c.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={{ gap: 8, paddingTop: 6, borderTopWidth: 1, borderColor: theme.colors.border }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
                Or assign a custom client name
              </Text>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <TextInput
                  value={customName}
                  onChangeText={setCustomName}
                  placeholder="New client name..."
                  placeholderTextColor={theme.colors.foregroundMuted}
                  style={{
                    flex: 1,
                    minHeight: 44,
                    paddingHorizontal: 12,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    backgroundColor: theme.colors.surface0,
                    color: theme.colors.foreground,
                    fontSize: 16,
                  }}
                />
                <DeskButton
                  label={saving ? "Saving..." : "Save"}
                  primary
                  disabled={saving || !customName.trim()}
                  theme={theme}
                  onPress={() => {
                    const name = customName.trim();
                    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
                    void onSave({
                      itemId: target.itemId,
                      agentId: target.agentId ?? undefined,
                      threadId: target.threadId ?? undefined,
                      clientSlug: slug || "general",
                      clientName: name,
                    });
                  }}
                />
              </View>
            </View>
          </View>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

/**
 * Quick-filter Clients picker opened from the top toolbar button (keeps the main canvas uncrowded).
 */
export function ClientFilterModal({
  open,
  clients,
  selectedSlug,
  theme,
  onClose,
  onSelectFilter,
  onOpenSpace,
}: {
  open: boolean;
  clients: readonly ClientSummary[];
  selectedSlug: string;
  theme: PluginHostProps["theme"];
  onClose: () => void;
  onSelectFilter: (slug: string) => void;
  onOpenSpace: (slug: string) => void;
}) {
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const seen = new Set<string>();
    return clients.filter((c) => {
      if (seen.has(c.slug)) return false;
      seen.add(c.slug);
      if (!q) return true;
      return c.name.toLowerCase().includes(q) || c.slug.includes(q);
    });
  }, [clients, query]);

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={`Filter by client (${clients.length})`}
      icon={<Icon name="Building2" size={16} color={theme.colors.accent} />}
    >
      <Modal.Content>
        <View style={{ gap: 10 }}>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Find a client..."
            placeholderTextColor={theme.colors.foregroundMuted}
            style={{
              minHeight: 44,
              paddingHorizontal: 12,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface0,
              color: theme.colors.foreground,
              fontSize: 16,
            }}
          />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Show all clients"
            onPress={() => {
              onSelectFilter("all");
              onClose();
            }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              minHeight: 46,
              paddingHorizontal: 12,
              borderRadius: 10,
              backgroundColor: selectedSlug === "all" ? theme.colors.accent : theme.colors.surface2,
            }}
          >
            <Text
              style={{
                color: selectedSlug === "all" ? "#FFFFFF" : theme.colors.foreground,
                fontSize: 15,
                fontWeight: "600",
              }}
            >
              All clients
            </Text>
            <Text
              style={{
                color: selectedSlug === "all" ? "rgba(255,255,255,0.85)" : theme.colors.foregroundMuted,
                fontSize: 13,
              }}
            >
              {clients.length} active
            </Text>
          </Pressable>

          <View style={{ gap: 4 }}>
            {filtered.map((c) => {
              const active = selectedSlug === c.slug;
              return (
                <View
                  key={c.slug}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    minHeight: 48,
                    paddingHorizontal: 10,
                    borderRadius: 10,
                    backgroundColor: active ? theme.colors.surface2 : "transparent",
                    borderWidth: 1,
                    borderColor: active ? theme.colors.accent : "transparent",
                  }}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Filter to ${c.name}`}
                    onPress={() => {
                      onSelectFilter(c.slug);
                      onClose();
                    }}
                    style={{
                      flex: 1,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                      minHeight: 44,
                    }}
                  >
                    <ClientMonogram monogram={c.monogram} theme={theme} size={26} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text
                        numberOfLines={1}
                        style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}
                      >
                        {c.name}
                      </Text>
                      <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                        {c.needsYouCount} needs you · {c.inboxCount} inbox · {c.workingCount} working
                      </Text>
                    </View>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Open ${c.name} full space`}
                    onPress={() => {
                      onClose();
                      onOpenSpace(c.slug);
                    }}
                    style={{
                      minHeight: 36,
                      paddingHorizontal: 10,
                      borderRadius: 8,
                      backgroundColor: theme.colors.surface2,
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                      Space
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}

/**
 * In-place Customize View sheet so users can control sidebar counters, thread tags,
 * and exactly what fields render inside each thread card without hunting through Settings.
 */
export function CustomizeViewModal({
  open,
  theme,
  onClose,
}: {
  open: boolean;
  theme: PluginHostProps["theme"];
  onClose: () => void;
}) {
  const settings = useSettings(deskDeviceSettings);
  const toast = useToast();
  const [optimistic, setOptimistic] = useState<Partial<DeskDeviceSettingsValues>>({});

  useEffect(() => {
    if (settings.status === "ready") {
      setOptimistic({});
    }
  }, [settings.status, settings.status === "ready" ? settings.revision : ""]);

  const baseValues: DeskDeviceSettingsValues =
    settings.status === "ready"
      ? { ...DEFAULT_DEVICE_PREFS, ...settings.values }
      : DEFAULT_DEVICE_PREFS;
  const values: DeskDeviceSettingsValues = { ...baseValues, ...optimistic };

  async function patch(next: Partial<DeskDeviceSettingsValues>) {
    setOptimistic((prev) => ({ ...prev, ...next }));
    if (settings.status === "ready" || settings.status === "invalid") {
      const ok = await settings.save({ ...values, ...next }, settings.revision);
      if (!ok) {
        setOptimistic({});
        toast.error(settings.saveError ?? "Could not save view preference.");
      }
      return;
    }
    if (settings.status === "error") {
      const resetOk = await settings.reset();
      if (resetOk) {
        await settings.reload();
        toast.show("Settings reset to defaults. Tap again to apply.", { variant: "info" });
      } else {
        setOptimistic({});
        toast.error(settings.error || "Could not load device settings.");
      }
      return;
    }
    setOptimistic({});
    toast.show("Settings are still loading. Try again in a moment.", { variant: "info" });
  }

  const viewModes: { id: DeskViewMode; label: string }[] = [
    { id: "split", label: "Split" },
    { id: "deck", label: "Triage Deck" },
    { id: "kanban", label: "Kanban" },
    { id: "grid", label: "Bento Grid" },
    { id: "canvas", label: "Canvas" },
  ];

  const chatPlacements: { id: ChatPlacement; label: string }[] = [
    { id: "inline", label: "Inline in card" },
    { id: "modal", label: "Focused modal" },
    { id: "column", label: "3-Column dock" },
  ];

  const badgeModes: { id: SidebarBadgeMode; label: string }[] = [
    { id: "needs-you", label: "Needs you" },
    { id: "drafts-only", label: "Staged drafts" },
    { id: "needs-and-inbox", label: "Needs + Inbox" },
    { id: "off", label: "Off" },
  ];

  const workspaceBadgeModes: { id: WorkspaceBadgeMode; label: string }[] = [
    { id: "actionable-only", label: "Drafts & overdue" },
    { id: "off", label: "Off (cleanest)" },
    { id: "all", label: "All counts" },
  ];

  const chatFooterModes: { id: ChatFooterMode; label: string }[] = [
    { id: "actionable-only", label: "Contextual (auto)" },
    { id: "off", label: "Off" },
    { id: "all", label: "All threads" },
  ];

  const chatModes: { id: DefaultChatMode; label: string }[] = [
    { id: "closed", label: "Closed" },
    { id: "peek", label: "Read-only peek" },
    { id: "live", label: "Live chat open" },
  ];

  const toggles: { key: keyof DeskDeviceSettingsValues; label: string; hint: string }[] = [
    {
      key: "chatModalWide",
      label: "Wide floating chat overlay",
      hint: "Expands pop-out chat across the screen with a light backdrop and minimize pill.",
    },
    {
      key: "enableKeyboardShortcuts",
      label: "Keyboard shortcuts in Decision Desk",
      hint: "Single-key navigation (J/K, A, E, C, M, 1-5). Rebind keys in Settings > Shortcuts.",
    },
    {
      key: "showInboxSidebarRow",
      label: "Separate Inbox row in sidebar",
      hint: "Turn off to keep a single Decision Desk row in the sidebar.",
    },
    {
      key: "showListTimes",
      label: "List times, ages & overdue labels",
      hint: "Shows 4h, 2d late, and due dates on the right of each list row.",
    },
    {
      key: "showListOriginIcons",
      label: "List origin & draft icons",
      hint: "Shows Gmail, WhatsApp, Slack, Paseo, Open loop, and Draft badges on list rows.",
    },
    {
      key: "showListClientName",
      label: "List client & sender subtitle",
      hint: "Shows the client or sender name under each thread title in the list.",
    },
    {
      key: "showListTags",
      label: "List metadata tags (OL IDs, source, provider)",
      hint: "Shows extra loop IDs, source labels, and tags inline in the queue list.",
    },
    {
      key: "showThreadTags",
      label: "Detail card tags",
      hint: "Displays extra channel, source, loop ID, and provider pills on the thread card.",
    },
    {
      key: "showRefresher",
      label: "1-line refresher",
      hint: "Plain-English context above the decision question.",
    },
    {
      key: "showDraftInline",
      label: "Word-for-word outgoing draft",
      hint: "Shows the full staged email or message draft right on the card.",
    },
    {
      key: "showPreviewLinks",
      label: "Preview links",
      hint: "Clickable share, doc, and meeting URLs below the draft.",
    },
    {
      key: "autoShowHtml",
      label: "Auto-expand email HTML preview",
      hint: "Opens incoming email body inline automatically.",
    },
    {
      key: "showSourceDetailsByDefault",
      label: "Expand source & thread metadata",
      hint: "Keeps thread ID, source account, and open-loop info open.",
    },
  ];

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Customize Decision Desk"
      icon={<Icon name="SlidersHorizontal" size={16} color={theme.colors.accent} />}
    >
      <Modal.Content>
        <View style={{ gap: 16 }}>
          {/* Default View Mode */}
          <View style={{ gap: 8 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
              Workspace view mode
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {viewModes.map((m) => {
                const active = values.viewMode === m.id;
                return (
                  <Pressable
                    key={m.id}
                    accessibilityRole="button"
                    onPress={() => void patch({ viewMode: m.id })}
                    style={{
                      minHeight: 38,
                      paddingHorizontal: 11,
                      borderRadius: 9,
                      justifyContent: "center",
                      backgroundColor: active ? theme.colors.accent : theme.colors.surface2,
                      borderWidth: 1,
                      borderColor: active ? theme.colors.accent : theme.colors.border,
                    }}
                  >
                    <Text
                      style={{
                        color: active ? "#FFFFFF" : theme.colors.foreground,
                        fontSize: 13,
                        fontWeight: "600",
                      }}
                    >
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Chat Placement */}
          <View style={{ gap: 8 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
              Live agent chat layout
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 18 }}>
              Open live Paseo threads inside the card, in a large modal, or docked as a resizable 3rd column.
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {chatPlacements.map((p) => {
                const active = values.chatPlacement === p.id;
                return (
                  <Pressable
                    key={p.id}
                    accessibilityRole="button"
                    onPress={() => void patch({ chatPlacement: p.id })}
                    style={{
                      minHeight: 38,
                      paddingHorizontal: 11,
                      borderRadius: 9,
                      justifyContent: "center",
                      backgroundColor: active ? theme.colors.accent : theme.colors.surface2,
                      borderWidth: 1,
                      borderColor: active ? theme.colors.accent : theme.colors.border,
                    }}
                  >
                    <Text
                      style={{
                        color: active ? "#FFFFFF" : theme.colors.foreground,
                        fontSize: 13,
                        fontWeight: "600",
                      }}
                    >
                      {p.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Sidebar counter meaning */}
          <View style={{ gap: 8 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
              Sidebar counter badge
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 18 }}>
              Choose what the number next to Decision Desk counts (or turn it off).
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {badgeModes.map((m) => {
                const active = values.sidebarBadgeMode === m.id;
                return (
                  <Pressable
                    key={m.id}
                    accessibilityRole="button"
                    onPress={() => void patch({ sidebarBadgeMode: m.id })}
                    style={{
                      minHeight: 38,
                      paddingHorizontal: 11,
                      borderRadius: 9,
                      justifyContent: "center",
                      backgroundColor: active ? theme.colors.accent : theme.colors.surface2,
                      borderWidth: 1,
                      borderColor: active ? theme.colors.accent : theme.colors.border,
                    }}
                  >
                    <Text
                      style={{
                        color: active ? "#FFFFFF" : theme.colors.foreground,
                        fontSize: 13,
                        fontWeight: "600",
                      }}
                    >
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Workspace row badges in Paseo sidebar */}
          <View style={{ gap: 8 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
              Workspace row badges
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 18 }}>
              Keep Paseo's workspace sidebar calm by showing only ready drafts and overdue alerts, or turn off completely.
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {workspaceBadgeModes.map((m) => {
                const active = values.workspaceBadgeMode === m.id;
                return (
                  <Pressable
                    key={m.id}
                    accessibilityRole="button"
                    onPress={() => void patch({ workspaceBadgeMode: m.id })}
                    style={{
                      minHeight: 40,
                      paddingHorizontal: 11,
                      borderRadius: 9,
                      justifyContent: "center",
                      backgroundColor: active ? theme.colors.accent : theme.colors.surface2,
                      borderWidth: 1,
                      borderColor: active ? theme.colors.accent : theme.colors.border,
                    }}
                  >
                    <Text
                      style={{
                        color: active ? "#FFFFFF" : theme.colors.foreground,
                        fontSize: 13,
                        fontWeight: "600",
                      }}
                    >
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* In-chat Decision Desk footer */}
          <View style={{ gap: 8 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
              In-chat Decision Desk banner
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 18 }}>
              Show the footer bar inside Paseo chats only when a draft or decision is ready (never while working).
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {chatFooterModes.map((m) => {
                const active = values.chatFooterMode === m.id;
                return (
                  <Pressable
                    key={m.id}
                    accessibilityRole="button"
                    onPress={() => void patch({ chatFooterMode: m.id })}
                    style={{
                      minHeight: 40,
                      paddingHorizontal: 11,
                      borderRadius: 9,
                      justifyContent: "center",
                      backgroundColor: active ? theme.colors.accent : theme.colors.surface2,
                      borderWidth: 1,
                      borderColor: active ? theme.colors.accent : theme.colors.border,
                    }}
                  >
                    <Text
                      style={{
                        color: active ? "#FFFFFF" : theme.colors.foreground,
                        fontSize: 13,
                        fontWeight: "600",
                      }}
                    >
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Default embedded chat state */}
          <View style={{ gap: 8 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
              Embedded thread conversation
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {chatModes.map((m) => {
                const active = values.defaultChatMode === m.id;
                return (
                  <Pressable
                    key={m.id}
                    accessibilityRole="button"
                    onPress={() => void patch({ defaultChatMode: m.id })}
                    style={{
                      minHeight: 38,
                      paddingHorizontal: 11,
                      borderRadius: 9,
                      justifyContent: "center",
                      backgroundColor: active ? theme.colors.accent : theme.colors.surface2,
                      borderWidth: 1,
                      borderColor: active ? theme.colors.accent : theme.colors.border,
                    }}
                  >
                    <Text
                      style={{
                        color: active ? "#FFFFFF" : theme.colors.foreground,
                        fontSize: 13,
                        fontWeight: "600",
                      }}
                    >
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Per-thread visibility toggles */}
          <View style={{ gap: 8 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
              What appears in each thread
            </Text>
            {toggles.map((t) => {
              const on = Boolean(values[t.key]);
              return (
                <Pressable
                  key={t.key}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: on }}
                  onPress={() => void patch({ [t.key]: !on })}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    minHeight: 52,
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    borderRadius: 11,
                    backgroundColor: theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                  }}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>
                      {t.label}
                    </Text>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 16 }}>
                      {t.hint}
                    </Text>
                  </View>
                  <View
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 999,
                      backgroundColor: on ? theme.colors.accent : theme.colors.surface2,
                    }}
                  >
                    <Text
                      style={{
                        color: on ? "#FFFFFF" : theme.colors.foregroundMuted,
                        fontSize: 12,
                        fontWeight: "600",
                      }}
                    >
                      {on ? "On" : "Off"}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}
