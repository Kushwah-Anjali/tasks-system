import { useCallback, useEffect, useState } from "react";
import { getDefaultAvatarPresetId } from "../utils/avatarPresets";
import { getMyProfile, profileRefreshRequestedEventName, profileUpdatedEventName, type UserAvatarProfile } from "../services/profileService";

const emptyProfile = (): UserAvatarProfile => ({ avatarPresetId: null, photoUrl: null, photoUrlExpiresAt: null, hasPhoto: false, photoContentType: null, photoSize: null, photoUpdatedAt: null, photoUploadsAvailable: false });

export function useUserAvatarProfile(userId: number) {
  const [profile, setProfile] = useState<UserAvatarProfile>(emptyProfile);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const reload = useCallback(async () => {
    setError("");
    try { setProfile(await getMyProfile()); }
    catch { setError("Unable to load your profile picture settings."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    // The request is asynchronous; its state updates happen after the effect returns.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
    const handleProfileUpdated = (event: Event) => {
      const updated = (event as CustomEvent<UserAvatarProfile | undefined>).detail;
      if (updated) setProfile(updated);
      void reload();
    };
    window.addEventListener(profileUpdatedEventName, handleProfileUpdated);
    window.addEventListener(profileRefreshRequestedEventName, reload);
    return () => {
      window.removeEventListener(profileUpdatedEventName, handleProfileUpdated);
      window.removeEventListener(profileRefreshRequestedEventName, reload);
    };
  }, [reload]);
  useEffect(() => {
    if (!profile.hasPhoto) return;
    const refreshDelay = profile.photoUrlExpiresAt
      ? Math.max(0, Date.parse(profile.photoUrlExpiresAt) - Date.now() - 30_000)
      : 30_000;
    const timer = window.setTimeout(() => { void reload(); }, refreshDelay);
    return () => window.clearTimeout(timer);
  }, [profile.hasPhoto, profile.photoUrlExpiresAt, reload]);
  return { profile, setProfile, loading, error, reload, defaultPresetId: getDefaultAvatarPresetId(userId) };
}
