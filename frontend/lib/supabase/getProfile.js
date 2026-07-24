// MODIFIED: frontend/lib/supabase/getProfile.js
// Removed the console.log that printed the user's ID, email, and profile
// to the browser console (PII leak visible to anyone at the machine /
// in screen shares). Added error safety.

import { createClient } from "./client";

export async function getCurrentProfile() {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { user: null, profile: null };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  return { user, profile: profile || null };
}
