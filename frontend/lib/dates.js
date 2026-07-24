// NEW FILE: frontend/lib/dates.js
// Fixes the wrong "176 days ago" issue.
//
// Why it was wrong: your sheet stores dates as dd/mm/yyyy (e.g. 02/07/2026
// = 2 July). JavaScript's new Date("02/07/2026") reads it as mm/dd/yyyy
// (7 February), so a task submitted today looked ~5 months old.
//
// This parser treats d/m/yyyy as day-first (with a swap safeguard if the
// month slot is > 12), supports optional time with AM/PM, and falls back
// to normal ISO parsing for anything else.

export function parseSheetDate(value) {
  if (!value) return null;
  if (value instanceof Date) return isNaN(value) ? null : value;

  const s = String(value).trim();

  // Matches: 2/7/2026, 02-07-2026, 02/07/2026 17:30, 02/07/2026 5:30:12 PM
  const m = s.match(
    /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$/i
  );

  if (m) {
    let day = +m[1];
    let month = +m[2];
    const year = +m[3];
    let hour = +(m[4] || 0);
    const min = +(m[5] || 0);
    const sec = +(m[6] || 0);
    const ampm = m[7];

    // Sheet format is dd/mm/yyyy. If the "month" slot is impossible (>12)
    // the string was actually mm/dd — swap to recover.
    if (month > 12 && day <= 12) {
      const t = day;
      day = month;
      month = t;
    }

    if (ampm) {
      const up = ampm.toUpperCase();
      if (up === "PM" && hour < 12) hour += 12;
      if (up === "AM" && hour === 12) hour = 0;
    }

    const date = new Date(year, month - 1, day, hour, min, sec);
    return isNaN(date) ? null : date;
  }

  // ISO strings ("2026-07-02T12:00:00Z") and anything else Date understands
  const fallback = new Date(s);
  return isNaN(fallback) ? null : fallback;
}

export function timeAgo(value) {
  const d = parseSheetDate(value);
  if (!d) return null;

  const diffMs = Date.now() - d.getTime();
  if (diffMs < 60 * 1000) return "just now"; // includes tiny clock skew

  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `${mins}m ago`;

  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;

  const days = Math.floor(hrs / 24);
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;

  const months = Math.floor(days / 30);
  if (months < 12) return months === 1 ? "1 month ago" : `${months} months ago`;

  const years = Math.floor(months / 12);
  return years === 1 ? "1 year ago" : `${years} years ago`;
}
