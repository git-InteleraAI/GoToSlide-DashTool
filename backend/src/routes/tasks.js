// CLEANED: backend/src/routes/tasks.js
// Key security fix: the email now comes from the verified JWT (req.user.email),
// never from the query string or body — nobody can read or act on someone
// else's tasks. Also: uses the cached sheet reader and validates ownership
// before submit.
//
// REMOVED (dead code, unreachable from the frontend — all four were fully
// duplicated and actually live in routes/templates.js instead, which is
// what frontend/lib/api.js calls):
//   - POST /detect-placeholders  (wrote nothing anyone could see)
//   - POST /generate-preview     (wrote to backend/tmp/previews, which was
//                                  never mounted as a static route, so the
//                                  resulting image URLs would 404 anyway —
//                                  folder has since been deleted)
//   - GET  /schema/:fileId       (duplicate of templates.js's version)
//   - POST /schema               (duplicate of templates.js's version)
// Also removed with them: requireOwnedTask, runPythonScript, and the
// SCRIPTS_DIR/PREVIEWS_DIR/PYTHON_BIN constants, since nothing else in this
// file used them. Note the removed code also imported a `downloadDriveFile`
// that driveFiles.js never actually exported (it only exports
// ensureLocalTemplate/extractDriveId) — another sign this path was never
// exercised.
//
// MODIFIED (latency fix): POST /request used to call invalidateSheetCache()
// after assigning a task, which forced the frontend's follow-up /mine call
// into a second live Google Sheets round trip before the UI could update —
// two slow external calls back to back on every "Request Task" click. Now
// it patches the in-memory cache directly with the columns we already know
// changed (assignedTo/assignedAt/submissionStatus) and returns the newly
// assigned task inline in the response, so the frontend can update its UI
// immediately with zero extra round trips. Falls back to the old
// invalidate-and-refetch behavior only if the cache was cold or the Apps
// Script response didn't include a fileId to patch.

const express = require("express");
const { readSheetRows, invalidateSheetCache, patchCachedRow } = require("../config/sheetData");
const router = express.Router();

const APPS_SCRIPT_BASE = process.env.APPS_SCRIPT_URL;
const SECRET = process.env.APPS_SCRIPT_SECRET;

function mapTask(row) {
  return {
    fileId: row[0],
    category: row[1],
    fileName: row[2],
    driveLink: row[3],
    folder: row[4],
    assignedAt: row[9],
    submissionStatus: row[10] || "Unassigned",
    submittedAt: row[11],
    reviewNotes: row[12],
  };
}

router.get("/mine", async (req, res, next) => {
  try {
    const email = req.user.email; // from verified token — not the client
    const rows = await readSheetRows();
    const [, ...data] = rows;

    const myTasks = data.filter((row) => row[8] === email).map(mapTask);

    const stats = {
      total: myTasks.length,
      pending: myTasks.filter((t) => t.submissionStatus === "Assigned").length,
      submitted: myTasks.filter((t) => t.submissionStatus === "Submitted").length,
      inReview: myTasks.filter((t) => t.submissionStatus === "In Review").length,
      approved: myTasks.filter((t) => t.submissionStatus === "Approved").length,
      rejected: myTasks.filter((t) => t.submissionStatus === "Rejected").length,
    };

    res.json({ success: true, tasks: myTasks, stats });
  } catch (err) {
    next(err);
  }
});

router.post("/request", async (req, res, next) => {
  try {
    const email = req.user.email;
    const url = `${APPS_SCRIPT_BASE}?secret=${SECRET}&action=requestTask&email=${encodeURIComponent(email)}`;
    const result = await (await fetch(url)).json();

    if (!result.success) {
      return res.json(result);
    }

    // Patch the cache in place with the columns we already know changed,
    // instead of invalidating it — this is what lets /mine respond
    // instantly right after this call rather than blocking on a second
    // live Sheets read. Requires Apps Script's requestTask response to
    // include the fileId it just assigned; if it doesn't (or the cache
    // happened to be cold), fall back to the old hard-invalidate so we
    // never risk serving stale/wrong data.
    let assignedTask = null;
    if (result.fileId) {
      const patchedRow = patchCachedRow(result.fileId, {
        8: email,
        9: new Date().toISOString(),
        10: "Assigned",
      });
      if (patchedRow) assignedTask = mapTask(patchedRow);
    }

    if (!assignedTask) {
      invalidateSheetCache();
    }

    res.json({ ...result, task: assignedTask });
  } catch (err) {
    next(err);
  }
});

router.post("/submit", async (req, res, next) => {
  try {
    const email = req.user.email;
    const { fileId, notes } = req.body;

    if (!fileId || typeof fileId !== "string" || fileId.length > 200) {
      return res.status(400).json({ success: false, error: "Invalid fileId" });
    }

    // Ownership check: you can only submit a task assigned to you
    const rows = await readSheetRows();
    const [, ...data] = rows;
    const row = data.find((r) => r[0] === fileId);
    if (!row || row[8] !== email) {
      return res.status(403).json({ success: false, error: "This task isn't assigned to you" });
    }

    const safeNotes = String(notes || "").slice(0, 500);
    const url = `${APPS_SCRIPT_BASE}?secret=${SECRET}&action=submitTask&fileId=${encodeURIComponent(fileId)}&email=${encodeURIComponent(email)}&notes=${encodeURIComponent(safeNotes)}`;
    const result = await (await fetch(url)).json();
    invalidateSheetCache();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

module.exports = router;