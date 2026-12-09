export type ApprovalKeyboardCommand = "next" | "previous" | "approve" | "reject" | "detail" | "batch";

/** Text entry and IME composition always win over single-letter shortcuts. */
export function isEditableKeyboardTarget(target: EventTarget | null): boolean {
    const element = target as HTMLElement | null;
    if (!element || typeof element.tagName !== "string") return false;
    if (element.isContentEditable) return true;
    const tag = element.tagName.toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return true;
    return Boolean(element.closest?.("[contenteditable='true'],[role='textbox'],[role='combobox']"));
}

export function isActionKeyboardTarget(target: EventTarget | null): boolean {
    const element = target as HTMLElement | null;
    if (!element || typeof element.closest !== "function") return false;
    return Boolean(element.closest("button,a,[role='button'],[role='menuitem']"));
}

export function approvalKeyboardCommand(event: KeyboardEvent): ApprovalKeyboardCommand | null {
    if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return null;
    if (isEditableKeyboardTarget(event.target)) return null;
    const key = event.key.toLowerCase();
    if (key === "arrowdown" || key === "j") return "next";
    if (key === "arrowup" || key === "k") return "previous";
    if (key === "a" && event.shiftKey) return "batch";
    if (isActionKeyboardTarget(event.target)) return null;
    if (key === "enter") return "detail";
    if (key === "r") return "reject";
    if (key === "a") return "approve";
    return null;
}
