import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  deskHostSettings,
  deskRelayDecisionRpc,
  deskSnapshotRpc,
  deskWatchSub,
} from "./shared/contracts";
import { createDeskHandlers } from "./server/snapshot";

export default function contribute(server: PluginServerContext) {
  const hostSettings = server.registerSettings(deskHostSettings);
  const handlers = createDeskHandlers(hostSettings);

  server.handle(deskSnapshotRpc, handlers.getSnapshot);
  server.handle(deskRelayDecisionRpc, handlers.relayDecision);
  server.handle(deskWatchSub, handlers.watchChanges);

  return () => {};
}
