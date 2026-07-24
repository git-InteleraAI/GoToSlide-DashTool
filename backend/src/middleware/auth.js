// NEW FILE: backend/src/middleware/auth.js
// Verifies the Supabase JWT sent by the frontend and attaches req.user.
// requireAdmin additionally checks the profiles table for role === "admin".
//
// Requires two new vars in backend/.env:
//   SUPABASE_URL=https://<your-project>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY=<service role key from Supabase dashboard>
// and: npm install @supabase/supabase-js

const { createClient } = require("@supabase/supabase-js");

const supabaseAdmin = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { autoRefreshToken: false, persistSession: false } }
);

// Small cache so we don't hit Supabase on every request for the same token
const userCache = new Map(); // token -> { user, role, expires }
const CACHE_TTL_MS = 60 * 1000;

async function resolveUser(token) {
  const cached = userCache.get(token);
  if (cached && cached.expires > Date.now()) return cached;

  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data?.user) return null;

  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("role")
    .eq("id", data.user.id)
    .single();

  const entry = {
    user: data.user,
    role: profile?.role || "contributor",
    expires: Date.now() + CACHE_TTL_MS,
  };

  // Keep the cache bounded
  if (userCache.size > 500) userCache.clear();
  userCache.set(token, entry);
  return entry;
}

async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) {
      return res.status(401).json({ success: false, error: "Not signed in" });
    }

    const entry = await resolveUser(token);
    if (!entry) {
      return res.status(401).json({ success: false, error: "Session expired. Sign in again." });
    }

    req.user = entry.user;
    req.userRole = entry.role;
    next();
  } catch (err) {
    console.error("auth middleware:", err.message);
    res.status(500).json({ success: false, error: "Auth check failed" });
  }
}

function requireAdmin(req, res, next) {
  if (req.userRole !== "admin") {
    return res.status(403).json({ success: false, error: "Admin access required" });
  }
  next();
}

module.exports = { requireAuth, requireAdmin, supabaseAdmin };
