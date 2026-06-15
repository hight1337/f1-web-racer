import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // all logic under test is pure TS (no DOM/WebGL), so plain node is enough
    environment: "node",
    include: [
      "client/src/**/*.test.ts",
      "server/src/**/*.test.ts",
      "shared/src/**/*.test.ts",
    ],
  },
  resolve: {
    // the workspace package, resolved straight to its TS source for tests
    alias: {
      "@f1web/shared": fileURLToPath(
        new URL("./shared/src/index.ts", import.meta.url),
      ),
    },
  },
});
