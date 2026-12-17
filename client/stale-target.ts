import { useToast } from "@getpaseo/plugin/client/ui";
import { useEffect } from "react";
import type { DeskItem } from "../shared/contracts";
import type { RelayTarget } from "./components";

/** A staged item's id carries its revision. If the open sheet's version is gone (changed or cleared), close it. */
export function useDropStaleStagedTarget(
  target: RelayTarget | null,
  setTarget: (t: RelayTarget | null) => void,
  items: readonly DeskItem[] | undefined,
  toast: ReturnType<typeof useToast>,
  sending: boolean,
) {
  useEffect(() => {
    // While our own approval is in flight the item disappears on purpose.
    if (sending || !target || !items || !target.itemId.startsWith("dec:stage:")) return;
    if (items.some((i) => i.id === target.itemId)) return;
    setTarget(null);
    toast.show("That item changed or was cleared. Look at the new version first.", { variant: "default" });
  }, [target, items, setTarget, toast, sending]);
}

/** Success toast after a relay, or the warning when it went out but the desk could not record it. */
export function relayDoneToast(
  toast: ReturnType<typeof useToast>,
  res: { orchestratorName: string | null; savedLocally?: boolean; error?: string },
  successText?: string,
) {
  if (res.error) {
    toast.error(res.error);
    return;
  }
  toast.show(res.savedLocally ? "Cleared here. No thread was told." : successText ?? `Relayed to ${res.orchestratorName ?? "orchestrator"}`, {
    variant: "success",
  });
}
