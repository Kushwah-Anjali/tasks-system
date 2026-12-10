import { useEffect, useRef, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";

const interactive = 'a, button, input, select, textarea, label, summary, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="menu"], [role="menuitem"], [contenteditable="true"], [tabindex]:not([role="region"])';
const isInteractive = (target: EventTarget | null) => {
  if (!(target instanceof Element)) return false;
  const control = target.closest(interactive);
  // Keyboard-focusable/clickable rows are still valid drag surfaces.
  return Boolean(control && control.tagName !== "TR");
};
const hasHorizontalOverflow = (container: HTMLElement) => container.scrollWidth > container.clientWidth + 1;

/** Native touch/trackpad scrolling with mouse drag-to-pan on non-interactive table areas. */
export default function TableScroll({ children, label = "Table", className = "" }: { children: ReactNode; label?: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const suppressClickUntil = useRef(0);

  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    let gesture: { id: number; x: number; y: number; left: number; top: number; mouse: boolean; dragged: boolean } | null = null;
    const updateDraggableState = () => container.classList.toggle("is-horizontally-scrollable", hasHorizontalOverflow(container));
    updateDraggableState();
    const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateDraggableState);
    resizeObserver?.observe(container);
    const table = container.querySelector("table");
    if (table) resizeObserver?.observe(table);
    window.addEventListener("resize", updateDraggableState);
    const finish = (event?: PointerEvent) => {
      if (!gesture || (event && event.pointerId !== gesture.id)) return;
      const id = gesture.id;
      const dragged = gesture.dragged;
      gesture = null;
      container.classList.remove("is-panning");
      if (container.hasPointerCapture(id)) container.releasePointerCapture(id);
      if (dragged) suppressClickUntil.current = Date.now() + 500;
    };
    const down = (event: PointerEvent) => {
      suppressClickUntil.current = 0;
      if (!event.isPrimary || event.button !== 0 || event.shiftKey || isInteractive(event.target) || !(event.target instanceof Element) || !event.target.closest("table") || !hasHorizontalOverflow(container)) return;
      gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, left: container.scrollLeft, top: container.scrollTop, mouse: event.pointerType === "mouse", dragged: false };
    };
    const move = (event: PointerEvent) => {
      if (!gesture || event.pointerId !== gesture.id) return;
      const dx = event.clientX - gesture.x;
      const dy = event.clientY - gesture.y;
      if (!gesture.dragged && Math.hypot(dx, dy) < 7) return;
      gesture.dragged = true;
      suppressClickUntil.current = Number.POSITIVE_INFINITY;
      if (!gesture.mouse) return; // The browser owns touch scrolling and momentum.
      if (!container.hasPointerCapture(event.pointerId)) container.setPointerCapture(event.pointerId);
      container.classList.add("is-panning");
      window.getSelection()?.removeAllRanges();
      event.preventDefault();
      container.scrollLeft = gesture.left - dx;
      container.scrollTop = gesture.top - dy;
    };
    const wheel = (event: WheelEvent) => {
      if (!event.shiftKey || event.ctrlKey || event.deltaX !== 0) return;
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? container.clientWidth : 1);
      const canScroll = delta > 0 ? container.scrollLeft < container.scrollWidth - container.clientWidth - 1 : container.scrollLeft > 0;
      if (!canScroll) return; // Let the page scroll at table boundaries.
      event.preventDefault();
      container.scrollLeft += delta;
    };
    container.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    const blur = () => finish();
    window.addEventListener("blur", blur);
    container.addEventListener("lostpointercapture", finish);
    container.addEventListener("wheel", wheel, { passive: false });
    return () => {
      finish();
      container.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      window.removeEventListener("blur", blur);
      window.removeEventListener("resize", updateDraggableState);
      resizeObserver?.disconnect();
      container.removeEventListener("lostpointercapture", finish);
      container.removeEventListener("wheel", wheel);
    };
  }, []);

  return <div ref={ref} className={`app-table-scroll ${className}`} role="region" aria-label={`${label}. Scroll in both directions; drag with a mouse to pan, or Shift-drag to select text.`} tabIndex={0}
    onClickCapture={(event) => {
      if (suppressClickUntil.current) {
        const shouldSuppress = event.detail !== 0 && Date.now() <= suppressClickUntil.current;
        suppressClickUntil.current = 0;
        if (!shouldSuppress) return;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const target = event.target;
      if (target instanceof Element && target.closest("tbody tr") && !isInteractive(target) && window.getSelection()?.toString()) {
        event.preventDefault();
        event.stopPropagation();
      }
    }}
    onClick={(event) => {
      if (event.defaultPrevented || event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || isInteractive(event.target) || window.getSelection()?.toString()) return;
      const row = (event.target as Element).closest<HTMLElement>("tr[data-lead-id]");
      if (row?.dataset.rowHref) navigate(row.dataset.rowHref);
      else if (row?.dataset.leadId) navigate(`/leads/${row.dataset.leadId}`);
    }}>{children}</div>;
}
