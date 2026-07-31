// MODIFIED: backend/src/routes/sync.js
// Admin-only (enforced in server.js). Invalidates the sheet cache after
// syncing so the dashboard immediately shows fresh data.

const express = require("express");
const { invalidateSheetCache } = require("../config/sheetData");
// Ensure `fetch` is available in older Node versions (Node < 18).
const fetchImpl = global.fetch || require("cross-fetch");
const router = express.Router();

router.post("/", async (req, res, next) => {
  try {
    const url = `${process.env.APPS_SCRIPT_URL}?secret=${process.env.APPS_SCRIPT_SECRET}`;
    const response = await fetchImpl(url);
    const result = await response.json().catch(() => null);

    if (!result) {
      return res.status(502).json({ success: false, error: "Empty response from apps script" });
    }

    if (!result.success) {
      return res.status(502).json({ success: false, error: result.error || "Sync failed. Try again." });
    }

    invalidateSheetCache();
    res.json({ success: true, message: "Inventory synced", timestamp: result.timestamp });
  } catch (err) {
    console.error("/api/sync error:", err);
    res.status(500).json({ success: false, error: err.message || "Something went wrong" });
  }
});

module.exports = router;
