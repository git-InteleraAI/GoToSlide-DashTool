"use client";

import { useState } from "react";
import { RefreshCw, CheckCircle2, XCircle } from "lucide-react";
import { triggerSync } from "@/lib/api";

export default function UpdateButton({ onSynced }) {
  const [status, setStatus] = useState("idle"); // idle | loading | success | error

  const handleClick = async () => {
    setStatus("loading");
    try {
      const result = await triggerSync();
      if (result.success) {
        setStatus("success");
        onSynced?.();
      } else {
        setStatus("error");
      }
    } catch {
      setStatus("error");
    } finally {
      setTimeout(() => setStatus("idle"), 2500);
    }
  };

  return (
    <button
      onClick={handleClick}
      disabled={status === "loading"}
      className="flex items-center gap-2 px-5 py-2.5 rounded-xl font-medium text-white
                 bg-gradient-to-r from-[#7C3AED] to-[#A855F7] shadow-[0_4px_20px_rgba(124,58,237,0.25)]
                 hover:shadow-[0_8px_30px_rgba(124,58,237,0.35)] hover:-translate-y-0.5
                 transition-all duration-300 disabled:opacity-60 disabled:cursor-not-allowed"
    >
      {status === "loading" && <RefreshCw size={18} className="animate-spin" />}
      {status === "success" && <CheckCircle2 size={18} />}
      {status === "error" && <XCircle size={18} />}
      {status === "idle" && <RefreshCw size={18} />}

      {status === "loading" && "Updating..."}
      {status === "success" && "Updated"}
      {status === "error" && "Failed — retry"}
      {status === "idle" && "Update Inventory"}
    </button>
  );
}