import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";

/** The brand signature, set like a dictionary headword. `notFound` is the 404 variant. */
export function DictionaryEntry({ className, notFound = false }: { className?: string; notFound?: boolean }) {
  return (
    <div className={cx("max-w-[34ch] font-display text-xl leading-[1.45] text-fg", className)}>
      <p className="mb-[0.35em] flex flex-wrap items-baseline gap-x-[0.55em]">
        <b className="text-[1.6em] font-[560] tracking-[-0.015em]">oc·ta·vo</b>
        <span className="font-[350] text-muted">/ɒkˈtɑːvəʊ/</span>
        <span className="font-[350] text-muted">{m.common_dictionary_noun()}</span>
      </p>
      {notFound ? (
        <p className="font-[350] text-muted">{m.common_dictionary_not_found()}</p>
      ) : (
        <ol className="font-[350]">
          <li>
            <b className="mr-2 font-[650]">1</b>
            {m.auth_dictionary_sense_sheet()}
          </li>
          <li>
            <b className="mr-2 font-[650]">2</b>
            {m.auth_dictionary_sense_company()}
          </li>
        </ol>
      )}
    </div>
  );
}
