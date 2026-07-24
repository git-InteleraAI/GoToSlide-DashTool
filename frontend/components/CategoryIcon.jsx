// NEW FILE: frontend/components/CategoryIcon.jsx
// The colored category thumbnail from the prototype — one shared component
// so the admin queue and contributor task cards look identical.
// Add more categories to CATEGORY_STYLES as your sheet grows; anything
// unknown falls back to a neutral file icon.

import { Milestone, ListOrdered, Repeat, FileText } from "lucide-react";

const CATEGORY_STYLES = {
  Timeline: { icon: Milestone, bg: "#EEEDFE", fg: "#534AB7" },
  Steps: { icon: ListOrdered, bg: "#E1F5EE", fg: "#0F6E56" },
  Loop: { icon: Repeat, bg: "#FAECE7", fg: "#993C1D" },
};

const FALLBACK = { icon: FileText, bg: "#F1F5F9", fg: "#64748B" };

export function categoryBadgeStyle(category) {
  const s = CATEGORY_STYLES[category] || FALLBACK;
  return { backgroundColor: s.bg, color: s.fg };
}

export default function CategoryIcon({ category, size = "md" }) {
  const s = CATEGORY_STYLES[category] || FALLBACK;
  const Icon = s.icon;
  const box = size === "sm" ? "w-10 h-8" : "w-[52px] h-10";
  const iconSize = size === "sm" ? 15 : 18;

  return (
    <div
      className={`${box} rounded-lg flex items-center justify-center shrink-0`}
      style={{ backgroundColor: s.bg }}
      aria-hidden="true"
    >
      <Icon size={iconSize} style={{ color: s.fg }} />
    </div>
  );
}
