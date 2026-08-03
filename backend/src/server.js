// MODIFIED: backend/src/server.js
// Changes from your current version:
//  - app.set("trust proxy", 1): required on Render so req.protocol and the
//    rate limiter see real client info behind the proxy.
//  - helmet crossOriginResourcePolicy set to "cross-origin" so the preview
//    images can be loaded by the frontend on a different origin.
//  - /previews static route (public, filenames are unguessable UUIDs).
//  - /api/templates mounted with requireAuth (detect placeholders,
//    generate previews, save/fetch schema drafts).
//  - JSON body limit raised to 300kb (schema drafts are bigger than 50kb).
//  - CORS origin matching now strips trailing slashes on both sides before
//    comparing, so a stray "/" at the end of FRONTEND_URL in Render's env
//    vars (or in the browser's Origin header) can't silently break every
//    request. Root cause of the "blocked by CORS policy" error you hit —
//    FRONTEND_URL was saved as ".../vercel.app/" with a trailing slash,
//    which never equals the browser's Origin header (".../vercel.app",
//    no slash) under exact string match.

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const path = require("path");
require("dotenv").config();

const { requireAuth, requireAdmin } = require("./middleware/auth");
const inventoryRoute = require("./routes/inventory");
const syncRoute = require("./routes/sync");
const tasksRoute = require("./routes/tasks");
const adminRoute = require("./routes/admin");
const templatesRoute = require("./routes/templates");

const app = express();
app.set("trust proxy", 1);

app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.disable("x-powered-by");

// Strip any trailing slash from each configured origin so a stray "/" in
// Render's env var UI (easy to add by accident) can't silently break CORS
// for everyone. Browsers never send a trailing slash in the Origin header,
// so without this, an exact-match comparison would always fail.
const stripTrailingSlash = (s) => s.replace(/\/+$/, "");

const allowedOrigins = (process.env.FRONTEND_URL || "http://localhost:3000")
  .split(",")
  .map((s) => stripTrailingSlash(s.trim()))
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, cb) => {
      console.log("CORS check - origin:", origin);
      console.log("CORS allowedOrigins:", allowedOrigins);
      if (!origin) return cb(null, true);
      const normalized = stripTrailingSlash(origin);
      if (allowedOrigins.includes(normalized)) return cb(null, true);
      console.warn("CORS blocked origin:", normalized);
      cb(new Error(`Not allowed by CORS: ${normalized}`));
    },
    methods: ["GET", "POST"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

app.use(express.json({ limit: "300kb" }));

// Rendered slide previews — served before the rate limiter so image loads
// don't eat the API quota. Filenames are random UUIDs.
const PREVIEWS_DIR =
  process.env.PREVIEWS_DIR || path.join(__dirname, "..", "previews");
app.use(
  "/previews",
  express.static(PREVIEWS_DIR, { maxAge: "1h", index: false, dotfiles: "deny" })
);

app.use(
  "/api",
  rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: "Too many requests. Try again shortly." },
  })
);

app.use("/api/inventory", requireAuth, inventoryRoute);
app.use("/api/sync", requireAuth, requireAdmin, syncRoute);
app.use("/api/tasks", requireAuth, tasksRoute);
app.use("/api/admin", requireAuth, requireAdmin, adminRoute);
app.use("/api/templates", requireAuth, templatesRoute);

app.get("/", (req, res) => res.json({ ok: true, service: "PPT Inventory API" }));

app.use("/api", (req, res) => {
  res.status(404).json({ success: false, error: "Not found" });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ success: false, error: "Something went wrong" });
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));