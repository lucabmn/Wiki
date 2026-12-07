import { m } from "@octavo/i18n/messages";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { NodeViewContent, type NodeViewProps, NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import { CODE_LANGUAGES, languageId, lowlight } from "./lowlight.ts";

function CodeBlockView({ node, updateAttributes, editor }: NodeViewProps) {
  const language = languageId(node.attrs.language as string | null);
  const known = !language || CODE_LANGUAGES.some((l) => l.id === language);
  return (
    <NodeViewWrapper as="div" className="code-block">
      {editor.isEditable ? (
        <select
          contentEditable={false}
          aria-label={m.editor_code_language_aria()}
          value={language}
          onChange={(e) => updateAttributes({ language: e.target.value || null })}
          className="code-language"
        >
          {known ? null : <option value={language}>{language}</option>}
          <option value="">{m.editor_code_language_plain()}</option>
          {CODE_LANGUAGES.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
      ) : null}
      <pre data-language={language || undefined}>
        <NodeViewContent<"code"> as="code" className={language ? `language-${language}` : undefined} />
      </pre>
    </NodeViewWrapper>
  );
}

/** Code block with lowlight highlighting and a language picker. */
export const CodeBlock = CodeBlockLowlight.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView);
  },
}).configure({ lowlight, defaultLanguage: null, enableTabIndentation: true });
