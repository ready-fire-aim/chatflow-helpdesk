export function InboxLoadingSkeleton() {
  return (
    <div className="flex h-[calc(100vh-3.5rem)] w-full animate-pulse overflow-hidden bg-white">
      {/* Left Folder Sidebar Skeleton */}
      <div className="w-56 border-r border-slate-200 bg-slate-50/60 p-3 space-y-2">
        <div className="h-7 w-full rounded bg-slate-200/80" />
        <div className="pt-2 space-y-1.5">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-6 w-full rounded bg-slate-200/60" />
          ))}
        </div>
      </div>

      {/* Middle Conversation List Skeleton */}
      <div className="w-96 border-r border-slate-200 p-3 space-y-3">
        <div className="h-8 w-full rounded bg-slate-200/70" />
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="space-y-2 rounded-md border border-slate-100 p-3">
            <div className="flex justify-between">
              <div className="h-3.5 w-28 rounded bg-slate-200" />
              <div className="h-3 w-12 rounded bg-slate-200" />
            </div>
            <div className="h-4 w-5/6 rounded bg-slate-200" />
            <div className="h-3 w-full rounded bg-slate-100" />
          </div>
        ))}
      </div>

      {/* Main Conversation Thread Skeleton */}
      <div className="flex-1 p-6 space-y-4">
        <div className="h-10 w-3/4 rounded bg-slate-200/70" />
        <div className="h-36 w-full rounded-lg border border-slate-100 bg-slate-50" />
        <div className="h-36 w-full rounded-lg border border-slate-100 bg-slate-50" />
      </div>
    </div>
  );
}

