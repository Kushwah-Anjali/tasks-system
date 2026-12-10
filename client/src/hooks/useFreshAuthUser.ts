import { useCallback, useEffect, useState } from "react";
import { getSessionUser } from "../services/authService";
import type { AuthUser } from "../types/auth";
import { getCurrentUser, saveCurrentUser } from "../utils/authStorage";

export default function useFreshAuthUser() {
  const [user, setUser] = useState<AuthUser | null>(() => getCurrentUser());
  const refreshUser = useCallback(async () => {
    try {
      const next = await getSessionUser();
      saveCurrentUser(next);
      setUser(next);
      return next;
    } catch {
      const current = getCurrentUser();
      setUser(current);
      return current;
    }
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => { void refreshUser(); }, 0);
    const interval = window.setInterval(() => { void refreshUser(); }, 30_000);
    const onFocus = () => { void refreshUser(); };
    const onVisibility = () => { if (document.visibilityState === "visible") void refreshUser(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refreshUser]);
  return { user, refreshUser };
}
