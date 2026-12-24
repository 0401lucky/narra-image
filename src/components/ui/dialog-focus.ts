type FocusLayer = {
  activate: () => () => void;
  release?: () => void;
};

const layers: FocusLayer[] = [];

// 兼容 body 传送门及留在原位置的抽屉。只有最上层拥有事件监听和页面锁，
// 后台层先卸载时不去恢复另一层的 inert/overflow 快照。
export function containDialogFocus(
  dialog: HTMLElement,
  portal: HTMLElement,
  trigger: HTMLElement | null | (() => HTMLElement | null),
  onClose: () => void,
  fallback?: HTMLElement | null | (() => HTMLElement | null),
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
    const target = typeof trigger === "function" ? trigger() : trigger;
    if (target?.isConnected) target.focus({ preventScroll: true });
    // 触发器可能已因清理被卸载，或在断点切换后处于 display:none。
    const fallbackTarget = typeof fallback === "function" ? fallback() : fallback;
    if (document.activeElement !== target && fallbackTarget?.isConnected) fallbackTarget.focus({ preventScroll: true });
  };
}

function activateFocus(dialog: HTMLElement, portal: HTMLElement, onClose: () => void) {
  const previousOverflow = document.body.style.overflow;
  const previousPadding = document.body.style.paddingRight;
  const scrollbar = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
  // 只隔离所在分支之外的内容，不能把内嵌抽屉的祖先设为 inert。
  const inertSiblings: HTMLElement[] = [];
  for (let root = portal; root !== document.body && root.parentElement; root = root.parentElement) {
    for (const node of Array.from(root.parentElement.children)) {
      if (node instanceof HTMLElement && node !== root && !["SCRIPT", "STYLE", "LINK"].includes(node.tagName)) {
        inertSiblings.push(node);
      }
    }
  }
  const previousInert = inertSiblings.map((node) => ({ node, value: node.getAttribute("inert") }));
  document.body.style.overflow = "hidden";
  if (scrollbar > 0 && scrollbar < 100) document.body.style.paddingRight = `${parseFloat(getComputedStyle(document.body).paddingRight || "0") + scrollbar}px`;
  const focusable = () => Array.from(dialog.querySelectorAll<HTMLElement>(
    'a[href], button, input:not([type="hidden"]), select, textarea, [tabindex="0"]',
  )).filter((node) => {
    if (node.matches(':disabled, [tabindex="-1"]') || node.closest("[hidden], [inert]")) return false;
    const style = getComputedStyle(node);
    return style.visibility !== "hidden" && style.display !== "none";
  });
  const focusFirst = () => (focusable()[0] ?? dialog).focus({ preventScroll: true });
  focusFirst();
  inertSiblings.forEach((node) => node.setAttribute("inert", ""));
  const handleKey = (event: KeyboardEvent) => {
    if (event.key === "Escape" && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === "Tab") {
      const targets = focusable();
      const first = targets[0];
      const last = targets.at(-1);
      if (!first || !last) { event.preventDefault(); dialog.focus(); return; }
      if (!dialog.contains(document.activeElement)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
      else if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { event.preventDefault(); last.focus(); }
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
