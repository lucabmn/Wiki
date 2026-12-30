import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { GlobeSimple, LockSimple, ShareNetwork } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { orpc } from "#/lib/orpc.ts";
import { ShareDialog } from "./share-dialog.tsx";

/** "Share" in the page bar. Its icon tells at a glance when a page is public or restricted. */
export function ShareButton({ pageId, restricted }: { pageId: string; restricted: boolean }) {
  const [open, setOpen] = useState(false);
  const { data } = useQuery(orpc.share.get.queryOptions({ input: { id: pageId } }));
  const isPublic = data?.share?.status === "active";
  const label = isPublic
    ? m.share_button_public()
    : restricted
      ? m.share_button_restricted()
      : m.share_button();
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        aria-label={label}
        title={label}
        className="max-sm:px-1.5"
        onClick={() => setOpen(true)}
      >
        {isPublic ? (
          <GlobeSimple size={16} weight="bold" className="text-mark-strong" />
        ) : restricted ? (
          <LockSimple size={16} weight="fill" className="text-mark-strong" />
        ) : (
          <ShareNetwork size={16} />
        )}
        <span className="max-sm:hidden">{m.share_button()}</span>
      </Button>
      {open ? <ShareDialog pageId={pageId} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
