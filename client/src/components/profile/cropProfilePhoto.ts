import type { Area } from "react-easy-crop";

const OUTPUT_SIZE = 512;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 16_000_000;

async function loadImage(source: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = source;
  try {
    if (typeof image.decode === "function") await image.decode();
    else await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("This image could not be opened. Choose another file."));
    });
  } catch {
    throw new Error("This image could not be opened. Choose another file.");
  }
  if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > MAX_IMAGE_PIXELS) {
    throw new Error("This image has unsupported dimensions. Choose a smaller image.");
  }
  return image;
}

function canvasBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("The edited image could not be created.")), "image/jpeg", quality);
  });
}

export async function cropProfilePhoto(source: string, area: Area, rotation: number): Promise<File> {
  const image = await loadImage(source);
  const radians = (rotation * Math.PI) / 180;
  const boundWidth = Math.ceil(Math.abs(Math.cos(radians) * image.naturalWidth) + Math.abs(Math.sin(radians) * image.naturalHeight));
  const boundHeight = Math.ceil(Math.abs(Math.sin(radians) * image.naturalWidth) + Math.abs(Math.cos(radians) * image.naturalHeight));
  const rotatedCanvas = document.createElement("canvas");
  rotatedCanvas.width = boundWidth;
  rotatedCanvas.height = boundHeight;
  const rotatedContext = rotatedCanvas.getContext("2d");
  if (!rotatedContext) throw new Error("Your browser could not edit this image.");
  rotatedContext.translate(boundWidth / 2, boundHeight / 2);
  rotatedContext.rotate(radians);
  rotatedContext.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);

  const outputCanvas = document.createElement("canvas");
  // The cropper reports crop coordinates against the bounds of the rotated image.
  // This source canvas uses that same bounding box before extracting the crop.
  outputCanvas.width = OUTPUT_SIZE;
  outputCanvas.height = OUTPUT_SIZE;
  const outputContext = outputCanvas.getContext("2d");
  if (!outputContext) throw new Error("Your browser could not edit this image.");
  const sourceX = Math.min(boundWidth, Math.max(0, Math.floor(area.x)));
  const sourceY = Math.min(boundHeight, Math.max(0, Math.floor(area.y)));
  const sourceWidth = Math.min(boundWidth - sourceX, Math.ceil(area.width));
  const sourceHeight = Math.min(boundHeight - sourceY, Math.ceil(area.height));
  if (!Number.isFinite(area.x) || !Number.isFinite(area.y) || !Number.isFinite(area.width) || !Number.isFinite(area.height)
    || sourceWidth <= 0 || sourceHeight <= 0) {
    throw new Error("The selected crop area is not valid. Adjust the image and try again.");
  }
  outputContext.drawImage(
    rotatedCanvas,
    sourceX, sourceY, sourceWidth, sourceHeight,
    0, 0, OUTPUT_SIZE, OUTPUT_SIZE,
  );

  let blob = await canvasBlob(outputCanvas, 0.9);
  if (blob.size > MAX_OUTPUT_BYTES) blob = await canvasBlob(outputCanvas, 0.78);
  if (blob.size > MAX_OUTPUT_BYTES) throw new Error("The edited image is still larger than 2 MB. Zoom in and try again.");
  return new File([blob], "profile-photo.jpg", { type: "image/jpeg", lastModified: Date.now() });
}
