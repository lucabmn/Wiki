import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { LinkSimple } from "@phosphor-icons/react";
import { PageRestrictions } from "#/features/access/page-restrictions.tsx";
import { copyText } from "#/lib/clipboard.ts";
import { PublicLink } from "./public-link.tsx";

/** Everything about who gets to see a page: its link, access inside the workspace, and the public link. */
export function ShareDialog({ pageId, onClose }: { pageId: string; onClose: () => void }) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={m.share_title()}
      className="max-h-[calc(100dvh-2rem)] w-[min(36rem,calc(100vw-2rem))] overflow-y-auto"
    >
      <section aria-labelledby="share-access">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h3 id="share-access" className="text-md font-semibold text-fg">
            {m.share_access()}
          </h3>
          <Button
            size="sm"
            className="pointer-coarse:h-10"
            onClick={() =>
              void copyText(
                `${window.location.origin}/pages/${encodeURIComponent(pageId)}`,
                m.page_toast_link_copied(),
              )
            }
          >
            <LinkSimple size={15} />
            {m.share_copy_link()}
          </Button>
        </div>
        <PageRestrictions pageId={pageId} />
      </section>
      <PublicLink pageId={pageId} />
    </Dialog>
  );
}
