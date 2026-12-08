/**
 * Loading placeholder for the QR list: the same bordered card of rows as the
 * real list, each row with the preview square, a name, the event line and the
 * buttons.
 */
export function QrRowSkeleton() {
  return (
    <ul className="divide-y divide-[var(--color-brand-border)] overflow-hidden rounded-card border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-raised)]" aria-busy="true">
      {[0, 1, 2].map((i) => (
        <li key={i} className="px-4 py-4 sm:px-5">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:gap-5">
            <div className="flex items-center gap-4 md:w-72 md:shrink-0">
              <div className="skeleton h-24 w-24 shrink-0 rounded-field" />
              <div className="space-y-2">
                <div className="skeleton h-4 w-24 rounded" />
                <div className="skeleton h-3.5 w-32 rounded" />
              </div>
            </div>
            <div className="flex-1 space-y-2">
              <div className="skeleton h-3.5 w-16 rounded" />
              <div className="skeleton h-4 w-40 rounded" />
            </div>
            <div className="flex items-center gap-2">
              <div className="skeleton h-9 w-28 rounded-field" />
              <div className="skeleton h-9 w-28 rounded-field" />
              <div className="skeleton h-9 w-10 rounded-field" />
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
