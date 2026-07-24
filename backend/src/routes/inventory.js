// MODIFIED: backend/src/routes/inventory.js
// Uses the cached sheet reader; no raw err.message leaked to clients.

const express = require("express");
const { readSheetRows } = require("../config/sheetData");
const router = express.Router();

router.get("/", async (req, res, next) => {
  try {
    const rows = await readSheetRows();
    const [, ...data] = rows;

    const inventory = data.map((row) => ({
      fileId: row[0] || "",
      category: row[1] || "",
      fileName: row[2] || "",
      driveLink: row[3] || "",
      folder: row[4] || "",
      lastModified: row[5] || "",
      size: row[6] || "",
      status: row[7] || "",
    }));

    res.json({ success: true, count: inventory.length, data: inventory });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
