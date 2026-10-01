import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { conditions: ["@slate/source"] },
  ssr: { resolve: { conditions: ["@slate/source"] } },
  test: { include: ["test/**/*.test.ts"], env: { SLATE_NO_UPDATE_CHECK: "1" } },
});
