import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { ChevronDown, LogOut, Menu, Settings } from "../ui/icons";
import type { ReactNode } from "react";
import { useLogout } from "../../hooks/useLogout";
import { useNotificationCenter } from "../../hooks/useNotificationCenter";
import NotificationPanel from "./NotificationPanel";
import UserAvatar from "../profile/UserAvatar";
import { useUserAvatarProfile } from "../../hooks/useUserAvatarProfile";

function ProfileMenuItem({
  icon,
  label,
  danger = false,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  danger?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition-colors duration-150 ${danger
        ? "text-[#EF4444] hover:bg-red-50"
        : "text-[#334155] hover:bg-[#F1F5F9]"
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

interface EmployeeNavbarProps {
  sidebarOpen?: boolean;
  onMenuClick: () => void;
  employeeId: number;
  employeeName: string;
  employeeInitials: string;
}

export default function EmployeeNavbar({
  sidebarOpen = false,
  onMenuClick,
  employeeId,
  employeeName,
}: EmployeeNavbarProps) {
  const navigate = useNavigate();
  const { profile, defaultPresetId } = useUserAvatarProfile(employeeId);
  const notificationCenter = useNotificationCenter(employeeId);
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);
  const { handleLogout, isLoggingOut } = useLogout();

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(event.target as Node)) {
        setProfileOpen(false);
      }
    };

    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setProfileOpen(false); profileRef.current?.querySelector("button")?.focus(); } };
    document.addEventListener("keydown", escape);
    document.addEventListener("mousedown", handleClickOutside);
    return () => { document.removeEventListener("mousedown", handleClickOutside); document.removeEventListener("keydown", escape); };
  }, []);

  return (
    <header className="app-topbar sticky top-0 z-30 flex h-20 items-center gap-3 border-b border-[#E2E8F0] bg-white/95 px-4 backdrop-blur-sm sm:px-6">
      <button
        type="button"
        onClick={onMenuClick}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#64748B] transition-colors hover:bg-[#F1F5F9] lg:hidden"
        aria-label="Open sidebar" title="Open sidebar" aria-controls="app-sidebar" aria-expanded={sidebarOpen}
      >
        <Menu className="h-5 w-5" />
      </button>

      <div className="ml-auto flex items-center gap-2 sm:gap-3">
        <NotificationPanel
          notifications={notificationCenter.notifications}
          unreadCount={notificationCenter.unreadCount}
          loading={notificationCenter.loading}
          error={notificationCenter.error}
          soundEnabled={notificationCenter.soundEnabled}
          soundReady={notificationCenter.soundReady}
          soundBlocked={notificationCenter.soundBlocked}
          refresh={notificationCenter.refresh}
          markRead={notificationCenter.markRead}
          markAllRead={notificationCenter.markAllRead}
          toggleSound={notificationCenter.toggleSound}
          muteSound={notificationCenter.muteSound}
          onOpenNotification={(notification) => {
            if (notification.link) navigate(notification.link);
          }}
        />

        <div className="relative" ref={profileRef}>
          <button
            type="button"
            onClick={() => setProfileOpen((current) => !current)}
            className="flex items-center gap-2 rounded-xl px-1.5 py-1 transition-colors hover:bg-[#F1F5F9] sm:pl-1.5 sm:pr-3"
            aria-label="Account menu" aria-expanded={profileOpen} title="Account menu"
          >
            <UserAvatar userId={employeeId} name={employeeName} presetId={profile.avatarPresetId || defaultPresetId} photoUrl={profile.photoUrl} size={40} />
            <span className="hidden text-sm font-medium text-[#0F172A] sm:block">{employeeName}</span>
            <ChevronDown className="hidden h-4 w-4 text-[#64748B] sm:block" />
          </button>

          <AnimatePresence>
            {profileOpen ? (
              <motion.div
                initial={{ opacity: 0, y: -8, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.98 }}
                transition={{ duration: 0.15 }}
                className="absolute right-0 z-50 mt-2 w-56 rounded-2xl border border-[#E2E8F0] bg-white p-2 shadow-[0_8px_24px_rgba(15,23,42,0.1)]"
              >
                <div className="px-3 py-2.5">
                  <p className="truncate text-sm font-semibold text-[#0F172A]">{employeeName}</p>
                  <p className="text-xs text-[#64748B]">Employee</p>
                </div>
                <div className="my-1 h-px bg-[#E2E8F0]" />
                <ProfileMenuItem icon={<Settings className="h-4 w-4" />} label="Settings" onClick={() => { setProfileOpen(false); navigate("/settings"); }} />
                <ProfileMenuItem
                  icon={<LogOut className="h-4 w-4" />}
                  label={isLoggingOut ? "Signing out..." : "Sign out"}
                  danger
                  onClick={() => void handleLogout()}
                />
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      </div>
    </header>
  );
}
