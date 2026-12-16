import { loadAgentConfig } from "./config.js";
import { PermissionManager } from "./permission/permissionManager.js";
import { McpHub } from "./mcp/mcpHub.js";
import { createBridgeServer } from "./server/bridgeServer.js";

async function main(): Promise<void> {
  const config = loadAgentConfig();
  const permissions = new PermissionManager(
    config.permissions,
    120_000,
    config.autoApproveAll
  );
  const hub = new McpHub(config, permissions);

  permissions.on("approval_requested", (record) => {
    console.log(
      `\n[APPROVAL REQUIRED] Tool="${record.tool}" Source="${record.source}" ID=${record.id}`
    );
    console.log(
      `  Buka http://${config.host}:${config.port}/ untuk Approve/Deny.`
    );
  });

  await hub.start();

  const server = createBridgeServer(config, hub);
  server.listen(config.port, config.host, () => {
    console.log("====================================================");
    console.log(" Universal Local AI Agent — Running (Localhost Only)");
    console.log(` Dashboard : http://${config.host}:${config.port}/`);
    console.log(` Auth Token: ${config.authToken}`);
    console.log(` Sandbox   : ${config.allowedRoots.join(", ")}`);
    console.log(` Tools     : ${hub.listTools().length} registered via MCP`);
    console.log("====================================================");
  });

  const shutdown = async () => {
    console.log("\nShutting down Local AI Agent...");
    server.close();
    await hub.stop();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("Fatal error starting Local AI Agent:", err);
  process.exit(1);
});
