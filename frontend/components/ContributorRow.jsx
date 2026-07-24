// MODIFIED: frontend/components/ContributorRow.jsx
// Contributor cell now shows an avatar chip + display name (email as the
// secondary line), and counts render as small tinted chips instead of
// bare colored numbers — easier to scan across a wide table.

import { initialsOf, displayNameOf } from "@/lib/nameUtils";

function CountChip({ value, bg, fg }) {
  if (!value) return <span className="text-[#CBD5E1]">—</span>;
  return (
    <span
      className="inline-flex items-center justify-center min-w-[26px] h-6 px-2 rounded-full text-xs font-semibold"
      style={{ backgroundColor: bg, color: fg }}
    >
      {value}
    </span>
  );
}

export default function ContributorRow({ contributor }) {
  return (
    <tr className="border-b border-[#F1F5F9] hover:bg-[#FAF9FF] transition-colors">
      <td className="px-5 py-3">
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-full bg-[#F3E8FF] text-[#7C3AED] text-[11px] font-semibold flex items-center justify-center shrink-0">
            {initialsOf(contributor.email)}
          </span>
          <div className="min-w-0">
            <p className="font-medium leading-tight truncate">{displayNameOf(contributor.email)}</p>
            <p className="text-xs text-[#94A3B8] truncate">{contributor.email}</p>
          </div>
        </div>
      </td>
      <td className="px-5 py-3 font-semibold tabular-nums">{contributor.total}</td>
      <td className="px-5 py-3"><CountChip value={contributor.assigned} bg="#EFF6FF" fg="#2563EB" /></td>
      <td className="px-5 py-3"><CountChip value={contributor.submitted + contributor.inReview} bg="#FEF3C7" fg="#B45309" /></td>
      <td className="px-5 py-3"><CountChip value={contributor.approved} bg="#DCFCE7" fg="#15803D" /></td>
      <td className="px-5 py-3"><CountChip value={contributor.rejected} bg="#FEE2E2" fg="#B91C1C" /></td>
    </tr>
  );
}