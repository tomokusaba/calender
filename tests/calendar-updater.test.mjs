import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
  buildPublicDataset,
  classifyEvent,
  parseFeedDescriptors,
  parseIcalendar,
} from "../scripts/calendar-updater.mjs";

const anchor = new Date("2026-12-05T00:00:00+09:00");
const windowEnd = new Date("2027-03-05T00:00:00+09:00");
const privacyConfig = JSON.parse(await readFile(new URL("../config/privacy.json", import.meta.url), "utf8"));

test("folded iCalendar text, TZID, and escaped title are parsed", () => {
  const source = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "UID:folded",
    "DTSTART;TZID=Asia/Tokyo:20270110T190000",
    "DTEND;TZID=Asia/Tokyo:20270110T210000",
    "SUMMARY:Frontend Conference\\, Tokyo - ",
    " Tokyo",
    "LOCATION:Shibuya\\, Tokyo",
    "URL:https://example.com/event",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const [event] = parseIcalendar(source, "公開コミュニティ", anchor, windowEnd);
  assert.equal(event.title, "Frontend Conference, Tokyo - Tokyo");
  assert.equal(event.location, "Shibuya, Tokyo");
  assert.equal(event.rawStart.toISOString(), "2027-01-10T10:00:00.000Z");
});

test("daily recurrence expands only into the future window and honors EXDATE", () => {
  const source = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "UID:daily",
    "DTSTART:20261201T090000Z",
    "DTEND:20261201T100000Z",
    "RRULE:FREQ=DAILY;COUNT=10",
    "EXDATE:20261206T090000Z",
    "SUMMARY:Open Source Conference",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const events = parseIcalendar(source, "community", anchor, new Date("2026-12-10T00:00:00Z"));
  assert.deepEqual(
    events.map((event) => event.rawStart.toISOString()),
    [
      "2026-12-05T09:00:00.000Z",
      "2026-12-07T09:00:00.000Z",
      "2026-12-08T09:00:00.000Z",
      "2026-12-09T09:00:00.000Z",
    ],
  );
});

test("owner-confirmed public feed policy includes all registered calendar events", () => {
  assert.equal(classifyEvent({ title: "自宅へ移動", calendarName: "公開コミュニティ", location: "" }, privacyConfig), true);
  assert.equal(classifyEvent({ title: "歯科検診", calendarName: "医療", location: "クリニック" }, privacyConfig), true);
  assert.equal(classifyEvent({ title: "BuriKaigi 2027", calendarName: "個人予定", location: "富山国際会議場" }, privacyConfig), true);
  assert.equal(classifyEvent({ title: "PyCon mini Tokyo打ち合わせ", calendarName: "個人予定", location: "" }, privacyConfig), true);
  assert.equal(classifyEvent({ title: "BuriKaigi？？", calendarName: "公開コミュニティ", location: "" }, privacyConfig), true);
  assert.equal(classifyEvent({ title: "PyCon mini Tokyo VIPパーティー", calendarName: "公開コミュニティ", location: "" }, privacyConfig), true);
  assert.equal(classifyEvent({ title: "Lunch", calendarName: "Work", location: "会社" }, privacyConfig), true);
  assert.equal(classifyEvent({ title: "feedless", calendarName: "", location: "" }, privacyConfig), false);
});

test("feed descriptors fail closed and never expose a URL in error text", () => {
  assert.throws(() => parseFeedDescriptors(""), /未設定/);
  assert.throws(() => parseFeedDescriptors("{broken"), /JSON 配列/);
  const secretUrl = "https://secret.example.test/private-calendar.ics?token=do-not-print";
  assert.throws(
    () => parseFeedDescriptors(JSON.stringify([{ name: "broken", url: secretUrl.replace("https", "http") }])),
    (error) => {
      assert.doesNotMatch(error.message, /token=|secret\.example/);
      assert.match(error.message, /broken/);
      return true;
    },
  );
});

test("sync keeps archives, strips unapproved fields, and exposes only allowed event fields", async () => {
  const existing = {
    generatedAt: "2026-01-01T00:00:00.000Z",
    window: { start: "2026-01-01", end: "2026-04-01" },
    events: [{
      title: "旧公開イベント",
      start: "2026-10-10T10:00:00.000+09:00",
      end: "2026-10-10T11:00:00.000+09:00",
      allDay: false,
      location: "",
      calendarName: "公開コミュニティ",
      eventUrl: "https://example.com/archive",
    }],
  };
  const source = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "UID:public",
    "DTSTART;TZID=Asia/Tokyo:20261220T100000",
    "DTEND;TZID=Asia/Tokyo:20261220T110000",
    "SUMMARY:.NETラボ公開勉強会",
    "LOCATION:https://meet.google.test/private",
    "DESCRIPTION:must never be copied",
    "ATTENDEE:mailto:person@example.com",
    "URL:https://example.com/public",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const dataset = await buildPublicDataset({
    anchor,
    descriptors: [{ name: "engineering community", url: "https://feed.example.test/calendar" }],
    existingDataset: existing,
    fetchImpl: async () => ({ ok: true, text: async () => source }),
    privacyConfig,
  });
  const publicEvent = dataset.events.find((event) => event.title.startsWith(".NETラボ"));
  assert.equal(dataset.events[0].title, "旧公開イベント");
  assert.equal(publicEvent.location, "");
  assert.deepEqual(Object.keys(publicEvent), [
    "title",
    "start",
    "end",
    "allDay",
    "location",
    "calendarName",
    "eventUrl",
  ]);
  assert.doesNotMatch(JSON.stringify(dataset), /DESCRIPTION|ATTENDEE|meet\.google/);
});

test("events from October onward are backfilled while the public future window stays three months", async () => {
  const source = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "UID:past",
    "DTSTART;TZID=Asia/Tokyo:20261018T130000",
    "DTEND;TZID=Asia/Tokyo:20261018T180000",
    "SUMMARY:BuriKaigi preparation open event",
    "URL:https://example.com/past-event",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const dataset = await buildPublicDataset({
    anchor,
    descriptors: [{ name: "公開コミュニティ", url: "https://feed.example.test/calendar" }],
    existingDataset: { events: [], generatedAt: anchor.toISOString(), window: {} },
    fetchImpl: async () => ({ ok: true, text: async () => source }),
    privacyConfig,
  });
  assert.equal(dataset.events[0].title, "BuriKaigi preparation open event");
  assert.equal(dataset.window.start, "2026-12-05");
  assert.equal(dataset.window.end, "2027-03-05");
});

test("meeting and raw feed URLs are never promoted to public event links", async () => {
  const source = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "UID:meeting",
    "DTSTART:20270110T090000Z",
    "DTEND:20270110T100000Z",
    "SUMMARY:BuriKaigi preparation",
    "LOCATION:https://zoom.us/j/private",
    "URL:https://calendar.google.com/calendar/ical/private/basic.ics",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const dataset = await buildPublicDataset({
    anchor,
    descriptors: [{ name: "public events", url: "https://feed.example.test/calendar" }],
    existingDataset: { events: [], generatedAt: anchor.toISOString(), window: {} },
    fetchImpl: async () => ({ ok: true, text: async () => source }),
    privacyConfig,
  });
  assert.equal(dataset.events[0].location, "");
  assert.equal(dataset.events[0].eventUrl, "");
});

test("HTML calendar pages are rejected with actionable iCalendar guidance", async () => {
  await assert.rejects(
    buildPublicDataset({
      anchor,
      descriptors: [{ name: "くさば", url: "https://feed.example.test/calendar" }],
      existingDataset: { events: [], generatedAt: anchor.toISOString(), window: {} },
      fetchImpl: async () => ({ ok: true, text: async () => "<!doctype html><html>calendar</html>" }),
      privacyConfig,
    }),
    /iCal形式の非公開URL.*\.ics/,
  );
});
