// MODIFIED: backend/src/routes/sync.js
// Admin-only (enforced in server.js). Invalidates the sheet cache after
// syncing so the dashboard immediately shows fresh data.

const express = require("express");
const { invalidateSheetCache } = require("../config/sheetData");
const router = express.Router();

router.post("/", async (req, res, next) => {
  try {
    const url = `${process.env.APPS_SCRIPT_URL}?secret=${process.env.APPS_SCRIPT_SECRET}`;
    const response = await fetch(url);
    const result = await response.json();

    if (!result.success) {
      return res.status(502).json({ success: false, error: "Sync failed. Try again." });
    }

    invalidateSheetCache();
    res.json({ success: true, message: "Inventory synced", timestamp: result.timestamp });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
