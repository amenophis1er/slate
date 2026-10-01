import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { conditions: ["@roadboard/source"] },
  ssr: { resolve: { conditions: ["@roadboard/source"] } },
  test: { include: ["test/**/*.test.ts"], env: { ROADBOARD_NO_UPDATE_CHECK: "1" } },
});
