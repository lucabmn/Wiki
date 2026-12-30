import { m } from "@octavo/i18n/messages";
import { ArrowSquareOut, X } from "@phosphor-icons/react";
import { useEffect, useRef } from "react";

export type LightboxImage = { src: string; alt: string; caption: string };

/** Full-size image in a native modal dialog: Esc, backdrop click and the close button dismiss it. */
export function Lightbox({ image, onClose }: { image: LightboxImage | null; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialog.current;
    if (image && el && !el.open) el.showModal();
  }, [image]);

  return (
    <dialog
      ref={dialog}
      className="lightbox"
      aria-label={image?.alt || m.page_lightbox_aria()}
      // Light dismiss: `closedby` where supported, a backdrop click check elsewhere.
      {...{ closedby: "any" }}
      onClick={(event) => {
        if (event.target === dialog.current) dialog.current.close();
      }}
      onClose={onClose}
    >
      {image ? (
        <figure>
          <img src={image.src} alt={image.alt} />
          <figcaption>
            <span className="min-w-0 flex-1">{image.caption || image.alt}</span>
            <a
              href={`${image.src}${image.src.includes("?") ? "&" : "?"}download=1`}
              className="lightbox-action"
            >
              <ArrowSquareOut size={14} /> {m.page_lightbox_download()}
            </a>
            <button type="button" className="lightbox-action" onClick={() => dialog.current?.close()}>
              <X size={14} /> {m.page_lightbox_close()}
            </button>
          </figcaption>
        </figure>
      ) : null}
    </dialog>
  );
}
