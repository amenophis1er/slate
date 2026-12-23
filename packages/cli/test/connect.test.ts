import { describe, expect, it } from "vitest";
import { connectCommand, connectLines, mcpUrl } from "../src/local.js";

describe("connect command", () => {
  it("omits --port on the default port", () => {
    expect(connectCommand(4848)).toBe("slate connect");
    expect(mcpUrl(4848)).toBe("http://127.0.0.1:4848/mcp");
  });

  it("passes --port for any other port", () => {
    expect(connectCommand(4870)).toBe("slate connect --port 4870");
  });

  it("prints mcp and connect rows aligned like status", () => {
    expect(connectLines(4848)).toEqual(["  mcp      http://127.0.0.1:4848/mcp", "  connect  slate connect"]);
    expect(connectLines(5000)).toEqual([
      "  mcp      http://127.0.0.1:5000/mcp",
      "  connect  slate connect --port 5000",
    ]);
  });
});
