const GPT_IMAGE_2_NATIVE_SIZES = Object.freeze({
  "1K": Object.freeze({
    "1:1": "1280x1280",
    "2:3": "848x1280",
    "3:2": "1280x848",
    "3:4": "960x1280",
    "4:3": "1280x960",
    "4:5": "1024x1280",
    "5:4": "1280x1024",
    "9:16": "720x1280",
    "16:9": "1280x720",
    "21:9": "1280x544"
  }),
  "2K": Object.freeze({
    "1:1": "2048x2048",
    "2:3": "1360x2048",
    "3:2": "2048x1360",
    "3:4": "1536x2048",
    "4:3": "2048x1536",
    "4:5": "1632x2048",
    "5:4": "2048x1632",
    "9:16": "1152x2048",
    "16:9": "2048x1152",
    "21:9": "2048x864"
  }),
  "4K": Object.freeze({
    "1:1": "2880x2880",
    "2:3": "2336x3520",
    "3:2": "3520x2336",
    "3:4": "2480x3312",
    "4:3": "3312x2480",
    "4:5": "2560x3216",
    "5:4": "3216x2560",
    "9:16": "2160x3840",
    "16:9": "3840x2160",
    "21:9": "3840x1632"
  })
});

const GPT_IMAGE_2_RESOLUTIONS = Object.freeze(Object.keys(GPT_IMAGE_2_NATIVE_SIZES));
const GPT_IMAGE_2_RATIOS = Object.freeze(Object.keys(GPT_IMAGE_2_NATIVE_SIZES["1K"]));

function greatestCommonDivisor(left, right) {
  let a = Math.abs(Math.round(Number(left)));
  let b = Math.abs(Math.round(Number(right)));
  while (b) {
    const remainder = a % b;
    a = b;
    b = remainder;
  }
  return a || 1;
}

function parsePixelSize(value) {
  if (value && typeof value === "object") {
    const width = Math.round(Number(value.width));
    const height = Math.round(Number(value.height));
    if (width > 0 && height > 0) return { width, height };
    return null;
  }
  const matched = String(value || "").trim().match(/^(\d{1,5})\s*[x×]\s*(\d{1,5})$/i);
  if (!matched) return null;
  const width = Number(matched[1]);
  const height = Number(matched[2]);
  return width > 0 && height > 0 ? { width, height } : null;
}

function normalizeGptImage2Resolution(value) {
  const resolution = String(value || "").trim().toUpperCase();
  return GPT_IMAGE_2_RESOLUTIONS.includes(resolution) ? resolution : "";
}

function normalizeGptImage2Ratio(value) {
  const ratio = String(value || "").trim();
  if (GPT_IMAGE_2_RATIOS.includes(ratio)) return ratio;
  const pixels = parsePixelSize(value);
  if (!pixels) return "";
  const divisor = greatestCommonDivisor(pixels.width, pixels.height);
  const reduced = `${pixels.width / divisor}:${pixels.height / divisor}`;
  return GPT_IMAGE_2_RATIOS.includes(reduced) ? reduced : "";
}

function gptImage2NativeSize(resolution, ratio) {
  const normalizedResolution = normalizeGptImage2Resolution(resolution);
  const normalizedRatio = normalizeGptImage2Ratio(ratio);
  return GPT_IMAGE_2_NATIVE_SIZES[normalizedResolution]?.[normalizedRatio] || "";
}

function gptImage2NativeSizeObject(resolution, ratio) {
  return parsePixelSize(gptImage2NativeSize(resolution, ratio));
}

function inferGptImage2Resolution(value) {
  const pixels = parsePixelSize(value);
  if (!pixels) return "";
  const size = `${pixels.width}x${pixels.height}`;
  return GPT_IMAGE_2_RESOLUTIONS.find((resolution) => (
    Object.values(GPT_IMAGE_2_NATIVE_SIZES[resolution]).includes(size)
  )) || "";
}

function inferGptImage2Ratio(value) {
  const pixels = parsePixelSize(value);
  if (!pixels) return normalizeGptImage2Ratio(value);
  const size = `${pixels.width}x${pixels.height}`;
  for (const resolution of GPT_IMAGE_2_RESOLUTIONS) {
    for (const [ratio, nativeSize] of Object.entries(GPT_IMAGE_2_NATIVE_SIZES[resolution])) {
      if (nativeSize === size) return ratio;
    }
  }
  return normalizeGptImage2Ratio(value);
}

function isAllowedGptImage2NativeSize(value, resolution = "") {
  const pixels = parsePixelSize(value);
  if (!pixels) return false;
  const size = `${pixels.width}x${pixels.height}`;
  const normalizedResolution = normalizeGptImage2Resolution(resolution);
  if (normalizedResolution) {
    return Object.values(GPT_IMAGE_2_NATIVE_SIZES[normalizedResolution]).includes(size);
  }
  return GPT_IMAGE_2_RESOLUTIONS.some((item) => (
    Object.values(GPT_IMAGE_2_NATIVE_SIZES[item]).includes(size)
  ));
}

export {
  GPT_IMAGE_2_NATIVE_SIZES,
  GPT_IMAGE_2_RATIOS,
  GPT_IMAGE_2_RESOLUTIONS,
  gptImage2NativeSize,
  gptImage2NativeSizeObject,
  inferGptImage2Ratio,
  inferGptImage2Resolution,
  isAllowedGptImage2NativeSize,
  normalizeGptImage2Ratio,
  normalizeGptImage2Resolution
};
