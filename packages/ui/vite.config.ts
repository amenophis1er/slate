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

export default defineConfig({
  // The server serves the UI at its root, and pages have paths (/SLT/board): assets are asked for from the root.
  base: "/",
  // print.html is an artifact laid out for paper: slate makes its PDFs from it, and a browser can print it.
  build: { outDir: "dist", emptyOutDir: true, rollupOptions: { input: ["index.html", "print.html"] } },
  plugins: [react()],
  server: { host: "127.0.0.1", port: 5173, proxy: { "/api": proxy, "/events": proxy, "/mcp": proxy, "/pages": proxy } },
});
