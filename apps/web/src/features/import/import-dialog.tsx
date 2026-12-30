import { lazy, Suspense, useState } from "react";

const ImportFlow = lazy(() => import("./import-flow.tsx"));

export type ImportDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The space to import into; without it the person chooses one. */
  spaceId?: string;
};

/** Turns documents into wiki pages. The flow and its parsers load when the dialog first opens. */
export function ImportDialog(props: ImportDialogProps) {
  const [used, setUsed] = useState(props.open);
  if (props.open && !used) setUsed(true);
  return used ? (
    <Suspense fallback={null}>
      <ImportFlow {...props} />
    </Suspense>
  ) : null;
}
