const fs = require("fs");
const os = require("os");
const path = require("path");
const { getDriveClient } = require("./googleAuth");

const CACHE_DIR = path.join(os.tmpdir(), "GoToSlide-templates");

// In-memory index of the last known-good download per Drive file:
// { modifiedTime, size, localPath }. Memory-only and per-process, same
// as the old bug report warned about - that's fine here because we
// never trust this index on its own, we only use it to decide whether
// today's metadata matches what's already on disk.
const downloadIndex = new Map();

// De-dupes concurrent ensureLocalTemplate() calls for the same driveId
// so two near-simultaneous requests share one download/metadata-check
// instead of both hitting Drive independently.
const inflight = new Map();

// Accepts either a raw Drive file ID or extracts it from a Drive link
// (formats: .../d/<id>/..., ...?id=<id>)
function extractDriveId(fileId, driveLink) {
  if (/^[a-zA-Z0-9_-]{20,}$/.test(fileId || "")) return fileId;
  const link = String(driveLink || "");
  const m =
    link.match(/\/d\/([a-zA-Z0-9_-]{20,})/) ||
    link.match(/[?&]id=([a-zA-Z0-9_-]{20,})/);
  return m ? m[1] : null;
}

async function ensureLocalTemplate(fileId, driveLink, fileName = "template.pptx") {
  const driveId = extractDriveId(fileId, driveLink);
  if (!driveId) throw new Error("Could not resolve a Drive file ID for this task");

  // If another call for this exact file is already in flight, ride along
  // on its result instead of starting a second, redundant fetch.
  if (inflight.has(driveId)) {
    return inflight.get(driveId);
  }

  const work = ensureLocalTemplateUncached(driveId, fileName);
  inflight.set(driveId, work);

  try {
    return await work;
  } finally {
    inflight.delete(driveId);
  }
}

async function ensureLocalTemplateUncached(driveId, fileName) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });

  const ext = (path.extname(fileName) || ".pptx").toLowerCase();
  const localPath = path.join(CACHE_DIR, `${driveId}${ext}`);

  const drive = getDriveClient();

  try {
    // Cheap call first: just modifiedTime + size, not the binary.
    const { data: meta } = await drive.files.get({
      fileId: driveId,
      fields: "modifiedTime,size",
      supportsAllDrives: true,
    });

    const cached = downloadIndex.get(driveId);
    const localExists =
      fs.existsSync(localPath) && fs.statSync(localPath).size > 0;

    const unchanged =
      cached &&
      localExists &&
      cached.modifiedTime === meta.modifiedTime &&
      String(cached.size) === String(meta.size);

    if (unchanged) {
      return localPath;
    }

    const res = await drive.files.get(
      {
        fileId: driveId,
        alt: "media",
        supportsAllDrives: true,
      },
      {
        responseType: "arraybuffer",
      }
    );

    // Write to a temp file first, then rename into place - avoids ever
    // leaving a half-written localPath behind if the process dies
    // mid-write, which would otherwise get silently picked up by the
    // fallback branch below (or by the unchanged-check above) on the
    // next call as if it were a good copy.
    const tmpPath = `${localPath}.download-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmpPath, Buffer.from(res.data));
    fs.renameSync(tmpPath, localPath);

    downloadIndex.set(driveId, {
      modifiedTime: meta.modifiedTime,
      size: meta.size,
      localPath,
    });

    return localPath;
  } catch (err) {
    const localExists =
      fs.existsSync(localPath) && fs.statSync(localPath).size > 0;

    if (localExists) {
      console.warn(
        `driveFiles: metadata check or download for ${driveId} failed (${err.message}); serving last known-good local copy instead.`
      );
      return localPath;
    }

    throw err;
  }
}

module.exports = {
  ensureLocalTemplate,
  extractDriveId,
};