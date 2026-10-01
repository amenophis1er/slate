import react from "@vitejs/plugin-react";
import { type ProxyOptions, defineConfig } from "vite";

const SERVER = `http://127.0.0.1:${process.env.ROADBOARD_PORT ?? 4848}`;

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
  plugins: [react()],
  server: { host: "127.0.0.1", port: 5173, proxy: { "/api": proxy, "/events": proxy, "/mcp": proxy } },
});
