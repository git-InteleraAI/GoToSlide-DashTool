// NEW FILE: backend/src/config/sheetData.js
// One place to read the sheet, with a short in-memory cache so the
// dashboard doesn't hit the Google Sheets API on every single request.
// Cache is invalidated after any write action (sync / request / submit / review).

const { getSheetsClient } = require("./googleAuth");

const CACHE_TTL_MS = 20 * 1000; // 20 seconds
let cache = { rows: null, expires: 0 };
let inflight = null;

async function readSheetRows() {
  const now = Date.now();
  if (cache.rows && cache.expires > now) return cache.rows;

  // De-duplicate concurrent reads (e.g. overview + pending fired together)
  if (inflight) return inflight;

  inflight = (async () => {
    try {
      const sheets = getSheetsClient();
      const result = await sheets.spreadsheets.values.get({
        spreadsheetId: process.env.SHEET_ID,
        range: `${process.env.SHEET_NAME}!A:M`,
      });
      const rows = result.data.values || [];
      cache = { rows, expires: Date.now() + CACHE_TTL_MS };
      return rows;
    } finally {
      inflight = null;
    }
  })();

  return inflight;
}

function invalidateSheetCache() {
  cache = { rows: null, expires: 0 };
}

module.exports = { readSheetRows, invalidateSheetCache };
