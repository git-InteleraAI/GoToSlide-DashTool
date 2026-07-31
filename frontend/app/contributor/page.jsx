import { Suspense } from "react";
import ContributorClient from "./ContributorClient";

// Avoid CSR-bailout prerender errors for client hooks (useSearchParams)
// on some build environments (Vercel). The contributor dashboard is
// user-specific and can be rendered dynamically at request time.
export const dynamic = "force-dynamic";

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

export default function Page() {
  return (
    <Suspense fallback={<FullScreenLoader />}>
      <ContributorClient />
    </Suspense>
  );
}
