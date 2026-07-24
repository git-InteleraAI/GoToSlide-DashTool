// NEW FILE: frontend/components/Skeleton.jsx
// Skeleton placeholders so initial loads don't show a bare "Loading..." string.

export function StatSkeleton() {
  return (
    <div className="premium-card p-6">
      <div className="skeleton h-4 w-24 mb-4" />
      <div className="skeleton h-8 w-14" />
    </div>
  );
}

export function RowSkeleton() {
  return (
    <div className="premium-card p-5 flex items-center justify-between">
      <div className="flex-1">
        <div className="skeleton h-4 w-64 mb-2.5" />
        <div className="skeleton h-3 w-40" />
      </div>
      <div className="flex gap-2">
        <div className="skeleton h-9 w-24" />
        <div className="skeleton h-9 w-24" />
      </div>
    </div>
  );
}
