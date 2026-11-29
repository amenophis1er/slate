/** What the slate CLI uses: `slate arch` runs these commands with the config loaded from the repository. */
export { type Output, USAGE, run } from "./cli.js";
export { CONFIG_FILE, type ArchConfig } from "./config.js";
export { deriveConfig, loadConfig } from "./load.js";
