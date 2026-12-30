import { m } from "@octavo/i18n/messages";
import { MenuItem, MenuSub } from "@octavo/ui/menu";
import { CopySimple, Export, FileDoc, FileMd, FilePdf } from "@phosphor-icons/react";
import { downloadWord, saveBlob } from "./download.ts";
import { printPage } from "./print.ts";

export type ExportMenuProps = {
  pageId: string;
  title: string;
  markdown: () => string;
  /** Saves pending changes; false when that did not work. */
  save: () => Promise<boolean>;
  /** The same, and shows the page as readers see it. */
  leaveEditor: () => Promise<boolean>;
  onCopy: (markdown: string) => void;
};

const fileName = (title: string) =>
  (title || m.page_download_fallback_name())
    .replace(/[\\/:*?"<>|]+/g, " ")
    .trim()
    .slice(0, 80) || m.page_download_fallback_name();

/** "Export" in a page's menu. */
export function ExportMenu({ pageId, title, markdown, save, leaveEditor, onCopy }: ExportMenuProps) {
  const text = () => `# ${title || m.common_untitled()}\n\n${markdown()}`;
  return (
    <MenuSub icon={<Export size={16} />} label={m.export_menu()}>
      <MenuItem
        icon={<FilePdf size={16} />}
        onClick={async () => {
          if (await leaveEditor()) await printPage(fileName(title));
        }}
      >
        {m.export_pdf()}
      </MenuItem>
      <MenuItem
        icon={<FileDoc size={16} />}
        onClick={async () => {
          if (await save()) await downloadWord(pageId);
        }}
      >
        {m.export_word()}
      </MenuItem>
      <MenuItem
        icon={<FileMd size={16} />}
        onClick={() =>
          saveBlob(new Blob([text()], { type: "text/markdown;charset=utf-8" }), `${fileName(title)}.md`)
        }
      >
        {m.export_markdown()}
      </MenuItem>
      <MenuItem icon={<CopySimple size={16} />} onClick={() => onCopy(text())}>
        {m.export_copy_markdown()}
      </MenuItem>
    </MenuSub>
  );
}
