// NEW FILE: backend/src/config/categoryTables.js
//
// Maps a task's sheet `category` value (row[1] in the inventory sheet) to
// the live per-category table an approved schema gets published into.
// Built from the tables visible in the Supabase schema visualizer:
// Timeline, Loop, Funnel, Matrix, Mind Map, n point infographic,
// Organizational Tree, Venn Diagram, Steps, Process & Flow.
//
// IMPORTANT: the values here must match the ACTUAL Postgres table names
// exactly — including case, spaces, and "&" — since supabase-js's
// `.from(name)` passes the string straight through to PostgREST with no
// normalization. If your sheet's category column doesn't spell these
// identically (e.g. "mind map" lowercase, or "MindMap" no space), add
// that exact sheet spelling as an extra key here rather than relying on
// this map "figuring it out" — silent mismatches here are exactly how a
// row would insert nowhere and fail loud (which is what we want) rather
// than insert into the wrong table (which we don't).
//
// If you already have a getTableForCategory() helper elsewhere in the
// codebase, this is a drop-in replacement — same name, same
// (category) => tableName | null signature — swap the require() in
// admin.js to point at your existing file instead.

const CATEGORY_TABLES = {
  "Timeline": "Timeline",
  "Loop": "Loop",
  "Funnel": "Funnel",
  "Matrix": "Matrix",
  "Mind Map": "Mind Map",
  "n point infographic": "n point infographic",
  "Organizational Tree": "Organizational Tree",
  "Venn Diagram": "Venn Diagram",
  "Steps": "Steps",
  "Process & Flow": "Process & Flow",
  // "SWOT" was mentioned as an example category but doesn't appear in the
  // schema visualizer screenshot yet — add it here once that table
  // actually exists in Supabase, using its exact table name.
};

function getTableForCategory(category) {
  const key = String(category || "").trim();
  return CATEGORY_TABLES[key] || null;
}

module.exports = { getTableForCategory, CATEGORY_TABLES };