// The surface already excludes the conversation dock. Move only the viewport.
export function centerCanvasViewport(nodes, { width, height }, maxZoom = 0.9) {
  const visible = nodes.filter(node => !node.hidden && Number.isFinite(node.position?.x) && Number.isFinite(node.position?.y));
  if (!visible.length || !(width > 0 && height > 0)) return null;
  const x1 = Math.min(...visible.map(node => node.position.x));
  const y1 = Math.min(...visible.map(node => node.position.y));
  const x2 = Math.max(...visible.map(node => node.position.x + (node.measured?.width || node.width || 320)));
  const y2 = Math.max(...visible.map(node => node.position.y + (node.measured?.height || node.height || 160)));
  const padding = Math.min(80, width * 0.1, height * 0.1);
  const zoom = Math.max(0.2, Math.min(maxZoom, (width - padding * 2) / Math.max(1, x2 - x1), (height - padding * 2) / Math.max(1, y2 - y1)));
  return { x: width / 2 - (x1 + x2) / 2 * zoom, y: height / 2 - (y1 + y2) / 2 * zoom, zoom };
}
