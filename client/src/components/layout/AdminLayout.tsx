import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useMobileDrawer } from "../../hooks/useMobileDrawer";
import { Menu, X, Users, Settings } from "../ui/icons";
import { useLogout } from "../../hooks/useLogout";
import type { AuthUser } from "../../types/auth";
import UserAvatar from "../profile/UserAvatar";
import { useUserAvatarProfile } from "../../hooks/useUserAvatarProfile";

export default function AdminLayout({ user, children }: { user: AuthUser; children: ReactNode }) {
  const { profile, defaultPresetId } = useUserAvatarProfile(user.id);
  const { handleLogout, isLoggingOut } = useLogout();
  const [open, setOpen] = useState(false);
  const drawerRef = useMobileDrawer(open, () => setOpen(false));
  const location = useLocation();
  return (
    <div className="app-shell min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      {open && <button type="button" aria-label="Close sidebar" title="Close sidebar" onClick={() => setOpen(false)} className="fixed inset-0 z-40 bg-slate-950/40 lg:hidden" />}
      <aside ref={drawerRef} id="app-sidebar" className={`app-sidebar fixed inset-y-0 left-0 z-50 flex flex-col border-r border-slate-200 bg-white transition-transform lg:translate-x-0 ${open ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="flex h-20 items-center justify-between border-b border-slate-200 px-5">
          <div><p className="text-lg font-bold text-slate-800">Workplace</p><p className="text-xs text-slate-500">IT administration</p></div>
          <button type="button" aria-label="Close sidebar" title="Close sidebar" onClick={() => setOpen(false)} className="rounded-lg p-2 text-slate-600 lg:hidden"><X /></button>
        </div>
        <nav className="flex-1 space-y-2 overflow-y-auto" aria-label="Administration">
          {([{ path: "/admin/accounts", label: "Accounts", Icon: Users }, { path: "/settings", label: "Settings", Icon: Settings }]).map(({ path, label, Icon }) => <Link key={path} to={path} onClick={() => setOpen(false)} aria-current={location.pathname === path ? "page" : undefined} className={`flex items-center gap-3 rounded-xl border font-semibold ${location.pathname === path ? "border-blue-200 bg-blue-50 text-blue-800" : "border-transparent text-slate-600 hover:bg-slate-50"}`}><Icon />{label}</Link>)}
        </nav>
      </aside>
      <div className="app-content">
      <header className="app-topbar sticky top-0 z-30 border-b border-[#E2E8F0] bg-white">
        <div className="mx-auto flex min-h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" aria-label="Open sidebar" title="Open sidebar" aria-controls="app-sidebar" aria-expanded={open} onClick={() => setOpen(true)} className="rounded-lg p-2 text-slate-600 lg:hidden"><Menu /></button>
            <div className="hidden h-9 w-9 shrink-0 sm:flex items-center justify-center rounded-xl bg-blue-600 text-sm font-bold text-white">TS</div>
            <div className="hidden min-w-0 sm:block">
              <p className="truncate text-sm font-bold">Task System</p>
              <p className="text-xs text-slate-500">IT administration</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <UserAvatar userId={user.id} name={user.full_name} presetId={profile.avatarPresetId || defaultPresetId} photoUrl={profile.photoUrl} size={36} />
            <span className="hidden max-w-40 truncate text-sm font-medium sm:block">{user.full_name}</span>
            <Link to="/settings" className="rounded-lg px-2 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">Settings</Link>
            <button type="button" onClick={() => void handleLogout()} disabled={isLoggingOut} className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">{isLoggingOut ? "Signing out…" : "Sign out"}</button>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl px-4 py-5 sm:px-6 sm:py-7 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
