import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const workflow = await readFile(
  new URL("../.github/workflows/pages.yml", import.meta.url),
  "utf8",
);
const syncWorkflow = await readFile(
  new URL("../.github/workflows/sync-calendar.yml", import.meta.url),
  "utf8",
);

test("Pages deploy checks out the branch after calendar sync completes", () => {
  assert.doesNotMatch(
    workflow,
    /github\.event\.workflow_run\.head_sha/,
    "The sync workflow head SHA predates the calendar data commit",
  );
});

test("GitHub Actions use Node.js 24-compatible action releases", () => {
  for (const [name, source] of [["Pages", workflow], ["Sync", syncWorkflow]]) {
    assert.match(source, /actions\/checkout@v7/, `${name} checkout action`);
    assert.match(source, /actions\/setup-node@v7/, `${name} setup-node action`);
    assert.match(source, /node-version:\s*24/, `${name} Node.js version`);
  }

  assert.match(workflow, /actions\/upload-pages-artifact@v5/);
  assert.match(workflow, /actions\/deploy-pages@v5/);
});
