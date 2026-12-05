import { readFile, writeFile } from "node:fs/promises";

const ALLOWED_EVENT_KEYS = [
    "title",
    "start",
    "end",
    "allDay",
    "location",
    "calendarName",
    "eventUrl",
];
const DEFAULT_ARCHIVE_START = "2026-10-01T00:00:00+09:00";
const JST_OFFSET = 9 * 60 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;

function assert(condition, message) {
    if (!condition) {
        throw new Error(message);
    }
}

function sanitizeText(value) {
    return String(value ?? "")
        .replace(/\\([nN])|\\\\|\\,|\\;/g, (match) => {
            if (match === "\\n" || match === "\\N") return " ";
            return match.slice(1);
        })
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function unfoldLines(source) {
    const folded = String(source).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
    const lines = [];
    for (const line of folded) {
        if (/^[ \t]/.test(line) && lines.length > 0) {
            lines[lines.length - 1] += line.slice(1);
        } else if (line !== "") {
            lines.push(line);
        }
    }
    return lines;
}

function parseProperty(line) {
    const separator = line.indexOf(":");
    if (separator < 1) return null;
    const left = line.slice(0, separator);
    const [name, ...rawParameters] = left.split(";");
    const parameters = {};
    for (const raw of rawParameters) {
        const equals = raw.indexOf("=");
        if (equals > 0) {
            parameters[raw.slice(0, equals).toUpperCase()] = raw.slice(equals + 1).replace(/^"|"$/g, "");
        }
    }
    return { name: name.toUpperCase(), parameters, value: line.slice(separator + 1) };
}

function createComponent(type) {
    return { children: [], properties: new Map(), type };
}

function parseCalendar(source) {
    const root = createComponent("ROOT");
    const stack = [root];
    for (const line of unfoldLines(source)) {
        const property = parseProperty(line);
        if (!property) continue;
        if (property.name === "BEGIN") {
            const child = createComponent(property.value.toUpperCase());
            stack.at(-1).children.push(child);
            stack.push(child);
            continue;
        }
        if (property.name === "END") {
            assert(stack.length > 1 && stack.at(-1).type === property.value.toUpperCase(), "iCalendar の END が一致しません。");
            stack.pop();
            continue;
        }
        const component = stack.at(-1);
        const values = component.properties.get(property.name) ?? [];
        values.push(property);
        component.properties.set(property.name, values);
    }
    assert(stack.length === 1, "iCalendar に未終了のコンポーネントがあります。");
    return root;
}

function first(component, name) {
    return component.properties.get(name)?.[0];
}

function parseDateParts(value) {
    const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2}))?(Z|[+-]\d{4})?$/.exec(value);
    if (!match) throw new Error("未対応の日付形式があります。");
    return {
        allDay: !match[4],
        day: Number(match[3]),
        hour: Number(match[4] ?? 0),
        minute: Number(match[5] ?? 0),
        month: Number(match[2]),
        offset: match[7],
        second: Number(match[6] ?? 0),
        year: Number(match[1]),
    };
}

function formatInZone(date, timeZone) {
    const formatter = new Intl.DateTimeFormat("en-US", {
        day: "2-digit",
        hour: "2-digit",
        hourCycle: "h23",
        minute: "2-digit",
        month: "2-digit",
        second: "2-digit",
        timeZone,
        year: "numeric",
    });
    const result = {};
    for (const part of formatter.formatToParts(date)) {
        if (part.type !== "literal") result[part.type] = Number(part.value);
    }
    return result;
}

function zonedDateToUtc(parts, timeZone) {
    const localAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    let result = localAsUtc;
    for (let attempt = 0; attempt < 3; attempt += 1) {
        const represented = formatInZone(new Date(result), timeZone);
        const representedAsUtc = Date.UTC(
            represented.year,
            represented.month - 1,
            represented.day,
            represented.hour,
            represented.minute,
            represented.second,
        );
        result += localAsUtc - representedAsUtc;
    }
    return new Date(result);
}

function parseIcalDate(property) {
    const parts = parseDateParts(property.value);
    if (parts.allDay) {
        return { allDay: true, date: new Date(Date.UTC(parts.year, parts.month - 1, parts.day)) };
    }
    if (parts.offset === "Z") {
        return {
            allDay: false,
            date: new Date(Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)),
        };
    }
    if (parts.offset) {
        const sign = parts.offset.startsWith("+") ? 1 : -1;
        const offsetMinutes = sign * (Number(parts.offset.slice(1, 3)) * 60 + Number(parts.offset.slice(3, 5)));
        return {
            allDay: false,
            date: new Date(
                Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) -
                    offsetMinutes * 60_000,
            ),
        };
    }
    const timeZone = property.parameters.TZID ?? "Asia/Tokyo";
    try {
        return { allDay: false, date: zonedDateToUtc(parts, timeZone) };
    } catch {
        throw new Error(`未対応の TZID "${timeZone}" があります。`);
    }
}

function formatIsoJst(date) {
    return new Date(date.getTime() + JST_OFFSET).toISOString().replace("Z", "+09:00");
}

function jstDayNumber(date) {
    const shifted = new Date(date.getTime() + JST_OFFSET);
    return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
}

export function addMonthsJst(anchor, count) {
    const shifted = new Date(anchor.getTime() + JST_OFFSET);
    const result = new Date(
        Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + count, shifted.getUTCDate()) - JST_OFFSET,
    );
    if (
        new Date(result.getTime() + JST_OFFSET).getUTCDate() !== shifted.getUTCDate()
    ) {
        return new Date(
            Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + count + 1, 0) - JST_OFFSET,
        );
    }
    return result;
}

function parseRrule(value) {
    const rule = {};
    for (const part of String(value).split(";")) {
        const [key, raw] = part.split("=");
        rule[key.toUpperCase()] = raw;
    }
    return rule;
}

function matchesByMonthDate(candidate, rule, original) {
    const candidateJst = new Date(candidate.getTime() + JST_OFFSET);
    const originalJst = new Date(original.getTime() + JST_OFFSET);
    const monthDays = rule.BYMONTHDAY?.split(",").map(Number);
    const byMonths = rule.BYMONTH?.split(",").map(Number);
    const byDays = rule.BYDAY?.split(",") ?? [];
    const dayNames = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
    const dayName = dayNames[candidateJst.getUTCDay()];
    if (byMonths && !byMonths.includes(candidateJst.getUTCMonth() + 1)) return false;
    if (monthDays && !monthDays.includes(candidateJst.getUTCDate())) return false;
    if (
        !monthDays &&
        ["MONTHLY", "YEARLY"].includes(rule.FREQ) &&
        candidateJst.getUTCDate() !== originalJst.getUTCDate()
    ) {
        return false;
    }
    if (byDays.length && !byDays.some((entry) => entry.endsWith(dayName))) return false;
    return true;
}

function recurrenceMatches(candidate, original, rule) {
    const candidateJst = new Date(candidate.getTime() + JST_OFFSET);
    const originalJst = new Date(original.getTime() + JST_OFFSET);
    const interval = Number(rule.INTERVAL ?? 1);
    if (rule.FREQ === "DAILY") {
        const days = Math.floor((jstDayNumber(candidate) - jstDayNumber(original)) / DAY);
        return days >= 0 && days % interval === 0 && matchesByMonthDate(candidate, rule, original);
    }
    if (rule.FREQ === "WEEKLY") {
        const weeks = Math.floor((jstDayNumber(candidate) - jstDayNumber(original)) / (7 * DAY));
        return weeks >= 0 && weeks % interval === 0 && matchesByMonthDate(candidate, rule, original);
    }
    const months =
        (candidateJst.getUTCFullYear() - originalJst.getUTCFullYear()) * 12 +
        candidateJst.getUTCMonth() -
        originalJst.getUTCMonth();
    if (rule.FREQ === "MONTHLY") {
        return months >= 0 && months % interval === 0 && matchesByMonthDate(candidate, rule, original);
    }
    if (rule.FREQ === "YEARLY") {
        const years = candidateJst.getUTCFullYear() - originalJst.getUTCFullYear();
        return (
            years >= 0 &&
            years % interval === 0 &&
            candidateJst.getUTCMonth() === originalJst.getUTCMonth() &&
            matchesByMonthDate(candidate, rule, original)
        );
    }
    throw new Error(`未対応の RRULE FREQ "${rule.FREQ ?? ""}" があります。`);
}

function isSameLocalDay(left, right) {
    return jstDayNumber(left) === jstDayNumber(right);
}

function occurrenceKey(date) {
    return String(date.getTime());
}

function parseRuleUntil(until, timezoneProperty) {
    return parseIcalDate({ parameters: timezoneProperty.parameters, value: until }).date;
}

function expandEvent(component, windowStart, windowEnd) {
    const startProperty = first(component, "DTSTART");
    const endProperty = first(component, "DTEND");
    if (!startProperty || !endProperty) return [];
    const start = parseIcalDate(startProperty);
    const end = parseIcalDate(endProperty);
    const duration = end.date.getTime() - start.date.getTime();
    const allDay = start.allDay && end.allDay;
    const recurrenceProperty = first(component, "RRULE");
    const excluded = new Set();
    for (const exdate of component.properties.get("EXDATE") ?? []) {
        for (const value of exdate.value.split(",")) {
            excluded.add(occurrenceKey(parseIcalDate({ ...exdate, value }).date));
        }
    }
    const candidates = [];
    if (recurrenceProperty) {
        const rule = parseRrule(recurrenceProperty.value);
        const countLimit = rule.COUNT ? Number(rule.COUNT) : Number.POSITIVE_INFINITY;
        const until = rule.UNTIL ? parseRuleUntil(rule.UNTIL, startProperty) : null;
        let count = 0;
        const firstDay = start.date.getTime();
        const lastDay = windowEnd.getTime() + duration;
        for (let timestamp = firstDay; timestamp <= lastDay; timestamp += DAY) {
            const candidate = new Date(timestamp);
            if (!recurrenceMatches(candidate, start.date, rule)) continue;
            if (candidate > (until ?? windowEnd)) continue;
            count += 1;
            if (count > countLimit) break;
            if (!excluded.has(occurrenceKey(candidate))) candidates.push(candidate);
        }
    } else {
        candidates.push(start.date);
    }
    for (const rdate of component.properties.get("RDATE") ?? []) {
        for (const value of rdate.value.split(",")) {
            candidates.push(parseIcalDate({ ...rdate, value }).date);
        }
    }
    return candidates
        .filter((candidate) => candidate.getTime() < windowEnd.getTime() && candidate.getTime() + duration >= windowStart.getTime())
        .map((candidate) => ({
            allDay,
            end: new Date(candidate.getTime() + duration),
            raw: component,
            start: candidate,
        }));
}

function childComponents(root, type) {
    const result = [];
    const visit = (component) => {
        if (component.type === type) result.push(component);
        component.children.forEach(visit);
    };
    root.children.forEach(visit);
    return result;
}

export function parseIcalendar(source, calendarName, windowStart, windowEnd) {
    const calendar = parseCalendar(source);
    const events = [];
    for (const eventComponent of childComponents(calendar, "VEVENT")) {
        for (const occurrence of expandEvent(eventComponent, windowStart, windowEnd)) {
            events.push({
                allDay: occurrence.allDay,
                calendarName,
                end: occurrence.end,
                eventUrl: sanitizeText(first(occurrence.raw, "URL")?.value),
                location: sanitizeText(first(occurrence.raw, "LOCATION")?.value),
                rawStart: occurrence.start,
                title: sanitizeText(first(occurrence.raw, "SUMMARY")?.value),
            });
        }
    }
    return events;
}

function compilePattern(rule) {
    try {
        return new RegExp(rule.pattern, rule.flags ?? "u");
    } catch {
        throw new Error(`プライバシー設定の正規表現 ${rule.id ?? "unknown"} が不正です。`);
    }
}

function validatePrivacyConfig(config) {
    assert(config?.defaultPolicy === "exclude", "privacy.json の defaultPolicy は exclude 固定です。");
    for (const group of ["excludePatterns", "publicCalendarPatterns", "publicTitlePatterns", "reclassifications"]) {
        assert(Array.isArray(config[group]), `privacy.json の ${group} が配列ではありません。`);
    }
    for (const rule of [
        ...config.excludePatterns,
        ...config.publicCalendarPatterns,
        ...config.publicTitlePatterns,
        ...config.reclassifications,
    ]) {
        compilePattern(rule);
    }
}

function matchesRule(rule, event) {
    const regex = compilePattern(rule);
    const fields = rule.fields ?? [rule.field ?? "title"];
    return fields.some((field) => regex.test(String(event[field] ?? "")));
}

function isSafeHttpUrl(value) {
    if (!value) return true;
    try {
        const url = new URL(value);
        return url.protocol === "https:" && !url.username && !url.password;
    } catch {
        return false;
    }
}

function isMeetingOrFeedUrl(value) {
    return /(https?:\/\/|^)([^/]*\.)?(zoom\.us|meet\.google|teams\.microsoft|webex\.com)|\.ics(?:\?|$)|\/calendar\/ical/iu.test(
      value,
    );
}

export function classifyEvent(event, config) {
    validatePrivacyConfig(config);
    for (const rule of config.reclassifications) {
        if (matchesRule(rule, event)) return rule.action === "include";
    }
    if (config.excludePatterns.some((rule) => matchesRule(rule, event))) return false;
    const hasPublicCalendar = config.publicCalendarPatterns.some((rule) =>
        compilePattern(rule).test(String(event.calendarName ?? "")),
    );
    const hasPublicTitle = config.publicTitlePatterns.some((rule) =>
        compilePattern(rule).test(String(event.title ?? "")),
    );
    return hasPublicCalendar || hasPublicTitle;
}

function toPublicEvent(event) {
    if (!event.title || !isSafeHttpUrl(event.eventUrl)) return null;
    const locationHasMeetingUrl =
        /https?:\/\//iu.test(event.location) || isMeetingOrFeedUrl(event.location);
    const publicEvent = {
        title: event.title,
        start: formatIsoJst(event.rawStart),
        end: formatIsoJst(event.end),
        allDay: event.allDay,
        location: locationHasMeetingUrl ? "" : event.location,
        calendarName: event.calendarName,
        eventUrl: isMeetingOrFeedUrl(event.eventUrl) ? "" : event.eventUrl,
    };
    if (Object.keys(publicEvent).some((key) => !ALLOWED_EVENT_KEYS.includes(key))) {
        throw new Error("公開イベントへ未許可フィールドを生成しようとしました。");
    }
    return publicEvent;
}

function eventIdentity(event) {
    return [
        event.title.toLocaleLowerCase("ja"),
        event.start,
        event.end,
        event.calendarName.toLocaleLowerCase("ja"),
    ].join("\u0000");
}

function validatePublicEvent(event) {
    const keys = Object.keys(event);
    assert(keys.length === ALLOWED_EVENT_KEYS.length, "公開イベントのフィールド数が不正です。");
    assert(
        ALLOWED_EVENT_KEYS.every((key) => Object.hasOwn(event, key)),
        "公開イベントに必須フィールドまたは未許可フィールドがあります。",
    );
    assert(typeof event.allDay === "boolean", "公開イベント allDay が boolean ではありません。");
    assert(!Number.isNaN(Date.parse(event.start)) && !Number.isNaN(Date.parse(event.end)), "公開イベントの日付が不正です。");
    assert(isSafeHttpUrl(event.eventUrl), "公開イベント URL は HTTPS である必要があります。");
}

export function validatePublicDataset(dataset) {
    assert(dataset && Array.isArray(dataset.events), "公開データの events が配列ではありません。");
    dataset.events.forEach(validatePublicEvent);
}

export function parseFeedDescriptors(raw) {
    assert(typeof raw === "string" && raw.trim(), "PUBLIC_CALENDAR_FEEDS が未設定です。");
    let descriptors;
    try {
        descriptors = JSON.parse(raw);
    } catch {
        throw new Error("PUBLIC_CALENDAR_FEEDS は JSON 配列で指定してください。");
    }
    assert(Array.isArray(descriptors) && descriptors.length > 0, "PUBLIC_CALENDAR_FEEDS は空でない配列にしてください。");
    return descriptors.map((descriptor, index) => {
        assert(descriptor && typeof descriptor === "object" && !Array.isArray(descriptor), `フィード ${index + 1} の形式が不正です。`);
        assert(
            typeof descriptor.name === "string" && descriptor.name.trim() && descriptor.name.length <= 80,
            `フィード ${index + 1} の name が不正です。`,
        );
        let url;
        try {
            url = new URL(descriptor.url);
        } catch {
            throw new Error(`フィード「${descriptor.name}」の URL が不正です。`);
        }
        assert(
            url.protocol === "https:" && !url.username && !url.password,
            `フィード「${descriptor.name}」は資格情報なしの HTTPS URL が必要です。`,
        );
        return { name: sanitizeText(descriptor.name), url: url.href };
    });
}

export async function buildPublicDataset({
    anchor = new Date(),
    archiveStart = new Date(DEFAULT_ARCHIVE_START),
    descriptors,
    existingDataset,
    fetchImpl = fetch,
    privacyConfig,
}) {
    validatePrivacyConfig(privacyConfig);
    const shiftedAnchor = new Date(anchor.getTime() + JST_OFFSET);
    const windowStart = new Date(
        Date.UTC(shiftedAnchor.getUTCFullYear(), shiftedAnchor.getUTCMonth(), shiftedAnchor.getUTCDate()) - JST_OFFSET,
    );
    const windowEnd = addMonthsJst(windowStart, 3);
    assert(!Number.isNaN(archiveStart.getTime()), "PUBLIC_ARCHIVE_START の日時が不正です。");
    assert(archiveStart <= windowStart, "PUBLIC_ARCHIVE_START は公開予定の開始日以前にしてください。");
    const incoming = [];
    for (const descriptor of descriptors) {
        let response;
        try {
            response = await fetchImpl(descriptor.url, {
                headers: { Accept: "text/calendar", "User-Agent": "calender-public-calendar-sync/1.0" },
                redirect: "follow",
                signal: AbortSignal.timeout(30_000),
            });
        } catch {
            throw new Error(`フィード「${descriptor.name}」の取得に失敗しました。`);
        }
        assert(response?.ok, `フィード「${descriptor.name}」の取得に失敗しました。`);
        let source;
        try {
            source = await response.text();
        } catch {
            throw new Error(`フィード「${descriptor.name}」の読み込みに失敗しました。`);
        }
        assert(
            source.includes("BEGIN:VCALENDAR"),
            `フィード「${descriptor.name}」は iCalendar ではありません。Google カレンダーの「予定の統合」で「iCal形式の非公開URL」または「iCal形式の公開URL」を選び、末尾が .ics のURLを設定してください。`,
        );
        for (const event of parseIcalendar(source, descriptor.name, archiveStart, windowEnd)) {
            if (!classifyEvent(event, privacyConfig)) continue;
            const publicEvent = toPublicEvent(event);
            if (publicEvent) incoming.push(publicEvent);
        }
    }

    if (existingDataset !== undefined) validatePublicDataset(existingDataset);
    const archived = (existingDataset?.events ?? []).filter(
        (event) => Date.parse(event.end) <= windowStart.getTime(),
    );
    const deduplicated = new Map();
    for (const event of [...archived, ...incoming]) {
        deduplicated.set(eventIdentity(event), event);
    }
    const events = [...deduplicated.values()].sort(
        (left, right) => Date.parse(left.start) - Date.parse(right.start) || left.title.localeCompare(right.title, "ja"),
    );
    return {
        generatedAt: anchor.toISOString(),
        window: {
            start: formatIsoJst(windowStart).slice(0, 10),
            end: formatIsoJst(windowEnd).slice(0, 10),
        },
        events,
    };
}

export async function runSync({
    archiveStart = new Date(process.env.PUBLIC_ARCHIVE_START ?? DEFAULT_ARCHIVE_START),
    dataPath,
    privacyPath,
    now = new Date(),
    secret = process.env.PUBLIC_CALENDAR_FEEDS,
    fetchImpl = fetch,
} = {}) {
    const descriptors = parseFeedDescriptors(secret);
    const [existingSource, privacySource] = await Promise.all([
        readFile(dataPath, "utf8"),
        readFile(privacyPath, "utf8"),
    ]);
    const dataset = await buildPublicDataset({
        anchor: now,
        archiveStart,
        descriptors,
        existingDataset: JSON.parse(existingSource),
        fetchImpl,
        privacyConfig: JSON.parse(privacySource),
    });
    await writeFile(dataPath, `${JSON.stringify(dataset, null, 2)}\n`, "utf8");
    const publicCount = dataset.events.filter((event) => Date.parse(event.end) > Date.parse(dataset.window.start)).length;
    process.stdout.write(`公開予定を更新しました。future=${publicCount}, total=${dataset.events.length}\n`);
    return dataset;
}
