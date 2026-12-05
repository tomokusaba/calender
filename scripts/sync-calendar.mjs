import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runSync } from "./calendar-updater.mjs";

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

await runSync({
    dataPath: resolve(repositoryRoot, "docs", "data", "events.json"),
    privacyPath: resolve(repositoryRoot, "config", "privacy.json"),
});
