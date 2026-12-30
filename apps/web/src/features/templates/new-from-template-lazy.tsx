import { lazy, Suspense } from "react";

const Lazy = lazy(() => import("./new-from-template.tsx"));

/** The picker with its previews loads when it is opened. */
export function NewFromTemplateDialog(props: { spaceId?: string; onClose: () => void }) {
  return (
    <Suspense>
      <Lazy {...props} />
    </Suspense>
  );
}
