type FocusLayer = {
  activate: () => () => void;
  release?: () => void;
};

const layers: FocusLayer[] = [];

// 仅用于直接挂到 body 的对话框。只有最上层拥有事件监听和页面锁，
// 后台层先卸载时不去恢复另一层的 inert/overflow 快照。
export function containDialogFocus(
  dialog: HTMLElement, portal: HTMLElement, trigger: HTMLElement | null, onClose: () => void,
  fallback?: HTMLElement | null,
) {
  const layer: FocusLayer = { activate: () => activateFocus(dialog, portal, onClose) };
  layers.at(-1)?.release?.();
  layers.push(layer);
  layer.release = layer.activate();
  return () => {
    const index = layers.indexOf(layer);
    if (index === -1) return;
    layers.splice(index, 1);
    if (index !== layers.length) return;
    layer.release?.();
    const previous = layers.at(-1);
    if (previous) {
      previous.release = previous.activate();
      return;
    }
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    // 触发器可能已因清理被卸载，或在断点切换后处于 display:none。
    if (document.activeElement !== trigger && fallback?.isConnected) fallback.focus({ preventScroll: true });
  };
}

function activateFocus(dialog: HTMLElement, portal: HTMLElement, onClose: () => void) {
  const previousOverflow = document.body.style.overflow;
  const previousPadding = document.body.style.paddingRight;
  const scrollbar = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
  const inertSiblings = Array.from(document.body.children).filter((node): node is HTMLElement => node instanceof HTMLElement && node !== portal && !["SCRIPT", "STYLE", "LINK"].includes(node.tagName));
  const previousInert = inertSiblings.map((node) => ({ node, value: node.getAttribute("inert") }));
  document.body.style.overflow = "hidden";
  if (scrollbar > 0 && scrollbar < 100) document.body.style.paddingRight = `${parseFloat(getComputedStyle(document.body).paddingRight || "0") + scrollbar}px`;
  const focusable = () => Array.from(dialog.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), textarea:not([disabled]), [tabindex="0"]')).filter((node) => !node.closest("[hidden], [inert]") && getComputedStyle(node).visibility !== "hidden" && getComputedStyle(node).display !== "none");
  const focusFirst = () => (focusable()[0] ?? dialog).focus();
  focusFirst();
  inertSiblings.forEach((node) => node.setAttribute("inert", ""));
  const handleKey = (event: KeyboardEvent) => {
    if (event.key === "Escape" && !event.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === "Tab") {
      const targets = focusable();
      const first = targets[0];
      const last = targets.at(-1);
      if (!first || !last) { event.preventDefault(); dialog.focus(); return; }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  };
  const handleFocus = (event: FocusEvent) => {
    if (event.target instanceof Node && !dialog.contains(event.target)) focusFirst();
  };
  document.addEventListener("keydown", handleKey);
  document.addEventListener("focusin", handleFocus);
  return () => {
    document.removeEventListener("keydown", handleKey);
    document.removeEventListener("focusin", handleFocus);
    document.body.style.overflow = previousOverflow;
    document.body.style.paddingRight = previousPadding;
    previousInert.forEach(({ node, value }) => value === null ? node.removeAttribute("inert") : node.setAttribute("inert", value));
  };
}
