const state = {
  allEvents: [],
  calendar: "",
  deduplicate: true,
  layout: "month",
  month: 0,
  search: "",
  view: "upcoming",
  window: null,
};

const elements = {
  calendarFilter: document.querySelector("#calendar-filter"),
  calendarView: document.querySelector("#calendar-view"),
  clearFilters: document.querySelector("#clear-filters"),
  deduplicate: document.querySelector("#deduplicate"),
  error: document.querySelector("#error-state"),
  eventCount: document.querySelector("#event-count"),
  eventStatus: document.querySelector("#event-status"),
  nextEvent: document.querySelector("#next-event"),
  rangeNote: document.querySelector("#range-note"),
  retry: document.querySelector("#retry-button"),
  search: document.querySelector("#search"),
  updatedAt: document.querySelector("#updated-at"),
};

const dateFormatter = new Intl.DateTimeFormat("ja-JP", {
  day: "numeric",
  month: "long",
  timeZone: "Asia/Tokyo",
  year: "numeric",
});
const timeFormatter = new Intl.DateTimeFormat("ja-JP", {
  hour: "2-digit",
  hourCycle: "h23",
  minute: "2-digit",
  timeZone: "Asia/Tokyo",
});
const monthFormatter = new Intl.DateTimeFormat("ja-JP", {
  month: "long",
  timeZone: "Asia/Tokyo",
  year: "numeric",
});
const weekdayFormatter = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  weekday: "short",
});

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function parseDate(value) {
  return new Date(value.length === 10 ? `${value}T00:00:00+09:00` : value);
}

function dateKey(date) {
  const shifted = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}-${String(shifted.getUTCDate()).padStart(2, "0")}`;
}

function monthStart(date) {
  const shifted = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1) - 9 * 60 * 60 * 1000);
}

function addMonths(date, count) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + count, 1) - 9 * 60 * 60 * 1000);
}

function currentWindowEvents() {
  const now = new Date();
  const today = new Date(`${dateKey(now)}T00:00:00+09:00`);
  const windowEnd = state.window
    ? new Date(`${state.window.end}T00:00:00+09:00`)
    : addMonths(today, 3);
  if (state.view === "archive") {
    return state.allEvents.filter((event) => parseDate(event.end) <= today);
  }
  return state.allEvents.filter(
    (event) => parseDate(event.end) > today && parseDate(event.start) < windowEnd,
  );
}

function identity(event) {
  return [event.title.toLocaleLowerCase("ja"), event.start, event.end].join("\u0000");
}

function filteredEvents() {
  let events = currentWindowEvents();
  if (state.search) {
    const query = state.search.toLocaleLowerCase("ja");
    events = events.filter((event) =>
      [event.title, event.location, event.calendarName].join(" ").toLocaleLowerCase("ja").includes(query));
  }
  if (state.calendar) events = events.filter((event) => event.calendarName === state.calendar);
  if (!state.deduplicate) return events;
  const grouped = new Map();
  for (const event of events) {
    const key = identity(event);
    const existing = grouped.get(key);
    if (existing) {
      existing.count += 1;
      if (event.calendarName !== existing.calendarName) existing.calendars.add(event.calendarName);
    } else {
      grouped.set(key, { ...event, calendars: new Set([event.calendarName]), count: 1 });
    }
  }
  return [...grouped.values()].sort((a, b) => parseDate(a.start) - parseDate(b.start));
}

function eventTime(event) {
  if (event.allDay) return "終日";
  return `${timeFormatter.format(parseDate(event.start))}–${timeFormatter.format(parseDate(event.end))}`;
}

function safeEventUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function renderNextEvent() {
  const next = currentWindowEvents().sort((a, b) => parseDate(a.start) - parseDate(b.start))[0];
  if (!next) {
    elements.nextEvent.innerHTML = '<p class="skeleton">公開中の予定はありません。</p>';
    return;
  }
  const url = safeEventUrl(next.eventUrl);
  elements.nextEvent.innerHTML = `
    <div class="next-date">${escapeHtml(dateFormatter.format(parseDate(next.start)))}</div>
    <h2>${escapeHtml(next.title)}</h2>
    <p class="next-meta"><span>${escapeHtml(eventTime(next))}</span>${next.location ? `<span>${escapeHtml(next.location)}</span>` : ""}</p>
    ${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer noopener">イベントページを見る ↗</a>` : ""}
  `;
}

function renderEmpty() {
  return `
    <div class="empty-state">
      <span aria-hidden="true">○</span>
      <h3>表示できる予定はありません</h3>
      <p>検索条件を変えるか、表示範囲やカレンダーを選び直してください。</p>
    </div>`;
}

function eventCard(event) {
  const duplicate = event.count > 1 ? `<span class="duplicate-count">${event.count}件を統合</span>` : "";
  const url = safeEventUrl(event.eventUrl);
  return `
    <article class="event-card">
      <div>
        <h3>${escapeHtml(event.title)}${duplicate}</h3>
        <div class="event-meta">
          <span>${escapeHtml(eventTime(event))}</span>
          ${event.location ? `<span>⌖ ${escapeHtml(event.location)}</span>` : ""}
          <span>${escapeHtml(event.calendarName)}</span>
        </div>
      </div>
      ${url ? `<a class="event-link" href="${escapeHtml(url)}" target="_blank" rel="noreferrer noopener" aria-label="${escapeHtml(event.title)}のイベントページ">↗</a>` : ""}
    </article>`;
}

function groupByDate(events) {
  const groups = new Map();
  for (const event of events) {
    const key = dateKey(parseDate(event.start));
    const group = groups.get(key) ?? [];
    group.push(event);
    groups.set(key, group);
  }
  return [...groups.entries()];
}

function renderList(events) {
  if (!events.length) return renderEmpty();
  return `<div class="event-list">${groupByDate(events).map(([key, group]) => {
    const date = new Date(`${key}T00:00:00+09:00`);
    return `
      <section class="list-date-group">
        <div class="list-date">
          <span>${monthFormatter.format(date)}</span>
          ${weekdayFormatter.format(date)}
          <strong>${new Date(date.getTime() + 9 * 60 * 60 * 1000).getUTCDate()}</strong>
        </div>
        <div>${group.map(eventCard).join("")}</div>
      </section>`;
  }).join("")}</div>`;
}

function availableMonths(events) {
  const dates = events.map((event) => monthStart(parseDate(event.start)));
  if (!dates.length) {
    return [monthStart(new Date())];
  }
  const unique = new Map(dates.map((date) => [date.getTime(), date]));
  return [...unique.values()].sort((a, b) => a - b);
}

function selectedMonth(events) {
  const months = availableMonths(events);
  state.month = Math.min(state.month, months.length - 1);
  const displayMonth = months[state.month];
  const monthEvents = events.filter((event) => {
    const start = parseDate(event.start);
    return monthStart(start).getTime() === displayMonth.getTime();
  });
  return { displayMonth, monthEvents, months };
}

function renderMonth(events) {
  const { displayMonth, monthEvents, months } = selectedMonth(events);
  const shiftedMonth = new Date(displayMonth.getTime() + 9 * 60 * 60 * 1000);
  const firstDay = new Date(Date.UTC(shiftedMonth.getUTCFullYear(), shiftedMonth.getUTCMonth(), 1));
  const calendarStart = new Date(firstDay.getTime() - firstDay.getUTCDay() * 86400000);
  const cells = [];
  const eventGroups = new Map(groupByDate(monthEvents).map(([key, value]) => [key, value]));
  for (let index = 0; index < 42; index += 1) {
    const calendarDate = new Date(calendarStart.getTime() + index * 86400000);
    const key = `${calendarDate.getUTCFullYear()}-${String(calendarDate.getUTCMonth() + 1).padStart(2, "0")}-${String(calendarDate.getUTCDate()).padStart(2, "0")}`;
    const dayEvents = eventGroups.get(key) ?? [];
    const isOutside = calendarDate.getUTCMonth() !== shiftedMonth.getUTCMonth();
    const today = key === dateKey(new Date());
    cells.push(`
      <div class="calendar-day${isOutside ? " is-outside" : ""}${today ? " is-today" : ""}">
        <span class="day-number">${calendarDate.getUTCDate()}</span>
        ${dayEvents.slice(0, 3).map((event) => {
          const url = safeEventUrl(event.eventUrl);
          return url
            ? `<a class="mini-event${event.allDay ? " all-day" : ""}" href="${escapeHtml(url)}" target="_blank" rel="noreferrer noopener" title="${escapeHtml(event.title)}">${event.allDay ? "終日" : escapeHtml(timeFormatter.format(parseDate(event.start)))} ${escapeHtml(event.title)}${event.count > 1 ? `<span>${event.count}件を統合</span>` : ""}</a>`
            : `<span class="mini-event${event.allDay ? " all-day" : ""}" title="${escapeHtml(event.title)}">${escapeHtml(event.title)}</span>`;
        }).join("")}
        ${dayEvents.length > 3 ? `<small>他 ${dayEvents.length - 3} 件</small>` : ""}
      </div>`);
  }
  return `
    <section aria-label="${escapeHtml(monthFormatter.format(displayMonth))}の予定">
      <div class="month-heading">
        <h3>${escapeHtml(monthFormatter.format(displayMonth))}</h3>
        <div class="month-controls">
          <button type="button" data-month-step="-1" aria-label="前の月" ${state.month === 0 ? "disabled" : ""}>←</button>
          <button type="button" data-month-step="1" aria-label="次の月" ${state.month === months.length - 1 ? "disabled" : ""}>→</button>
        </div>
      </div>
      <div class="month-grid">
        ${["日", "月", "火", "水", "木", "金", "土"].map((day) => `<div class="weekday">${day}</div>`).join("")}
        ${cells.join("")}
      </div>
      <div class="mobile-month-agenda">
        ${renderList(monthEvents)}
      </div>
    </section>`;
}

function render() {
  const events = filteredEvents();
  const displayedEvents = state.layout === "month" ? selectedMonth(events).monthEvents : events;
  elements.eventStatus.textContent = `${displayedEvents.length}件を表示 · ${state.deduplicate ? "重複を統合" : "すべての登録を表示"}`;
  elements.calendarView.innerHTML = state.layout === "list" ? renderList(events) : renderMonth(events);
  elements.calendarView.querySelectorAll("[data-month-step]").forEach((button) => {
    button.addEventListener("click", () => {
      state.month += Number(button.dataset.monthStep);
      render();
    });
  });
}

function syncControls() {
  document.querySelectorAll("[data-view]").forEach((button) => {
    const active = button.dataset.view === state.view;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  document.querySelectorAll("[data-layout]").forEach((button) => {
    const active = button.dataset.layout === state.layout;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

async function loadEvents() {
  elements.error.hidden = true;
  elements.calendarView.setAttribute("aria-busy", "true");
  try {
    const response = await fetch(`data/events.json?time=${Date.now()}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data.events)) throw new Error("Invalid data");
    state.allEvents = data.events;
    state.window = data.window;
    const calendarNames = [...new Set(data.events.map((event) => event.calendarName))].sort((a, b) => a.localeCompare(b, "ja"));
    elements.calendarFilter.innerHTML = `<option value="">すべてのカレンダー</option>${calendarNames.map((name) =>
      `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("")}`;
    elements.eventCount.textContent = String(currentWindowEvents().length);
    elements.updatedAt.textContent = `最終更新: ${new Intl.DateTimeFormat("ja-JP", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Tokyo",
    }).format(new Date(data.generatedAt))}`;
    elements.rangeNote.textContent = `${data.window.start} 〜 ${data.window.end} · JST`;
    renderNextEvent();
    render();
  } catch (error) {
    console.error("公開予定データの読み込みに失敗しました", error);
    elements.calendarView.innerHTML = "";
    elements.error.hidden = false;
  } finally {
    elements.calendarView.setAttribute("aria-busy", "false");
  }
}

document.querySelectorAll("[data-view]").forEach((button) => button.addEventListener("click", () => {
  state.view = button.dataset.view;
  state.month = state.view === "archive"
    ? availableMonths(filteredEvents()).length - 1
    : 0;
  syncControls();
  render();
}));
document.querySelectorAll("[data-layout]").forEach((button) => button.addEventListener("click", () => {
  state.layout = button.dataset.layout;
  syncControls();
  render();
}));
elements.search.addEventListener("input", () => { state.search = elements.search.value.trim(); render(); });
elements.calendarFilter.addEventListener("change", () => { state.calendar = elements.calendarFilter.value; render(); });
elements.deduplicate.addEventListener("change", () => { state.deduplicate = elements.deduplicate.checked; render(); });
elements.clearFilters.addEventListener("click", () => {
  state.search = "";
  state.calendar = "";
  elements.search.value = "";
  elements.calendarFilter.value = "";
  state.deduplicate = true;
  elements.deduplicate.checked = true;
  render();
});
elements.retry.addEventListener("click", loadEvents);

void loadEvents();
