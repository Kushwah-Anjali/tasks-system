import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import type { ResultDestination } from "../../utils/resultNavigation";

export default function ResultNavigationBridge() {
  const navigate = useNavigate();

  useEffect(() => {
    if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
    const onNavigate = (event: Event) => {
      const destination = (event as CustomEvent<ResultDestination>).detail;
      if (!destination?.path || !destination.headingId) return;
      navigate(destination.path, { replace: true });
      let attempts = 0;
      const settle = () => {
        attempts += 1;
        const main = document.querySelector<HTMLElement>("main");
        main?.scrollTo({ top: 0, left: 0, behavior: "instant" });
        document.scrollingElement?.scrollTo({ top: 0, left: 0, behavior: "instant" });
        document.querySelectorAll<HTMLElement>("main .lead-table-scroll, main [data-table-scroll], main .overflow-x-auto, main .overflow-auto, main .overflow-y-auto").forEach((container) => {
          container.scrollTo({ top: 0, left: 0, behavior: "instant" });
        });
        const heading = document.getElementById(destination.headingId);
        if (heading) {
          heading.focus({ preventScroll: true });
          heading.scrollIntoView({ block: "start", behavior: "instant" });
        } else if (attempts < 5) {
          requestAnimationFrame(settle);
        }
      };
      requestAnimationFrame(settle);
    };
    window.addEventListener("task-system:result-navigation", onNavigate);
    return () => window.removeEventListener("task-system:result-navigation", onNavigate);
  }, [navigate]);

  return null;
}
