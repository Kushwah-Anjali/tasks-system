import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import PasswordInput from "../components/auth/PasswordInput";
import AdminLayout from "../components/layout/AdminLayout";
import DashboardLayout from "../components/layout/DashboardLayout";
import EmployeeDashboardLayout from "../components/layout/EmployeeDashboardLayout";
import { changePassword } from "../services/passwordService";
import { notifyProfileAvatarUpdated, removeMyPhoto, saveMyAvatarPreset, uploadMyPhoto } from "../services/profileService";
import { useUserAvatarProfile } from "../hooks/useUserAvatarProfile";
import UserAvatar from "../components/profile/UserAvatar";
import ProfilePhotoEditor from "../components/profile/ProfilePhotoEditor";
import { AVATAR_PRESETS, type AvatarPresetId } from "../utils/avatarPresets";
import { clearCurrentUser, getCurrentUser, getInitials } from "../utils/authStorage";
import { safeMutationErrorMessage, showResultDialog } from "../utils/resultDialog";
import { requestResultNavigation } from "../utils/resultNavigation";

const getErrorMessage = (error: unknown) => {
  if (typeof error === "object" && error && "response" in error) {
    const apiError = error as { response?: { data?: { message?: string } } };
    return apiError.response?.data?.message || "Unable to change password. Please try again.";
  }
  return "Unable to change password. Please try again.";
};

export default function Settings() {
  const user = getCurrentUser();
  if (!user) return null;

  const content = <div className="mx-auto w-full max-w-3xl space-y-5"><header><h1 id="settings-heading" tabIndex={-1}>Settings</h1><p className="mt-1 text-sm text-slate-600">Manage your profile and account password.</p></header><ProfileSettings userId={user.id} name={user.full_name} /><ChangePasswordForm /></div>;
  if (user.role === "admin") return <AdminLayout user={user}>{content}</AdminLayout>;
  if (user.role === "employee" || user.role === "department_manager") {
    return <EmployeeDashboardLayout employeeId={user.id} employeeName={user.full_name} employeeInitials={getInitials(user.full_name)}>{content}</EmployeeDashboardLayout>;
  }
  return <DashboardLayout user={user}>{content}</DashboardLayout>;
}

function ProfileSettings({ userId, name }: { userId: number; name: string }) {
  const { profile, setProfile, defaultPresetId, loading } = useUserAvatarProfile(userId);
  const photoInput = useRef<HTMLInputElement>(null);
  const [editorFile, setEditorFile] = useState<{ file: File; sourceUrl: string } | null>(null);
  const editorSourceUrl = useRef<string | null>(null);
  const [selected, setSelected] = useState<AvatarPresetId | null>(null);
  const saved = profile.avatarPresetId || defaultPresetId;
  const selectedPreset = selected || saved;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [photoError, setPhotoError] = useState("");
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoProgress, setPhotoProgress] = useState(0);
  const [previewUrl, setPreviewUrl] = useState("");
  const dirty = selected !== null && (profile.hasPhoto || selectedPreset !== saved);

  useEffect(() => () => { if (previewUrl.startsWith("blob:")) URL.revokeObjectURL(previewUrl); }, [previewUrl]);
  useEffect(() => () => {
    if (editorSourceUrl.current) URL.revokeObjectURL(editorSourceUrl.current);
  }, []);

  const closePhotoEditor = () => {
    if (editorSourceUrl.current) URL.revokeObjectURL(editorSourceUrl.current);
    editorSourceUrl.current = null;
    setEditorFile(null);
  };

  const save = async () => {
    if (saving || !dirty || loading) return;
    setSaving(true); setError("");
    try {
      const updated = await saveMyAvatarPreset(selectedPreset);
      setProfile(updated); setSelected(null); notifyProfileAvatarUpdated(updated);
    } catch (caught) {
      setSelected(null);
      setError(safeMutationErrorMessage(caught, "Unable to save your profile avatar. Please try again."));
    } finally { setSaving(false); }
  };

  const handlePhotoSelection = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setPhotoError("");
    if (file.size > 2 * 1024 * 1024) {
      setPhotoError("Choose an image no larger than 2 MB.");
      return;
    }
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setPhotoError("Choose a JPEG, PNG, or WebP image.");
      return;
    }

    if (editorSourceUrl.current) URL.revokeObjectURL(editorSourceUrl.current);
    const sourceUrl = URL.createObjectURL(file);
    editorSourceUrl.current = sourceUrl;
    setPreviewUrl("");
    setEditorFile({ file, sourceUrl });
  };

  const savePhoto = async (file: File) => {
    if (photoBusy) return;
    setPhotoError("");
    setPreviewUrl(URL.createObjectURL(file));
    setSelected(null);
    setPhotoBusy(true);
    setPhotoProgress(0);
    let updated;
    try {
      updated = await uploadMyPhoto(file, setPhotoProgress);
    } catch (caught) {
      setPhotoError(safeMutationErrorMessage(caught, "Unable to upload your profile photo. Please try again."));
      setPreviewUrl("");
      return;
    } finally {
      setPhotoBusy(false);
    }
    setProfile(updated);
    setPreviewUrl("");
    closePhotoEditor();
    setSelected(null);
    notifyProfileAvatarUpdated(updated);
    await showResultDialog({ icon: "success", title: "Profile photo saved", message: "Your profile photo has been updated." });
  };

  const removePhoto = async () => {
    if (photoBusy || !profile.hasPhoto) return;
    setPhotoBusy(true);
    setPhotoError("");
    try {
      const updated = await removeMyPhoto();
      setProfile(updated);
      setPreviewUrl("");
      setSelected(null);
      notifyProfileAvatarUpdated(updated);
      await showResultDialog({ icon: "success", title: "Profile photo removed", message: "Your saved avatar is now active." });
    } catch (caught) {
      setPhotoError(safeMutationErrorMessage(caught, "Unable to remove your profile photo. Please try again."));
    } finally {
      setPhotoBusy(false);
    }
  };

  return <><section className="app-glass rounded-2xl border border-[#E2E8F0]  p-4  sm:p-6" aria-labelledby="profile-settings-title">
    <div className="flex items-center gap-3"><UserAvatar userId={userId} name={name} presetId={selectedPreset} photoUrl={selected === null ? previewUrl || profile.photoUrl : null} size={56} /><div><h2 id="profile-settings-title" tabIndex={-1} className="font-bold text-slate-900">Profile</h2><p className="mt-1 text-sm text-[#64748B]">Choose how your profile picture appears.</p>{loading && <p role="status" className="mt-1 text-xs text-slate-500">Loading profile photo…</p>}</div></div>
    <div className="mt-5 flex flex-wrap gap-2"><button type="button" onClick={() => document.getElementById("avatar-presets")?.focus()} className="rounded-lg bg-blue-700 px-3.5 py-2 text-sm font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2">Choose Avatar</button><button type="button" onClick={() => photoInput.current?.click()} disabled={photoBusy || loading} className="rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-50">{profile.hasPhoto ? "Change Photo" : "Upload Photo"}</button><button type="button" onClick={() => void removePhoto()} disabled={photoBusy || loading || !profile.hasPhoto} className="rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-50">Remove Photo / Use Avatar</button><input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label="Choose a profile photo" onChange={handlePhotoSelection} /></div>
    <p className="mt-2 text-xs text-slate-500">JPEG, PNG, or WebP · maximum 2 MB. Photos are resized and stored privately.</p>
    {photoBusy && !editorFile && <div className="mt-3" role="status" aria-live="polite"><div className="flex justify-between text-xs text-slate-600"><span>Uploading profile photo</span><span>{photoProgress}%</span></div><progress className="mt-1 h-2 w-full accent-blue-700" max={100} value={photoProgress} aria-label="Profile photo upload progress" /></div>}
    {photoError && !editorFile && <p role="alert" className="mt-3 text-sm text-red-700">{photoError}</p>}
    <fieldset className="mt-4"><legend className="mb-2 text-sm font-semibold text-slate-800">Choose an avatar</legend><div id="avatar-presets" tabIndex={-1} className="grid grid-cols-4 gap-2 outline-none focus-visible:ring-2 focus-visible:ring-blue-600 sm:grid-cols-6">{AVATAR_PRESETS.map((avatar) => <button key={avatar.id} type="button" aria-label={`${avatar.label}${selectedPreset === avatar.id ? ", selected" : ""}`} aria-pressed={selectedPreset === avatar.id} onClick={() => { setSelected(avatar.id); setError(""); }} className={`flex min-h-20 flex-col items-center justify-center gap-1 rounded-xl border p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${selectedPreset === avatar.id ? "border-blue-600 bg-blue-50 ring-2 ring-blue-200" : "border-slate-200 hover:bg-slate-50"}`} title={`${avatar.label}${selectedPreset === avatar.id ? ", selected" : ""}`}><UserAvatar userId={userId} name={name} presetId={avatar.id} size={42} /><span className="text-[11px] text-slate-600">{avatar.label}</span></button>)}</div></fieldset>
    {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    <div className="mt-4 flex justify-end gap-2"><button type="button" disabled={!dirty || saving} onClick={() => { setSelected(null); setError(""); }} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50">Cancel</button><button type="button" disabled={!dirty || saving || loading} onClick={() => void save()} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? "Saving…" : "Save"}</button></div>
  </section>{editorFile && <ProfilePhotoEditor imageSource={editorFile.sourceUrl} saving={photoBusy} progress={photoProgress} error={photoError} onCancel={() => { if (!photoBusy) { closePhotoEditor(); setPhotoError(""); } }} onSave={savePhoto} />}</>;
}

function ChangePasswordForm() {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;
    const submittedFrom = window.location.href;
    setErrorMessage("");
    if (newPassword.length < 6) {
      setErrorMessage("New password must contain at least 6 characters.");
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setErrorMessage("New passwords do not match.");
      return;
    }
    if (newPassword === currentPassword) {
      setErrorMessage("Choose a new password different from your current password.");
      return;
    }

    setIsSubmitting(true);
    try {
      await changePassword({ currentPassword, newPassword, confirmNewPassword });
      clearCurrentUser();
      if (window.location.href !== submittedFrom) return;
      await showResultDialog({ icon: "success", title: "Password changed", message: "You have been signed out. Sign in with your new password.", afterConfirm: () => requestResultNavigation({ path: "/login", headingId: "login-heading" }) });
    } catch (error) {
      setErrorMessage(getErrorMessage(error));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl">
      <section className="app-glass rounded-2xl border border-[#E2E8F0]  p-4  sm:p-6">
        <h2 className="text-base font-semibold text-[#0F172A]">Change password</h2>
        <p className="mt-1 text-sm text-[#64748B]">Use at least 6 characters. You’ll be signed out on all devices after changing it.</p>
        <form onSubmit={(event) => void handleSubmit(event)} className="mt-5 space-y-4" noValidate>
          {errorMessage ? <p role="alert" className="rounded-xl border border-red-100 bg-red-50 px-3 py-2.5 text-sm text-red-700">{errorMessage}</p> : null}
          <fieldset disabled={isSubmitting} className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <PasswordInput id="current-password" label="Current password" autoComplete="current-password" value={currentPassword} onChange={setCurrentPassword} />
            </div>
            <PasswordInput id="new-password" label="New password" autoComplete="new-password" value={newPassword} onChange={setNewPassword} />
            <PasswordInput id="confirm-new-password" label="Confirm new password" autoComplete="new-password" value={confirmNewPassword} onChange={setConfirmNewPassword} />
          </fieldset>
          <div className="flex justify-end">
            <button type="submit" disabled={isSubmitting} className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-blue-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto">
              {isSubmitting ? "Updating password…" : "Change password"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
