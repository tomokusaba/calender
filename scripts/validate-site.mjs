import { access, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validatePublicDataset } from "./calendar-updater.mjs";

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const docsRoot = resolve(repositoryRoot, "docs");
const requiredFiles = ["index.html", "styles.css", "app.js", "data/events.json"];

for (const path of requiredFiles) {
    await access(resolve(docsRoot, path));
}

const html = await readFile(resolve(docsRoot, "index.html"), "utf8");
if (!html.includes('href="styles.css"') || !html.includes('src="app.js"')) {
    throw new Error("index.html から静的アセットが参照されていません。");
}

const dataset = JSON.parse(await readFile(resolve(docsRoot, "data", "events.json"), "utf8"));
validatePublicDataset(dataset);
process.stdout.write(`静的サイトを検証しました。events=${dataset.events.length}\n`);
