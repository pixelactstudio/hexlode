import { nodeTestConfig } from "@hexlode/vite-config/test-node";

export default nodeTestConfig({
  integration: {
    globalSetup: ["@hexlode/testing/global-setup"],
    setupFiles: ["@hexlode/testing/worker-database-setup"],
  },
});
