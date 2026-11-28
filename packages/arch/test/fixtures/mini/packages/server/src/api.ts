import {
  open,
} from "@mini/core";
import "./style.css";

const api = {
  get: (_path: string, _h: () => unknown) => undefined,
  post: (_path: string, _h: () => unknown) => undefined,
};

api.get("/things", () => open(":memory:"));
api.post("/things/:id", () => null);
api.get("*", () => null);
