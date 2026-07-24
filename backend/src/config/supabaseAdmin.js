// NEW FILE: backend/src/config/supabaseAdmin.js
// One shared service-role Supabase client, used by middleware/auth.js (to
// verify tokens + look up role) and the new schema-draft routes (to read
// and write task_schema_drafts). Previously auth.js created its own client
// inline; this just gives every route the same instance instead of each
// file constructing a new one.

const { createClient } = require("@supabase/supabase-js");

const supabaseAdmin = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { autoRefreshToken: false, persistSession: false } }
);

module.exports = { supabaseAdmin };