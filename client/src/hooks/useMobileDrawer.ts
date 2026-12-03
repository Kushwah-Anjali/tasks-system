import { useEffect, useRef } from "react";

/** Keep the translated mobile sidebar out of the tab order; trap focus when open. */
export function useMobileDrawer(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => {
    const drawer = ref.current;
    if (!drawer) return;
    const desktop = window.matchMedia("(min-width: 1024px)");
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    const content = document.querySelector<HTMLElement>(".app-content");
    const previousInert = content?.inert || false;
    const sync = () => {
      const modal = open && !desktop.matches;
      drawer.inert = !open && !desktop.matches;
      drawer.setAttribute("aria-label", "Main navigation");
      if (modal) { drawer.setAttribute("role", "dialog"); drawer.setAttribute("aria-modal", "true"); }
      else { drawer.removeAttribute("role"); drawer.removeAttribute("aria-modal"); }
      if (content) content.inert = modal || previousInert;
      document.body.style.overflow = modal ? "hidden" : previousOverflow;
    };
    sync();
    const timer = requestAnimationFrame(() => {
      if (open && !desktop.matches) drawer.querySelector<HTMLElement>("button, a[href]")?.focus();
    });
    const onKey = (event: KeyboardEvent) => {
      if (!open || desktop.matches) return;
      if (event.key === "Escape") { event.preventDefault(); closeRef.current(); }
      if (event.key !== "Tab") return;
      const items = Array.from(drawer.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), [tabindex="0"]')).filter((item) => item.getClientRects().length > 0);
      const first = items[0]; const last = items.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    desktop.addEventListener("change", sync);
    document.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(timer);
      desktop.removeEventListener("change", sync);
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
      if (content) content.inert = previousInert;
      drawer.inert = false;
      if (open && !desktop.matches) previousFocus?.focus();
    };
  }, [open]);
  return ref;
}
