// MODIFIED: frontend/components/TaskCard.jsx
// Back to two independent entry points (Placeholderize PPT + Extract
// Metadata), plus a reminder shown every time a contributor clicks
// "Placeholderize PPT" — download the deck's preview image FIRST (before
// editing placeholders changes its content), then start replacing
// placeholders. Uses a custom centered dialog (rendered via portal) rather
// than window.confirm() — native browser confirm dialogs always dock to
// the top of the viewport and can't be repositioned.
//
// Copy fix: step 2 previously read "replacing the content with {{tokens}}",
// which reads as if the original text gets swapped out for literal braces.
// What actually happens is the existing text is WRAPPED in {{ }} — nothing
// is deleted or retyped. Reworded with an explicit before/after example
// (Title Here -> {{Title Here}}) so it's unambiguous to every contributor,
// not just the ones who already know the convention.
//
// Visibility rules unchanged:
//   Assigned  -> Placeholderize PPT + Extract Metadata + Submit
//   Rejected  -> same three + admin feedback shown
//   Submitted / In Review / Approved -> read-only, no actions

"use client";

import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { ExternalLink, Upload, Loader2, AlertCircle, Replace, FileSearch, ImageDown } from "lucide-react";
import StatusBadge from "./StatusBadge";
import CategoryIcon from "./CategoryIcon";
import { submitTask } from "@/lib/api";
import { timeAgo } from "@/lib/dates";

export default function TaskCard({ task, onSubmitted, onError, onExtractMetadata }) {
  const [submitting, setSubmitting] = useState(false);
  const [showPlaceholderizeConfirm, setShowPlaceholderizeConfirm] = useState(false);

  // createPortal needs document.body, which only exists client-side —
  // guard against Next.js's server render pass.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const status = task.submissionStatus;
  const isActionable = status === "Assigned" || status === "Rejected";

  const handleSubmit = async () => {
    setSubmitting(true);
    const result = await submitTask(task.fileId, "");
    setSubmitting(false);
    if (result.success) {
      onSubmitted?.();
    } else {
      onError?.(result.error || "Submission failed. Try again.");
    }
  };

  const handleConfirmPlaceholderize = () => {
    setShowPlaceholderizeConfirm(false);
    if (task.driveLink) {
      window.open(task.driveLink, "_blank", "noopener,noreferrer");
    }
  };

  const assigned = timeAgo(task.assignedAt);
  const submitted = timeAgo(task.submittedAt);

  return (
    <div className="premium-card p-5">
      <div className="flex items-center justify-between gap-x-6 gap-y-4 flex-wrap">
        {/* Left: identity */}
        <div className="flex items-center gap-3.5 min-w-0 flex-1 basis-72">
          <CategoryIcon category={task.category} />

          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <p className="font-medium truncate">{task.fileName}</p>
              <StatusBadge status={status} />
            </div>
            <p className="text-[13px] text-[#64748B] mt-1">
              {task.category}
              {task.folder ? ` · ${task.folder}` : ""}
              {status === "Assigned" && assigned && (
                <span className="text-[#94A3B8]"> · assigned {assigned}</span>
              )}
              {(status === "Submitted" || status === "In Review") && submitted && (
                <span className="text-[#94A3B8]"> · submitted {submitted}</span>
              )}
            </p>
          </div>
        </div>

        {/* Right: actions */}
        {isActionable && (
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setShowPlaceholderizeConfirm(true)}
              title="Download the deck as an image first, then replace its placeholders"
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium
                         text-[#334155] border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] hover:border-[#CBD5E1]
                         transition-colors"
            >
              <Replace size={14} className="text-[#7C3AED]" />
              Placeholderize PPT
              <ExternalLink size={12} className="text-[#94A3B8]" />
            </button>

            <button
              onClick={() => onExtractMetadata?.(task)}
              title="Upload the preview image and extract this deck's metadata"
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium
                         text-[#7C3AED] border border-[#E9D5FF] bg-[#FAF5FF] hover:bg-[#F3E8FF]
                         transition-colors"
            >
              <FileSearch size={14} />
              Extract Metadata
            </button>

            <button
              onClick={handleSubmit}
              disabled={submitting}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium text-white
                         bg-gradient-to-r from-[#7C3AED] to-[#A855F7] hover:opacity-90 transition-opacity
                         disabled:opacity-60"
            >
              {submitting ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
              {submitting ? "Submitting..." : status === "Rejected" ? "Submit Again" : "Submit"}
            </button>
          </div>
        )}
      </div>

      {status === "Rejected" && task.reviewNotes && (
        <div className="mt-4 flex items-start gap-2 rounded-lg bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5">
          <AlertCircle size={15} className="text-[#B91C1C] mt-0.5 shrink-0" />
          <p className="text-sm text-[#991B1B]">
            <span className="font-medium">Reviewer feedback:</span> {task.reviewNotes}
          </p>
        </div>
      )}

      {/* ── Centered confirm dialog (portal, so it's always centered over
          the whole viewport regardless of where this card sits/scrolls) ── */}
      {mounted && showPlaceholderizeConfirm && createPortal(
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-slate-900/40 backdrop-blur-sm px-6"
          onClick={() => setShowPlaceholderizeConfirm(false)}
        >
          <div
            className="premium-card w-full max-w-md p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-11 h-11 rounded-xl bg-[#F3E8FF] flex items-center justify-center mb-4">
              <ImageDown size={20} className="text-[#7C3AED]" />
            </div>

            <h3 className="text-lg font-semibold text-[#0F172A]">Before you edit this deck</h3>

            <ol className="mt-3 space-y-2 text-sm text-[#334155] list-decimal list-inside">
              <li>Download the PPT as an image first — this becomes the template's preview image later.</li>
              <li>
                Then start placeholderizing — wrap the existing text of each field in double curly
                braces, e.g. turn{" "}
                <code className="text-xs bg-[#F1F5F9] px-1 py-0.5 rounded">Title Here</code>{" "}
                into{" "}
                <code className="text-xs bg-[#F1F5F9] px-1 py-0.5 rounded">{"{{Title Here}}"}</code>.
                Keep the original words, just add the braces around them.
              </li>
            </ol>

            <p className="text-sm text-[#64748B] mt-4">Continue to Google Slides?</p>

            <div className="flex items-center justify-end gap-2 mt-6">
              <button
                type="button"
                onClick={() => setShowPlaceholderizeConfirm(false)}
                className="px-4 py-2 rounded-xl text-sm font-medium border border-[#E2E8F0] hover:bg-[#F8FAFC] transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmPlaceholderize}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium text-white
                           bg-gradient-to-r from-[#7C3AED] to-[#A855F7] hover:opacity-90 transition-opacity"
              >
                Continue to Google Slides
                <ExternalLink size={13} />
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}