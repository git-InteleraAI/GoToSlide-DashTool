// NEW FILE: frontend/lib/useAuth.js
// One shared auth hook for the whole app. This fixes both of your issues:
//
// 1. SLOW LOADS: before, every page waited for the auth event listener AND
//    a fresh database query to the profiles table. Now we read the session
//    from local storage instantly (getSession) and cache the role for 10
//    minutes in sessionStorage — repeat page loads and page-to-page
//    navigation resolve in milliseconds with zero network calls.
//
// 2. "SIGN OUT AND SIGN IN AGAIN" FLAKINESS: the role query now has a 8s
//    timeout with one retry, and a failed role lookup falls back to
//    "contributor" instead of leaving the page stuck forever.

"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

const ROLE_CACHE_KEY = "GoToSlide_role_v1";
const ROLE_TTL_MS = 10 * 60 * 1000; // 10 minutes

function readCachedRole(userId) {
  try {
    const raw = sessionStorage.getItem(ROLE_CACHE_KEY);
    if (!raw) return null;
    const { id, role, exp } = JSON.parse(raw);
    if (id === userId && exp > Date.now()) return role;
  } catch {}
  return null;
}

function writeCachedRole(userId, role) {
  try {
    sessionStorage.setItem(
      ROLE_CACHE_KEY,
      JSON.stringify({ id: userId, role, exp: Date.now() + ROLE_TTL_MS })
    );
  } catch {}
}

export function clearRoleCache() {
  try {
    sessionStorage.removeItem(ROLE_CACHE_KEY);
  } catch {}
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
  ]);
}

export function useAuth() {
  const supabase = createClient();
  const router = useRouter();
  const [user, setUser] = useState(null);
  const [role, setRole] = useState(null); // "admin" | "contributor" | null
  const [ready, setReady] = useState(false); // true once user + role resolved
  const resolvingRef = useRef(false);

  const resolveRole = useCallback(
    async (userId) => {
      const cached = readCachedRole(userId);
      if (cached) return cached;

      const query = () =>
        withTimeout(
          supabase.from("profiles").select("role").eq("id", userId).single(),
          8000
        );

      try {
        let { data } = await query();
        if (!data) {
          // one retry — covers transient network/RLS hiccups
          ({ data } = await query());
        }
        const r = data?.role || "contributor";
        writeCachedRole(userId, r);
        return r;
      } catch {
        // Never leave the UI hanging: worst case, treat as contributor.
        // The backend independently enforces admin on every API call.
        return "contributor";
      }
    },
    [supabase]
  );

  const handleSession = useCallback(
    async (session) => {
      if (resolvingRef.current) return;
      resolvingRef.current = true;
      try {
        if (session?.user) {
          setUser(session.user);
          const r = await resolveRole(session.user.id);
          setRole(r);
        } else {
          setUser(null);
          setRole(null);
        }
        setReady(true);
      } finally {
        resolvingRef.current = false;
      }
    },
    [resolveRole]
  );

  useEffect(() => {
    let cancelled = false;

    // Fast path: local session read (no network round trip)
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!cancelled) handleSession(session);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (cancelled) return;
      if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
        handleSession(session);
      }
      if (event === "SIGNED_OUT") {
        clearRoleCache();
        setUser(null);
        setRole(null);
        setReady(true);
      }
    });

    return () => {
      cancelled = true;
      listener.subscription.unsubscribe();
    };
  }, [supabase, handleSession]);

  const signInWithGoogle = useCallback(() => {
    supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/auth/callback?next=/` },
    });
  }, [supabase]);

  const signOut = useCallback(async () => {
    clearRoleCache();
    await supabase.auth.signOut();
    router.replace("/");
  }, [supabase, router]);

  return { user, role, ready, signInWithGoogle, signOut };
}
