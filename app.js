const STORAGE_KEY = "remember-me-dates-v1";
const BACKUP_KEY = "remember-me-last-backup";
const THEME_KEY = "remember-me-theme";
const dialog = document.querySelector("#date-dialog");
const form = document.querySelector("#date-form");
const list = document.querySelector("#date-list");
const sortOrder = document.querySelector("#sort-order");
const exportButton = document.querySelector("#export-button");
const importButton = document.querySelector("#import-button");
const importInput = document.querySelector("#import-file");
const calendarToolbar = document.querySelector("#calendar-toolbar");
const calendarMonthLabel = document.querySelector("#calendar-month-label");
const calendarWeekdays = document.querySelector("#calendar-weekdays");
const calendarGrid = document.querySelector("#calendar-grid");
const calendarAgenda = document.querySelector("#calendar-agenda");
const dateInput = document.querySelector("#date-value");
const datePickerInput = document.querySelector("#date-picker-input");
const typeInput = document.querySelector("#date-type");
const typePicker = document.querySelector("#type-picker");
const typePickerButton = document.querySelector("#date-type-picker");
const typePickerOptions = document.querySelector("#date-type-options");
const repeatInput = document.querySelector("#repeat-value");
const reminderInput = document.querySelector("#reminder-value");
const reminderTimeInput = document.querySelector("#reminder-time");
const nameInput = document.querySelector("#date-name");
const noteInput = document.querySelector("#date-note");
const nameError = document.querySelector("#name-error");
const purchaseDateInput = document.querySelector("#purchase-date");
const purchaseDateError = document.querySelector("#purchase-date-error");
const purchaseStoreInput = document.querySelector("#purchase-store");
const serialNumberInput = document.querySelector("#serial-number");
const warrantyFields = document.querySelector("#warranty-fields");
const searchInput = document.querySelector("#search-dates");
const dateHint = document.querySelector("#date-hint");
const toast = document.querySelector("#toast");
const typeNames = {
  birthday: "Birthday",
  warranty: "Warranty",
  expiry: "Expiry date",
  anniversary: "Anniversary",
  renewal: "Subscription / renewal"
};
const reminderDays = { "on-day": 0, "1-day": 1, "7-days": 7, "30-days": 30 };

let dates = loadDates();
let activeView = "upcoming";
let activeFilter = "all";
let activeSort = "date";
let calendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let editingId = null;
let toastTimer;
let viewAnimationTimer;

function loadDates() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    if (!Array.isArray(stored)) throw new Error("Saved dates are not a list.");
    return stored.filter((item) =>
      item && typeof item.id === "string" &&
      typeof item.name === "string" &&
      Object.prototype.hasOwnProperty.call(typeNames, item.type) &&
      isValidDate(item.date)
    );
  } catch (error) {
    console.error("Could not load saved dates.", error);
    showToast("Saved dates could not be loaded.");
    return [];
  }
}

function persistDates() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(dates));
    return true;
  } catch (error) {
    console.error("Could not save dates.", error);
    showToast("Couldn't save changes. Check your browser storage settings.");
    return false;
  }
}

function isValidDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00`);
  return !Number.isNaN(parsed.getTime()) && toISODate(parsed) === value;
}

function createId() {
  return globalThis.crypto && typeof globalThis.crypto.randomUUID === "function"
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function decodeICalText(value) {
  return value
    .replace(/\\[nN]/g, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

function parseCalendar(content) {
  const unfolded = content
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\n[ \t]/g, "");
  const blocks = [...unfolded.matchAll(/(?:^|\n)BEGIN:VEVENT\n([\s\S]*?)\nEND:VEVENT(?=\n|$)/gi)];
  if (blocks.length === 0) throw new Error("No calendar events found. Choose an .ics file.");

  const events = blocks.map(([, block]) => {
    const fields = new Map();
    let inAlarm = false;
    let alarmTrigger = "";
    for (const line of block.split("\n")) {
      if (/^BEGIN:VALARM$/i.test(line)) {
        inAlarm = true;
        continue;
      }
      if (/^END:VALARM$/i.test(line)) {
        inAlarm = false;
        continue;
      }
      if (inAlarm) {
        const triggerMatch = /^TRIGGER(?:;[^:]*)?:(.+)$/i.exec(line);
        if (triggerMatch) alarmTrigger = triggerMatch[1].trim();
        continue;
      }
      const separator = line.indexOf(":");
      if (separator < 0) continue;
      const field = line.slice(0, separator).split(";")[0].split(".").pop().toUpperCase();
      if (["SUMMARY", "DESCRIPTION", "DTSTART", "RRULE", "CATEGORIES",
        "X-REMEMBER-ME-REPEAT", "X-REMEMBER-ME-PURCHASE-DATE",
        "X-REMEMBER-ME-PURCHASE-STORE", "X-REMEMBER-ME-SERIAL-NUMBER"].includes(field)) {
        fields.set(field, line.slice(separator + 1));
      }
    }

    const summary = decodeICalText(fields.get("SUMMARY") || "").trim();
    const description = decodeICalText(fields.get("DESCRIPTION") || "").trim();
    const start = fields.get("DTSTART") || "";
    const startMatch = /^(\d{8})(?:T\d{6}(?:Z|[+-]\d{4})?)?$/i.exec(start);
    if (!summary || summary.length > 80 || description.length > 240 || !startMatch) return null;

    const compactDate = startMatch[1];
    const date = `${compactDate.slice(0, 4)}-${compactDate.slice(4, 6)}-${compactDate.slice(6, 8)}`;
    if (!isValidDate(date)) return null;

    const categories = (fields.get("CATEGORIES") || "")
      .split(",")
      .map((category) => decodeICalText(category).trim().toLowerCase());
    const categoryType = Object.entries(typeNames).find(([type, name]) =>
      categories.includes(type) || categories.includes(name.toLowerCase())
    );
    const type = categoryType
      ? categoryType[0]
      : /(?:^|;)FREQ=YEARLY(?:;|$)/i.test(fields.get("RRULE") || "")
        ? "birthday"
        : "expiry";
    const rrule = fields.get("RRULE") || "";
    const repeat = fields.get("X-REMEMBER-ME-REPEAT") || (/FREQ=MONTHLY/i.test(rrule)
      ? "monthly"
      : /FREQ=YEARLY/i.test(rrule) || type === "birthday"
        ? "yearly"
        : "none");
    const { reminder, reminderTime } = parseReminderTrigger(alarmTrigger);
    const purchaseDate = fields.get("X-REMEMBER-ME-PURCHASE-DATE") || "";
    const purchaseStore = decodeICalText(fields.get("X-REMEMBER-ME-PURCHASE-STORE") || "");
    const serialNumber = decodeICalText(fields.get("X-REMEMBER-ME-SERIAL-NUMBER") || "");

    return {
      name: summary,
      type,
      date,
      repeat,
      reminder,
      reminderTime,
      purchaseDate: isValidDate(purchaseDate) ? purchaseDate : "",
      purchaseStore,
      serialNumber,
      note: description
    };
  });

  return { events, skipped: events.filter((event) => event === null).length };
}

function reminderTrigger(reminder, time) {
  const days = reminderDays[reminder] ?? 0;
  const [hours, minutes] = time.split(":").map(Number);
  const offsetMinutes = hours * 60 + minutes - days * 1440;
  const magnitude = Math.abs(offsetMinutes);
  const wholeDays = Math.floor(magnitude / 1440);
  const remainder = magnitude % 1440;
  const wholeHours = Math.floor(remainder / 60);
  const remainingMinutes = remainder % 60;
  const duration = wholeDays ? `${wholeDays}D` : "";
  const timeDuration = wholeHours || remainingMinutes
    ? `T${wholeHours ? `${wholeHours}H` : ""}${remainingMinutes ? `${remainingMinutes}M` : ""}`
    : duration ? "" : "T0S";
  return `${offsetMinutes < 0 ? "-" : ""}P${duration}${timeDuration}`;
}

function parseReminderTrigger(trigger) {
  const match = /^([+-]?)P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(trigger);
  if (!match) return { reminder: "on-day", reminderTime: "05:00" };
  const sign = match[1] === "-" ? -1 : 1;
  const offsetMinutes = sign * (
    Number(match[2] || 0) * 1440 +
    Number(match[3] || 0) * 60 +
    Number(match[4] || 0)
  );
  for (const [reminder, days] of Object.entries(reminderDays)) {
    const timeMinutes = days * 1440 + offsetMinutes;
    if (timeMinutes < 0 || timeMinutes >= 1440) continue;
    const hours = String(Math.floor(timeMinutes / 60)).padStart(2, "0");
    const minutes = String(timeMinutes % 60).padStart(2, "0");
    return { reminder, reminderTime: `${hours}:${minutes}` };
  }
  return { reminder: "on-day", reminderTime: "05:00" };
}

function toISODate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function localDate(value) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function startOfToday() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function getOccurrence(item, today = startOfToday()) {
  const source = localDate(item.date);
  const repeat = repeatFor(item);
  if (repeat === "none") return source;
  if (repeat === "monthly") {
    for (let offset = 0; offset < 13; offset += 1) {
      const month = new Date(today.getFullYear(), today.getMonth() + offset, 1);
      const occurrence = monthlyOccurrence(source, month.getFullYear(), month.getMonth());
      if (occurrence && occurrence >= today) return occurrence;
    }
    return source;
  }
  for (let offset = 0; offset < 5; offset += 1) {
    const occurrence = birthdayInYear(source, today.getFullYear() + offset);
    if (occurrence >= today) return occurrence;
  }
  return source;
}

function repeatFor(item) {
  if (item.type === "birthday") return "yearly";
  return item.repeat === "monthly" || item.repeat === "yearly" ? item.repeat : "none";
}

function monthlyOccurrence(source, year, month) {
  const day = source.getDate();
  if (day > new Date(year, month + 1, 0).getDate()) return null;
  return new Date(year, month, day);
}

function occurrenceInMonth(item, year, month) {
  const source = localDate(item.date);
  const repeat = repeatFor(item);
  if (repeat === "none") {
    return source.getFullYear() === year && source.getMonth() === month ? source : null;
  }
  if (repeat === "monthly") return monthlyOccurrence(source, year, month);
  if (source.getMonth() !== month) return null;
  return birthdayInYear(source, year);
}

function birthdayInYear(source, year) {
  const month = source.getMonth();
  const day = source.getDate();
  const occurrence = new Date(year, month, day);
  if (occurrence.getMonth() !== month) occurrence.setDate(0);
  return occurrence;
}

function dayDifference(dateA, dateB) {
  return Math.round((dateA.getTime() - dateB.getTime()) / 86400000);
}

function formatDateDMY(date) {
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${day}/${month}/${date.getFullYear()}`;
}

function parseDateDMY(value) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!match) return null;
  const [, day, month, year] = match;
  const isoDate = `${year}-${month}-${day}`;
  return isValidDate(isoDate) ? isoDate : null;
}

function setDateFields(value) {
  const isoDate = isValidDate(value) ? value : "";
  dateInput.value = isoDate ? formatDateDMY(localDate(isoDate)) : "";
  datePickerInput.value = isoDate;
}

function formatCountdown(days) {
  if (days < 0) return days === -1 ? "Yesterday" : `${-days} days ago`;
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return `In ${days} days`;
}

function longDate(date) {
  return new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(date);
}

function safeText(value) {
  const element = document.createElement("span");
  element.textContent = value;
  return element.innerHTML;
}

function matchesSearch(item, query) {
  if (!query) return true;
  return [
    item.name,
    item.note,
    item.purchaseStore,
    item.serialNumber,
    typeNames[item.type],
    formatDateDMY(localDate(item.date))
  ].some((value) => typeof value === "string" && value.toLowerCase().includes(query));
}

function render() {
  const today = startOfToday();
  const filter = dates.length < 2 ? "all" : activeFilter;
  const query = searchInput.value.trim().toLowerCase();
  const isCalendarView = activeView === "calendar";
  exportButton.disabled = dates.length === 0;
  document.querySelector("#clear-all-button").disabled = dates.length === 0;
  const few = dates.length < 2;
  if (few) activeFilter = "all";
  document.querySelector(".filter-group").hidden = few;
  document.querySelector(".sort-control").hidden = few;
  document.querySelectorAll(".filter-link").forEach((button) => {
    const selected = button.dataset.filter === activeFilter;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  calendarToolbar.hidden = !isCalendarView;
  calendarWeekdays.hidden = !isCalendarView;
  calendarGrid.hidden = !isCalendarView;
  calendarAgenda.hidden = !isCalendarView;
  list.hidden = isCalendarView;

  if (isCalendarView) {
    renderCalendar(filter, query);
    return;
  }

  const visible = dates
    .map((item) => {
      const occurrence = getOccurrence(item, today);
      return { ...item, occurrence, days: dayDifference(occurrence, today) };
    })
    .filter((item) => filter === "all" || item.type === filter)
    .filter((item) => matchesSearch(item, query))
    .filter((item) => activeView !== "upcoming" || item.days >= 0)
    .sort((a, b) => activeSort === "name"
      ? a.name.localeCompare(b.name) || a.occurrence - b.occurrence
      : a.occurrence - b.occurrence || a.name.localeCompare(b.name));

  if (visible.length === 0) {
    const hasFilteredDates = dates.some((item) =>
      (filter === "all" || item.type === filter) && matchesSearch(item, query)
    );
    const emptyTitle = dates.length === 0
      ? "No dates on your list yet."
      : query && !hasFilteredDates
      ? "No dates match your search."
      : hasFilteredDates && activeView === "upcoming"
      ? "Nothing coming up."
      : "No dates match this filter.";
    const emptyDescription = dates.length === 0
      ? query
        ? "Add a date first, then search names, notes, or warranty details."
        : "Add a birthday, anniversary, renewal, warranty, or expiry date to get started."
      : query && !hasFilteredDates
      ? "Try a different name, note, or warranty detail."
      : hasFilteredDates && activeView === "upcoming"
      ? "Switch to All dates to see earlier entries."
      : "Try another type, or add a date.";
    list.innerHTML = `
      <div class="empty-state">
        <h3>${emptyTitle}</h3>
        <p>${emptyDescription}</p>
      </div>`;
    return;
  }

  list.innerHTML = visible.map((item) => {
    const urgency = item.days <= 7 ? "urgent" : item.days <= 31 ? "soon" : "later";
    const age = item.type === "birthday" ? item.occurrence.getFullYear() - localDate(item.date).getFullYear() : 0;
    const details = [];
    if (item.note) details.push(item.note);
    if (item.type === "warranty") {
      if (item.purchaseDate) details.push(`Purchased ${formatDateDMY(localDate(item.purchaseDate))}`);
      if (item.purchaseStore) details.push(`Store: ${item.purchaseStore}`);
      if (item.serialNumber) details.push(`Serial: ${item.serialNumber}`);
    }
    const note = details.length ? `<span class="event-note">${safeText(details.join(" · "))}</span>` : "";
    const repeatLabel = repeatFor(item) === "monthly"
      ? " · repeats monthly"
      : repeatFor(item) === "yearly" && item.type !== "birthday"
        ? " · repeats yearly"
        : "";
    return `
      <article class="date-row" data-id="${safeText(item.id)}">
        <div class="date-tile ${item.type}" aria-hidden="true">
          <strong>${item.occurrence.getDate()}</strong>
          <span>${new Intl.DateTimeFormat("en-GB", { month: "short" }).format(item.occurrence)}</span>
        </div>
        <div class="event-info">
          <h3 class="event-title">${safeText(item.name)}</h3>
          <div class="event-meta">
            <span class="type-dot ${item.type}" aria-hidden="true"></span>
            <span>${typeNames[item.type]}${age > 0 ? `, turns ${age}` : ""}${repeatLabel}</span>
            <span>${longDate(item.occurrence)}</span>
            ${note}
          </div>
        </div>
        <div class="event-count ${urgency}">${formatCountdown(item.days)}</div>
        <div class="row-actions">
          <div class="row-menu">
            <button class="icon-button menu-button" type="button" aria-label="Options for ${safeText(item.name)}" aria-expanded="false">···</button>
            <div class="row-menu-panel" hidden>
              <button type="button" data-action="edit">Edit</button>
              <button type="button" class="delete-action" data-action="delete">Delete</button>
            </div>
          </div>
        </div>
      </article>`;
  }).join("");

  list.querySelectorAll(".date-row").forEach((row) => {
    row.addEventListener("click", (event) => {
      if (event.target.closest(".row-actions")) return;
      const item = dates.find((entry) => entry.id === row.dataset.id);
      if (item) openDialog(item);
    });
  });

  list.querySelectorAll(".menu-button").forEach((button) => {
    button.addEventListener("click", () => {
      const panel = button.nextElementSibling;
      const opening = panel.hidden;
      list.querySelectorAll(".row-menu-panel").forEach((menu) => { menu.hidden = true; });
      list.querySelectorAll(".menu-button").forEach((menuButton) => menuButton.setAttribute("aria-expanded", "false"));
      panel.hidden = !opening;
      button.setAttribute("aria-expanded", String(opening));
    });
  });
  list.querySelectorAll(".row-menu-panel button").forEach((button) => {
    button.addEventListener("click", () => {
      const item = dates.find((entry) => entry.id === button.closest(".date-row").dataset.id);
      if (!item) return;
      if (button.dataset.action === "edit") openDialog(item);
      if (button.dataset.action === "delete") deleteDate(item);
    });
  });
}

function renderCalendar(filter, query) {
  const year = calendarMonth.getFullYear();
  const month = calendarMonth.getMonth();
  const monthLabel = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(calendarMonth);
  const todayKey = toISODate(startOfToday());
  const monthEvents = dates
    .filter((item) => (filter === "all" || item.type === filter) && matchesSearch(item, query))
    .map((item) => ({
      ...item,
      occurrence: occurrenceInMonth(item, year, month)
    }))
    .filter((item) => item.occurrence)
    .sort((a, b) => a.occurrence - b.occurrence || a.name.localeCompare(b.name));

  calendarMonthLabel.textContent = monthLabel;
  calendarGrid.setAttribute("aria-label", `${monthLabel} calendar`);
  const eventsByDay = new Map();
  monthEvents.forEach((item) => {
    const key = toISODate(item.occurrence);
    if (!eventsByDay.has(key)) eventsByDay.set(key, []);
    eventsByDay.get(key).push(item);
  });

  const firstDay = new Date(year, month, 1);
  const gridStart = new Date(year, month, 1 - firstDay.getDay());
  calendarGrid.innerHTML = Array.from({ length: 6 }, (_, weekIndex) => {
    const cells = Array.from({ length: 7 }, (_, dayIndex) => {
      const index = weekIndex * 7 + dayIndex;
      const day = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + index);
      const key = toISODate(day);
      const dayEvents = eventsByDay.get(key) || [];
      const classes = [
        "calendar-cell",
        day.getMonth() === month ? "" : "outside-month",
        key === todayKey ? "is-today" : ""
      ].filter(Boolean).join(" ");
      const eventButtons = dayEvents.slice(0, 3).map((item) => `
        <button class="calendar-event ${item.type}" type="button" data-event-id="${safeText(item.id)}" aria-label="Edit ${safeText(item.name)}">
          ${safeText(item.name)}
        </button>`).join("");
      const moreEvents = dayEvents.length > 3 ? `<span class="calendar-more">+${dayEvents.length - 3} more</span>` : "";
      return `
        <div class="${classes}" role="gridcell" aria-label="${formatDateDMY(day)}">
          <button class="calendar-date-button" type="button" data-date="${key}" aria-label="Add a date on ${formatDateDMY(day)}">${day.getDate()}</button>
          <div class="calendar-events">${eventButtons}${moreEvents}</div>
        </div>`;
    }).join("");
    return `<div class="calendar-week" role="row">${cells}</div>`;
  }).join("");

  if (monthEvents.length === 0) {
    const emptyMessage = dates.length === 0
      ? query
        ? "Add a date first, then search names, notes, or warranty details."
        : "Add a date to see it in your calendar."
      : query
        ? "No dates match your search this month."
        : "No saved dates this month.";
    calendarAgenda.innerHTML = `<p class="calendar-empty">${emptyMessage}</p>`;
  } else {
    calendarAgenda.innerHTML = [...eventsByDay.entries()].map(([key, dayEvents]) => {
      const date = localDate(key);
      const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(date);
      const eventButtons = dayEvents.map((item) => `
        <button class="calendar-agenda-event" type="button" data-event-id="${safeText(item.id)}">
          <span>${safeText(item.name)}</span>
          <small>${typeNames[item.type]}</small>
        </button>`).join("");
      return `
        <article class="calendar-agenda-day">
          <div class="calendar-agenda-date">
            <span>${weekday}</span>
            <strong>${formatDateDMY(date)}</strong>
          </div>
          <div class="calendar-agenda-events">${eventButtons}</div>
        </article>`;
    }).join("");
  }

  calendarGrid.querySelectorAll(".calendar-date-button").forEach((button) => {
    button.addEventListener("click", () => {
      const selectedDate = button.dataset.date;
      const selected = localDate(selectedDate);
      calendarMonth = new Date(selected.getFullYear(), selected.getMonth(), 1);
      render();
      openDialog(null, selectedDate);
    });
  });
  [calendarGrid, calendarAgenda].forEach((container) => {
    container.querySelectorAll("[data-event-id]").forEach((button) => {
      button.addEventListener("click", () => {
        const item = dates.find((entry) => entry.id === button.dataset.eventId);
        if (item) openDialog(item);
      });
    });
  });
}

function openDialog(item, selectedDate) {
  const isEditing = Boolean(item && item.id);
  editingId = isEditing ? item.id : null;
  form.reset();
  nameError.textContent = "";
  purchaseDateError.textContent = "";
  dateInput.setCustomValidity("");
  purchaseDateInput.setCustomValidity("");
  reminderTimeInput.setCustomValidity("");
  datePickerInput.value = "";
  document.querySelector("#dialog-title").textContent = isEditing ? "Edit this date" : "What should we remember?";
  document.querySelector(".save-button").textContent = isEditing ? "Save changes" : "Save date";
  if (isEditing) {
    nameInput.value = item.name;
    typeInput.value = item.type;
    repeatInput.value = repeatFor(item);
    reminderInput.value = Object.prototype.hasOwnProperty.call(reminderDays, item.reminder) ? item.reminder : "on-day";
    reminderTimeInput.value = /^\d{2}:\d{2}$/.test(item.reminderTime || "") ? item.reminderTime : "05:00";
    setDateFields(item.date);
    noteInput.value = item.note || "";
    purchaseDateInput.value = isValidDate(item.purchaseDate) ? formatDateDMY(localDate(item.purchaseDate)) : "";
    purchaseStoreInput.value = item.purchaseStore || "";
    serialNumberInput.value = item.serialNumber || "";
  } else {
    typeInput.value = "birthday";
    repeatInput.value = "yearly";
    reminderInput.value = "on-day";
    reminderTimeInput.value = "05:00";
    if (selectedDate) setDateFields(selectedDate);
  }
  updateDateHint();
  dialog.showModal();
  nameInput.focus();
}

function updateDateHint() {
  dateHint.textContent = typeInput.value === "birthday"
    ? "Repeats every year. Use the birth year to see their age."
    : typeInput.value === "anniversary"
      ? "Anniversaries repeat every year by default."
      : typeInput.value === "renewal"
        ? "Choose a monthly or yearly renewal schedule."
        : "Choose whether this date repeats.";
  warrantyFields.hidden = typeInput.value !== "warranty";
  repeatInput.disabled = typeInput.value === "birthday";
  if (typeInput.value === "birthday") repeatInput.value = "yearly";
  syncTypePicker();
}

function syncTypePicker() {
  const options = [...typePickerOptions.querySelectorAll("[role=option]")];
  const selected = options.find((option) => option.dataset.value === typeInput.value);
  if (!selected) return;
  typePickerButton.querySelector(".type-picker-value").textContent = selected.textContent;
  options.forEach((option) => {
    const isSelected = option === selected;
    option.setAttribute("aria-selected", String(isSelected));
    option.tabIndex = isSelected ? 0 : -1;
  });
}

function openTypePicker(focusSelected = true) {
  typePickerOptions.hidden = false;
  typePickerButton.setAttribute("aria-expanded", "true");
  if (focusSelected) {
    const selected = typePickerOptions.querySelector(`[data-value="${typeInput.value}"]`);
    if (selected) selected.focus();
  }
}

function closeTypePicker(returnFocus = false) {
  if (typePickerOptions.hidden) return;
  typePickerOptions.hidden = true;
  typePickerButton.setAttribute("aria-expanded", "false");
  if (returnFocus) typePickerButton.focus();
}

function selectDateType(option) {
  typeInput.value = option.dataset.value;
  typeInput.dispatchEvent(new Event("change", { bubbles: true }));
  closeTypePicker(true);
}

function deleteDate(item) {
  if (!window.confirm(`Delete "${item.name}"?`)) return;
  const previous = dates;
  dates = dates.filter((entry) => entry.id !== item.id);
  if (!persistDates()) dates = previous;
  render();
}

function clearAllDates() {
  if (dates.length === 0) return;
  if (!window.confirm("Clear all saved dates? This cannot be undone.")) return;
  const previous = dates;
  dates = [];
  if (!persistDates()) {
    dates = previous;
    return;
  }
  render();
  showToast("All dates cleared.");
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("visible"), 3200);
}

function escapeICal(value) {
  return value.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

function icalDate(date) {
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;
}

function foldLine(line) {
  const chunks = [];
  let chunk = "";
  let byteLength = 0;
  for (const character of line) {
    const size = new TextEncoder().encode(character).length;
    if (byteLength + size > 73) {
      chunks.push(chunk);
      chunk = ` ${character}`;
      byteLength = 1 + size;
    } else {
      chunk += character;
      byteLength += size;
    }
  }
  chunks.push(chunk);
  return chunks.join("\r\n");
}

function exportCalendar() {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const events = dates.map((item) => {
    const start = localDate(item.date);
    const nextDay = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
    const lines = [
      "BEGIN:VEVENT",
      `UID:${item.id}@remember-me.local`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icalDate(start)}`,
      `DTEND;VALUE=DATE:${icalDate(nextDay)}`,
      `SUMMARY:${escapeICal(item.name)}`,
      `CATEGORIES:${item.type.toUpperCase()}`
    ];
    if (item.note) lines.push(`DESCRIPTION:${escapeICal(item.note)}`);
    const repeat = repeatFor(item);
    if (repeat === "monthly") lines.push("RRULE:FREQ=MONTHLY");
    if (repeat === "yearly") {
      const leapDay = start.getMonth() === 1 && start.getDate() === 29;
      lines.push(leapDay
        ? "RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1"
        : "RRULE:FREQ=YEARLY");
    }
    lines.push(`X-REMEMBER-ME-REPEAT:${repeat}`);
    if (item.purchaseDate) lines.push(`X-REMEMBER-ME-PURCHASE-DATE:${item.purchaseDate}`);
    if (item.purchaseStore) lines.push(`X-REMEMBER-ME-PURCHASE-STORE:${escapeICal(item.purchaseStore)}`);
    if (item.serialNumber) lines.push(`X-REMEMBER-ME-SERIAL-NUMBER:${escapeICal(item.serialNumber)}`);
    const trigger = reminderTrigger(item.reminder, item.reminderTime || "05:00");
    lines.push(
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeICal(item.name)}`,
      `TRIGGER:${trigger}`,
      "END:VALARM"
    );
    lines.push("END:VEVENT");
    return lines.map(foldLine).join("\r\n");
  });
  const content = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Remember Me//Dates//EN", "CALSCALE:GREGORIAN", ...events, "END:VCALENDAR"].join("\r\n") + "\r\n";
  const blob = new Blob([content], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "remember-me-dates.ics";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  try { localStorage.setItem(BACKUP_KEY, toISODate(new Date())); } catch (error) { console.error(error); }
  showBackupStatus();
  showToast("Backup file downloaded. Open it to add the dates to your calendar.");
}

async function importCalendar(file) {
  if (!file.name.toLowerCase().endsWith(".ics")) {
    showToast("Choose an .ics calendar file.");
    return;
  }
  if (file.size > 1000000) {
    showToast("Choose an .ics file smaller than 1 MB.");
    return;
  }

  let content;
  try {
    content = await file.text();
  } catch (error) {
    console.error("Could not read the selected calendar file.", error);
    showToast("Couldn't read that calendar file.");
    return;
  }

  let parsed;
  try {
    parsed = parseCalendar(content);
  } catch (error) {
    showToast(error.message);
    return;
  }

  const keyOf = (item) => JSON.stringify([item.name, item.type, item.date]);
  const known = new Set(dates.map(keyOf));
  const valid = parsed.events.filter(Boolean);
  const imported = valid.filter((event) => !known.has(keyOf(event))).map((event) => ({ id: createId(), ...event }));
  if (valid.length && !imported.length) {
    showToast("Those dates are already on your list.");
    return;
  }
  if (imported.length === 0) {
    showToast("No valid dates found. Each event needs a title and date.");
    return;
  }

  const previous = dates;
  dates = [...dates, ...imported];
  if (!persistDates()) {
    dates = previous;
    return;
  }

  render();
  const skipped = parsed.skipped ? ` ${parsed.skipped} invalid event${parsed.skipped === 1 ? " was" : "s were"} skipped.` : "";
  showToast(`${imported.length} date${imported.length === 1 ? "" : "s"} imported.${skipped} Existing dates were kept.`);
}

function showBackupStatus() {
  let last = null;
  try { last = localStorage.getItem(BACKUP_KEY); } catch (error) { console.error(error); }
  document.querySelector("#backup-status").textContent = isValidDate(last)
    ? `Last backup: ${longDate(localDate(last))}.`
    : "No backup yet.";
}

const themeButton = document.querySelector("#theme-button");
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  themeButton.title = theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
  themeButton.setAttribute("aria-label", themeButton.title);
  document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#1b1918" : "#fbf8f4";
}
let savedTheme = "dark";
try { savedTheme = localStorage.getItem(THEME_KEY) || "dark"; } catch (error) { console.error(error); }
applyTheme(savedTheme);
themeButton.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(next);
  try { localStorage.setItem(THEME_KEY, next); } catch (error) { console.error(error); }
});
showBackupStatus();
document.querySelector("#hero-add-button").addEventListener("click", () => openDialog());
document.querySelector("#clear-all-button").addEventListener("click", clearAllDates);
document.querySelector(".close-button").addEventListener("click", () => dialog.close());
document.querySelector(".cancel-button").addEventListener("click", () => dialog.close());
document.querySelector("#export-button").addEventListener("click", exportCalendar);
importButton.addEventListener("click", () => importInput.click());
document.querySelector("#previous-month").addEventListener("click", () => {
  calendarMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1);
  render();
});
document.querySelector("#next-month").addEventListener("click", () => {
  calendarMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1);
  render();
});
document.querySelector("#current-month").addEventListener("click", () => {
  const today = new Date();
  calendarMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  render();
});
importInput.addEventListener("change", async () => {
  const file = importInput.files[0];
  importInput.value = "";
  if (file) await importCalendar(file);
});
document.querySelectorAll(".filter-link").forEach((button) => {
  button.addEventListener("click", () => {
    activeFilter = button.dataset.filter;
    document.querySelectorAll(".filter-link").forEach((filterButton) => {
      const selected = filterButton === button;
      filterButton.classList.toggle("selected", selected);
      filterButton.setAttribute("aria-pressed", String(selected));
    });
    render();
  });
});
sortOrder.addEventListener("change", () => {
  activeSort = sortOrder.value;
  render();
});
typePickerButton.addEventListener("click", () => {
  if (typePickerOptions.hidden) openTypePicker();
  else closeTypePicker();
});
typePickerButton.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeTypePicker();
    return;
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
  event.preventDefault();
  openTypePicker(false);
  const options = [...typePickerOptions.querySelectorAll("[role=option]")];
  if (event.key === "Home") options[0].focus();
  else if (event.key === "End") options[options.length - 1].focus();
  else {
    const selected = typePickerOptions.querySelector(`[data-value="${typeInput.value}"]`);
    if (selected) selected.focus();
  }
});
typePickerOptions.querySelectorAll("[role=option]").forEach((option) => {
  option.addEventListener("click", () => selectDateType(option));
  option.addEventListener("keydown", (event) => {
    const options = [...typePickerOptions.querySelectorAll("[role=option]")];
    const index = options.indexOf(option);
    let targetIndex = index;
    if (event.key === "ArrowDown") targetIndex = (index + 1) % options.length;
    else if (event.key === "ArrowUp") targetIndex = (index - 1 + options.length) % options.length;
    else if (event.key === "Home") targetIndex = 0;
    else if (event.key === "End") targetIndex = options.length - 1;
    else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      selectDateType(option);
      return;
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeTypePicker(true);
      return;
    } else {
      return;
    }
    event.preventDefault();
    options[targetIndex].focus();
  });
});
document.addEventListener("pointerdown", (event) => {
  if (!typePicker.contains(event.target)) closeTypePicker();
});
document.addEventListener("focusin", (event) => {
  if (!typePicker.contains(event.target)) closeTypePicker();
});
typeInput.addEventListener("change", updateDateHint);
typeInput.addEventListener("change", () => {
  repeatInput.value = {
    birthday: "yearly",
    anniversary: "yearly",
    renewal: "monthly"
  }[typeInput.value] || "none";
});
searchInput.addEventListener("input", render);
dateInput.addEventListener("input", () => {
  dateInput.setCustomValidity("");
  datePickerInput.value = parseDateDMY(dateInput.value) || "";
});
purchaseDateInput.addEventListener("input", () => {
  purchaseDateInput.setCustomValidity("");
  purchaseDateError.textContent = "";
});
reminderTimeInput.addEventListener("input", () => reminderTimeInput.setCustomValidity(""));
datePickerInput.addEventListener("change", () => {
  if (datePickerInput.value) dateInput.value = formatDateDMY(localDate(datePickerInput.value));
  dateInput.setCustomValidity("");
});

document.querySelectorAll(".view-button").forEach((button) => {
  button.addEventListener("click", () => {
    if (activeView === button.dataset.view) return;
    activeView = button.dataset.view;
    document.querySelectorAll(".view-button").forEach((viewButton) => {
      const active = viewButton === button;
      viewButton.classList.toggle("active", active);
      viewButton.setAttribute("aria-pressed", String(active));
    });
    document.querySelector("#dates-heading").textContent = activeView === "upcoming"
      ? "Coming up"
      : activeView === "all"
        ? "All your dates"
        : "Calendar";
    render();
    animateViewChange();
  });
});

function animateViewChange() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const targets = [calendarToolbar, calendarWeekdays, calendarGrid, calendarAgenda, list]
    .filter((element) => !element.hidden && getComputedStyle(element).display !== "none");
  [calendarToolbar, calendarWeekdays, calendarGrid, calendarAgenda, list]
    .forEach((element) => element.classList.remove("view-enter"));
  window.clearTimeout(viewAnimationTimer);
  targets.forEach((element, index) => {
    element.style.setProperty("--view-stagger", `${index * 24}ms`);
    void element.offsetWidth;
    element.classList.add("view-enter");
  });
  viewAnimationTimer = window.setTimeout(() => {
    targets.forEach((element) => {
      element.classList.remove("view-enter");
      element.style.removeProperty("--view-stagger");
    });
  }, 360);
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  nameError.textContent = "";
  const name = nameInput.value.trim();
  const date = parseDateDMY(dateInput.value);
  const purchaseDateText = purchaseDateInput.value.trim();
  const purchaseDate = purchaseDateText ? parseDateDMY(purchaseDateText) : "";
  if (!name) {
    nameError.textContent = "Add a name for this date.";
    nameInput.focus();
    return;
  }
  if (!date) {
    dateInput.setCustomValidity("Enter a valid date as DD/MM/YYYY.");
    dateInput.reportValidity();
    dateInput.addEventListener("input", () => dateInput.setCustomValidity(""), { once: true });
    return;
  }
  if (typeInput.value === "warranty" && purchaseDateText && !purchaseDate) {
    purchaseDateError.textContent = "Enter a valid purchase date as DD/MM/YYYY.";
    purchaseDateInput.setCustomValidity("Enter a valid purchase date as DD/MM/YYYY.");
    purchaseDateInput.reportValidity();
    return;
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(reminderTimeInput.value)) {
    reminderTimeInput.setCustomValidity("Choose a valid reminder time.");
    reminderTimeInput.reportValidity();
    return;
  }
  const previous = dates;
  const existing = dates.find((item) => item.id === editingId);
  const record = {
    id: editingId || createId(),
    name,
    type: typeInput.value,
    date,
    repeat: typeInput.value === "birthday" ? "yearly" : repeatInput.value,
    reminder: reminderInput.value,
    reminderTime: reminderTimeInput.value,
    purchaseDate: typeInput.value === "warranty" ? purchaseDate : "",
    purchaseStore: typeInput.value === "warranty" ? purchaseStoreInput.value.trim() : "",
    serialNumber: typeInput.value === "warranty" ? serialNumberInput.value.trim() : "",
    note: noteInput.value.trim()
  };
  dates = existing ? dates.map((item) => item.id === editingId ? record : item) : [...dates, record];
  if (!persistDates()) {
    dates = previous;
    return;
  }
  dialog.close();
  render();
  showToast(existing ? "Date updated." : "Date saved.");
});

dialog.addEventListener("click", (event) => {
  if (event.target === dialog) dialog.close();
});

render();

document.querySelectorAll("[data-guide]").forEach((link) => {
  link.addEventListener("click", () => {
    const action = link.dataset.guide;
    if (action === "add") openDialog();
    if (action === "view") document.querySelector(".dates-section").scrollIntoView({ behavior: "smooth" });
    if (action === "backup") {
      if (dates.length) exportCalendar();
      else showToast("Add a date first.");
    }
  });
});