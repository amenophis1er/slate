import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { conditions: ["@slate/source"] },
  ssr: { resolve: { conditions: ["@slate/source"] } },
  test: {
    // Never the user's own slate; and no browser unless a test asks for one, so results are the same on every machine.
    env: { SLATE_HOME: path.join(tmpdir(), "slate-test-home"), SLATE_BROWSER: path.join(tmpdir(), "no-such-browser"), SLATE_NO_UPDATE_CHECK: "1" },
    include: ["test/**/*.test.ts"],
  },
});
