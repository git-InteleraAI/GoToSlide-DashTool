// MODIFIED: frontend/app/admin/page.jsx
// Matches the contributor page style: avatar header with display name,
// toned stat cards, gradient count pills on section headers, upgraded
// empty states. All behavior (useAuth, optimistic reviews, toasts,
// silent refresh) unchanged.

"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { fetchAdminOverview, fetchPendingReviews, reviewTask } from "@/lib/api";
import { useAuth } from "@/lib/useAuth";
import { initialsOf, displayNameOf } from "@/lib/nameUtils";
import UpdateButton from "@/components/UpdateButton";
import StatCard from "@/components/StatCard";
import ContributorRow from "@/components/ContributorRow";
import PendingReviewCard from "@/components/PendingReviewCard";
import Toast from "@/components/Toast";
import { StatSkeleton, RowSkeleton } from "@/components/Skeleton";
import TemplateSchemaEditorModal from "@/components/TemplateSchemaEditorModal";
import {
  ShieldCheck, Users, FileCheck2, Clock3, ChevronDown, LogOut, RefreshCw, Inbox,
} from "lucide-react";

export default function AdminDashboard() {
  const router = useRouter();
  const { user, role, ready, signOut } = useAuth();

  const [globalStats, setGlobalStats] = useState({});
  const [contributors, setContributors] = useState([]);
  const [pending, setPending] = useState([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState(null);
  const [reviewTaskModal, setReviewTaskModal] = useState(null); // pending-review task open in the QA modal

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  const authorized = ready && user && role === "admin";

  useEffect(() => {
    if (!ready) return;
    if (!user) router.replace("/");
    else if (role && role !== "admin") router.replace("/contributor");
  }, [ready, user, role, router]);

  useEffect(() => {
    function handleClickOutside(e) {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) {
      setInitialLoading(true);
      setLoadError("");
    }

    const [overviewResult, pendingResult] = await Promise.all([
      fetchAdminOverview(),
      fetchPendingReviews(),
    ]);

    if (overviewResult.success) {
      setGlobalStats(overviewResult.globalStats);
      setContributors(overviewResult.contributors);
    }
    if (pendingResult.success) {
      setPending(pendingResult.tasks);
    }

    if (!overviewResult.success || !pendingResult.success) {
      const msg = overviewResult.error || pendingResult.error || "Couldn't load dashboard data.";
      if (silent) setToast({ type: "error", message: msg });
      else setLoadError(msg);
    }

    setInitialLoading(false);
  }, []);

  useEffect(() => {
    if (authorized) loadData();
  }, [authorized, loadData]);

  const handleReview = async (fileId, decision, notes) => {
    const prevPending = pending;
    const prevStats = globalStats;
    const task = pending.find((t) => t.fileId === fileId);

    setPending((p) => p.filter((t) => t.fileId !== fileId));
    setGlobalStats((s) => ({
      ...s,
      submitted: Math.max(0, (s.submitted || 0) - (task?.submissionStatus === "Submitted" ? 1 : 0)),
      inReview: Math.max(0, (s.inReview || 0) - (task?.submissionStatus === "In Review" ? 1 : 0)),
      approved: (s.approved || 0) + (decision === "Approved" ? 1 : 0),
      rejected: (s.rejected || 0) + (decision === "Rejected" ? 1 : 0),
    }));

    const result = await reviewTask(fileId, decision, notes);

    if (result.success) {
      setToast({
        type: "success",
        message: decision === "Approved" ? "Template approved" : "Template rejected — contributor notified",
      });
      loadData(true);
    } else {
      setPending(prevPending);
      setGlobalStats(prevStats);
      setToast({ type: "error", message: result.error || "Review failed. Try again." });
    }
  };

  if (!authorized) {
    return (
      <main className="max-w-6xl mx-auto px-6 py-10">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-16">
          <StatSkeleton /><StatSkeleton /><StatSkeleton /><StatSkeleton />
        </div>
      </main>
    );
  }

  return (
    <main className="max-w-6xl mx-auto px-6 py-10 fade-in">
      {/* Header */}
      <div className="flex items-center justify-between mb-9 flex-wrap gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#8B5CF6] to-[#7C3AED] flex items-center justify-center shadow-[0_4px_14px_rgba(124,58,237,0.3)]">
            <span className="text-white font-bold">G</span>
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight leading-tight">
              GoTo<span className="text-gradient">Slide</span>
              <span className="ml-2 text-xs font-semibold uppercase tracking-[0.08em] text-[#7C3AED] bg-[#F3E8FF] px-2 py-0.5 rounded-full align-middle">Admin</span>
            </h1>
            <p className="text-sm text-[#64748B]">
              Welcome back, {displayNameOf(user?.email)} — here's your review queue
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <UpdateButton onSynced={() => loadData(true)} />

          <div className="relative" ref={menuRef}>
            <button
              onClick={() => setMenuOpen((v) => !v)}
              className="flex items-center gap-2.5 pl-2 pr-3.5 py-1.5 rounded-xl border border-[#E2E8F0]
                         text-sm hover:bg-[#F8FAFC] transition-colors"
            >
              <span className="w-7 h-7 rounded-full bg-[#F3E8FF] text-[#7C3AED] text-[11px] font-semibold
                               flex items-center justify-center">
                {initialsOf(user?.email)}
              </span>
              <span className="font-medium">{displayNameOf(user?.email)}</span>
              <ChevronDown size={14} className="text-[#94A3B8]" />
            </button>

            {menuOpen && (
              <div className="absolute right-0 mt-2 w-60 premium-card p-1.5 z-20">
                <div className="px-3 py-2 border-b border-[#F1F5F9] mb-1">
                  <p className="text-xs text-[#94A3B8]">Signed in as</p>
                  <p className="text-sm text-[#0F172A] truncate">{user?.email}</p>
                </div>
                <button
                  onClick={signOut}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-[#B91C1C] hover:bg-[#FEF2F2] transition-colors"
                >
                  <LogOut size={15} />
                  Log out
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {loadError ? (
        <div className="premium-card p-10 text-center">
          <p className="font-medium mb-1">Couldn't load the dashboard</p>
          <p className="text-sm text-[#64748B] mb-5">{loadError}</p>
          <button
            onClick={() => loadData()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#E2E8F0] text-sm hover:bg-[#F8FAFC] transition-colors"
          >
            <RefreshCw size={14} /> Retry
          </button>
        </div>
      ) : (
        <>
          {/* Stats */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-10">
            {initialLoading ? (
              <><StatSkeleton /><StatSkeleton /><StatSkeleton /><StatSkeleton /></>
            ) : (
              <>
                <StatCard icon={FileCheck2} label="Total Templates" value={globalStats.totalFiles || 0} tone="violet" />
                <StatCard icon={Clock3} label="Pending Review" value={(globalStats.submitted || 0) + (globalStats.inReview || 0)} tone="amber" />
                <StatCard icon={Users} label="In Progress" value={globalStats.assigned || 0} tone="sky" />
                <StatCard icon={ShieldCheck} label="Approved" value={globalStats.approved || 0} tone="emerald" />
              </>
            )}
          </div>

          {/* Pending review */}
          <div className="mb-10">
            <div className="flex items-center gap-2.5 mb-4">
              <h2 className="text-lg font-semibold leading-tight">Pending review</h2>
              <span className="count-pill">{pending.length}</span>
            </div>

            {initialLoading ? (
              <div className="space-y-3"><RowSkeleton /><RowSkeleton /><RowSkeleton /></div>
            ) : pending.length === 0 ? (
              <div className="premium-card p-10 text-center">
                <div className="w-11 h-11 rounded-full bg-[#D1FAE5] flex items-center justify-center mx-auto mb-3">
                  <ShieldCheck size={20} className="text-[#047857]" />
                </div>
                <p className="font-medium">Queue clear</p>
                <p className="text-sm text-[#64748B] mt-1">New submissions will appear here.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {pending.map((task) => (
                  <PendingReviewCard
                    key={task.fileId}
                    task={task}
                    onReview={handleReview}
                    onOpenReview={(t) => setReviewTaskModal(t)}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Contributors */}
          <div>
            <div className="flex items-center gap-2.5 mb-4">
              <h2 className="text-lg font-semibold leading-tight">Contributors</h2>
              <span className="count-pill">{contributors.length}</span>
            </div>

            {initialLoading ? (
              <RowSkeleton />
            ) : contributors.length === 0 ? (
              <div className="premium-card p-10 text-center">
                <div className="w-11 h-11 rounded-full bg-[#F1F5F9] flex items-center justify-center mx-auto mb-3">
                  <Inbox size={20} className="text-[#94A3B8]" />
                </div>
                <p className="font-medium">No contributors yet</p>
                <p className="text-sm text-[#64748B] mt-1">They'll show up here once work begins.</p>
              </div>
            ) : (
              <div className="premium-card overflow-x-auto">
                <table className="w-full text-sm min-w-[680px]">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-left text-[#64748B]">
                      <th className="px-5 py-3.5 text-[11px] font-semibold uppercase tracking-[0.08em]">Contributor</th>
                      <th className="px-5 py-3.5 text-[11px] font-semibold uppercase tracking-[0.08em]">Total</th>
                      <th className="px-5 py-3.5 text-[11px] font-semibold uppercase tracking-[0.08em]">Assigned</th>
                      <th className="px-5 py-3.5 text-[11px] font-semibold uppercase tracking-[0.08em]">In Review</th>
                      <th className="px-5 py-3.5 text-[11px] font-semibold uppercase tracking-[0.08em]">Approved</th>
                      <th className="px-5 py-3.5 text-[11px] font-semibold uppercase tracking-[0.08em]">Rejected</th>
                    </tr>
                  </thead>
                  <tbody>
                    {contributors.map((c) => (
                      <ContributorRow key={c.email} contributor={c} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {reviewTaskModal && (
        <TemplateSchemaEditorModal
          task={reviewTaskModal}
          onClose={() => setReviewTaskModal(null)}
          reviewMode
          onApprove={async (task) => {
            await handleReview(task.fileId, "Approved", "");
            setReviewTaskModal(null);
          }}
          onReject={async (task, reason) => {
            await handleReview(task.fileId, "Rejected", reason);
            setReviewTaskModal(null);
          }}
        />
      )}

      <Toast toast={toast} onClose={() => setToast(null)} />
    </main>
  );
}