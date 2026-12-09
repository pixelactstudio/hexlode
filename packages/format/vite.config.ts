import { unitProject } from "@hexlode/vite-config/test-projects";
import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/index.ts"],
    format: ["esm"],
    platform: "neutral",
    dts: true,
    sourcemap: true,
    fixedExtension: true,
  },
  test: {
    passWithNoTests: true,
    projects: [unitProject()],
  },
});
