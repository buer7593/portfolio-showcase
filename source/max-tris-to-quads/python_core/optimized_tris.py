"""Max adapter for Rulesobeyer's Optimized Tris to Quads Converter.

Modified 2026-10-13: replace bpy/bmesh I/O with JSON, preserve source maps,
add boundary protection, validate feasible solutions and actual Max output.
The binary-edge objective and per-triangle constraints derive from upstream
revision 1e1cdb1aaf55bb3e222cd8ecf7233f9065af392c (Apache-2.0).
See ../third_party/Optimized-Tris-to-Quads-Converter for source and license.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import json
import math
import os
from pathlib import Path
import sys
import time
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).parent / 'vendor'))


def key(a, b):
    return tuple(sorted((a, b)))


def sub(a, b):
    return tuple(x-y for x, y in zip(a, b))


def dot(a, b):
    return sum(x*y for x, y in zip(a, b))


def cross(a, b):
    return (a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0])


def length(v):
    return math.sqrt(dot(v, v))


def topology(data):
    adj = defaultdict(list)
    for i, face in enumerate(data['faces']):
        vv = face['verts']
        for a, b in zip(vv, vv[1:]+vv[:1]):
            adj[key(a, b)].append(i)
    return adj


def cycle(a, b):
    boundary = Counter(key(u, v) for f in (a, b) for u, v in zip(f, f[1:]+f[:1]))
    links = {u: v for f in (a, b) for u, v in zip(f, f[1:]+f[:1]) if boundary[key(u, v)] == 1}
    if len(links) != 4 or len(set(a+b)) != 4:
        return []
    vv = [min(links)]
    for _ in range(3):
        nxt = links.get(vv[-1])
        if nxt is None or nxt in vv:
            return []
        vv.append(nxt)
    return vv if links.get(vv[-1]) == vv[0] else []


def validate(data):
    fingerprints = set()
    for f, face in enumerate(data['faces']):
        vv = face['verts']
        signature = frozenset(vv)
        if len(vv) < 3 or len(signature) != len(vv) or signature in fingerprints:
            raise ValueError('Degenerate or duplicate faces are not supported')
        fingerprints.add(signature)
        if any(v < 1 or v > len(data['vertices']) for v in vv):
            raise ValueError('Invalid geometry index')
        for mapping in data['maps'].values():
            if len(mapping['faces']) != len(data['faces']) or len(mapping['faces'][f]) != len(vv):
                raise ValueError('Invalid map topology')
            if any(m < 1 or m > len(mapping['vertices']) for m in mapping['faces'][f]):
                raise ValueError('Invalid map index')
    for table in [data['vertices']]+[m['vertices'] for m in data['maps'].values()]:
        if any(len(p) != 3 or not all(math.isfinite(x) for x in p) for p in table):
            raise ValueError('Invalid vertex coordinate')


def pair_rejection(data, a, b, protect=True):
    """First blocking condition, used by both candidate filtering and reporting."""
    fa, fb = data['faces'][a], data['faces'][b]
    if len(fa['verts']) != 3 or len(fb['verts']) != 3:
        return 'not_triangles'
    quad = cycle(fa['verts'], fb['verts'])
    if not quad:
        return 'invalid_boundary'
    # Upstream has no geometry/UV/material filter. Structural validity remains
    # mandatory even in upstream mode, so Max cannot create invalid polygons.
    if not protect:
        return None
    if fa['material'] != fb['material']:
        return 'material'
    if fa['smooth'] != fb['smooth']:
        return 'smoothing'
    shared = set(fa['verts']) & set(fb['verts'])
    for channel, mapping in data['maps'].items():
        ia = dict(zip(fa['verts'], mapping['faces'][a]))
        ib = dict(zip(fb['verts'], mapping['faces'][b]))
        if int(channel) > 0:
            # Positive UV channels retain even coincident intentional splits.
            if any(ia[v] != ib[v] for v in shared):
                return 'uv_seam'
        elif any(mapping['vertices'][ia[v]-1] != mapping['vertices'][ib[v]-1]
                 for v in shared):
            # Color/alpha/illumination channels often store identical values
            # under per-face IDs. IDs alone are not a visible discontinuity.
            return 'vertex_color'
    points = {v: data['vertices'][v-1] for v in quad}
    origin = points[quad[0]]
    scale = max(length(sub(p, origin)) for p in points.values())
    if scale <= 1e-12:
        return 'degenerate'
    points = {v: tuple(x/scale for x in sub(p, origin)) for v, p in points.items()}
    normals = [cross(sub(points[f['verts'][1]], points[f['verts'][0]]),
                     sub(points[f['verts'][2]], points[f['verts'][0]])) for f in (fa, fb)]
    sizes = [length(n) for n in normals]
    if min(sizes) < 1e-10 or dot(*normals)/(sizes[0]*sizes[1]) < math.cos(math.radians(30)):
        return 'fold_or_degenerate'
    normal = tuple(x/sizes[0] for x in normals[0])
    for i, v in enumerate(quad):
        x = sub(points[v], points[quad[(i-1)%4]])
        y = sub(points[quad[(i+1)%4]], points[v])
        if dot(cross(x, y), normal) <= 1e-8:
            return 'concave_or_degenerate'
    return None


def eligible(data, a, b, protect=True):
    return pair_rejection(data, a, b, protect) is None


def solve_in_workspace(model, solver, workdir):
    """Run CBC with relative input paths, including in spaced/unicode Max paths.

    PuLP 3.3.0 splits the CBC argument string on whitespace. Its binary path
    is passed separately, but absolute input/output paths are not quoted.
    This CLI owns its process and runs one solve at a time. Restore the caller's
    directory and remove this solve's temporary files on success or failure.
    """
    parent = Path(workdir).resolve() if workdir else None
    previous = Path.cwd()
    with TemporaryDirectory(prefix='cbc_', dir=parent) as workspace:
        try:
            os.chdir(workspace)
            solver.tmpDir = '.'
            model.solve(solver)
        finally:
            os.chdir(previous)


def solve(data, protect=True, workdir=None, time_limit=60):
    from pulp import (PULP_CBC_CMD, LpMaximize, LpProblem, LpVariable, lpSum,
                      value, LpStatus, LpSolution)
    validate(data)
    start = time.monotonic()
    adj = topology(data)
    edge_ids = {key(*edge): i+1 for i, edge in enumerate(data['edges'])}
    candidates = []
    rejected = Counter()
    for edge, faces in sorted(adj.items()):
        if len(faces) != 2:
            rejected['boundary_or_nonmanifold'] += 1
            continue
        reason = pair_rejection(data, *faces, protect)
        if reason:
            rejected[reason] += 1
        else:
            if edge not in edge_ids:
                raise ValueError('Source edge is absent from edge table')
            ln = length(sub(*(data['vertices'][v-1] for v in edge)))
            candidates.append((edge_ids[edge], faces, ln))
    selected = []
    status, solution = 'No candidates', 'No candidates'
    objective = 0.0
    if candidates:
        maximum = max(item[2] for item in candidates)
        if maximum <= 0:
            raise ValueError('Zero-length candidate edges')
        model = LpProblem('Optimized_Tris_To_Quads', LpMaximize)
        variables = [LpVariable(f'v{i:07}', cat='Binary') for i in range(len(candidates))]
        # Retained exactly from upstream: count plus normalized edge-length bias.
        weights = [1+0.1*item[2]/maximum for item in candidates]
        model += lpSum(v*w for v, w in zip(variables, weights))
        incident = defaultdict(list)
        for v, (_, faces, _) in zip(variables, candidates):
            for f in faces:
                incident[f].append(v)
        for values in incident.values():
            if len(values) > 1:
                model += lpSum(values) <= 1
        solver = PULP_CBC_CMD(gapRel=0.01, timeLimit=time_limit, msg=False, threads=1)
        solve_in_workspace(model, solver, workdir)
        status = LpStatus.get(model.status, str(model.status))
        solution = LpSolution.get(model.sol_status, str(model.sol_status))
        # A time-limited integer incumbent is usable; a relaxation is not.
        if model.sol_status not in (1, 2):
            raise ValueError(f'No feasible integer solution: {status}/{solution}')
        used = set()
        for var, candidate in zip(variables, candidates):
            x = value(var)
            if x is None or min(abs(x), abs(x-1)) > 1e-5:
                raise ValueError('Non-integral solver result')
            if x > 0.5:
                if used.intersection(candidate[1]):
                    raise ValueError('Solver assigned a triangle more than once')
                used.update(candidate[1])
                selected.append(candidate[0])
        objective = value(model.objective)
    before = sum(len(f['verts']) == 3 for f in data['faces'])
    return {'engine': 'Optimized Tris to Quads Converter / PuLP CBC',
            'version': '3.0.2', 'protect_boundaries': protect,
            'source_triangles': before, 'result_triangles': before-2*len(selected),
            'new_quads': len(selected), 'eligible_edges': len(candidates),
            'rejected_edges': dict(rejected),
            'delete_edges': sorted(selected), 'solver_status': status,
            'solution_status': solution, 'relative_gap_setting': 0.01,
            'time_limit_seconds': time_limit, 'objective': objective,
            'seconds': round(time.monotonic()-start, 3)}


def records(data, result):
    adj = topology(data)
    groups, used = [], set()
    for e in result['delete_edges']:
        pair = adj[key(*data['edges'][e-1])]
        if len(pair) != 2 or used.intersection(pair) or not eligible(data, *pair, result['protect_boundaries']):
            raise ValueError('Invalid requested pair')
        groups.append(pair)
        used.update(pair)
    groups += [[i] for i in range(len(data['faces'])) if i not in used]
    output = []
    for group in groups:
        face = data['faces'][group[0]]
        vv = face['verts'][:] if len(group) == 1 else cycle(face['verts'], data['faces'][group[1]]['verts'])
        maps = {}
        for channel, mapping in data['maps'].items():
            corners = {}
            for f in group:
                for v, m in zip(data['faces'][f]['verts'], mapping['faces'][f]):
                    corners.setdefault(v, m)
            maps[channel] = [corners[v] for v in vv]
        output.append({'verts': vv, 'maps': maps, 'material': face['material'], 'smooth': face['smooth']})
    if len({frozenset(r['verts']) for r in output}) != len(output):
        raise ValueError('Pairing would create duplicate faces')
    return output


def repair_script(data, result):
    recs = records(data, result)
    def array(items):
        return '#('+','.join(map(str, items))+')'
    # Store corner data in sorted geometric-vertex order, independent of Max face order.
    for r in recs:
        indices = sorted(range(len(r['verts'])), key=lambda i: r['verts'][i])
        r['verts'] = [r['verts'][i] for i in indices]
        r['maps'] = {ch: [vv[i] for i in indices] for ch, vv in r['maps'].items()}
    lines = ['(', 'local target=XxOT_RepairTarget',
             'if not isValidNode target do throw "Invalid repair target"',
             'local lookup=dotNetObject "System.Collections.Hashtable"',
             'fn geomKey vv = (sort vv; local ss=stringStream ""; for v in vv do format "%_" v to:ss; ss as string)',
             'local verts='+array(array(r['verts']) for r in recs),
             'for i=1 to verts.count do lookup.Add (geomKey verts[i]) i',
             'local indices=for f=1 to polyop.getNumFaces target collect (lookup.Item[geomKey(polyop.getFaceVerts target f)] as integer)',
             'if indices.count!=verts.count do throw "Topology count mismatch"',
             'for i in indices where i==0 do throw "Topology fingerprint mismatch"']
    for ch, mapping in data['maps'].items():
        lines += ['local values='+array('['+','.join(map(str, p))+']' for p in mapping['vertices']),
                  'local maps='+array(array(r['maps'][ch]) for r in recs),
                  f'polyop.setNumMapVerts target {ch} values.count keep:true',
                  f'for i=1 to values.count do polyop.setMapVert target {ch} i values[i]',
                  'for f=1 to indices.count do (local i=indices[f]; local vv=polyop.getFaceVerts target f;',
                  'local mv=for v in vv collect maps[i][findItem verts[i] v];',
                  f'polyop.setMapFace target {ch} f mv)']
    lines += ['local materials='+array(r['material'] for r in recs),
              'local smooths='+array(r['smooth'] for r in recs),
              'for f=1 to indices.count do (local i=indices[f]; polyop.setFaceMatID target f materials[i]; polyop.setFaceSmoothGroup target f smooths[i])',
              'update target', ')']
    return '\n'.join(lines)


def same_cycle(a, b):
    return len(a) == len(b) and any(a == b[i:]+b[:i] for i in range(len(b)))


def verify(data, result, actual):
    validate(actual)
    if actual['vertices'] != data['vertices'] or set(actual['maps']) != set(data['maps']):
        raise ValueError('Vertex positions/indices or map channels changed')
    expected = {frozenset(r['verts']): r for r in records(data, result)}
    if len(actual['faces']) != len(expected):
        raise ValueError('Unexpected face count')
    for i, face in enumerate(actual['faces']):
        rec = expected.get(frozenset(face['verts']))
        if rec is None or not same_cycle(rec['verts'], face['verts']):
            raise ValueError('Unexpected polygon or reversed winding')
        if any(face[k] != rec[k] for k in ('material', 'smooth')):
            raise ValueError('Material/smoothing mismatch')
        for ch, mapping in actual['maps'].items():
            for v, map_id in zip(face['verts'], mapping['faces'][i]):
                expected_id = rec['maps'][ch][rec['verts'].index(v)]
                # Restored source map indices preserve both splits and welded edges.
                if map_id != expected_id or mapping['vertices'][map_id-1] != data['maps'][ch]['vertices'][expected_id-1]:
                    raise ValueError('Map corner or seam mismatch')
    return True


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--upstream', action='store_true')
    parser.add_argument('--verify', type=Path)
    args = parser.parse_args()
    data = json.loads(args.source.read_text(encoding='utf-8-sig'))
    if args.verify:
        # Validate exactly the applied solution; never re-solve during verification.
        result = json.loads(args.output.read_text(encoding='utf-8'))
        verify(data, result, json.loads(args.verify.read_text(encoding='utf-8-sig')))
        print('PASS: vertices, polygon cycles, materials, smoothing, map corners and seams')
        return
    result = solve(data, not args.upstream, workdir=args.output.parent)
    script = repair_script(data, result)
    args.output.write_text(json.dumps(result, indent=2), encoding='utf-8')
    args.output.with_suffix('.edges').write_text(','.join(map(str, result['delete_edges'])), encoding='ascii')
    args.output.with_suffix('.repair.ms').write_text(script, encoding='utf-8')
    labels = {'boundary_or_nonmanifold': '边界/非流形', 'not_triangles': '非三角面相邻',
              'invalid_boundary': '无效面边界', 'material': '材质边界', 'smoothing': '光滑组边界',
              'uv_seam': 'UV接缝', 'vertex_color': '顶点颜色/透明度差异',
              'degenerate': '退化面', 'fold_or_degenerate': '折角超过30度或退化面',
              'concave_or_degenerate': '凹面或退化面'}
    diagnostic = f"候选配对边：{result['eligible_edges']}；合并：{result['new_quads']} 对。\n"
    if not result['new_quads']:
        diagnostic += '未合并任何面，原模型保持原样。\n'
    diagnostic += '排除统计（每条边仅计首个原因）：\n'
    diagnostic += '\n'.join(f"{labels.get(k, k)}：{v}" for k, v in result['rejected_edges'].items())
    args.output.with_suffix('.diagnostic.txt').write_text(diagnostic, encoding='utf-8')
    print(json.dumps({k: v for k, v in result.items() if k != 'delete_edges'}))


if __name__ == '__main__':
    main()
