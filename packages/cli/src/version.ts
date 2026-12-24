import { readFileSync } from "node:fs";

/** The version on disk now: another than VERSION once the package was replaced under a program that still runs. */
export const installedVersion = (): string => (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;

export const VERSION: string = installedVersion();
