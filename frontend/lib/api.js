// MODIFIED: frontend/lib/api.js
// Every call now: (1) attaches the Supabase access token so the secured
// backend accepts it, (2) has a 15s timeout, (3) never throws raw fetch
// errors into your components — always resolves to { success, ... } so
// pages can't get stuck on "Loading..." forever.
//
// Added: fetchSchemaDrafts / reviewSchemaDraft — admin side of the
// Extract Metadata flow (list + approve/reject schema drafts).

import { createClient } from "@/lib/supabase/client";

const API_URL = process.env.NEXT_PUBLIC_API_URL;

async function apiFetch(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 15000);

  // FormData uploads (e.g. the preview-image upload) must NOT get a
  // "Content-Type": "application/json" header — the browser needs to set
  // its own multipart/form-data boundary, and options.body must be left
  // as a raw FormData instance (never JSON.stringify'd).
  const isFormData =
    typeof FormData !== "undefined" && options.body instanceof FormData;

  try {
    const supabase = createClient();
    const { data: { session } } = await supabase.auth.getSession();

    const res = await fetch(`${API_URL}${path}`, {
      cache: "no-store",
      ...options,
      signal: controller.signal,
      headers: {
        ...(isFormData ? {} : { "Content-Type": "application/json" }),
        ...(session?.access_token
          ? { Authorization: `Bearer ${session.access_token}` }
          : {}),
        ...options.headers,
      },
    });

    const json = await res.json().catch(() => null);

    if (!res.ok) {
      return {
        success: false,
        status: res.status,
        error: json?.error || `Request failed (${res.status})`,
      };
    }
    return json ?? { success: false, error: "Empty response" };
  } catch (err) {
    return {
      success: false,
      error:
        err.name === "AbortError"
          ? "Request timed out. Check your connection and retry."
          : "Couldn't reach the server. Is the backend running?",
    };
  } finally {
    clearTimeout(timer);
  }
}

export function fetchInventory() {
  return apiFetch("/api/inventory");
}

export function triggerSync() {
  return apiFetch("/api/sync", { method: "POST" });
}

// Note: no more email params — the backend reads identity from the token.
export function fetchMyTasks() {
  return apiFetch("/api/tasks/mine");
}

export function requestTask() {
  return apiFetch("/api/tasks/request", { method: "POST", body: JSON.stringify({}) });
}

export function submitTask(fileId, notes) {
  return apiFetch("/api/tasks/submit", {
    method: "POST",
    body: JSON.stringify({ fileId, notes }),
  });
}

export function fetchAdminOverview() {
  return apiFetch("/api/admin/overview");
}

export function fetchPendingReviews() {
  return apiFetch("/api/admin/pending");
}

export function reviewTask(fileId, decision, notes) {
  return apiFetch("/api/admin/review", {
    method: "POST",
    body: JSON.stringify({ fileId, decision, notes }),
  });
}

// ── Template Studio / Extract Metadata endpoints ──────────────────────────

export function detectPlaceholders(fileId) {
  return apiFetch("/api/templates/detect-placeholders", {
    method: "POST",
    body: JSON.stringify({ fileId }),
    timeoutMs: 60000,
  });
}

export function generateTaskPreview(fileId, replacements) {
  return apiFetch("/api/templates/generate-preview", {
    method: "POST",
    body: JSON.stringify({ fileId, replacements }),
    timeoutMs: 90000,
  });
}

export function fetchSchemaDraft(fileId) {
  return apiFetch(`/api/templates/schema/${encodeURIComponent(fileId)}`);
}

export function saveSchemaDraft(fileId, schema, submitForReview) {
  return apiFetch("/api/templates/schema", {
    method: "POST",
    body: JSON.stringify({ fileId, schema, submitForReview: !!submitForReview }),
  });
}

// Uploads a contributor-supplied preview image (PNG/JPEG) for a template.
// Stored server-side in the Supabase `template-previews` bucket; returns
// { success, url, path }. Used by TemplateSchemaEditorModal's "Upload your
// own" preview-image option, as an alternative to the auto-generated
// LibreOffice render.
export function uploadPreviewImage(fileId, file) {
  const formData = new FormData();
  formData.append("fileId", fileId);
  formData.append("image", file);
  return apiFetch("/api/templates/preview-image", {
    method: "POST",
    body: formData,
    timeoutMs: 30000,
  });
}

// ── Admin: schema draft review (Extract Metadata approval) ────────────────

export function fetchSchemaDrafts() {
  return apiFetch("/api/admin/schema-drafts");
}

export function reviewSchemaDraft(fileId, contributorId, decision) {
  return apiFetch("/api/admin/schema-drafts/review", {
    method: "POST",
    body: JSON.stringify({ fileId, contributorId, decision }),
  });
}