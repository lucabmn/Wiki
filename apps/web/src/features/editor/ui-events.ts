/**
 * Requests from keyboard shortcuts and menus to editor UI that lives elsewhere (the toolbar's link
 * picker, the emoji panel, the shortcut overview). One editor is mounted at a time, so a module-level bus is enough.
 */
type EditorRequest = "link" | "shortcuts" | "emoji";

const bus = new EventTarget();

export const requestEditorUi = (request: EditorRequest) => bus.dispatchEvent(new Event(request));

export function onEditorUi(request: EditorRequest, listener: () => void) {
  bus.addEventListener(request, listener);
  return () => bus.removeEventListener(request, listener);
}
