#!/usr/bin/env python3
"""Hard-surface triangle cut cleanup core for 3ds Max exported topology."""

from __future__ import annotations

import argparse
import json
import math
from collections import Counter, defaultdict, deque
from dataclasses import dataclass
from pathlib import Path
from typing import Any


EPS = 1.0e-8


def v_sub(a: list[float], b: list[float]) -> list[float]:
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]


def v_dot(a: list[float], b: list[float]) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def v_cross(a: list[float], b: list[float]) -> list[float]:
    return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]


def v_len(a: list[float]) -> float:
    return math.sqrt(max(v_dot(a, a), 0.0))


def v_norm(a: list[float]) -> list[float]:
    length = v_len(a)
    if length <= EPS:
        return [0.0, 0.0, 1.0]
    return [a[0] / length, a[1] / length, a[2] / length]


def angle_deg(a: list[float], b: list[float]) -> float:
    d = max(-1.0, min(1.0, v_dot(v_norm(a), v_norm(b))))
    return math.degrees(math.acos(d))


def edge_key(a: int, b: int) -> tuple[int, int]:
    return (a, b) if a < b else (b, a)


@dataclass
class Face:
    id: int
    verts: list[int]
    edges: list[int]
    normal: list[float]
    material_id: int = 0
    smooth_group: int = 0


@dataclass
class Edge:
    id: int
    verts: tuple[int, int]
    faces: list[int]
    visible: bool = True
    boundary: bool = False
    material_ids: list[int] | None = None
    smooth_groups: list[int] | None = None
    uv_boundary: bool = False


def face_normal(face_verts: list[int], vertices: dict[int, list[float]]) -> list[float]:
    if len(face_verts) < 3:
        return [0.0, 0.0, 1.0]
    p0 = vertices[face_verts[0]]
    for i in range(1, len(face_verts) - 1):
        a = v_sub(vertices[face_verts[i]], p0)
        b = v_sub(vertices[face_verts[i + 1]], p0)
        n = v_cross(a, b)
        if v_len(n) > EPS:
            return v_norm(n)
    return [0.0, 0.0, 1.0]


def load_topology(path: Path) -> tuple[dict[int, list[float]], dict[int, Edge], dict[int, Face], dict[str, Any]]:
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    vertices = {int(v["id"]): [float(v["x"]), float(v["y"]), float(v["z"])] for v in data["vertices"]}
    edges = {
        int(e["id"]): Edge(
            id=int(e["id"]),
            verts=(int(e["v1"]), int(e["v2"])),
            faces=[int(f) for f in e.get("faces", [])],
            visible=bool(e.get("visible", True)),
            boundary=bool(e.get("boundary", len(e.get("faces", [])) != 2)),
            material_ids=[int(v) for v in e.get("material_ids", [])],
            smooth_groups=[int(v) for v in e.get("smooth_groups", [])],
            uv_boundary=bool(e.get("uv_boundary", False)),
        )
        for e in data["edges"]
    }
    faces = {}
    for f in data["faces"]:
        face_id = int(f["id"])
        verts = [int(v) for v in f["verts"]]
        normal = [float(x) for x in f.get("normal", face_normal(verts, vertices))]
        faces[face_id] = Face(
            id=face_id,
            verts=verts,
            edges=[int(e) for e in f.get("edges", [])],
            normal=v_norm(normal),
            material_id=int(f.get("material_id", 0)),
            smooth_group=int(f.get("smooth_group", 0)),
        )
    options = dict(data.get("options", {}))
    options["_has_edge_visibility"] = any("visible" in e for e in data["edges"])
    return vertices, edges, faces, options


def can_cross_edge(edge: Edge, faces: dict[int, Face], angle_limit: float, protect_material: bool, protect_hard: bool) -> bool:
    if len(edge.faces) != 2:
        return False
    f1, f2 = faces[edge.faces[0]], faces[edge.faces[1]]
    if angle_deg(f1.normal, f2.normal) > angle_limit:
        return False
    if protect_material and f1.material_id != f2.material_id:
        return False
    if protect_hard and (f1.smooth_group & f2.smooth_group) == 0:
        return False
    return True


def build_patches(edges: dict[int, Edge], faces: dict[int, Face], options: dict[str, Any]) -> tuple[dict[int, int], list[set[int]]]:
    angle_limit = float(options.get("angle_limit", 30.0))
    protect_material = bool(options.get("protect_material", False))
    protect_hard = bool(options.get("protect_hard_edges", False))
    face_patch: dict[int, int] = {}
    patches: list[set[int]] = []
    edge_by_face: dict[int, list[int]] = defaultdict(list)
    for edge in edges.values():
        for face_id in edge.faces:
            edge_by_face[face_id].append(edge.id)

    for start in faces:
        if start in face_patch:
            continue
        patch_id = len(patches)
        patch_faces: set[int] = set()
        queue: deque[int] = deque([start])
        face_patch[start] = patch_id
        while queue:
            face_id = queue.popleft()
            patch_faces.add(face_id)
            for edge_id in edge_by_face[face_id]:
                edge = edges[edge_id]
                if not can_cross_edge(edge, faces, angle_limit, protect_material, protect_hard):
                    continue
                if face_id not in edge.faces or len(edge.faces) != 2:
                    continue
                other = edge.faces[1] if edge.faces[0] == face_id else edge.faces[0]
                if other not in face_patch:
                    face_patch[other] = patch_id
                    queue.append(other)
        patches.append(patch_faces)
    return face_patch, patches


def patch_boundary_edges(patch_id: int, edges: dict[int, Edge], face_patch: dict[int, int]) -> set[int]:
    boundary = set()
    for edge in edges.values():
        face_ids = [f for f in edge.faces if face_patch.get(f) == patch_id]
        if not face_ids:
            continue
        if len(edge.faces) != 2 or len(face_ids) != 2:
            boundary.add(edge.id)
    return boundary


def edge_vec(edge: Edge, vertices: dict[int, list[float]]) -> list[float]:
    return v_sub(vertices[edge.verts[1]], vertices[edge.verts[0]])


def v_add(a: list[float], b: list[float]) -> list[float]:
    return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]


def v_mul(a: list[float], scale: float) -> list[float]:
    return [a[0] * scale, a[1] * scale, a[2] * scale]


def order_quad_after_remove(edge: Edge, faces: dict[int, Face]) -> list[int]:
    if len(edge.faces) != 2:
        return []
    shared = set(edge.verts)
    boundary_links: dict[int, list[int]] = defaultdict(list)
    for face_id in edge.faces:
        verts = faces[face_id].verts
        if len(verts) != 3:
            return []
        for i, a in enumerate(verts):
            b = verts[(i + 1) % len(verts)]
            if set((a, b)) == shared:
                continue
            boundary_links[a].append(b)
            boundary_links[b].append(a)

    if len(boundary_links) != 4 or any(len(v) != 2 for v in boundary_links.values()):
        return []

    start = min(boundary_links)
    ordered = [start]
    previous = None
    current = start
    while len(ordered) < 4:
        next_candidates = [v for v in boundary_links[current] if v != previous]
        if not next_candidates:
            return []
        next_vertex = next_candidates[0]
        if next_vertex in ordered:
            return []
        ordered.append(next_vertex)
        previous, current = current, next_vertex

    if start not in boundary_links[current]:
        return []
    return ordered


def order_quad_by_projection(quad: list[int], vertices: dict[int, list[float]], normal: list[float]) -> list[int]:
    if len(quad) != 4:
        return []
    quad_normal = v_norm(normal)
    points = [vertices[v] for v in quad]
    center = [sum(p[i] for p in points) / 4.0 for i in range(3)]
    axis_u = v_sub(points[0], center)
    axis_u = v_sub(axis_u, v_mul(quad_normal, v_dot(axis_u, quad_normal)))
    if v_len(axis_u) <= EPS:
        axis_u = v_cross(quad_normal, [1.0, 0.0, 0.0])
    if v_len(axis_u) <= EPS:
        axis_u = v_cross(quad_normal, [0.0, 1.0, 0.0])
    axis_u = v_norm(axis_u)
    axis_v = v_norm(v_cross(quad_normal, axis_u))

    def angle_for(vertex_id: int) -> float:
        rel = v_sub(vertices[vertex_id], center)
        return math.atan2(v_dot(rel, axis_v), v_dot(rel, axis_u))

    return sorted(quad, key=angle_for)


def is_convex_planar_quad(quad: list[int], vertices: dict[int, list[float]], normal: list[float]) -> bool:
    if len(quad) != 4:
        return False
    pts = [vertices[v] for v in quad]
    quad_normal = v_norm(normal)
    sign = 0
    for i in range(4):
        a = v_sub(pts[(i + 1) % 4], pts[i])
        b = v_sub(pts[(i + 2) % 4], pts[(i + 1) % 4])
        turn = v_dot(v_cross(a, b), quad_normal)
        if abs(turn) <= EPS:
            return False
        turn_sign = 1 if turn > 0 else -1
        if sign == 0:
            sign = turn_sign
        elif sign != turn_sign:
            return False
    return True


def is_parallel(a: list[float], b: list[float], threshold: float = 0.965) -> bool:
    if v_len(a) <= EPS or v_len(b) <= EPS:
        return False
    return abs(v_dot(v_norm(a), v_norm(b))) >= threshold


def structure_dirs(boundary: set[int], edges: dict[int, Edge], vertices: dict[int, list[float]]) -> list[list[float]]:
    dirs: list[list[float]] = []
    for edge_id in boundary:
        vec = edge_vec(edges[edge_id], vertices)
        if v_len(vec) <= EPS:
            continue
        if not any(is_parallel(vec, d, 0.985) for d in dirs):
            dirs.append(vec)
    return dirs


def quad_quality_after_remove(edge: Edge, faces: dict[int, Face], vertices: dict[int, list[float]]) -> tuple[bool, float, float]:
    if len(edge.faces) != 2:
        return False, 999.0, 0.0
    quad = order_quad_after_remove(edge, faces)
    if len(quad) != 4:
        return False, 999.0, 0.0

    normal = v_norm(v_add(faces[edge.faces[0]].normal, faces[edge.faces[1]].normal))
    if v_len(normal) <= EPS:
        return False, 999.0, 0.0
    if not is_convex_planar_quad(quad, vertices, normal):
        quad = order_quad_by_projection(quad, vertices, normal)
    if not is_convex_planar_quad(quad, vertices, normal):
        return False, 999.0, 0.0

    pts = [vertices[v] for v in quad]
    edge_lengths = [v_len(v_sub(pts[(i + 1) % 4], pts[i])) for i in range(4)]
    if min(edge_lengths) <= EPS:
        return False, 999.0, 0.0
    ratio = max(edge_lengths) / max(min(edge_lengths), EPS)
    normal_angle = angle_deg(faces[edge.faces[0]].normal, faces[edge.faces[1]].normal)
    score = normal_angle * 2.0 + abs(ratio - 1.0) * 10.0
    return ratio <= 8.0 and normal_angle <= 30.0, score, ratio


def is_simple_retriangulation_edge(edge: Edge, faces: dict[int, Face], vertices: dict[int, list[float]], mode: str) -> bool:
    if len(edge.faces) != 2:
        return False
    f1, f2 = faces[edge.faces[0]], faces[edge.faces[1]]
    if f1.smooth_group != 0 and f2.smooth_group != 0 and (f1.smooth_group & f2.smooth_group) == 0:
        return False
    if f1.material_id != 0 or f2.material_id != 0:
        return False
    normal_angle = angle_deg(faces[edge.faces[0]].normal, faces[edge.faces[1]].normal)
    if normal_angle > 1.0:
        return False
    quad = order_quad_after_remove(edge, faces)
    if len(quad) != 4:
        return False
    normal = v_norm(v_add(f1.normal, f2.normal))
    if not is_convex_planar_quad(quad, vertices, normal):
        quad = order_quad_by_projection(quad, vertices, normal)
    if not is_convex_planar_quad(quad, vertices, normal):
        return False
    shared_length = v_len(edge_vec(edge, vertices))
    pts = [vertices[v] for v in quad]
    outline_lengths = [v_len(v_sub(pts[(i + 1) % 4], pts[i])) for i in range(4)]
    min_outline = min(outline_lengths)
    if min_outline <= EPS:
        return False
    max_outline = max(outline_lengths)
    outline_ratio = max_outline / min_outline
    diagonal_ratio = shared_length / min_outline
    max_outline_ratio = {"conservative": 2.5, "standard": 3.5, "aggressive": 4.5}.get(mode, 3.5)
    return outline_ratio <= max_outline_ratio and diagonal_ratio >= 1.15


def strip_mode_threshold(mode: str) -> float:
    return {"conservative": 8.0, "standard": 45.0, "aggressive": 45.0}.get(mode, 45.0)


def strip_ratio_threshold(mode: str) -> float:
    return {"conservative": 999.0, "standard": 5.0, "aggressive": 5.0}.get(mode, 5.0)


def is_legacy_retriangulated_patch(patch_faces: set[int]) -> bool:
    """Detect old debug exports captured after Max removed visible edges.

    Those files do not contain edge visibility. After Editable Poly removes a
    visible edge, Max can still export hidden triangulation edges by splitting
    the same surface into old low-id and newly-created high-id faces. The large
    face-id gap is not used when fresh visibility data is available.
    """
    if len(patch_faces) < 2:
        return False
    ordered = sorted(patch_faces)
    span = ordered[-1] - ordered[0] + 1
    return span >= len(ordered) * 3


def optimize(vertices: dict[int, list[float]], edges: dict[int, Edge], faces: dict[int, Face], options: dict[str, Any]) -> dict[str, Any]:
    mode = str(options.get("mode", "standard"))
    has_edge_visibility = bool(options.get("_has_edge_visibility", False))
    face_patch, patches = build_patches(edges, faces, options)
    delete_edges: list[int] = []
    protected: Counter[str] = Counter()
    candidates = 0

    for patch_id, patch_faces in enumerate(patches):
        if not has_edge_visibility and is_legacy_retriangulated_patch(patch_faces):
            protected["already_stable_patch"] += sum(
                1
                for e in edges.values()
                if len(e.faces) == 2
                and face_patch.get(e.faces[0]) == patch_id
                and face_patch.get(e.faces[1]) == patch_id
            )
            continue
        boundary = patch_boundary_edges(patch_id, edges, face_patch)
        dirs = structure_dirs(boundary, edges, vertices)
        for edge in edges.values():
            if len(edge.faces) != 2:
                protected["open_or_nonmanifold"] += 1
                continue
            if face_patch.get(edge.faces[0]) != patch_id or face_patch.get(edge.faces[1]) != patch_id:
                continue
            if not edge.visible:
                protected["hidden_triangulation_kept"] += 1
                continue
            if edge.id in boundary:
                protected["patch_boundary"] += 1
                continue
            vec = edge_vec(edge, vertices)
            if any(is_parallel(vec, d, 0.985) for d in dirs):
                candidates += 1
                protected["structure_direction_kept"] += 1
                continue
            ok, score, _ratio = quad_quality_after_remove(edge, faces, vertices)
            candidates += 1
            if ok and is_simple_retriangulation_edge(edge, faces, vertices, mode):
                delete_edges.append(edge.id)
                protected["simple_retriangulation_allowed"] += 1
            else:
                protected["invalid_quad_kept" if score >= 999.0 else "quality_reject"] += 1

    delete_edges = sorted(set(delete_edges))
    return {
        "delete_edges": delete_edges,
        "stats": {
            "patches": len(patches),
            "edges": len(edges),
            "candidates": candidates,
            "delete_edges": len(delete_edges),
            "protected_edges": sum(protected.values()),
            "protected_reasons": dict(protected),
        },
    }


def run_self_tests() -> None:
    square = {
        "vertices": [
            {"id": 1, "x": 0, "y": 0, "z": 0},
            {"id": 2, "x": 1, "y": 0, "z": 0},
            {"id": 3, "x": 1, "y": 1, "z": 0},
            {"id": 4, "x": 0, "y": 1, "z": 0},
        ],
        "edges": [
            {"id": 1, "v1": 1, "v2": 2, "faces": [1]},
            {"id": 2, "v1": 2, "v2": 3, "faces": [1]},
            {"id": 3, "v1": 3, "v2": 4, "faces": [2]},
            {"id": 4, "v1": 4, "v2": 1, "faces": [2]},
            {"id": 5, "v1": 1, "v2": 3, "faces": [1, 2]},
        ],
        "faces": [
            {"id": 1, "verts": [1, 2, 3], "edges": [1, 2, 5], "normal": [0, 0, 1]},
            {"id": 2, "verts": [1, 3, 4], "edges": [5, 3, 4], "normal": [0, 0, 1]},
        ],
        "options": {"mode": "aggressive", "angle_limit": 30, "protect_material": False, "protect_hard_edges": False},
    }
    tmp = Path("_optimize_edges_selftest.json")
    tmp.write_text(json.dumps(square), encoding="utf-8")
    vertices, edges, faces, options = load_topology(tmp)
    result = optimize(vertices, edges, faces, options)
    tmp.unlink(missing_ok=True)
    assert result["delete_edges"] == [5], result

    frame_connector = {
        "vertices": [
            {"id": 1, "x": -45.6089, "y": -288.379, "z": 0},
            {"id": 2, "x": 222.911, "y": -288.379, "z": 0},
            {"id": 9, "x": -25.6611, "y": -268.431, "z": 0},
            {"id": 10, "x": -25.6611, "y": -32.8199, "z": 0},
        ],
        "edges": [
            {"id": 13, "v1": 1, "v2": 10, "faces": [7]},
            {"id": 14, "v1": 10, "v2": 9, "faces": [7]},
            {"id": 15, "v1": 9, "v2": 1, "faces": [7, 58]},
            {"id": 86, "v1": 2, "v2": 1, "faces": [58]},
            {"id": 87, "v1": 9, "v2": 2, "faces": [58]},
        ],
        "faces": [
            {"id": 7, "verts": [1, 10, 9], "edges": [13, 14, 15], "normal": [0, 0, -1]},
            {"id": 58, "verts": [2, 1, 9], "edges": [86, 15, 87], "normal": [0, 0, -1]},
        ],
        "options": {"mode": "aggressive", "angle_limit": 30, "protect_material": False, "protect_hard_edges": False},
    }
    tmp = Path("_optimize_edges_frame_connector_test.json")
    tmp.write_text(json.dumps(frame_connector), encoding="utf-8")
    vertices, edges, faces, options = load_topology(tmp)
    result = optimize(vertices, edges, faces, options)
    tmp.unlink(missing_ok=True)
    assert result["delete_edges"] == [], result

    strip_diagonal = {
        "vertices": [
            {"id": 17, "x": 0, "y": 0, "z": 0},
            {"id": 18, "x": 73.25, "y": 0, "z": 0},
            {"id": 19, "x": 73.25, "y": 18.912, "z": 0},
            {"id": 47, "x": 0, "y": 18.919, "z": 0},
        ],
        "edges": [
            {"id": 101, "v1": 17, "v2": 18, "faces": [11]},
            {"id": 102, "v1": 18, "v2": 19, "faces": [11]},
            {"id": 25, "v1": 47, "v2": 18, "faces": [11, 12]},
            {"id": 103, "v1": 19, "v2": 47, "faces": [12]},
            {"id": 104, "v1": 47, "v2": 17, "faces": [12]},
        ],
        "faces": [
            {"id": 11, "verts": [47, 18, 17], "edges": [25, 101, 104], "normal": [0, 0, 1], "material_id": 1, "smooth_group": 1},
            {"id": 12, "verts": [47, 19, 18], "edges": [104, 103, 25], "normal": [0, 0, 1], "material_id": 1, "smooth_group": 1},
        ],
        "options": {"mode": "aggressive", "angle_limit": 30, "protect_material": False, "protect_hard_edges": False},
    }
    tmp = Path("_optimize_edges_strip_diagonal_test.json")
    tmp.write_text(json.dumps(strip_diagonal), encoding="utf-8")
    vertices, edges, faces, options = load_topology(tmp)
    result = optimize(vertices, edges, faces, options)
    tmp.unlink(missing_ok=True)
    assert result["delete_edges"] == [], result

    real_strip_path = Path(__file__).resolve().parents[1] / "runtime" / "debug" / "XxOptimizeTriangles_63928188_in.json"
    if real_strip_path.exists():
        vertices, edges, faces, options = load_topology(real_strip_path)
        options = {**options, "mode": "standard"}
        result = optimize(vertices, edges, faces, options)
        assert 25 not in result["delete_edges"], result

    latest_standard_path = Path(__file__).resolve().parents[1] / "runtime" / "debug" / "XxOptimizeTriangles_64947697_in.json"
    if latest_standard_path.exists():
        vertices, edges, faces, options = load_topology(latest_standard_path)
        options = {**options, "mode": "standard"}
        result = optimize(vertices, edges, faces, options)
        assert result["delete_edges"] == [], result

    box_frame_paths = [
        Path(__file__).resolve().parents[1] / "runtime" / "debug" / "XxOptimizeTriangles_74385074_in.json",
        Path(__file__).resolve().parents[1] / "runtime" / "debug" / "XxOptimizeTriangles_35485021_in.json",
        Path(__file__).resolve().parents[1] / "runtime" / "debug" / "XxOptimizeTriangles_35504045_in.json",
    ]
    for box_frame_path in box_frame_paths:
        if box_frame_path.exists():
            vertices, edges, faces, options = load_topology(box_frame_path)
            result = optimize(vertices, edges, faces, {**options, "mode": "standard"})
            assert result["delete_edges"] == [], (box_frame_path.name, result)

    frame_regression_path = Path(__file__).resolve().parents[1] / "runtime" / "debug" / "XxOptimizeTriangles_62103620_in.json"
    if frame_regression_path.exists():
        vertices, edges, faces, options = load_topology(frame_regression_path)
        for mode_name in ("standard", "aggressive"):
            result = optimize(vertices, edges, faces, {**options, "mode": mode_name})
            assert result["delete_edges"] == [], (mode_name, result)

    second_run_regression_path = Path(__file__).resolve().parents[1] / "runtime" / "debug" / "XxOptimizeTriangles_75468964_in.json"
    if second_run_regression_path.exists():
        vertices, edges, faces, options = load_topology(second_run_regression_path)
        result = optimize(vertices, edges, faces, {**options, "mode": "standard"})
        assert result["delete_edges"] == [], result


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("input_json", nargs="?")
    parser.add_argument("output_json", nargs="?")
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        run_self_tests()
        return 0
    if not args.input_json or not args.output_json:
        parser.error("input_json and output_json are required")
    vertices, edges, faces, options = load_topology(Path(args.input_json))
    result = optimize(vertices, edges, faces, options)
    Path(args.output_json).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
