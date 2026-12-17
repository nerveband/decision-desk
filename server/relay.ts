import type { RpcInput } from "@getpaseo/plugin";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { deskRelayDecisionRpc } from "../shared/contracts";
import type { DeskRuntimeConfig } from "./config";
import type { RawPaseoAgent } from "./aggregator";
import type { StagedDecision } from "./staged-store";

/** Pull a leading "Subject: ..." line (the desk shows it above the body) out of edited text. */
function splitSubject(text: string, fallback: string | null): { subject: string | null; body: string } {
  const m = /^Subject:[ \t]*([^\n]*)\n+/i.exec(text);
  return m ? { subject: m[1].trim() || fallback, body: text.slice(m[0].length).trim() } : { subject: fallback, body: text.trim() };
}

/**
 * A staged item has no mailbox draft id, so the server writes the whole relay from the stored record:
 * the exact text, where it goes, and which thread staged it. Client-written messages are never used here.
 */
export function formatStagedRelayMessage(
  input: RpcInput<typeof deskRelayDecisionRpc>,
  rec: StagedDecision,
  superseded: readonly StagedDecision[] = [],
): string {
  const thread = `${rec.agentTitle ? `"${rec.agentTitle}" ` : ""}(${rec.agentId ?? "no thread"})`;
  const header = [
    `[Decision Desk] ${input.action.toUpperCase()}`,
    `Client: ${input.clientName}`,
    `Ref: ${input.itemId}`,
    ...(rec.agentId ? [`Agent: ${rec.agentId}`] : []),
  ].join(" | ");
  const lines = [header, `Item: ${rec.title}`];
  const note = (input.note ?? "").trim();
  const isGmailThread = (rec.channel ?? "") === "gmail" && Boolean(rec.threadId);

  if (input.action === "edit") {
    // Edit never sends. The staging thread revises and re-stages; the user approves the new version.
    const edited = (input.editedDraft ?? "").trim();
    lines.push(
      `Revision requested. Do NOT send anything. Ask thread ${thread} (paseo send) to revise and re-stage it for a fresh approval.`,
    );
    if (edited && rec.draft && edited !== rec.draft.trim()) lines.push(`Ashraf's edited version:\n${edited}`);
    if (note) lines.push(`What to change: ${note}`);
    if (!edited && !note) lines.push("No specific change given: ask the thread what it would change.");
    return lines.join("\n");
  }

  if (input.action === "dismiss" || input.action === "archive_email") {
    lines.push(`Cleared in Decision Desk: do not send. Tell thread ${thread} it is not needed.${note ? ` Note: ${note}` : ""}`);
    return lines.join("\n");
  }

  if (input.action === "draft_reply" || input.action === "start_task") {
    lines.push(note || "Follow up on this staged item.");
    return lines.join("\n");
  }

  if (!rec.draft) {
    lines.push(
      `Staged decision from thread ${thread}: ${rec.question}`,
      `Answer: approved.${note ? ` Note: ${note}` : ""} Pass this to that thread with paseo send so it continues. Nothing else to send.`,
    );
    return lines.join("\n");
  }

  const { subject, body } = splitSubject(rec.draft, rec.subject);
  const where = [
    rec.channel ? `Channel: ${rec.channel}` : null,
    rec.account ? `From: ${rec.account}` : null,
    rec.recipient ? `To: ${rec.recipient}` : null,
    subject ? `Subject: ${subject}` : null,
    rec.threadId ? `Reply in thread: ${rec.threadId}` : null,
  ].filter(Boolean);
  const after = [
    input.action === "approve_wait" ? "mark it waiting on reply" : null,
    (input.action === "approve_wait" || input.action === "approve_close") && isGmailThread ? "archive that Gmail thread" : null,
  ].filter(Boolean);
  lines.push(
    `Approved: staged draft from thread ${thread}. No mailbox draft exists, so send this exact text through the normal approval flow for its channel (or hand it back to that thread to send).${after.length ? ` After sending, ${after.join(" and ")}.` : ""} Do not archive the staging thread; it may have other open items.`,
    ...(where.length ? [where.join(" | ")] : []),
    ...(note ? [`Note from Ashraf (not part of the message): ${note}`] : []),
    ...(superseded.length
      ? [
          `Retired as duplicates of this reply (do NOT send them): ${superseded
            .map((o) => `${o.id} from thread ${o.agentTitle ? `"${o.agentTitle}" ` : ""}(${o.agentId ?? "no thread"})`)
            .join("; ")}. Tell those threads with paseo send that this version went out instead.`,
        ]
      : []),
    `Exact text to send:\n${body}`,
  );
  return lines.join("\n");
}

export function formatRelayMessage(
  input: RpcInput<typeof deskRelayDecisionRpc>,
  staged: StagedDecision | null = null,
  superseded: readonly StagedDecision[] = [],
): string {
  if (staged) return formatStagedRelayMessage(input, staged, superseded);
  if (input.customMessage && input.customMessage.trim()) {
    return input.customMessage.trim();
  }
  const verb = input.action.toUpperCase();
  const headerParts = [
    `[Decision Desk] ${verb}`,
    `Client: ${input.clientName}`,
    `Ref: ${input.itemId}`,
  ];
  if (input.channel) headerParts.push(`Channel: ${input.channel}`);
  if (input.account) headerParts.push(`Account: ${input.account}`);
  if (input.threadId) headerParts.push(`Thread: ${input.threadId}`);
  if (input.draftId) headerParts.push(`Draft: ${input.draftId}`);
  if (input.agentId) headerParts.push(`Agent: ${input.agentId}`);
  if (input.loopId && !input.itemId.includes(input.loopId)) headerParts.push(`Loop: ${input.loopId}`);
  if (input.trackedKey && !input.itemId.includes(input.trackedKey)) {
    headerParts.push(`Tracked: ${input.trackedKey}`);
  }
  if (input.disposition) headerParts.push(`Disposition: ${input.disposition}`);

  const lines = [headerParts.join(" | "), `Item: ${input.title}`];
  const extraRefs = (input.relatedIds ?? []).filter(
    (id) => id && id !== input.itemId && id !== input.threadId && id !== input.draftId,
  );
  if (extraRefs.length > 0) {
    lines.push(`Also close: ${extraRefs.join(", ")}`);
  }

  if (input.action === "approve_close") {
    lines.push(
      input.note?.trim()
        ? `Instruction: Approve, send draft, close thread, and archive worker. Note: ${input.note.trim()}`
        : "Instruction: Approved via Decision Desk. Send draft through the standard approval flow, close thread, and archive worker.",
    );
  } else if (input.action === "approve_wait") {
    lines.push(
      input.note?.trim()
        ? `Instruction: Approve, send draft, and mark waiting on reply. Note: ${input.note.trim()}`
        : "Instruction: Approved via Decision Desk. Send draft through the standard approval flow and mark waiting on reply.",
    );
  } else if (input.action === "approve") {
    lines.push(
      input.note?.trim()
        ? `Instruction: ${input.note.trim()}`
        : "Instruction: Approved via Decision Desk. Proceed through the standard approval flow.",
    );
  } else if (input.action === "edit") {
    lines.push(`Requested edit:\n${(input.editedDraft ?? input.note ?? "").trim()}`);
  } else if (input.action === "start_task") {
    if (input.modelHint?.trim()) {
      lines.push(`Routing hint: ${input.modelHint.trim()}`);
    }
    lines.push(
      `Task kickoff:\n${(input.note ?? input.editedDraft ?? `Start a top-level work thread for: ${input.title}`).trim()}`,
    );
  } else if (input.action === "draft_reply") {
    lines.push(
      `Draft reply request:\n${(input.note ?? input.editedDraft ?? "Complete doable reversible prep first and stage a word-for-word outgoing draft for approval.").trim()}`,
    );
  } else if (input.action === "archive_email") {
    const disp = input.disposition ?? "done";
    if (disp === "waiting") {
      lines.push(
        `Instruction: Archive associated Gmail thread out of inbox and mark waiting on reply (client state).${input.note?.trim() ? ` Note: ${input.note.trim()}` : ""}`,
      );
    } else if (disp === "dismiss") {
      lines.push(
        `Instruction: Archive associated Gmail thread, close without action, and record as not needed.${input.note?.trim() ? ` Note: ${input.note.trim()}` : ""}`,
      );
    } else {
      lines.push(
        `Instruction: Archive associated Gmail thread (unstar, remove INBOX and agent labels), mark done, and archive linked worker if present.${input.note?.trim() ? ` Note: ${input.note.trim()}` : ""}`,
      );
    }
  } else {
    lines.push(`Dismiss reason: ${(input.reason ?? input.note ?? "Dismissed").trim()}`);
  }
  return lines.join("\n");
}

export function findOrchestratorAgent(
  agents: readonly RawPaseoAgent[],
  config: Pick<DeskRuntimeConfig, "orchestratorLabelKey" | "orchestratorLabelValue">,
): RawPaseoAgent | null {
  const matches = agents.filter(
    (a) =>
      !a.archivedAt &&
      a.labels[config.orchestratorLabelKey]?.toLowerCase() ===
        config.orchestratorLabelValue.toLowerCase(),
  );
  if (matches.length === 0) return null;
  return (
    matches.find((a) => a.status === "idle" || a.status === "running" || a.status === "initializing") ??
    matches.find((a) => a.status !== "closed") ??
    matches[0]
  );
}

/**
 * Relays all actions strictly to the configured orchestrator agent via Paseo SDK.
 * Never sends external email, WhatsApp, or calendar writes directly.
 */
export async function relayDecisionToOrchestrator(
  input: RpcInput<typeof deskRelayDecisionRpc>,
  agents: readonly RawPaseoAgent[],
  config: DeskRuntimeConfig,
  paseo: PluginHandlerContext["paseo"],
  staged: StagedDecision | null = null,
  superseded: readonly StagedDecision[] = [],
) {
  const orchestrator = findOrchestratorAgent(agents, config);
  // Fresh installs often have no orchestrator: a staged item then goes straight back to the thread that staged it.
  const stagingThread =
    !orchestrator && staged?.agentId ? agents.find((a) => a.id === staged.agentId && !a.archivedAt) ?? null : null;
  const target = orchestrator ?? stagingThread;
  const base = formatRelayMessage(input, staged, superseded);
  const messageSent = stagingThread
    ? `${base}\n(No orchestrator thread is set up, so this came straight to you, the thread that staged it. Act on it yourself.)`
    : base;
  const relayedAt = new Date().toISOString();

  if (!target) {
    return {
      ok: false,
      orchestratorId: null,
      orchestratorName: null,
      relayedAt,
      messageSent,
      error: `No orchestrator thread found (label ${config.orchestratorLabelKey}=${config.orchestratorLabelValue}). Set one up in Decision Desk settings, or tell the thread directly.`,
    };
  }

  const handle = paseo.agents.ref(target.id);
  try {
    await handle.send(messageSent, {
      activeTurnBehavior: "queue",
    } as Parameters<typeof handle.send>[1]);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/queue|activeTurnBehavior|unsupported/i.test(msg)) {
      await handle.send(messageSent);
    } else {
      return {
        ok: false,
        orchestratorId: target.id,
        orchestratorName: target.title,
        relayedAt,
        messageSent,
        error: msg,
      };
    }
  }

  return {
    ok: true,
    orchestratorId: target.id,
    orchestratorName: target.title,
    relayedAt,
    messageSent,
  };
}
