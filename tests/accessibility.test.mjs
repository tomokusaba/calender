import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const css = await readFile(new URL("../docs/styles.css", import.meta.url), "utf8");

function colorValue(name) {
  const match = css.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, "i"));
  assert.ok(match, `Missing CSS color token: ${name}`);
  return match[1];
}

function rgb(hex) {
  return hex.match(/[0-9a-f]{2}/gi).map((part) => Number.parseInt(part, 16));
}

function mix(foreground, background, alpha) {
  return `#${rgb(foreground)
    .map((channel, index) => Math.round(channel * alpha + rgb(background)[index] * (1 - alpha))
      .toString(16)
      .padStart(2, "0"))
    .join("")}`;
}

function luminance(hex) {
  const channels = rgb(hex).map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.04045
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function contrast(foreground, background) {
  const values = [luminance(foreground), luminance(background)];
  return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
}

function assertAa(foreground, background, label) {
  assert.ok(
    contrast(foreground, background) >= 4.5,
    `${label} contrast ${contrast(foreground, background).toFixed(2)}:1 is below 4.5:1`,
  );
}

test("WCAG 1.4.3 text palette meets AA contrast on each light surface", () => {
  const muted = colorValue("muted");
  assertAa(muted, colorValue("paper"), "body secondary text");
  assertAa(muted, colorValue("surface"), "surface secondary text and placeholders");
  assertAa(muted, colorValue("forest-light"), "deduplicated event metadata");
  assertAa(colorValue("ink"), colorValue("paper"), "body text");
});

test("WCAG 1.4.3 calendar accent and outside-month text meet their required ratios", () => {
  const forest = colorValue("forest");
  assertAa("#ffffff", forest, "dark-surface text");
  assertAa(colorValue("lime"), forest, "dark-surface accent text");
  assert.ok(
    contrast("#59635c", "#f6f3eb") >= 4.5,
    "outside-month dates must meet 4.5:1",
  );
});

test("WCAG 1.4.3 translucent next-event text remains legible", () => {
  const forest = colorValue("forest");
  assertAa(mix("#ffffff", forest, 0.75), forest, "next-event metadata");
  assertAa(mix("#ffffff", forest, 0.65), forest, "loading copy");
});
