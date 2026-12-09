import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const app = await readFile(new URL("../docs/app.js", import.meta.url), "utf8");
const styles = await readFile(new URL("../docs/styles.css", import.meta.url), "utf8");

test("mobile month view renders the selected month's event details", () => {
  assert.match(app, /class="mobile-month-agenda"[\s\S]*renderList\(monthEvents\)/);
  assert.match(styles, /@media \(max-width: 560px\)[\s\S]*\.month-grid \{ display: none; \}[\s\S]*\.mobile-month-agenda \{ display: block; \}/);
});

test("archive view starts at the most recent available month", () => {
  assert.match(
    app,
    /state\.view === "archive"\s*\?\s*availableMonths\(filteredEvents\(\)\)\.length - 1\s*:\s*0/,
  );
});
