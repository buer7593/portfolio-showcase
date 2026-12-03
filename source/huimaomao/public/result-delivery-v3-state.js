export * from "./result-delivery-state.js?v=20260801-image-delivery-viewer-v2";

import { viewerImageRequest } from "./image-delivery-v3-state.js?v=20260805-image-three-tier-safe-relaunch-v1";

export function resultViewerImageRequest(record = {}, displayUrl = (value) => value) {
  return viewerImageRequest(record, { displayUrl });
}
