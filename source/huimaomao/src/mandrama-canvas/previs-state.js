const TYPES = new Set(["character", "box", "sphere"]);
const number = (value, fallback, min, max) => Number.isFinite(Number(value))
  ? Math.min(max, Math.max(min, Number(value))) : fallback;
const vector = (value, fallback, min, max) => fallback.map((item, index) => number(value?.[index], item, min, max));

export function normalizePrevisScene(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  const ids = new Set();
  const objects = (Array.isArray(source.objects) ? source.objects : []).slice(0, 64).flatMap((object, index) => {
    if (!TYPES.has(object?.type)) return [];
    const id = String(object.id || `object-${index}`).slice(0, 100);
    if (ids.has(id)) return [];
    ids.add(id);
    return [{ id, type: object.type, name: String(object.name || "未命名物体").slice(0, 100),
      position: vector(object.position, [0, 0, 0], -100, 100),
      rotation: vector(object.rotation, [0, 0, 0], -360, 360),
      scale: vector(object.scale, [1, 1, 1], 0.05, 20),
      color: /^#[a-f\d]{6}$/i.test(object.color) ? object.color : "#65c7bf" }];
  });
  return { version: 1, objects, camera: {
    target: vector(source.camera?.target, [0, 1, 0], -100, 100),
    yaw: number(source.camera?.yaw, 35, -360, 360),
    pitch: number(source.camera?.pitch, 20, -85, 85),
    distance: number(source.camera?.distance, 8, 1, 100),
    fov: number(source.camera?.fov, 45, 15, 100)
  } };
}

export function createPrevisObject(type, id) {
  if (!TYPES.has(type)) throw new Error("不支持的预演物体类型");
  return normalizePrevisScene({ objects: [{ id, type, name: { character: "角色", box: "方块", sphere: "球体" }[type] }] }).objects[0];
}

export function serializePrevisScene(scene) {
  return JSON.stringify(normalizePrevisScene(scene));
}
