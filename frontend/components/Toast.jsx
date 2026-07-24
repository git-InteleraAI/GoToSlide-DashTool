// NEW FILE: frontend/components/Toast.jsx
// Lightweight toast for success/error feedback after every action.
// Usage in a page:
//   const [toast, setToast] = useState(null);
//   setToast({ type: "success", message: "Task approved" });
//   <Toast toast={toast} onClose={() => setToast(null)} />

"use client";

import { useEffect } from "react";
import { CheckCircle2, XCircle, X } from "lucide-react";

export default function Toast({ toast, onClose, duration = 4000 }) {
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(onClose, duration);
    return () => clearTimeout(t);
  }, [toast, onClose, duration]);

  if (!toast) return null;

  const isError = toast.type === "error";

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5
                 bg-white border border-[#E2E8F0] rounded-xl shadow-[0_8px_30px_rgba(0,0,0,0.12)]
                 px-4 py-3 text-sm fade-in max-w-[90vw]"
    >
      {isError ? (
        <XCircle size={17} className="text-[#DC2626] shrink-0" />
      ) : (
        <CheckCircle2 size={17} className="text-[#16A34A] shrink-0" />
      )}
      <span className="text-[#0F172A]">{toast.message}</span>
      <button onClick={onClose} aria-label="Dismiss" className="ml-1 text-[#94A3B8] hover:text-[#64748B]">
        <X size={14} />
      </button>
    </div>
  );
}
