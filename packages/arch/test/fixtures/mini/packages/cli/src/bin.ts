import { parse } from "./args.js";
import type { open } from "@mini/core";

type Opener = typeof open;
export const opener: Opener | undefined = undefined;

const base = "http://127.0.0.1:1";
const command = parse(process.argv.slice(2));
switch (command.name) {
  case "start":
    await fetch(`${base}/api/things`);
    break;
  case "stop":
    await import("./tools.js");
    break;
}
