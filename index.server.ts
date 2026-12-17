import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createDeskHandlers } from "./server/snapshot";
import { registerStagingHook } from "./server/agent-tools";
import { loadRuntimeConfig } from "./server/config";
import { stagedDecisionsPath } from "./server/staged-store";
import {
  deskHostSettings,
  deskParkIdeaRpc,
  deskPwaStatusRpc,
  deskRelayDecisionRpc,
  deskRetagRpc,
  deskSaveCanvasRpc,
  deskSearchRpc,
  deskSnapshotRpc,
  deskSnoozeRpc,
  deskSyncRpc,
  deskUndismissRpc,
  deskWatchSub,
} from "./shared/contracts";

export default function contribute(server: PluginServerContext) {
  const hostSettings = server.registerSettings(deskHostSettings);
  const handlers = createDeskHandlers(hostSettings);

  server.handle(deskSnapshotRpc, handlers.getSnapshot);
  server.handle(deskRelayDecisionRpc, handlers.relayDecision);
  server.handle(deskUndismissRpc, handlers.undismissItems);
  server.handle(deskSnoozeRpc, handlers.snoozeItems);
  server.handle(deskParkIdeaRpc, handlers.parkIdea);
  server.handle(deskRetagRpc, handlers.retagClient);
  server.handle(deskSaveCanvasRpc, handlers.saveCanvas);
  server.handle(deskSyncRpc, handlers.syncNow);
  server.handle(deskSearchRpc, handlers.searchItems);
  server.handle(deskWatchSub, handlers.watchChanges);
  server.handle(deskPwaStatusRpc, handlers.getPwaStatus);

  registerStagingHook(server, async () => {
    const state = await hostSettings.read().catch(() => null);
    const config = await loadRuntimeConfig(state?.status === "ready" ? state.values : null);
    return stagedDecisionsPath(config.decisionsJsonPath);
  });

  return () => {
    handlers.dispose();
  };
}
