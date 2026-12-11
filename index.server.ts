import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createDeskHandlers } from "./server/snapshot";
import {
  deskHostSettings,
  deskPwaStatusRpc,
  deskRelayDecisionRpc,
  deskRetagRpc,
  deskSaveCanvasRpc,
  deskSearchRpc,
  deskSnapshotRpc,
  deskSyncRpc,
  deskWatchSub,
} from "./shared/contracts";

export default function contribute(server: PluginServerContext) {
  const hostSettings = server.registerSettings(deskHostSettings);
  const handlers = createDeskHandlers(hostSettings);

  server.handle(deskSnapshotRpc, handlers.getSnapshot);
  server.handle(deskRelayDecisionRpc, handlers.relayDecision);
  server.handle(deskRetagRpc, handlers.retagClient);
  server.handle(deskSaveCanvasRpc, handlers.saveCanvas);
  server.handle(deskSyncRpc, handlers.syncNow);
  server.handle(deskSearchRpc, handlers.searchItems);
  server.handle(deskWatchSub, handlers.watchChanges);
  server.handle(deskPwaStatusRpc, handlers.getPwaStatus);

  return () => {
    handlers.dispose();
  };
}
