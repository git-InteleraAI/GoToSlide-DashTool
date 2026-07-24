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

const allowedOrigins = (process.env.FRONTEND_URL || "http://localhost:3000")
  .split(",")
  .map((s) => s.trim());

app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
      cb(new Error("Not allowed by CORS"));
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
