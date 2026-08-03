// MODIFIED: backend/src/config/sheetData.js
// One place to read the sheet, with a short in-memory cache so the
// dashboard doesn't hit the Google Sheets API on every single request.
//
// CHANGED: readSheetRows() now serves stale-while-revalidate. Previously,
// once the 20s TTL expired, the very next caller blocked on a full live
// Sheets API round trip before getting a response — that's the "dashboard
// takes a while to load" symptom. Now: if we have ANY cached rows (even
// expired ones), we return them immediately and kick off a background
// refresh that updates the cache for the *next* request. The only time a
// request actually blocks on a live Sheets read is the very first call
// after the server boots (cache is genuinely empty) — every request after
// that is instant regardless of TTL.
//
// ADDED: patchCachedRow(fileId, colUpdates) — lets a write action (like
// assigning a task) update the in-memory cache directly with the columns
// it already knows changed, instead of calling invalidateSheetCache() and
// forcing the next read to go live. This is what removes the second
// network round trip from the "Request Task" flow (see routes/tasks.js).
//
// invalidateSheetCache() is kept as-is (hard wipe) for actions where
// correctness matters more than latency and we don't know exactly what
// changed server-side (e.g. /api/sync, which can touch any number of
// rows via Apps Script).

const { getSheetsClient } = require("./googleAuth");

const CACHE_TTL_MS = 20 * 1000; // 20 seconds
let cache = { rows: null, expires: 0 };
let inflight = null;

async function fetchFreshRows() {
  const sheets = getSheetsClient();
  const result = await sheets.spreadsheets.values.get({
    spreadsheetId: process.env.SHEET_ID,
    range: `${process.env.SHEET_NAME}!A:M`,
  });
  const rows = result.data.values || [];
  cache = { rows, expires: Date.now() + CACHE_TTL_MS };
  return rows;
}

async function readSheetRows() {
  const now = Date.now();

  // Warm and fresh — instant, no network call at all.
  if (cache.rows && cache.expires > now) return cache.rows;

  // Warm but stale — serve what we have immediately, refresh in the
  // background for next time. The user never waits on this.
  if (cache.rows) {
    if (!inflight) {
      inflight = fetchFreshRows()
        .catch((err) => {
          // Background refresh failed — keep serving the stale rows
          // rather than throwing for a request that isn't even waiting
          // on this promise. Extend the stale window briefly so we don't
          // hammer the Sheets API on every single request while it's down.
          console.error("sheetData: background refresh failed:", err.message);
          cache = { ...cache, expires: Date.now() + 5000 };
        })
        .finally(() => {
          inflight = null;
        });
    }
    return cache.rows;
  }

  // Cold cache (first request since boot, or a hard invalidate just
  // happened) — nothing to serve yet, this one genuinely has to wait.
  if (inflight) return inflight;
  inflight = fetchFreshRows().finally(() => {
    inflight = null;
  });
  return inflight;
}

function invalidateSheetCache() {
  cache = { rows: null, expires: 0 };
}

// Mutates specific columns of one cached row in place and treats the
// cache as fresh again — used right after a write action whose exact
// effect on the sheet we already know (e.g. "this fileId is now Assigned
// to this email"), so we don't have to wait on a live re-read to reflect
// it. Returns the patched row, or null if there was no warm cache to
// patch (caller should fall back to invalidateSheetCache() in that case).
//
// colUpdates is a { [columnIndex]: value } map, e.g. { 8: email, 9: now,
// 10: "Assigned" } to match mapTask()'s column layout in routes/tasks.js.
function patchCachedRow(fileId, colUpdates) {
  if (!cache.rows) return null;

  const idx = cache.rows.findIndex((r) => r[0] === fileId);
  if (idx === -1) return null;

  const patchedRow = [...cache.rows[idx]];
  for (const [col, value] of Object.entries(colUpdates)) {
    patchedRow[Number(col)] = value;
  }

  const newRows = [...cache.rows];
  newRows[idx] = patchedRow;
  cache = { rows: newRows, expires: Date.now() + CACHE_TTL_MS };

  return patchedRow;
}

module.exports = { readSheetRows, invalidateSheetCache, patchCachedRow };