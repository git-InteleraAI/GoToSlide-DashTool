// MODIFIED: frontend/components/PendingReviewCard.jsx
// Changes in this version:
// 1. Category icon thumbnail (the prototype look you liked).
// 2. Category badge is now colored per category (matches the thumbnail).
// 3. Dates use the shared lib/dates parser — fixes "176 days ago" showing
//    for tasks submitted today (dd/mm vs mm/dd parsing bug).
// Reject-with-reason flow unchanged.

"use client";

import { useState } from "react";
import { ExternalLink, Check, X, Loader2 } from "lucide-react";
import CategoryIcon, { categoryBadgeStyle } from "./CategoryIcon";
import { timeAgo } from "@/lib/dates";

export default function PendingReviewCard({ task, onReview, onOpenReview }) {
  const [acting, setActing] = useState(null); // null | "approve" | "reject"
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState("");
  const submitted = timeAgo(task.submittedAt);

  const approve = async () => {
    setActing("approve");
    await onReview(task.fileId, "Approved", "");
    setActing(null);
  };

  const confirmReject = async () => {
    if (!reason.trim()) return;
    setActing("reject");
    await onReview(task.fileId, "Rejected", reason.trim());
    setActing(null);
    setRejectOpen(false);
    setReason("");
  };

  return (
    <div className="premium-card p-5">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          <CategoryIcon category={task.category} />

          <div className="min-w-0">
            <p className="font-medium truncate">{task.fileName}</p>
            <p className="text-sm text-[#64748B] mt-1 flex items-center gap-2 flex-wrap">
              <span
                className="px-2 py-0.5 rounded-full text-xs font-medium"
                style={categoryBadgeStyle(task.category)}
              >
                {task.category}
              </span>
              <span>{task.assignedTo}</span>
              {submitted && (
                <>
                  <span className="text-[#CBD5E1]">·</span>
                  <span>{submitted}</span>
                </>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onOpenReview?.(task)}
            className="flex items-center gap-1.5 text-sm font-medium text-[#7C3AED] hover:underline mr-2"
          >
            Review
          </button>
          <a
            href={task.driveLink}
            target="_blank"
            rel="noreferrer"
            title="Open the raw deck in Google Slides"
            className="flex items-center text-[#94A3B8] hover:text-[#7C3AED] mr-1"
          >
            <ExternalLink size={14} />
          </a>
          <button
            onClick={approve}
            disabled={!!acting}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium text-[#15803D] border border-[#BBF7D0] bg-[#F0FDF4] hover:bg-[#DCFCE7] transition-colors disabled:opacity-60"
          >
            {acting === "approve" ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
            Approve
          </button>
          <button
            onClick={() => setRejectOpen((v) => !v)}
            disabled={!!acting}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium text-[#B91C1C] border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] transition-colors disabled:opacity-60"
          >
            <X size={14} /> Reject
          </button>
        </div>
      </div>

      {rejectOpen && (
        <div className="mt-4 pt-4 border-t border-dashed border-[#E2E8F0]">
          <p className="text-sm text-[#64748B] mb-2">
            Reason for rejection — this is sent to the contributor.
          </p>
          <div className="flex gap-2 flex-wrap">
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && confirmReject()}
              maxLength={500}
              placeholder="Chevron spacing is inconsistent on slide 2"
              className="flex-1 min-w-[220px] px-3 py-2 rounded-lg border border-[#E2E8F0] text-sm
                         focus:outline-none focus:ring-2 focus:ring-[#FCA5A5] focus:border-[#F87171]"
              autoFocus
            />
            <button
              onClick={confirmReject}
              disabled={!reason.trim() || !!acting}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium text-white bg-[#DC2626] hover:bg-[#B91C1C] transition-colors disabled:opacity-50"
            >
              {acting === "reject" ? <Loader2 size={14} className="animate-spin" /> : <X size={14} />}
              Send rejection
            </button>
            <button
              onClick={() => { setRejectOpen(false); setReason(""); }}
              className="px-3 py-2 rounded-lg text-sm border border-[#E2E8F0] hover:bg-[#F8FAFC] transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}