// MODIFIED: frontend/app/page.js
// Landing redesign: two-column hero — brand story + features on the left,
// sign-in card on the right, template category strip below. Same unified
// sign-in and role-based routing as before, nothing behavioral changed.

"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  Tag, ShieldCheck, Sparkles, Replace, FileSearch, ArrowRight,
  Milestone, ListOrdered, Repeat,
} from "lucide-react";
import { useAuth } from "@/lib/useAuth";

function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.4 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"/>
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.4 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
      <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/>
    </svg>
  );
}

const FEATURES = [
  {
    icon: Sparkles,
    title: "Instant task assignment",
    text: "Request a task and it's assigned to you on the spot — no waiting on emails.",
  },
  {
    icon: Replace,
    title: "Placeholderize PPT decks",
    text: "Open any template and replace its placeholders directly in the deck.",
  },
  {
    icon: FileSearch,
    title: "Metadata extraction",
    text: "Fetch a deck's placeholders and style fonts, sizes, and colors in-app.",
  },
  {
    icon: ShieldCheck,
    title: "Admin-reviewed quality",
    text: "Every submission is reviewed, with clear feedback when changes are needed.",
  },
];

const CATEGORIES = [
  { icon: Milestone, name: "Timeline", bg: "#EEEDFE", fg: "#534AB7" },
  { icon: ListOrdered, name: "Steps", bg: "#E1F5EE", fg: "#0F6E56" },
  { icon: Repeat, name: "Loop", bg: "#FAECE7", fg: "#993C1D" },
];

export default function Home() {
  const router = useRouter();
  const { user, role, ready, signInWithGoogle } = useAuth();

  useEffect(() => {
    router.prefetch("/contributor");
    router.prefetch("/admin");
  }, [router]);

  useEffect(() => {
    if (ready && user && role) {
      router.replace(role === "admin" ? "/admin" : "/contributor");
    }
  }, [ready, user, role, router]);

  if (!ready || (user && role)) {
    return (
      <main className="min-h-screen flex items-center justify-center px-6">
        <div className="text-center fade-in">
          <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-[#8B5CF6] to-[#7C3AED] flex items-center justify-center mx-auto mb-4 shadow-[0_4px_14px_rgba(124,58,237,0.3)]">
            <span className="text-white font-bold text-lg">G</span>
          </div>
          <p className="text-sm text-[#64748B]">Opening your dashboard…</p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen flex items-center px-6 py-14">
      <div className="max-w-6xl w-full mx-auto fade-in">
        <div className="grid lg:grid-cols-[1.15fr_1fr] gap-12 lg:gap-16 items-center">

          {/* Left: brand story */}
          <div>
            <div className="flex items-center gap-3 mb-8">
              <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#8B5CF6] to-[#7C3AED] flex items-center justify-center shadow-[0_4px_14px_rgba(124,58,237,0.3)]">
                <span className="text-white font-bold text-lg">G</span>
              </div>
              <span className="text-xl font-bold tracking-tight">
                GoTo<span className="text-gradient">Slide</span>
              </span>
            </div>

            <h1 className="text-4xl lg:text-[42px] font-semibold leading-[1.15] tracking-tight">
              Turn PPT templates into{" "}
              <span className="text-gradient">production-ready</span> assets
            </h1>

            <p className="text-[#64748B] mt-4 mb-9 text-[15px] leading-relaxed max-w-lg">
              One workspace where contributors annotate presentation templates
              and admins review, approve, and keep the inventory in sync — all
              connected to your Drive.
            </p>

            <div className="grid sm:grid-cols-2 gap-x-8 gap-y-6">
              {FEATURES.map(({ icon: Icon, title, text }) => (
                <div key={title} className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-[#F3E8FF] flex items-center justify-center shrink-0 mt-0.5">
                    <Icon size={16} className="text-[#7C3AED]" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">{title}</p>
                    <p className="text-[13px] text-[#64748B] mt-1 leading-relaxed">{text}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Right: sign-in card */}
          <div className="premium-card p-8 lg:p-10 relative overflow-hidden">
            <div
              className="absolute top-0 left-0 right-0 h-[3px]"
              style={{ background: "linear-gradient(90deg,#7C3AED,#A855F7,#EC4899)" }}
              aria-hidden="true"
            />

            <div className="text-center mb-8">
              <h2 className="text-xl font-semibold">Welcome back</h2>
              <p className="text-sm text-[#64748B] mt-1.5">
                One sign-in for everyone — your account role decides your dashboard.
              </p>
            </div>

            <button
              onClick={signInWithGoogle}
              className="w-full flex items-center justify-center gap-3 px-5 py-3.5 rounded-xl font-medium
                         text-[#0F172A] bg-white border border-[#E2E8F0]
                         hover:border-[#CBD5E1] hover:shadow-[0_6px_20px_rgba(15,23,42,0.08)]
                         transition-all"
            >
              <GoogleLogo />
              Sign in with Google
              <ArrowRight size={15} className="text-[#94A3B8]" />
            </button>

            <div className="flex items-center gap-3 my-7">
              <div className="flex-1 h-px bg-[#F1F5F9]" />
              <span className="text-[11px] uppercase tracking-[0.08em] text-[#94A3B8]">
                Who's it for
              </span>
              <div className="flex-1 h-px bg-[#F1F5F9]" />
            </div>

            <div className="space-y-3">
              <div className="flex items-center gap-3 rounded-xl border border-[#F1F5F9] bg-[#FAFAFF] px-4 py-3">
                <div className="w-8 h-8 rounded-lg bg-[#F3E8FF] flex items-center justify-center shrink-0">
                  <Sparkles size={15} className="text-[#7C3AED]" />
                </div>
                <div>
                  <p className="text-sm font-medium">Contributors</p>
                  <p className="text-xs text-[#64748B]">Request, annotate, and submit tasks</p>
                </div>
              </div>
              <div className="flex items-center gap-3 rounded-xl border border-[#F1F5F9] bg-[#FAFAFF] px-4 py-3">
                <div className="w-8 h-8 rounded-lg bg-[#F3E8FF] flex items-center justify-center shrink-0">
                  <ShieldCheck size={15} className="text-[#7C3AED]" />
                </div>
                <div>
                  <p className="text-sm font-medium">Admins</p>
                  <p className="text-xs text-[#64748B]">Review submissions and sync inventory</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom: template categories strip */}
        <div className="mt-14 pt-8 border-t border-[#F1F5F9] flex items-center justify-center gap-3 flex-wrap">
          <span className="text-[11px] uppercase tracking-[0.08em] text-[#94A3B8] mr-2">
            Template categories
          </span>
          {CATEGORIES.map(({ icon: Icon, name, bg, fg }) => (
            <span
              key={name}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium"
              style={{ backgroundColor: bg, color: fg }}
            >
              <Icon size={13} />
              {name}
            </span>
          ))}
          <span className="inline-flex items-center px-3 py-1.5 rounded-full text-xs font-medium bg-[#F1F5F9] text-[#64748B]">
            + more coming
          </span>
        </div>
      </div>
    </main>
  );
}