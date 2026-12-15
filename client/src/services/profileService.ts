import api from "./api";
import type { AvatarPresetId } from "../utils/avatarPresets";

export interface UserAvatarProfile {
  avatarPresetId: AvatarPresetId | null;
  photoUrl: string | null;
  photoUrlExpiresAt: string | null;
  hasPhoto: boolean;
  photoContentType: string | null;
  photoSize: number | null;
  photoUpdatedAt: string | null;
  photoUploadsAvailable: boolean;
}

export const getMyProfile = async (): Promise<UserAvatarProfile> =>
  (await api.get<{ profile: UserAvatarProfile }>("/profile")).data.profile;

export const saveMyAvatarPreset = async (avatarPresetId: AvatarPresetId): Promise<UserAvatarProfile> =>
  (await api.patch<{ profile: UserAvatarProfile }>("/profile/avatar", { avatarPresetId })).data.profile;

export const uploadMyPhoto = async (file: File, onProgress: (percent: number) => void): Promise<UserAvatarProfile> => {
  const form = new FormData();
  form.append("photo", file);
  const { data } = await api.post<{ profile: UserAvatarProfile }>("/profile/photo", form, {
    headers: { "Content-Type": "multipart/form-data" },
    onUploadProgress: (event) => onProgress(event.total ? Math.min(100, Math.round((event.loaded * 100) / event.total)) : 0),
  });
  return data.profile;
};

export const removeMyPhoto = async (): Promise<UserAvatarProfile> =>
  (await api.delete<{ profile: UserAvatarProfile }>("/profile/photo")).data.profile;

export const profileUpdatedEventName = "task-system:profile-avatar-updated";
export const profileRefreshRequestedEventName = "task-system:profile-avatar-refresh";

export function notifyProfileAvatarUpdated(profile?: UserAvatarProfile) {
  window.dispatchEvent(new CustomEvent<UserAvatarProfile | undefined>(profileUpdatedEventName, { detail: profile }));
}

export function requestProfileRefresh() {
  window.dispatchEvent(new Event(profileRefreshRequestedEventName));
}
