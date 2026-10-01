import { describe, expect, it } from "vitest";
import { connectCommand, mcpHttpUrl, mcpServersJson, portOf, serverPort } from "../src/connect";

const at = (port: string) => ({ protocol: "http:", hostname: "127.0.0.1", port });

describe("connect command", () => {
  it("is the bare command on the default port", () => {
    expect(connectCommand()).toBe("claude mcp add --scope user roadboard -- roadboard mcp");
    expect(connectCommand(4848)).toBe("claude mcp add --scope user roadboard -- roadboard mcp");
    expect(mcpServersJson(4848)).toBe('{"mcpServers":{"roadboard":{"command":"roadboard","args":["mcp"]}}}');
  });

  it("passes --port on any other port", () => {
    expect(connectCommand(4870)).toBe("claude mcp add --scope user roadboard -- roadboard mcp --port 4870");
    expect(mcpServersJson(4870)).toBe('{"mcpServers":{"roadboard":{"command":"roadboard","args":["mcp","--port","4870"]}}}');
  });

  it("derives the HTTP endpoint and port from the page location", () => {
    expect(mcpHttpUrl(at("4848"))).toBe("http://127.0.0.1:4848/mcp");
    expect(portOf(at("4870"))).toBe(4870);
    expect(portOf(at(""))).toBe(80);
  });

  it("prefers the server's own port over the page's, as behind the Vite dev proxy", () => {
    expect(serverPort(at("5173"), { port: 4848 })).toBe(4848);
    expect(serverPort(at("5173"), {})).toBe(5173);
    expect(serverPort(at("5173"), undefined)).toBe(5173);
    expect(mcpHttpUrl(at("5173"), 4848)).toBe("http://127.0.0.1:4848/mcp");
  });
});
