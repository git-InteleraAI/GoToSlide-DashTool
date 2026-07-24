// MODIFIED: frontend/components/StatCard.jsx
// Each stat now has its own color identity via the `tone` prop
// (violet | amber | sky | emerald) — a thin gradient accent bar on top,
// a tinted icon chip, and tabular numerals. Defaults to violet, so any
// existing <StatCard /> without a tone still works.

const TONES = {
  violet: { chip: "#F3E8FF", icon: "#7C3AED", bar: "linear-gradient(90deg,#7C3AED,#A855F7)" },
  amber: { chip: "#FEF3C7", icon: "#B45309", bar: "linear-gradient(90deg,#F59E0B,#FBBF24)" },
  sky: { chip: "#E0F2FE", icon: "#0369A1", bar: "linear-gradient(90deg,#0284C7,#38BDF8)" },
  emerald: { chip: "#D1FAE5", icon: "#047857", bar: "linear-gradient(90deg,#059669,#34D399)" },
};

export default function StatCard({ icon: Icon, label, value, tone = "violet" }) {
  const t = TONES[tone] || TONES.violet;

  return (
    <div className="premium-card p-5 relative overflow-hidden">
      <div
        className="absolute top-0 left-0 right-0 h-[3px]"
        style={{ background: t.bar }}
        aria-hidden="true"
      />
      <div className="flex items-center justify-between mb-4">
        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#64748B]">
          {label}
        </p>
        {Icon && (
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center"
            style={{ backgroundColor: t.chip }}
          >
            <Icon size={15} style={{ color: t.icon }} />
          </div>
        )}
      </div>
      <p className="text-[32px] leading-none font-semibold text-[#0F172A] tabular-nums">
        {value}
      </p>
    </div>
  );
}