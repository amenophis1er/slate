import "./api.js";

const app = { get: (_path: string, _h: () => unknown) => undefined };
app.get("/health", () => "ok");
