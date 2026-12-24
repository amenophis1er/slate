import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** The version of the package that `bin` (its dist/bin.js) belongs to, as it is on disk now. */
export const versionOf = (bin: string | URL): string => (JSON.parse(readFileSync(new URL("../package.json", bin instanceof URL ? bin : pathToFileURL(bin)), "utf8")) as { version: string }).version;

export const VERSION: string = versionOf(new URL(import.meta.url));
