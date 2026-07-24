// MODIFIED: frontend/lib/supabase/client.js
// Singleton — your pages were calling createClient() on every render.
// One shared instance avoids redundant work and duplicate auth listeners.

import { createBrowserClient } from "@supabase/ssr";

let client;

export function createClient() {
  if (!client) {
    client = createBrowserClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    );
  }
  return client;
}
