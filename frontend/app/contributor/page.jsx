// MODIFIED: frontend/app/contributor/page.jsx
// Toned stat cards + gradient count pill, name utils moved to lib/nameUtils.
//
// Added: URL-synced metadata modal (?task=<fileId>) so refreshing while the
// Extract Metadata editor is open restores it instead of falling back to
// the dashboard.
//
// Fixed: that restore used to happen AFTER `fetchMyTasks()` resolved, so on
// every refresh the full dashboard (stat cards + task list) rendered and
// was visible for a beat before the modal reopened — a visible "flash of
// main" between reload and the modal coming back. Fixed by reading ?task=
// synchronously on mount (before the first paint, no need to wait on
// tasks) and holding the dashboard back behind a lightweight full-page
// loader for as long as a restore is pending — so the dashboard is simply
// never rendered while we're about to cover it with the modal anyway.

"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ChevronDown, LogOut, ListTodo, Clock3, Eye, CheckCircle2,
  Inbox, RefreshCw, Sparkles,
} from "lucide-react";
import { fetchMyTasks, requestTask, saveSchemaDraft } from "@/lib/api";
import { useAuth } from "@/lib/useAuth";
import { initialsOf, displayNameOf } from "@/lib/nameUtils";
import TaskCard from "@/components/TaskCard";
import StatCard from "@/components/StatCard";
import Toast from "@/components/Toast";
import { StatSkeleton, RowSkeleton } from "@/components/Skeleton";
import TemplateSchemaEditorModal from "@/components/TemplateSchemaEditorModal";

// ── Blank, shapeless loading screen ─────────────────────────────────────
// Used both for the pre-auth gate and the pending-task-restore gate.
// Deliberately does NOT reuse the dashboard's StatSkeleton/RowSkeleton —
// those are shaped like stat cards and task rows, so even as placeholders
// they read as "the dashboard" for the split second they're on screen.
// This is just a centered spinner on a blank background: nothing here
// resembles any real screen, so there's nothing for the eye to register
// as a flash of the wrong page.
function FullScreenLoader() {
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-white">
      <svg className="animate-spin h-6 w-6 text-indigo-500" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
      </svg>
    </div>
  );
}

export default function ContributorDashboard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, role, ready, signOut } = useAuth();

  const [tasks, setTasks] = useState([]);
  const [stats, setStats] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [requesting, setRequesting] = useState(false);
  const [toast, setToast] = useState(null);
  const [filter, setFilter] = useState("All");
  const [schemaTask, setSchemaTask] = useState(null); // task open in the Extract Metadata editor

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  // ── No-flash task restore ─────────────────────────────────────────────
  // IMPORTANT: this reads from the `searchParams` hook, NOT
  // `window.location`. Next.js server-renders this page's first HTML using
  // the actual request URL, and `useSearchParams()` reflects that same URL
  // on both the server render and the client hydration — so this value is
  // identical on both passes. Reading `window.location.search` instead
  // would return `undefined`/false during the server render (no `window`
  // there) and then flip to the real value once the client hydrates,
  // which is a classic hydration mismatch: React paints the server's
  // "no restore pending" version (the full dashboard) first, THEN
  // reconciles to the client's "restore pending" version (blank loader),
  // THEN the modal — i.e. exactly the dashboard-then-blank double-flash
  // being reported. Sourcing it from `searchParams` instead means the very
  // first HTML the browser ever paints already reflects the correct
  // gated state, so there's nothing to swap.
  const pendingTaskRestore = !!searchParams.get("task");
  const [taskRestoreDone, setTaskRestoreDone] = useState(() => !pendingTaskRestore);
  const restoreAttemptedRef = useRef(false);

  const authorized = ready && user && role && role !== "admin";

  useEffect(() => {
    if (!ready) return;
    if (!user) router.replace("/");
    else if (role === "admin") router.replace("/admin");
  }, [ready, user, role, router]);

  useEffect(() => {
    function handleClickOutside(e) {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const loadTasks = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setLoadError("");
    }

    const result = await fetchMyTasks();

    if (result.success) {
      setTasks(result.tasks);
      setStats(result.stats);
    } else if (silent) {
      setToast({ type: "error", message: result.error });
    } else {
      setLoadError(result.error || "Couldn't load your tasks.");
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    if (authorized) loadTasks();
  }, [authorized, loadTasks]);

  // ── Open/close the metadata editor, keeping the URL in sync ─────────────
  // Opening writes ?task=<fileId> so a hard refresh can find its way back
  // to this exact task. Closing strips it back out.
  const openSchemaEditor = useCallback((task) => {
    setSchemaTask(task);
    const params = new URLSearchParams(window.location.search);
    params.set("task", task.fileId);
    router.replace(`/contributor?${params.toString()}`, { scroll: false });
  }, [router]);

  const closeSchemaEditor = useCallback(() => {
    setSchemaTask(null);
    const params = new URLSearchParams(window.location.search);
    params.delete("task");
    const qs = params.toString();
    router.replace(qs ? `/contributor?${qs}` : "/contributor", { scroll: false });
  }, [router]);

  // ── Restore the open task from the URL after a refresh ───────────────────
  // Runs once, as soon as tasks have actually loaded (so we have something
  // to match the ?task= id against). Whether or not a match is found, this
  // is what flips `taskRestoreDone` — that's the signal that lets the
  // dashboard render for the first time (see the render gate below), so a
  // "not found" case falls through to the normal dashboard exactly once,
  // rather than ever showing it and then covering it with the modal.
  useEffect(() => {
    if (!pendingTaskRestore || restoreAttemptedRef.current) return;
    if (loading || tasks.length === 0) return;

    const taskIdFromUrl = searchParams.get("task");
    if (taskIdFromUrl) {
      const match = tasks.find((t) => t.fileId === taskIdFromUrl);
      if (match) setSchemaTask(match);
    }
    restoreAttemptedRef.current = true;
    setTaskRestoreDone(true);
  }, [pendingTaskRestore, loading, tasks, searchParams]);

  const handleRequestTask = async () => {
    setRequesting(true);
    const result = await requestTask();
    setRequesting(false);

    if (result.success) {
      setToast({ type: "success", message: "New task assigned" });
      loadTasks(true);
    } else {
      setToast({ type: "error", message: result.error || "Couldn't request a task. Try again." });
    }
  };

  const hasActiveTask = tasks.some((t) => t.submissionStatus === "Assigned");
  const filteredTasks = filter === "All" ? tasks : tasks.filter((t) => t.submissionStatus === filter);

  if (!authorized) {
    // Same blank loader as the task-restore gate below — deliberately NOT
    // the dashboard skeleton. See FullScreenLoader for why.
    return <FullScreenLoader />;
  }

  // ── Render gate: hold the dashboard back while a task restore is pending ──
  // While ?task= is in the URL and we haven't yet resolved whether that
  // task exists, render a plain blank/spinner screen — NOT the dashboard,
  // not even a skeleton shaped like the dashboard. A skeleton with stat
  // cards and rows is still recognizably "the dashboard" for a frame,
  // which reads as the same flash we're trying to kill. This loader is
  // intentionally shapeless so there's nothing dashboard-like to flash.
  // The modal renders independently below (its own portal + full-viewport
  // overlay) the instant `schemaTask` is set, so the sequence the user
  // actually sees is: blank loader -> modal. Never: dashboard -> modal.
  if (pendingTaskRestore && !taskRestoreDone) {
    return <FullScreenLoader />;
  }

  // ── While the metadata modal is open, render ONLY the modal ─────────────
  // Previously the dashboard (stat cards + task list) stayed mounted
  // underneath the modal at all times. That's invisible in the common
  // case because the modal is opaque and covers the viewport — but the
  // modal fades in with framer-motion (opacity 0 -> 1 over ~0.2–0.3s), and
  // for that brief window it's translucent. Right after a restore, the
  // dashboard mounts fully-loaded (stat cards, task rows) at the exact
  // same instant the modal starts that fade — so the dashboard is
  // genuinely visible through the modal for a couple of frames. That's
  // the second flash being reported, distinct from the earlier hydration
  // one.
  //
  // Fix: don't give the modal anything to reveal. Skip the dashboard
  // entirely whenever a task is open — same behavior a user actually
  // wants anyway (the dashboard has no reason to be mounted while a
  // full-screen modal sits on top of it).
  if (schemaTask) {
    return (
      <>
        <TemplateSchemaEditorModal
          task={schemaTask}
          onClose={closeSchemaEditor}
          onSaveSchema={async (task, payload, submitForReview) => {
            const r = await saveSchemaDraft(task.fileId, payload, submitForReview);
            if (!r.success) throw new Error(r.error || "Save failed");
            if (submitForReview) {
              closeSchemaEditor();
              setToast({ type: "success", message: "Schema submitted for approval" });
            }
          }}
        />
        <Toast toast={toast} onClose={() => setToast(null)} />
      </>
    );
  }

  return (
    <main className="max-w-5xl mx-auto px-6 py-10 fade-in">
      {/* Header */}
      <div className="flex items-center justify-between mb-9 flex-wrap gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#8B5CF6] to-[#7C3AED] flex items-center justify-center shadow-[0_4px_14px_rgba(124,58,237,0.3)]">
            <span className="text-white font-bold">G</span>
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight leading-tight">
              GoTo<span className="text-gradient">Slide</span>
            </h1>
            <p className="text-xs text-[#64748B]">Your annotation tasks</p>
          </div>
        </div>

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

      {loadError ? (
        <div className="premium-card p-10 text-center">
          <p className="font-medium mb-1">Couldn't load your tasks</p>
          <p className="text-sm text-[#64748B] mb-5">{loadError}</p>
          <button
            onClick={() => loadTasks()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#E2E8F0] text-sm hover:bg-[#F8FAFC] transition-colors"
          >
            <RefreshCw size={14} /> Retry
          </button>
        </div>
      ) : (
        <>
          {/* Stats */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-9">
            {loading ? (
              <><StatSkeleton /><StatSkeleton /><StatSkeleton /><StatSkeleton /></>
            ) : (
              <>
                <StatCard icon={ListTodo} label="Total Tasks" value={stats.total || 0} tone="violet" />
                <StatCard icon={Clock3} label="Pending" value={stats.pending || 0} tone="amber" />
                <StatCard icon={Eye} label="In Review" value={(stats.submitted || 0) + (stats.inReview || 0)} tone="sky" />
                <StatCard icon={CheckCircle2} label="Approved" value={stats.approved || 0} tone="emerald" />
              </>
            )}
          </div>

          {/* Request task banner */}
          {!loading && !hasActiveTask && (
            <div className="premium-card p-6 mb-9 flex items-center justify-between flex-wrap gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-[#F3E8FF] flex items-center justify-center">
                  <Sparkles size={18} className="text-[#7C3AED]" />
                </div>
                <div>
                  <p className="font-medium">No active task</p>
                  <p className="text-sm text-[#64748B] mt-0.5">
                    Request one and it'll be assigned to you instantly
                  </p>
                </div>
              </div>
              <button
                onClick={handleRequestTask}
                disabled={requesting}
                className="px-5 py-2.5 rounded-xl font-medium text-white bg-gradient-to-r from-[#7C3AED] to-[#A855F7]
                           hover:opacity-90 transition-opacity disabled:opacity-60"
              >
                {requesting ? "Requesting..." : "Request Task"}
              </button>
            </div>
          )}

          {/* Task list */}
          <div className="flex items-end justify-between mb-4 flex-wrap gap-3">
            <div className="flex items-center gap-2.5">
              <h2 className="text-lg font-semibold leading-tight">My tasks</h2>
              <span className="count-pill">{filteredTasks.length}</span>
            </div>

            <label className="flex items-center gap-2 text-sm text-[#64748B]">
              Status
              <select
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                disabled={tasks.length === 0}
                className="px-3 py-2 rounded-lg border border-[#E2E8F0] text-sm text-[#0F172A] bg-white
                           disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-[#DDD6FE]"
              >
                <option>All</option>
                <option>Assigned</option>
                <option>Submitted</option>
                <option>In Review</option>
                <option>Approved</option>
                <option>Rejected</option>
              </select>
            </label>
          </div>

          {loading ? (
            <div className="space-y-3"><RowSkeleton /><RowSkeleton /></div>
          ) : filteredTasks.length === 0 ? (
            <div className="premium-card p-10 text-center">
              <div className="w-11 h-11 rounded-full bg-[#F1F5F9] flex items-center justify-center mx-auto mb-3">
                <Inbox size={20} className="text-[#94A3B8]" />
              </div>
              {tasks.length === 0 ? (
                <>
                  <p className="font-medium">No tasks yet</p>
                  <p className="text-sm text-[#64748B] mt-1 mb-5">Request your first task to get started.</p>
                  <button
                    onClick={handleRequestTask}
                    disabled={requesting}
                    className="px-5 py-2.5 rounded-xl font-medium text-white bg-gradient-to-r from-[#7C3AED] to-[#A855F7]
                               hover:opacity-90 transition-opacity disabled:opacity-60"
                  >
                    {requesting ? "Requesting..." : "Request Task"}
                  </button>
                </>
              ) : (
                <>
                  <p className="font-medium">Nothing with this status</p>
                  <p className="text-sm text-[#64748B] mt-1">Try a different filter.</p>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {filteredTasks.map((task) => (
                <TaskCard
                  key={task.fileId}
                  task={task}
                  onSubmitted={() => loadTasks(true)}
                  onError={(m) => setToast({ type: "error", message: m })}
                  onExtractMetadata={(t) => openSchemaEditor(t)}
                />
              ))}
            </div>
          )}
        </>
      )}

      <Toast toast={toast} onClose={() => setToast(null)} />
    </main>
  );
}