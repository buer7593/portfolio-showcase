export const MASK_EDIT_MODE = "mask";

export function supportsMaskEditModel(model = "") {
  return String(model || "").trim() === "gpt-image-2";
}

export function maskEditDraftError({
  enabled = false,
  model = "",
  images = [],
  maskImage = ""
} = {}) {
  if (!enabled) return "";
  if (!supportsMaskEditModel(model)) return "遮罩重绘目前仅支持 GPT Image 2。";
  const sourceCount = Array.isArray(images) ? images.filter(Boolean).length : 0;
  if (sourceCount !== 1) return "遮罩重绘需要且只能保留一张原图。";
  if (!String(maskImage || "").startsWith("data:image/png;base64,")
    && !String(maskImage || "").startsWith("/api/stored-reference?")) {
    return "请添加一张带透明区域的 PNG 遮罩。";
  }
  return "";
}

export function maskEditPayload({
  enabled = false,
  model = "",
  images = [],
  maskImage = ""
} = {}) {
  const error = maskEditDraftError({ enabled, model, images, maskImage });
  if (error) return { error, fields: {} };
  if (!enabled) return { error: "", fields: { editMode: "", maskImage: "" } };
  return {
    error: "",
    fields: {
      editMode: MASK_EDIT_MODE,
      maskImage
    }
  };
}

export function isPngMaskFile(file) {
  if (!file) return false;
  const mime = String(file.type || "").toLowerCase();
  const name = String(file.name || "").toLowerCase();
  return mime === "image/png" || (!mime && name.endsWith(".png"));
}
