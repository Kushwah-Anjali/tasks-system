import { useEffect, useState } from "react";
import Cropper, { type Area } from "react-easy-crop";
import { cropProfilePhoto } from "./cropProfilePhoto";

interface ProfilePhotoEditorProps {
  imageSource: string;
  saving: boolean;
  progress: number;
  error: string;
  onCancel: () => void;
  onSave: (file: File) => Promise<void>;
}

const validArea = (area: Area | null) => Boolean(
  area && Number.isFinite(area.x) && Number.isFinite(area.y)
  && Number.isFinite(area.width) && Number.isFinite(area.height)
  && area.x >= 0 && area.y >= 0 && area.width > 0 && area.height > 0,
);

export default function ProfilePhotoEditor({ imageSource, saving, progress, error, onCancel, onSave }: ProfilePhotoEditorProps) {
  const [imageState, setImageState] = useState<"loading" | "ready" | "error">("loading");
  const [mediaReady, setMediaReady] = useState(false);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [cropArea, setCropArea] = useState<Area | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [editorError, setEditorError] = useState("");
  const canSave = imageState === "ready" && mediaReady && validArea(cropArea) && !saving && !preparing;

  useEffect(() => {
    let cancelled = false;
    const image = new Image();
    const loaded = () => {
      if (cancelled) return;
      if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 16_000_000) {
        setImageState("error");
        return;
      }
      setImageState("ready");
    };
    const failed = () => { if (!cancelled) setImageState("error"); };
    image.src = imageSource;
    if (typeof image.decode === "function") void image.decode().then(loaded, failed);
    else {
      image.onload = loaded;
      image.onerror = failed;
      if (image.complete) loaded();
    }
    return () => {
      cancelled = true;
      image.onload = null;
      image.onerror = null;
    };
  }, [imageSource]);

  const reset = () => {
    setCrop({ x: 0, y: 0 });
    setZoom(1);
    setRotation(0);
    setCropArea(null);
    setEditorError("");
  };

  const rotate = (amount: number) => {
    setCropArea(null);
    setRotation((current) => (current + amount + 360) % 360);
  };

  const save = async () => {
    if (!canSave || !cropArea) return;
    setPreparing(true);
    setEditorError("");
    try {
      const croppedFile = await cropProfilePhoto(imageSource, cropArea, rotation);
      setPreparing(false);
      await onSave(croppedFile);
    } catch (caught) {
      setEditorError(caught instanceof Error ? caught.message : "Unable to prepare this photo.");
    } finally {
      setPreparing(false);
    }
  };

  const busy = saving || preparing;
  const cancel = () => { if (!busy) onCancel(); };

  return <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-slate-950/60 p-3 sm:p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) cancel(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="profile-photo-editor-title" className="my-auto flex max-h-[90dvh] w-full max-w-[32rem] flex-col overflow-y-auto rounded-2xl bg-white p-4 shadow-2xl sm:p-5">
      <h2 id="profile-photo-editor-title" className="text-lg font-bold text-slate-900">Edit profile photo</h2>
      <p className="mt-1 text-sm text-slate-600">Drag to position the image, then adjust zoom or rotation.</p>

      <div className="relative mt-4 h-[min(45dvh,20rem)] min-h-48 w-full shrink-0 overflow-hidden rounded-xl bg-slate-100" aria-busy={imageState === "loading"}>
        {imageState === "ready" ? <Cropper
          image={imageSource}
          crop={crop}
          zoom={zoom}
          rotation={rotation}
          aspect={1}
          cropShape="round"
          objectFit="cover"
          showGrid={false}
          onCropChange={(value) => { setCrop(value); setCropArea(null); }}
          onZoomChange={(value) => { setZoom(value); setCropArea(null); }}
          onRotationChange={(value) => { setRotation(value); setCropArea(null); }}
          onMediaLoaded={() => setMediaReady(true)}
          onCropComplete={(_area, pixels) => setCropArea(pixels)}
        /> : <div className="absolute inset-0 flex items-center justify-center px-5 text-center" role={imageState === "error" ? "alert" : "status"}>
          {imageState === "loading" ? <span className="text-sm text-slate-600">Loading and decoding photo…</span> : <span className="text-sm text-red-700">This file is not a readable supported image. Choose a valid JPEG, PNG, or WebP.</span>}
        </div>}
      </div>

      <div className="mt-4">
        <label htmlFor="profile-photo-zoom" className="flex items-center justify-between text-sm font-medium text-slate-700"><span>Zoom</span><span>{zoom.toFixed(1)}×</span></label>
        <input id="profile-photo-zoom" aria-label="Zoom profile photo" type="range" min="1" max="3" step="0.05" value={zoom} disabled={!mediaReady || busy} onChange={(event) => { setZoom(Number(event.target.value)); setCropArea(null); }} className="mt-2 w-full accent-blue-700" />
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          <button type="button" disabled={!mediaReady || busy} onClick={() => rotate(-90)} className="min-h-11 rounded-lg border border-slate-300 px-2 py-2 text-sm font-medium disabled:opacity-50">Rotate Left</button>
          <button type="button" disabled={!mediaReady || busy} onClick={() => rotate(90)} className="min-h-11 rounded-lg border border-slate-300 px-2 py-2 text-sm font-medium disabled:opacity-50">Rotate Right</button>
          <button type="button" disabled={!mediaReady || busy} onClick={reset} className="col-span-2 min-h-11 rounded-lg border border-slate-300 px-2 py-2 text-sm font-medium disabled:opacity-50 sm:col-span-1">Reset</button>
        </div>
      </div>

      {(editorError || error) && <p className="mt-3 text-sm text-red-700" role="alert">{error || editorError}</p>}
      {saving && <div className="mt-3" role="status" aria-live="polite"><div className="flex justify-between text-xs text-slate-600"><span>Uploading profile photo</span><span>{progress}%</span></div><progress className="mt-1 h-2 w-full accent-blue-700" max={100} value={progress} aria-label="Profile photo upload progress" /></div>}

      <div className="sticky bottom-0 mt-4 grid grid-cols-2 gap-2 bg-white pt-2 sm:flex sm:justify-end">
        <button type="button" disabled={busy} onClick={cancel} className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50">Cancel</button>
        <button type="button" disabled={!canSave} onClick={() => void save()} className="col-span-2 min-h-11 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 sm:col-span-1">{saving ? "Saving…" : preparing ? "Preparing photo…" : "Save Photo"}</button>
      </div>
    </section>
  </div>;
}
