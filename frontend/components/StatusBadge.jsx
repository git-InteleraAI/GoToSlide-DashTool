const STYLES = {
  Assigned: "bg-[#EFF6FF] text-[#2563EB]",
  Submitted: "bg-[#FEF3C7] text-[#B45309]",
  "In Review": "bg-[#FEF3C7] text-[#B45309]",
  Approved: "bg-[#DCFCE7] text-[#15803D]",
  Rejected: "bg-[#FEE2E2] text-[#B91C1C]",
  Unassigned: "bg-[#F1F5F9] text-[#64748B]",
};

export default function StatusBadge({ status }) {
  return (
    <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${STYLES[status] || STYLES.Unassigned}`}>
      {status}
    </span>
  );
}