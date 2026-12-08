import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const workflow = await readFile(
  new URL("../.github/workflows/pages.yml", import.meta.url),
  "utf8",
);

test("Pages deploy checks out the branch after calendar sync completes", () => {
  assert.doesNotMatch(
    workflow,
    /github\.event\.workflow_run\.head_sha/,
    "The sync workflow head SHA predates the calendar data commit",
  );
});
