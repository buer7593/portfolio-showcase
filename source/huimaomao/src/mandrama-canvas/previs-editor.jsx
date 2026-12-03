import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as THREE from "three";
import { createPrevisObject, normalizePrevisScene } from "./previs-state.js";
import "./previs-editor.css";

function disposeTree(root) {
  root.traverse((object) => {
    object.geometry?.dispose();
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach((material) => material?.dispose());
  });
}

function buildObject(item, selected) {
  const group = new THREE.Group();
  group.userData.objectId = item.id;
  const add = (geometry, position) => {
    const material = new THREE.MeshStandardMaterial({ color: item.color, roughness: 0.7,
      emissive: selected ? "#16413d" : "#000000" });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...position);
    mesh.userData.objectId = item.id;
    group.add(mesh);
  };
  if (item.type === "character") {
    add(new THREE.SphereGeometry(0.19, 20, 14), [0, 1.65, 0]);
    add(new THREE.BoxGeometry(0.46, 0.65, 0.25), [0, 1.12, 0]);
    [-1, 1].forEach((sign) => {
      add(new THREE.BoxGeometry(0.15, 0.75, 0.18), [sign * 0.13, 0.38, 0]);
      add(new THREE.BoxGeometry(0.13, 0.6, 0.15), [sign * 0.32, 1.08, 0]);
    });
  } else if (item.type === "sphere") add(new THREE.SphereGeometry(0.5, 24, 16), [0, 0.5, 0]);
  else add(new THREE.BoxGeometry(1, 1, 1), [0, 0.5, 0]);
  group.position.set(...item.position);
  group.rotation.set(...item.rotation.map(THREE.MathUtils.degToRad));
  group.scale.set(...item.scale);
  return group;
}

export function PrevisEditor({ value, onSave, onClose }) {
  const [scene, setScene] = useState(() => normalizePrevisScene(value));
  const [selectedId, setSelectedId] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const hostRef = useRef(null);
  const dialogRef = useRef(null);
  const runtime = useRef(null);
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const selected = scene.objects.find((item) => item.id === selectedId);

  useEffect(() => {
    const previousFocus = document.activeElement;
    dialogRef.current?.querySelector("button")?.focus();
    return () => { if (previousFocus?.isConnected) previousFocus.focus?.(); };
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); }
    catch { setError("浏览器暂无法启动 3D 渲染，请开启硬件加速后重试；场景数据仍保留。"); return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const world = new THREE.Scene();
    world.background = new THREE.Color("#10191d");
    const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 1000);
    world.add(new THREE.HemisphereLight(0xd9f5ff, 0x34413c, 2.2));
    const light = new THREE.DirectionalLight(0xffffff, 2.5);
    light.position.set(4, 8, 5);
    world.add(light, new THREE.GridHelper(30, 30, 0x527d7a, 0x263c40));
    const objects = new THREE.Group();
    world.add(objects);
    const draw = () => renderer.render(world, camera);
    const resize = () => {
      const width = Math.max(1, host.clientWidth), height = Math.max(1, host.clientHeight);
      renderer.setSize(width, height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      draw();
    };
    const apply = (next, selection) => {
      disposeTree(objects);
      objects.clear();
      next.objects.forEach((item) => objects.add(buildObject(item, item.id === selection)));
      const { target, yaw, pitch, distance, fov } = next.camera;
      const y = THREE.MathUtils.degToRad(yaw), p = THREE.MathUtils.degToRad(pitch);
      camera.position.set(target[0] + distance * Math.cos(p) * Math.sin(y), target[1] + distance * Math.sin(p), target[2] + distance * Math.cos(p) * Math.cos(y));
      camera.fov = fov;
      camera.lookAt(...target);
      camera.updateProjectionMatrix();
      draw();
    };
    const canvas = renderer.domElement;
    canvas.setAttribute("aria-label", "3D 预演视图，拖动环绕，滚轮缩放");
    host.append(canvas);
    let drag = null;
    const down = (event) => {
      if (event.button !== 0) return;
      drag = { x: event.clientX, y: event.clientY, moved: false, camera: sceneRef.current.camera };
      canvas.setPointerCapture(event.pointerId);
    };
    const move = (event) => {
      if (!drag) return;
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (drag.moved) setScene((previous) => normalizePrevisScene({ ...previous, camera: { ...drag.camera, yaw: drag.camera.yaw - dx * 0.35, pitch: drag.camera.pitch + dy * 0.35 } }));
    };
    const up = (event) => {
      if (!drag) return;
      if (!drag.moved) {
        const rect = canvas.getBoundingClientRect();
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1), camera);
        setSelectedId(ray.intersectObjects(objects.children, true)[0]?.object.userData.objectId || "");
      }
      drag = null;
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    };
    const wheel = (event) => {
      event.preventDefault();
      setScene((previous) => normalizePrevisScene({ ...previous, camera: { ...previous.camera, distance: previous.camera.distance * Math.exp(event.deltaY * 0.001) } }));
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("wheel", wheel, { passive: false });
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    runtime.current = { apply, capture: () => { draw(); return canvas.toDataURL("image/png"); } };
    resize();
    apply(sceneRef.current, "");
    return () => {
      observer.disconnect();
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("wheel", wheel);
      disposeTree(world);
      renderer.dispose();
      canvas.remove();
      runtime.current = null;
    };
  }, []);

  useEffect(() => { runtime.current?.apply(scene, selectedId); }, [scene, selectedId]);
  const updateSelected = (patch) => setScene((previous) => normalizePrevisScene({ ...previous, objects: previous.objects.map((item) => item.id === selectedId ? { ...item, ...patch } : item) }));
  const add = (type) => {
    const item = createPrevisObject(type, `previs-${crypto.randomUUID()}`);
    item.position[0] = scene.objects.length % 5 * 1.4;
    setScene((previous) => normalizePrevisScene({ ...previous, objects: [...previous.objects, item] }));
    setSelectedId(item.id);
  };
  const save = async () => {
    setSaving(true); setError("");
    try {
      if (!runtime.current) throw new Error("3D 渲染尚未就绪，无法保存预览。");
      await onSave({ scene: normalizePrevisScene(scene), previewUrl: runtime.current.capture() });
    } catch (cause) { setError(cause?.message || "保存失败，场景已保留，请重试。"); }
    finally { setSaving(false); }
  };
  return createPortal(<div className="mw-previs-backdrop nodrag nopan" onPointerDown={(event) => { if (event.target === event.currentTarget && !saving) onClose?.(); }} onKeyDown={(event) => {
    event.stopPropagation();
    if (event.key === "Escape" && !saving) onClose?.();
    if (event.key === "Tab") {
      const controls = Array.from(dialogRef.current?.querySelectorAll("button:not(:disabled),input:not(:disabled),select:not(:disabled)") || []).filter((item) => !item.closest("fieldset:disabled"));
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  }}>
    <section ref={dialogRef} className="mw-previs" role="dialog" aria-modal="true" aria-label="3D预演台">
      <header><div><strong>3D预演台</strong><small>摆放角色与物体，确定机位和构图</small></div><button type="button" disabled={saving} onClick={onClose} aria-label="关闭3D预演台">×</button></header>
      <div className="mw-previs-body"><div className="mw-previs-view" ref={hostRef} /><aside>
        <div className="mw-previs-add">{[["character", "角色"], ["box", "方块"], ["sphere", "球体"]].map(([type, label]) => <button type="button" key={type} disabled={scene.objects.length >= 64 || saving} onClick={() => add(type)}>＋{label}</button>)}</div>
        <label>场景物体<select value={selectedId} onChange={(event) => setSelectedId(event.target.value)}><option value="">选择物体</option>{scene.objects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        {selected && <fieldset disabled={saving}><legend>物体属性</legend><label>名称<input value={selected.name} maxLength={100} onChange={(event) => updateSelected({ name: event.target.value })} /></label>
          {[["position", "位置", 0.1], ["rotation", "旋转（度）", 5], ["scale", "缩放", 0.1]].map(([key, label, step]) => <div className="mw-previs-vector" key={key}><span>{label}</span>{selected[key].map((value, index) => <label key={index}>{"XYZ"[index]}<input type="number" step={step} value={value} aria-label={`${label}${"XYZ"[index]}`} onChange={(event) => updateSelected({ [key]: selected[key].map((item, i) => i === index ? event.target.value : item) })} /></label>)}</div>)}
          <label>颜色<input type="color" value={selected.color} onChange={(event) => updateSelected({ color: event.target.value })} /></label><button type="button" onClick={() => { setScene((previous) => ({ ...previous, objects: previous.objects.filter((item) => item.id !== selectedId) })); setSelectedId(""); }}>移除当前物体</button>
        </fieldset>}
        <fieldset disabled={saving}><legend>镜头</legend>{[["fov", "视角", 1], ["distance", "距离", 0.5], ["yaw", "水平角", 5], ["pitch", "俯仰角", 5]].map(([key, label, step]) => <label key={key}>{label}<input type="number" value={scene.camera[key]} step={step} onChange={(event) => setScene((previous) => normalizePrevisScene({ ...previous, camera: { ...previous.camera, [key]: event.target.value } }))} /></label>)}
          <div className="mw-previs-vector"><span>镜头目标</span>{scene.camera.target.map((value, index) => <label key={index}>{"XYZ"[index]}<input aria-label={`镜头目标${"XYZ"[index]}`} type="number" step="0.1" value={value} onChange={(event) => setScene((previous) => normalizePrevisScene({ ...previous, camera: { ...previous.camera, target: previous.camera.target.map((item, i) => i === index ? event.target.value : item) } }))} /></label>)}</div>
        </fieldset>
      </aside></div>
      {error && <p role="alert" className="mw-previs-error">{error}</p>}
      <footer><span>拖动环绕 · 滚轮缩放 · 点击选择物体</span><button type="button" disabled={saving} onClick={save}>{saving ? "保存中…" : "保存预演到画布"}</button></footer>
    </section>
  </div>, document.body);
}
