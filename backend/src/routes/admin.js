// MODIFIED: backend/src/routes/admin.js
// Now protected by requireAuth + requireAdmin (applied in server.js).
// Uses the cached sheet reader, validates review input, and passes
// rejection notes through to Apps Script.
//
// Added: /schema-drafts (list pending schema drafts from Supabase) and
// /schema-drafts/review (approve/reject a draft) — these power the admin
// side of the Extract Metadata flow, separate from the sheet-based
// Approved/Rejected task review above.

const express = require("express");
const fs = require("fs");
const { readSheetRows, invalidateSheetCache } = require("../config/sheetData");
const { supabaseAdmin } = require("../middleware/auth");
const { getTableForCategory } = require("../config/categoryTables");
const { ensureLocalTemplate } = require("../config/driveFiles");
const router = express.Router();

// Bucket the approved PPTX itself gets copied into on approval — parallel
// to templates.js's "template-previews" bucket for the cover image.
const TEMPLATE_FILES_BUCKET = "template-files";

router.get("/overview", async (req, res, next) => {
  try {
    const rows = await readSheetRows();
    const [, ...data] = rows;

    const globalStats = {
      totalFiles: data.length,
      unassigned: 0,
      assigned: 0,
      submitted: 0,
      inReview: 0,
      approved: 0,
      rejected: 0,
    };

    const contributorMap = {};

    data.forEach((row) => {
      const status = row[10] || "Unassigned";
      const assignedTo = row[8];

      if (status === "Unassigned") globalStats.unassigned++;
      else if (status === "Assigned") globalStats.assigned++;
      else if (status === "Submitted") globalStats.submitted++;
      else if (status === "In Review") globalStats.inReview++;
      else if (status === "Approved") globalStats.approved++;
      else if (status === "Rejected") globalStats.rejected++;

      if (assignedTo) {
        if (!contributorMap[assignedTo]) {
          contributorMap[assignedTo] = {
            email: assignedTo,
            total: 0,
            assigned: 0,
            submitted: 0,
            inReview: 0,
            approved: 0,
            rejected: 0,
          };
        }
        const c = contributorMap[assignedTo];
        c.total++;
        if (status === "Assigned") c.assigned++;
        else if (status === "Submitted") c.submitted++;
        else if (status === "In Review") c.inReview++;
        else if (status === "Approved") c.approved++;
        else if (status === "Rejected") c.rejected++;
      }
    });

    const contributors = Object.values(contributorMap).sort((a, b) => b.total - a.total);

    res.json({ success: true, globalStats, contributors });
  } catch (err) {
    next(err);
  }
});

router.get("/pending", async (req, res, next) => {
  try {
    const rows = await readSheetRows();
    const [, ...data] = rows;

    const pending = data
      .filter((row) => row[10] === "Submitted" || row[10] === "In Review")
      .map((row) => ({
        fileId: row[0],
        category: row[1],
        fileName: row[2],
        driveLink: row[3],
        folder: row[4],
        assignedTo: row[8],
        submittedAt: row[11],
        submissionStatus: row[10],
      }));

    res.json({ success: true, tasks: pending });
  } catch (err) {
    next(err);
  }
});

router.post("/review", async (req, res, next) => {
  try {
    const { fileId, decision, notes } = req.body;

    if (!fileId || typeof fileId !== "string" || fileId.length > 200) {
      return res.status(400).json({ success: false, error: "Invalid fileId" });
    }
    if (!["Approved", "Rejected"].includes(decision)) {
      return res.status(400).json({ success: false, error: "Decision must be Approved or Rejected" });
    }
    const safeNotes = String(notes || "").slice(0, 500);
    if (decision === "Rejected" && !safeNotes.trim()) {
      return res.status(400).json({ success: false, error: "A reason is required when rejecting" });
    }

    // MODIFIED: on approval, publish the submitted schema draft into the
    // template's live per-category table BEFORE flipping the sheet status
    // to "Approved". This is the route the Approve button actually calls
    // (frontend's reviewTask() -> POST /api/admin/review) — the separate
    // /schema-drafts/review route below is never invoked from the
    // frontend, so publishing needed to happen here instead.
    //
    // If publish fails, we deliberately do NOT flip the sheet status
    // either (the function returns/throws before reaching the Apps
    // Script call) — better to leave a task stuck as "Submitted"/"In
    // Review" so it's still visible as needing attention, than to mark it
    // "Approved" while nothing is actually live for customers.
    if (decision === "Approved") {
      const rows = await readSheetRows();
      const [, ...sheetData] = rows;
      const row = sheetData.find((r) => r[0] === fileId);
      if (!row) {
        return res.status(404).json({ success: false, error: "Template not found in inventory" });
      }
      const category = row[1];
      const fileName = row[2];
      const driveLink = row[3];

      const table = getTableForCategory(category);
      if (!table) {
        return res.status(422).json({
          success: false,
          error: `No live table configured for category "${category}". Add it to categoryTables.js.`,
        });
      }

      // Most recently updated draft for this file, regardless of which
      // contributor wrote it — same pattern templates.js's admin branch
      // of GET /schema/:fileId already uses.
      const { data: draft, error: draftError } = await supabaseAdmin
        .from("task_schema_drafts")
        .select("schema, contributor_id")
        .eq("file_id", fileId)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (draftError) throw draftError;
      if (!draft) {
        return res.status(422).json({
          success: false,
          error: "No submitted metadata found for this template — nothing to publish. Extract Metadata must be completed and submitted before approving.",
        });
      }

      let schemaObj = draft.schema;
      if (typeof schemaObj === "string") {
        try {
          schemaObj = JSON.parse(schemaObj);
        } catch {
          schemaObj = null;
        }
      }

      const previewImageUrl = schemaObj?.previewImage?.url;
      if (!previewImageUrl) {
        return res.status(422).json({
          success: false,
          error: "No preview image found on the submitted draft — the contributor must upload one before this can be approved.",
        });
      }

      // Copy the approved PPTX itself into Supabase Storage (template-files)
      // rather than continuing to point download_url at the original Drive
      // link — same reasoning as the preview-image bucket: a stable,
      // publicly-servable URL instead of a Drive link that can change
      // permissions/location later.
      let pptxPublicUrl;
      try {
        const localPath = await ensureLocalTemplate(fileId, driveLink, fileName);
        const pptxBuffer = fs.readFileSync(localPath);
        const safeCategory = String(category || "").trim() || "Uncategorized";
        const pptxStoragePath = `${safeCategory}/${fileId}.pptx`;

        const { error: pptxUploadError } = await supabaseAdmin.storage
          .from(TEMPLATE_FILES_BUCKET)
          .upload(pptxStoragePath, pptxBuffer, {
            contentType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            upsert: true,
          });
        if (pptxUploadError) throw pptxUploadError;

        const { data: pptxUrlData } = supabaseAdmin.storage
          .from(TEMPLATE_FILES_BUCKET)
          .getPublicUrl(pptxStoragePath);
        pptxPublicUrl = pptxUrlData.publicUrl;
      } catch (uploadErr) {
        console.error("admin/review: failed to publish PPTX to Storage:", uploadErr.message);
        return res.status(502).json({
          success: false,
          error: "Could not upload the approved file to Storage. Try again.",
        });
      }

      // Only the placeholder schema belongs in the `schema` column —
      // previewImage is its own dedicated preview_image column above, not
      // part of the published schema payload.
      const { error: publishError } = await supabaseAdmin.from(table).insert({
        title: fileName,
        category,
        preview_image: previewImageUrl,
        download_url: pptxPublicUrl,
        tags: "",
        schema: schemaObj?.placeholders || {},
        file_type: "pptx",
      });

      if (publishError) throw publishError;

      const { error: statusError } = await supabaseAdmin
        .from("task_schema_drafts")
        .update({ status: "approved", updated_at: new Date().toISOString() })
        .eq("file_id", fileId)
        .eq("contributor_id", draft.contributor_id);

      if (statusError) throw statusError;
    }

    const url = `${process.env.APPS_SCRIPT_URL}?secret=${process.env.APPS_SCRIPT_SECRET}&action=reviewTask&fileId=${encodeURIComponent(fileId)}&decision=${encodeURIComponent(decision)}&notes=${encodeURIComponent(safeNotes)}`;
    const result = await (await fetch(url)).json();
    invalidateSheetCache();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// ── Schema drafts pending review (Extract Metadata flow) ─────────────────
router.get("/schema-drafts", async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from("task_schema_drafts")
      .select("file_id, contributor_id, schema, status, updated_at")
      .eq("status", "pending_review")
      .order("updated_at", { ascending: false });

    if (error) throw error;

    // Enrich with fileName/category from the sheet so the admin UI doesn't
    // need a second round trip.
    const rows = await readSheetRows();
    const [, ...sheetData] = rows;
    const byFileId = Object.fromEntries(sheetData.map((r) => [r[0], r]));

    const drafts = data.map((d) => {
      const row = byFileId[d.file_id];
      return {
        fileId: d.file_id,
        contributorId: d.contributor_id,
        schema: d.schema,
        status: d.status,
        updatedAt: d.updated_at,
        fileName: row?.[2] || d.file_id,
        category: row?.[1] || "",
        driveLink: row?.[3] || "",
      };
    });

    res.json({ success: true, drafts });
  } catch (err) {
    next(err);
  }
});

router.post("/schema-drafts/review", async (req, res, next) => {
  try {
    const { fileId, contributorId, decision } = req.body;

    if (!fileId || typeof fileId !== "string" || fileId.length > 200) {
      return res.status(400).json({ success: false, error: "Invalid fileId" });
    }
    if (!contributorId || typeof contributorId !== "string") {
      return res.status(400).json({ success: false, error: "Invalid contributorId" });
    }
    if (!["approved", "rejected"].includes(decision)) {
      return res.status(400).json({ success: false, error: "Decision must be approved or rejected" });
    }

    const { error } = await supabaseAdmin
      .from("task_schema_drafts")
      .update({ status: decision, updated_at: new Date().toISOString() })
      .eq("file_id", fileId)
      .eq("contributor_id", contributorId);

    if (error) throw error;

    // MODIFIED: publishing into the live per-category table now happens
    // in POST /review above (that's the route the Approve button in
    // admin/page.jsx actually calls — frontend's reviewSchemaDraft(),
    // which posts here, is currently unused/dead code). This route just
    // flips task_schema_drafts.status and does nothing else. If you want
    // Extract Metadata review to go through THIS endpoint instead (e.g.
    // if it's meant to be a separate step from the sheet-based
    // Approved/Rejected review above), say so and I'll move the publish
    // logic here and call reviewSchemaDraft() from the frontend instead.

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;