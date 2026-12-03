const SUPPORTED_IMAGE_TYPES = new Map([
  ["image/png", "image/png"],
  ["image/jpg", "image/jpeg"],
  ["image/jpeg", "image/jpeg"],
  ["image/webp", "image/webp"]
]);

const SUPPORTED_IMAGE_EXTENSIONS = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["webp", "image/webp"]
]);

export function supportedImageFileType(file) {
  const declaredType = String(file?.type || "").trim().toLowerCase();
  const normalizedDeclaredType = SUPPORTED_IMAGE_TYPES.get(declaredType);
  if (normalizedDeclaredType) return normalizedDeclaredType;

  const extension = String(file?.name || "")
    .trim()
    .toLowerCase()
    .match(/\.([a-z0-9]+)$/)?.[1] || "";
  return SUPPORTED_IMAGE_EXTENSIONS.get(extension) || "";
}

export function normalizeSupportedImageFile(file, FileConstructor = globalThis.File) {
  const normalizedType = supportedImageFileType(file);
  if (!normalizedType) return null;
  if (String(file?.type || "").toLowerCase() === normalizedType) return file;

  const lastModifiedValue = Number(file?.lastModified);
  const lastModified = Number.isFinite(lastModifiedValue) ? lastModifiedValue : Date.now();
  return new FileConstructor([file], file?.name || `reference-${Date.now()}`, {
    type: normalizedType,
    lastModified
  });
}

export function canvasToJpegBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(blob);
            return;
          }
          reject(new Error("缩略图生成失败：浏览器未能创建缩略图数据。"));
        },
        "image/jpeg",
        quality
      );
    } catch (cause) {
      reject(new Error("缩略图生成失败：无法转换图片。", { cause }));
    }
  });
}
