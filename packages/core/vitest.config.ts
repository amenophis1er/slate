import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { conditions: ["@slate/source"] },
  ssr: { resolve: { conditions: ["@slate/source"] } },
  // Some make hundreds of writes; a busy machine is no failure.
  test: { include: ["test/**/*.test.ts"], testTimeout: 20_000 },
});
