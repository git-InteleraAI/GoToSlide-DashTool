// MODIFIED: backend/src/routes/templates.js
// Fix: was writing to a deleted table `template_schemas`. Now uses the
// real table `task_schema_drafts` (file_id, contributor_id, schema,
// status, updated_at), with the correct upsert conflict target so
// re-saving a draft doesn't throw a duplicate-key error.

const express = require("express");
const path = require("path");
const fs = require("fs");
const { execFile } = require("child_process");
const multer = require("multer");
const { readSheetRows } = require("../config/sheetData");
const { ensureLocalTemplate } = require("../config/driveFiles");
const { supabaseAdmin } = require("../middleware/auth");

const router = express.Router();

const PYTHON_BIN =
  process.env.PYTHON_BIN || (process.platform === "win32" ? "python" : "python3");
const SCRIPTS_DIR = path.join(__dirname, "..", "..", "scripts");
const PREVIEWS_DIR =
  process.env.PREVIEWS_DIR || path.join(__dirname, "..", "..", "previews");

fs.mkdirSync(PREVIEWS_DIR, { recursive: true });

// ── Manual preview-image upload (contributor's "Upload your own" option) ──
const PREVIEW_IMAGE_BUCKET = "template-previews";
const ALLOWED_PREVIEW_MIME = new Set(["image/png", "image/jpeg"]);
const MAX_PREVIEW_BYTES = 8 * 1024 * 1024; // 8MB

const previewImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PREVIEW_BYTES },
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_PREVIEW_MIME.has(file.mimetype)) {
      return cb(new Error("Only PNG or JPEG images are allowed"));
    }
    cb(null, true);
  },
});

function runPython(args) {
  return new Promise((resolve, reject) => {
    execFile(
      PYTHON_BIN,
      args,
      { timeout: 120000, maxBuffer: 10 * 1024 * 1024 },
      (err, stdout, stderr) => {
        const out = (stdout || "").trim();
        if (!out) {
          return reject(new Error(stderr?.slice(0, 300) || err?.message || "Python produced no output"));
        }
        try {
          const lines = out.split("\n");
          resolve(JSON.parse(lines[lines.length - 1]));
        } catch {
          reject(new Error("Python returned invalid JSON: " + out.slice(0, 200)));
        }
      }
    );
  });
}

async function assertOwnership(req, fileId) {
  const rows = await readSheetRows();
  const [, ...data] = rows;
  const row = data.find((r) => r[0] === fileId);
  if (!row) {
    const e = new Error("Template not found");
    e.status = 404;
    throw e;
  }
  if (req.userRole !== "admin" && row[8] !== req.user.email) {
    const e = new Error("This task isn't assigned to you");
    e.status = 403;
    throw e;
  }
  return { driveLink: row[3], fileName: row[2], category: row[1] };
}

function cleanOldPreviews() {
  try {
    const cutoff = Date.now() - 60 * 60 * 1000;
    for (const f of fs.readdirSync(PREVIEWS_DIR)) {
      const p = path.join(PREVIEWS_DIR, f);
      if (fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p);
    }
  } catch {}
}

router.post("/detect-placeholders", async (req, res, next) => {
  const callTag = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const routeTotalLabel = `[detect-placeholders] Total [${callTag}]`;
  const extractLabel = `[detect-placeholders] Extract Metadata [${callTag}]`;
  console.time(routeTotalLabel);
  try {
    const { fileId } = req.body;
    if (!fileId || typeof fileId !== "string" || fileId.length > 200) {
      console.timeEnd(routeTotalLabel);
      return res.status(400).json({ success: false, error: "Invalid fileId" });
    }

    const { driveLink, fileName } = await assertOwnership(req, fileId);
    const localPath = await ensureLocalTemplate(fileId, driveLink, fileName);

    console.time(extractLabel);
    const result = await runPython([
      path.join(SCRIPTS_DIR, "detect_placeholders.py"),
      localPath,
    ]);
    console.timeEnd(extractLabel);

    if (!result.success) {
      console.timeEnd(routeTotalLabel);
      return res.status(422).json({ success: false, error: result.error || "Detection failed" });
    }

    console.timeEnd(routeTotalLabel);
    res.json({
      success: true,
      placeholders: result.placeholders || [],
      placeholderMappings: result.placeholder_mappings || {},
      // MODIFIED: forward the slide's real dimensions so the frontend can
      // size the preview container to the actual aspect ratio instead of
      // assuming 16:9 — fixes letterboxing/overlay drift on non-16:9 decks.
      slideWidth: result.slide_width,
      slideHeight: result.slide_height,
      // MODIFIED: detect_placeholders.py now flags text frames with a
      // stray/unmatched '{' or '}' (e.g. a token corrupted by editing
      // directly in Google Slides) instead of silently mismatching. Forward
      // that here so the reviewer sees *why* a placeholder's content looks
      // wrong/missing instead of having to diff screenshots to find out.
      warnings: result.warnings || [],
    });
  } catch (err) {
    console.timeEnd(routeTotalLabel);
    if (err.status) return res.status(err.status).json({ success: false, error: err.message });
    next(err);
  }
});

router.post("/generate-preview", async (req, res, next) => {
  const callTag = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const routeTotalLabel = `[generate-preview] Total [${callTag}]`;
  const previewLabel = `[generate-preview] Generate Preview [${callTag}]`;
  console.time(routeTotalLabel);
  try {
    const { fileId, replacements } = req.body;
    if (!fileId || typeof fileId !== "string" || fileId.length > 200) {
      console.timeEnd(routeTotalLabel);
      return res.status(400).json({ success: false, error: "Invalid fileId" });
    }
    if (replacements && typeof replacements !== "object") {
      console.timeEnd(routeTotalLabel);
      return res.status(400).json({ success: false, error: "Invalid replacements" });
    }

    // MODIFIED: replacements[k] may now be either a plain string (existing
    // callers, e.g. the Dashtool's blank base preview used for the
    // eyedropper) OR a style object { text, color, bold, italic,
    // underline, font_family, font_size } (styled/admin-review preview).
    // Both are forwarded to generate_preview.py, which now knows how to
    // apply the style fields to the actual run - previously the schema's
    // color/bold/italic/font/size were saved to task_schema_drafts and
    // shown to reviewers, but never made it into any rendered preview or
    // exported file.
    const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
    const FONT_FAMILY_RE = /^[\w .-]{1,100}$/;

    const safeReplacements = {};
    for (const [k, v] of Object.entries(replacements || {})) {
      if (typeof k !== "string" || k.length > 200) continue;

      if (v && typeof v === "object" && !Array.isArray(v)) {
        const entry = { text: String(v.text ?? "").slice(0, 2000) };
        if (typeof v.color === "string" && HEX_COLOR_RE.test(v.color)) {
          entry.color = v.color;
        }
        if (typeof v.bold === "boolean") entry.bold = v.bold;
        if (typeof v.italic === "boolean") entry.italic = v.italic;
        if (typeof v.underline === "boolean") entry.underline = v.underline;
        if (typeof v.font_family === "string" && FONT_FAMILY_RE.test(v.font_family)) {
          entry.font_family = v.font_family;
        }
        if (typeof v.font_size === "number" && v.font_size > 0 && v.font_size <= 400) {
          entry.font_size = v.font_size;
        }
        safeReplacements[k] = entry;
      } else {
        safeReplacements[k] = String(v ?? "").slice(0, 2000);
      }
    }

    const { driveLink, fileName } = await assertOwnership(req, fileId);
    const localPath = await ensureLocalTemplate(fileId, driveLink, fileName);

    cleanOldPreviews();

    console.time(previewLabel);
    const result = await runPython([
      path.join(SCRIPTS_DIR, "generate_preview.py"),
      localPath,
      JSON.stringify(safeReplacements),
      PREVIEWS_DIR,
    ]);
    console.timeEnd(previewLabel);

    if (!result.success) {
      console.timeEnd(routeTotalLabel);
      return res.status(422).json({
        success: false,
        error: result.error || "Preview generation failed. Is PowerPoint/comtypes available on the server?",
      });
    }

    const base = `${req.protocol}://${req.get("host")}`;
    console.timeEnd(routeTotalLabel);
    res.json({
      success: true,
      previewUrl: `${base}/previews/${result.fileName}`,
      previewUrls: (result.fileNames || [result.fileName]).map((f) => `${base}/previews/${f}`),
    });
  } catch (err) {
    console.timeEnd(routeTotalLabel);
    if (err.status) return res.status(err.status).json({ success: false, error: err.message });
    next(err);
  }
});

// ── Schema draft fetch/save — now targeting the real table ───────────────
router.get("/schema/:fileId", async (req, res, next) => {
  try {
    const fileId = req.params.fileId;
    if (!fileId || fileId.length > 200) {
      return res.status(400).json({ success: false, error: "Invalid fileId" });
    }
    await assertOwnership(req, fileId);

    // Contributors only ever see their own draft (keyed by file_id +
    // their own contributor_id). Admins reviewing a submission don't have
    // a contributor_id to filter by — they need whichever draft was
    // actually submitted for this file, regardless of who wrote it — so
    // for admins we drop the contributor_id filter and take the most
    // recently updated row instead of .maybeSingle() (which throws if
    // more than one contributor ever touched the same file).
    let query = supabaseAdmin
      .from("task_schema_drafts")
      .select("schema, status, updated_at, contributor_id")
      .eq("file_id", fileId);

    if (req.userRole === "admin") {
      query = query.order("updated_at", { ascending: false }).limit(1);
    } else {
      query = query.eq("contributor_id", req.user.id);
    }

    const { data, error } = await query.maybeSingle();

    if (error) throw error;
    if (!data) return res.json({ success: true, schema: null });

    res.json({ success: true, ...data });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, error: err.message });
    next(err);
  }
});

router.post("/schema", async (req, res, next) => {
  try {
    const { fileId, schema, submitForReview } = req.body;
    if (!fileId || typeof fileId !== "string" || fileId.length > 200) {
      return res.status(400).json({ success: false, error: "Invalid fileId" });
    }
    if (!schema || typeof schema !== "object") {
      return res.status(400).json({ success: false, error: "Invalid schema" });
    }
    if (JSON.stringify(schema).length > 200000) {
      return res.status(413).json({ success: false, error: "Schema too large" });
    }

    await assertOwnership(req, fileId);

    const { error } = await supabaseAdmin.from("task_schema_drafts").upsert(
      {
        file_id: fileId,
        contributor_id: req.user.id,
        schema,
        status: submitForReview ? "pending_review" : "draft",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "file_id,contributor_id" }
    );

    if (error) throw error;
    res.json({ success: true });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, error: err.message });
    next(err);
  }
});

// ── Preview image upload (contributor's "Upload your own" option) ────────
// multer runs as its own middleware step (not chained directly into the
// route) so file-size/type errors resolve to a clean 400 instead of
// falling through to the generic 500 handler in server.js.
router.post("/preview-image", (req, res, next) => {
  previewImageUpload.single("image")(req, res, (err) => {
    if (err) {
      return res.status(400).json({ success: false, error: err.message || "Upload failed" });
    }
    next();
  });
}, async (req, res, next) => {
  try {
    const { fileId } = req.body;
    if (!fileId || typeof fileId !== "string" || fileId.length > 200) {
      return res.status(400).json({ success: false, error: "Invalid fileId" });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, error: "No image file provided" });
    }

    // Same ownership rule as detect-placeholders/generate-preview/schema —
    // contributors can only upload a preview for a template assigned to
    // them; admins can upload for any template.
    const { category } = await assertOwnership(req, fileId);

    // Nest under the template's category folder — matches the bucket's
    // existing top-level structure (Steps/, Timeline/, Funnel/, etc., same
    // strings categoryTables.js maps to live tables). Falls back to a
    // catch-all folder if a task somehow has no category set, rather than
    // writing to the bucket root.
    const safeCategory = String(category || '').trim() || 'Uncategorized';
    const ext = req.file.mimetype === "image/png" ? "png" : "jpg";
    const storagePath = `${safeCategory}/preview-${Date.now()}.${ext}`;

    const { error: uploadError } = await supabaseAdmin.storage
      .from(PREVIEW_IMAGE_BUCKET)
      .upload(storagePath, req.file.buffer, {
        contentType: req.file.mimetype,
        upsert: true,
      });

    if (uploadError) throw uploadError;

    const { data: publicUrlData } = supabaseAdmin.storage
      .from(PREVIEW_IMAGE_BUCKET)
      .getPublicUrl(storagePath);

    res.json({ success: true, url: publicUrlData.publicUrl, path: storagePath });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, error: err.message });
    next(err);
  }
});

module.exports = router;