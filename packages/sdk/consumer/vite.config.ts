import { hexlode } from "@hexlode/sdk/vite";
// oxlint-disable-next-line no-restricted-imports -- Sites that use the SDK have Vite itself.
import { defineConfig } from "vite";

export default defineConfig({ plugins: [hexlode()] });
