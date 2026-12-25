import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    // Convex functions run in a V8 isolate, not in Node.
    environment: "edge-runtime",
    include: ["tests/**/*.test.{ts,tsx}"],
    server: { deps: { inline: ["convex-test"] } },
  },
});
