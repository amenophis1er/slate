import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { type ProxyOptions, defineConfig } from "vite";

const SERVER = `http://127.0.0.1:${process.env.SLATE_PORT ?? 4848}`;

// The server only accepts its own Host and Origin, so the dev proxy presents itself as the server.
const proxy: ProxyOptions = {
  target: SERVER,
  changeOrigin: true,
  configure: (p) => {
    p.on("proxyReq", (req) => {
      if (req.getHeader("origin")) req.setHeader("origin", SERVER);
    });
  },
};

// A page knows the version it came with, so that a tab left open over an update can say so.
const { version } = JSON.parse(readFileSync(new URL("../cli/package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  define: { __SLATE_VERSION__: JSON.stringify(version) },
  // The server serves the UI at its root, and pages have paths (/SLT/board): assets are asked for from the root.
  base: "/",
  // print.html is an artifact laid out for paper: slate makes its PDFs from it, and a browser can print it.
  build: { outDir: "dist", emptyOutDir: true, rollupOptions: { input: ["index.html", "print.html"] } },
  plugins: [react()],
  server: { host: "127.0.0.1", port: 5173, proxy: { "/api": proxy, "/events": proxy, "/mcp": proxy, "/pages": proxy } },
});
