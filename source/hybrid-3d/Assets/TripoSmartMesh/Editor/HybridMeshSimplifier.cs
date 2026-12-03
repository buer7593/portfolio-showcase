using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using UnityEditor;
using UnityEngine;
using XxTools.BlenderBackend;
using Debug = UnityEngine.Debug;

namespace TripoSmartMesh.Editor
{
    internal static class HybridMeshSimplifier
    {
        private const string DefaultBlenderPath = @"T:\Program Files\Blender Foundation\Blender 4.0\blender.exe";
        private const string BlenderBackendRoot = @"public-example/BlenderBackend";
        private const string AxisFixXMinus90 = "x_minus_90";
        private const string AxisFixNone = "none";
        private const float AxisRetryErrorThreshold = 0.25f;
        private const float AxisCenterRetryErrorThreshold = 0.35f;
        private const float AxisRetryImprovementMargin = 0.05f;

        public static TripoGenerationResult SimplifyResult(
            TripoGenerationResult sourceResult,
            string outputFolder,
            int targetTriangleCount,
            bool fastMode,
            bool useTargetTriangles,
            float ratio,
            IProgress<string> progress)
        {
            if (sourceResult == null || string.IsNullOrWhiteSpace(sourceResult.ModelPath) || !File.Exists(sourceResult.ModelPath))
            {
                throw new ArgumentException("Simplify input model is empty.");
            }

            var sourceModelPath = EnsureModelInsideProject(sourceResult.ModelPath, outputFolder, sourceResult.TaskId);
            if (string.IsNullOrWhiteSpace(sourceModelPath) || !File.Exists(sourceModelPath))
            {
                throw new InvalidOperationException("Simplify input model must be inside Unity project.");
            }

            if (!File.Exists(DefaultBlenderPath))
            {
                throw new FileNotFoundException("找不到 blender.exe，无法执行 Blender 智能减面。", DefaultBlenderPath);
            }

            progress?.Report("智能减面: 准备调用 Blender...");
            var sourceName = SafeFolderName(Path.GetFileNameWithoutExtension(sourceModelPath));
            var simplifyLabel = useTargetTriangles
                ? Mathf.Max(1, targetTriangleCount).ToString()
                : Mathf.RoundToInt(Mathf.Clamp(ratio, 0.01f, 1f) * 1000f).ToString();
            var taskId = SafeFolderName(sourceResult.TaskId) + "_simplified_" + simplifyLabel + "_" + DateTime.Now.ToString("yyyyMMdd_HHmmss");
            var taskFolder = Path.GetDirectoryName(sourceModelPath);
            Directory.CreateDirectory(taskFolder);

            var outputPath = MakeUniquePath(Path.Combine(taskFolder, sourceName + "_simplified_" + simplifyLabel + ".fbx"));
            var stopwatch = Stopwatch.StartNew();
            var blenderOutput = RunBlenderDecimate(sourceModelPath, outputPath, targetTriangleCount, useTargetTriangles, ratio, !fastMode, progress);
            var blenderSeconds = stopwatch.Elapsed.TotalSeconds;
            progress?.Report("智能减面: Unity 正在导入减面结果...");
            stopwatch.Restart();
            AssetDatabase.Refresh();
            Debug.LogFormat("Hybrid3D Blender decimate timing: blender={0:0.00}s refresh={1:0.00}s output={2}", blenderSeconds, stopwatch.Elapsed.TotalSeconds, outputPath);

            var beforeTriangles = ParseBlenderInt(blenderOutput, "triangles_before");
            var afterTriangles = ParseBlenderInt(blenderOutput, "triangles_after");
            if (beforeTriangles > 0 && afterTriangles >= beforeTriangles)
            {
                throw new InvalidOperationException("智能减面没有生效：执行前 " + beforeTriangles + " 个三角面，执行后 " + afterTriangles + " 个三角面。请降低目标三角面数后再试。");
            }

            progress?.Report("智能减面完成: " + (afterTriangles > 0 ? afterTriangles + " triangles" : outputPath));
            return new TripoGenerationResult
            {
                TaskId = taskId,
                SourceTaskId = sourceResult.TaskId,
                ModelPath = outputPath,
                ModelUrl = sourceResult.ModelUrl,
                FinalResponse = sourceResult.FinalResponse,
                ApiProvider = sourceResult.ApiProvider
            };
        }

        private static string EnsureModelInsideProject(string sourceModelPath, string outputFolder, string taskId)
        {
            var sourceAssetPath = ToAssetPath(sourceModelPath);
            if (!string.IsNullOrWhiteSpace(sourceAssetPath))
            {
                return sourceModelPath;
            }

            var sourceFolder = Path.Combine(outputFolder, "simplify_source_" + SafeFolderName(taskId));
            Directory.CreateDirectory(sourceFolder);
            var copiedPath = MakeUniquePath(Path.Combine(sourceFolder, Path.GetFileName(sourceModelPath)));
            File.Copy(sourceModelPath, copiedPath, false);
            AssetDatabase.Refresh();
            return string.IsNullOrWhiteSpace(ToAssetPath(copiedPath)) ? string.Empty : copiedPath;
        }

        private static string RunBlenderDecimate(string inputPath, string outputPath, int targetTriangleCount, bool useTargetTriangles, float ratio, bool preserveUvs, IProgress<string> progress)
        {
            var scriptPath = WriteBlenderScript();
            progress?.Report("智能减面: Blender 后台处理中...");
            var primaryOutput = RunBlenderDecimateWithBackendOrFallback(scriptPath, inputPath, outputPath, targetTriangleCount, useTargetTriangles, ratio, preserveUvs, AxisFixXMinus90);
            return SelectAxisSafeDecimateOutput(scriptPath, inputPath, outputPath, targetTriangleCount, useTargetTriangles, ratio, preserveUvs, primaryOutput, progress);
        }

        private static string RunBlenderDecimateWithBackendOrFallback(
            string scriptPath,
            string inputPath,
            string outputPath,
            int targetTriangleCount,
            bool useTargetTriangles,
            float ratio,
            bool preserveUvs,
            string axisFix)
        {
            try
            {
                var output = RunBlenderDecimateWithBackend(scriptPath, inputPath, outputPath, targetTriangleCount, useTargetTriangles, ratio, preserveUvs, axisFix);
                Debug.Log(output);
                return output;
            }
            catch (Exception backendException)
            {
                Debug.LogWarning("Hybrid3D Blender backend decimate failed, falling back to direct Blender process.\n" + backendException);
                var arguments = BuildBlenderArguments(scriptPath, inputPath, outputPath, targetTriangleCount, useTargetTriangles, ratio, preserveUvs, axisFix);
                var fallbackOutput = RunProcess(DefaultBlenderPath, arguments);
                Debug.Log(fallbackOutput);
                return "Hybrid3D backend fallback triggered.\n" + backendException.Message + "\n" + fallbackOutput;
            }
        }

        private static string RunBlenderDecimateWithBackend(
            string scriptPath,
            string inputPath,
            string outputPath,
            int targetTriangleCount,
            bool useTargetTriangles,
            float ratio,
            bool preserveUvs,
            string axisFix)
        {
            var parametersJson = BuildDecimateBackendParams(scriptPath, inputPath, outputPath, targetTriangleCount, useTargetTriangles, ratio, preserveUvs, axisFix);
            EnsureBackendRunnerExists(BlenderBackendRoot);
            var result = BlenderBackendClient.RunTaskAsync(BlenderBackendRoot, "model_decimate", parametersJson, DefaultBlenderPath)
                .GetAwaiter()
                .GetResult();
            BlenderBackendClient.EnsureOutputFile(result, outputPath);
            return "Hybrid3D Blender backend decimate succeeded. task_id=model_decimate result=" + result.ResultJsonPath + "\n" + result.Stdout + result.Stderr;
        }

        private static void EnsureBackendRunnerExists(string backendRoot)
        {
            var runnerPath = Path.Combine(backendRoot, "scripts", "run_task.ps1");
            if (!File.Exists(runnerPath))
            {
                throw new FileNotFoundException("Blender backend runner not found", runnerPath);
            }
        }

        private static string BuildDecimateBackendParams(string scriptPath, string inputPath, string outputPath, int targetTriangleCount, bool useTargetTriangles, float ratio, bool preserveUvs, string axisFix)
        {
            var builder = new StringBuilder();
            builder.Append('{');
            AppendJsonString(builder, "input_model", inputPath, false);
            AppendJsonString(builder, "output_model", outputPath, true);
            AppendJsonString(builder, "decimate_script", scriptPath, true);
            AppendJsonNumber(builder, "target_triangles", useTargetTriangles ? Mathf.Max(1, targetTriangleCount) : 0, true);
            AppendJsonNumber(builder, "ratio", Mathf.Clamp(ratio, 0.01f, 1f), true);
            AppendJsonBool(builder, "preserve_uvs", preserveUvs, true);
            AppendJsonString(builder, "axis_fix", NormalizeAxisFix(axisFix), true);
            builder.Append('}');
            return builder.ToString();
        }

        private static void AppendJsonString(StringBuilder builder, string key, string value, bool prependComma)
        {
            AppendJsonSeparator(builder, prependComma);
            builder.Append('"').Append(EscapeJson(key)).Append("\":\"").Append(EscapeJson(value)).Append('"');
        }

        private static void AppendJsonNumber(StringBuilder builder, string key, float value, bool prependComma)
        {
            AppendJsonSeparator(builder, prependComma);
            builder.Append('"').Append(EscapeJson(key)).Append("\":").Append(value.ToString(System.Globalization.CultureInfo.InvariantCulture));
        }

        private static void AppendJsonBool(StringBuilder builder, string key, bool value, bool prependComma)
        {
            AppendJsonSeparator(builder, prependComma);
            builder.Append('"').Append(EscapeJson(key)).Append("\":").Append(value ? "true" : "false");
        }

        private static void AppendJsonSeparator(StringBuilder builder, bool prependComma)
        {
            if (prependComma)
            {
                builder.Append(',');
            }
        }

        private static string EscapeJson(string value)
        {
            return (value ?? string.Empty).Replace("\\", "\\\\").Replace("\"", "\\\"");
        }

        private static string BuildBlenderArguments(string scriptPath, string inputPath, string outputPath, int targetTriangleCount, bool useTargetTriangles, float ratio, bool preserveUvs, string axisFix)
        {
            var builder = new StringBuilder();
            AppendArg(builder, "--background");
            AppendArg(builder, "--factory-startup");
            AppendArg(builder, "--python");
            AppendArg(builder, scriptPath);
            AppendArg(builder, "--");
            AppendArg(builder, "--input");
            AppendArg(builder, inputPath);
            AppendArg(builder, "--output");
            AppendArg(builder, outputPath);
            if (useTargetTriangles)
            {
                AppendArg(builder, "--target-triangles");
                AppendArg(builder, Mathf.Max(1, targetTriangleCount).ToString());
            }
            else
            {
                AppendArg(builder, "--ratio");
                AppendArg(builder, Mathf.Clamp(ratio, 0.01f, 1f).ToString(System.Globalization.CultureInfo.InvariantCulture));
            }

            if (preserveUvs)
            {
                AppendArg(builder, "--preserve-uvs");
            }
            AppendArg(builder, "--axis-fix");
            AppendArg(builder, NormalizeAxisFix(axisFix));

            return builder.ToString();
        }

        private static string SelectAxisSafeDecimateOutput(
            string scriptPath,
            string inputPath,
            string outputPath,
            int targetTriangleCount,
            bool useTargetTriangles,
            float ratio,
            bool preserveUvs,
            string primaryOutput,
            IProgress<string> progress)
        {
            var sourceMeasured = TryGetModelBounds(inputPath, out var sourceBounds);
            var primaryMeasured = TryGetModelBounds(outputPath, out var primaryBounds);
            if (!sourceMeasured || !primaryMeasured)
            {
                Debug.Log("Hybrid3D decimate axis_fix_selected=x_minus_90 reason=bounds_unavailable");
                return primaryOutput + "\nHybrid3D axis_fix_selected=x_minus_90 reason=bounds_unavailable";
            }

            var primarySizeError = BoundsSizeError(sourceBounds.size, primaryBounds.size);
            var primaryCenterError = BoundsCenterError(sourceBounds, primaryBounds);
            var primaryError = primarySizeError + primaryCenterError;
            Debug.LogFormat(
                "Hybrid3D decimate axis diagnostics: sourceSize={0}, sourceCenter={1}, primarySize={2}, primaryCenter={3}, sizeError={4:0.######}, centerError={5:0.######}, totalError={6:0.######}, axis_fix={7}",
                sourceBounds.size,
                sourceBounds.center,
                primaryBounds.size,
                primaryBounds.center,
                primarySizeError,
                primaryCenterError,
                primaryError,
                AxisFixXMinus90);

            if (primarySizeError <= AxisRetryErrorThreshold && primaryCenterError <= AxisCenterRetryErrorThreshold)
            {
                return primaryOutput
                       + "\nHybrid3D axis_fix_selected=x_minus_90 primary_size_error="
                       + primarySizeError.ToString("0.######", System.Globalization.CultureInfo.InvariantCulture)
                       + " primary_center_error="
                       + primaryCenterError.ToString("0.######", System.Globalization.CultureInfo.InvariantCulture)
                       + " primary_total_error="
                       + primaryError.ToString("0.######", System.Globalization.CultureInfo.InvariantCulture);
            }

            Debug.LogFormat("Hybrid3D decimate axis_fix_selected=x_minus_90 primaryTotalError={0:0.######} retry_disabled=true", primaryError);
            return primaryOutput
                   + "\nHybrid3D axis_fix_retry=false axis_fix_selected=x_minus_90 primary_total_error="
                   + primaryError.ToString("0.######", System.Globalization.CultureInfo.InvariantCulture)
                   + " primary_size_error="
                   + primarySizeError.ToString("0.######", System.Globalization.CultureInfo.InvariantCulture)
                   + " primary_center_error="
                   + primaryCenterError.ToString("0.######", System.Globalization.CultureInfo.InvariantCulture);
        }

        private static string NormalizeAxisFix(string axisFix)
        {
            return string.Equals(axisFix, AxisFixNone, StringComparison.OrdinalIgnoreCase) ? AxisFixNone : AxisFixXMinus90;
        }

        private static void DeleteGeneratedAssetFile(string absolutePath)
        {
            if (string.IsNullOrWhiteSpace(absolutePath))
            {
                return;
            }

            if (File.Exists(absolutePath))
            {
                File.Delete(absolutePath);
            }

            var metaPath = absolutePath + ".meta";
            if (File.Exists(metaPath))
            {
                File.Delete(metaPath);
            }

            AssetDatabase.Refresh();
        }

        private static float BoundsSizeError(Vector3 sourceSize, Vector3 targetSize)
        {
            var source = NormalizeBoundsSize(sourceSize);
            var target = NormalizeBoundsSize(targetSize);
            return Mathf.Abs(source.x - target.x) + Mathf.Abs(source.y - target.y) + Mathf.Abs(source.z - target.z);
        }

        private static float BoundsCenterError(Bounds sourceBounds, Bounds targetBounds)
        {
            var source = NormalizeBoundsCenter(sourceBounds);
            var target = NormalizeBoundsCenter(targetBounds);
            return Mathf.Abs(source.x - target.x) + Mathf.Abs(source.y - target.y) + Mathf.Abs(source.z - target.z);
        }

        private static Vector3 NormalizeBoundsSize(Vector3 size)
        {
            var max = MaxComponent(size);
            return max <= Mathf.Epsilon
                ? Vector3.zero
                : new Vector3(Mathf.Abs(size.x) / max, Mathf.Abs(size.y) / max, Mathf.Abs(size.z) / max);
        }

        private static Vector3 NormalizeBoundsCenter(Bounds bounds)
        {
            var max = MaxComponent(bounds.size);
            return max <= Mathf.Epsilon
                ? Vector3.zero
                : new Vector3(bounds.center.x / max, bounds.center.y / max, bounds.center.z / max);
        }

        private static bool TryGetModelBounds(string absolutePath, out Bounds bounds)
        {
            bounds = default;
            var assetPath = ToAssetPath(absolutePath);
            if (string.IsNullOrWhiteSpace(assetPath))
            {
                return false;
            }

            AssetDatabase.ImportAsset(assetPath, ImportAssetOptions.ForceUpdate);
            var modelAsset = AssetDatabase.LoadAssetAtPath<GameObject>(assetPath);
            if (modelAsset == null)
            {
                return false;
            }

            var instance = PrefabUtility.InstantiatePrefab(modelAsset) as GameObject;
            if (instance == null)
            {
                instance = UnityEngine.Object.Instantiate(modelAsset);
            }

            if (instance == null)
            {
                return false;
            }

            try
            {
                instance.hideFlags = HideFlags.HideAndDontSave;
                return TryCalculateBounds(instance.GetComponentsInChildren<Renderer>(true), out bounds) &&
                       MaxComponent(bounds.size) > Mathf.Epsilon;
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(instance);
            }
        }

        private static bool TryCalculateBounds(Renderer[] renderers, out Bounds bounds)
        {
            bounds = default;
            if (renderers == null || renderers.Length == 0)
            {
                return false;
            }

            var initialized = false;
            foreach (var renderer in renderers)
            {
                if (renderer == null)
                {
                    continue;
                }

                if (!initialized)
                {
                    bounds = renderer.bounds;
                    initialized = true;
                }
                else
                {
                    bounds.Encapsulate(renderer.bounds);
                }
            }

            return initialized;
        }

        private static float MaxComponent(Vector3 value)
        {
            return Mathf.Max(Mathf.Abs(value.x), Mathf.Abs(value.y), Mathf.Abs(value.z));
        }

        private static string RunProcess(string exePath, string arguments)
        {
            var output = new StringBuilder();
            var startInfo = new ProcessStartInfo
            {
                FileName = exePath,
                Arguments = arguments,
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true
            };

            using var process = new Process { StartInfo = startInfo };
            process.OutputDataReceived += (_, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) output.AppendLine(e.Data); };
            process.ErrorDataReceived += (_, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) output.AppendLine(e.Data); };
            process.Start();
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            process.WaitForExit();

            if (process.ExitCode != 0)
            {
                throw new InvalidOperationException("Blender 智能减面失败，ExitCode=" + process.ExitCode + "\n" + output);
            }

            return output.ToString();
        }

        private static void AppendArg(StringBuilder builder, string value)
        {
            if (builder.Length > 0)
            {
                builder.Append(' ');
            }

            builder.Append('"').Append((value ?? string.Empty).Replace("\"", "\\\"")).Append('"');
        }

        private static string WriteBlenderScript()
        {
            var folder = Path.Combine(Directory.GetCurrentDirectory(), "Library", "TripoSmartMeshBlender");
            Directory.CreateDirectory(folder);
            var scriptPath = Path.Combine(folder, "hybrid_blender_decimate.py");
            File.WriteAllText(scriptPath, BlenderScript, Encoding.UTF8);
            return scriptPath;
        }

        private static int ParseBlenderInt(string output, string key)
        {
            var marker = "BLENDER_DECIMATE_RESULT " + key + "=";
            foreach (var line in (output ?? string.Empty).Split(new[] { "\r\n", "\n" }, StringSplitOptions.None))
            {
                var index = line.IndexOf(marker, StringComparison.Ordinal);
                if (index >= 0 && int.TryParse(line.Substring(index + marker.Length).Trim(), out var value))
                {
                    return value;
                }
            }

            return 0;
        }

        private static string MakeUniquePath(string path)
        {
            var assetPath = ToAssetPath(path);
            if (!string.IsNullOrWhiteSpace(assetPath))
            {
                return Path.GetFullPath(AssetDatabase.GenerateUniqueAssetPath(assetPath));
            }

            var folder = Path.GetDirectoryName(path) ?? string.Empty;
            var name = Path.GetFileNameWithoutExtension(path);
            var extension = Path.GetExtension(path);
            var candidate = path;
            var index = 1;
            while (File.Exists(candidate))
            {
                candidate = Path.Combine(folder, name + "_" + index + extension);
                index++;
            }

            return candidate;
        }

        private static string ToAssetPath(string absolutePath)
        {
            if (string.IsNullOrWhiteSpace(absolutePath))
            {
                return string.Empty;
            }

            var project = Directory.GetCurrentDirectory().Replace("\\", "/").TrimEnd('/');
            var normalized = Path.GetFullPath(absolutePath).Replace("\\", "/");
            return normalized.StartsWith(project + "/", StringComparison.OrdinalIgnoreCase)
                ? normalized.Substring(project.Length + 1)
                : string.Empty;
        }

        private static string SafeFolderName(string value)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                return "Imported";
            }

            foreach (var invalidChar in Path.GetInvalidFileNameChars())
            {
                value = value.Replace(invalidChar, '_');
            }

            return value;
        }

        private const string BlenderScript = @"
import argparse
import math
import os
import sys
import time
import bpy
import mathutils

_last_time = time.perf_counter()

def mark_time(label):
    global _last_time
    now = time.perf_counter()
    print('BLENDER_DECIMATE_TIMING ' + label + '=' + ('%.3f' % (now - _last_time)))
    _last_time = now

def args():
    argv = sys.argv
    argv = argv[argv.index('--') + 1:] if '--' in argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument('--input', required=True)
    parser.add_argument('--output', required=True)
    parser.add_argument('--target-triangles', type=int, default=0)
    parser.add_argument('--ratio', type=float, default=0.5)
    parser.add_argument('--preserve-uvs', action='store_true')
    parser.add_argument('--axis-fix', choices=['x_minus_90', 'none'], default='x_minus_90')
    return parser.parse_args(argv)

def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()

def import_model(path):
    ext = os.path.splitext(path)[1].lower()
    if ext == '.fbx':
        bpy.ops.import_scene.fbx(filepath=path)
    elif ext == '.obj':
        bpy.ops.wm.obj_import(filepath=path)
    elif ext in {'.glb', '.gltf'}:
        bpy.ops.import_scene.gltf(filepath=path)
    else:
        raise RuntimeError('Unsupported input: ' + ext)

def export_model(path):
    ext = os.path.splitext(path)[1].lower()
    folder = os.path.dirname(path)
    if folder:
        os.makedirs(folder, exist_ok=True)
    if ext == '.fbx':
        bpy.ops.export_scene.fbx(filepath=path, use_selection=False, apply_unit_scale=True, bake_space_transform=False, axis_forward='-Z', axis_up='Y')
    elif ext == '.obj':
        bpy.ops.wm.obj_export(filepath=path, export_selected_objects=False)
    elif ext in {'.glb', '.gltf'}:
        bpy.ops.export_scene.gltf(filepath=path, export_format='GLB' if ext == '.glb' else 'GLTF_SEPARATE')
    else:
        raise RuntimeError('Unsupported output: ' + ext)

def meshes():
    return [obj for obj in bpy.context.scene.objects if obj.type == 'MESH' and obj.data is not None]

def triangle_count():
    total = 0
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for obj in meshes():
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        try:
            total += sum(len(poly.vertices) - 2 for poly in mesh.polygons)
        finally:
            evaluated.to_mesh_clear()
    return total

def decimate(ratio, preserve_uvs):
    ratio = max(0.01, min(1.0, ratio))
    for obj in meshes():
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        modifier = obj.modifiers.new('Codex_Background_Decimate', 'DECIMATE')
        modifier.decimate_type = 'COLLAPSE'
        modifier.ratio = ratio
        if hasattr(modifier, 'use_collapse_triangulate'):
            modifier.use_collapse_triangulate = True
        if hasattr(modifier, 'use_collapse_preserve_uvs'):
            modifier.use_collapse_preserve_uvs = preserve_uvs
        bpy.ops.object.modifier_apply(modifier=modifier.name)
        obj.select_set(False)

def recalculate_normals():
    for obj in meshes():
        bpy.ops.object.select_all(action='DESELECT')
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.mesh.normals_make_consistent(inside=False)
        bpy.ops.object.mode_set(mode='OBJECT')
        obj.select_set(False)

def mesh_local_bounds(obj):
    verts = obj.data.vertices
    if not verts:
        return None
    mins = [min((v.co[i] for v in verts), default=0.0) for i in range(3)]
    maxs = [max((v.co[i] for v in verts), default=0.0) for i in range(3)]
    center = [(mins[i] + maxs[i]) * 0.5 for i in range(3)]
    size = [maxs[i] - mins[i] for i in range(3)]
    return center, size

def mesh_world_bounds_center(obj):
    corners = [obj.matrix_world @ mathutils.Vector(corner) for corner in obj.bound_box]
    if not corners:
        return obj.matrix_world.translation
    mins = [min((corner[i] for corner in corners), default=0.0) for i in range(3)]
    maxs = [max((corner[i] for corner in corners), default=0.0) for i in range(3)]
    return [(mins[i] + maxs[i]) * 0.5 for i in range(3)]

def vector_text(values):
    return '[' + ','.join(('%.6f' % float(v)) for v in values) + ']'

def is_transform_authored_mesh(obj):
    bounds = mesh_local_bounds(obj)
    if bounds is None:
        return False
    center, size = bounds
    has_object_offset = max(abs(float(v)) for v in obj.location) > 0.00001
    if not has_object_offset:
        return False
    max_dim = max(max(abs(float(v)) for v in size), 0.000001)
    center_ratio = max(abs(float(v)) for v in center) / max_dim
    return center_ratio <= 0.02

def log_axis_diagnostics():
    for obj in meshes():
        bounds = mesh_local_bounds(obj)
        if bounds is None:
            continue
        center, size = bounds
        world_center = mesh_world_bounds_center(obj)
        print('BLENDER_DECIMATE_RESULT axis_probe object=' + obj.name
              + ' location=' + vector_text(obj.location)
              + ' rotation=' + vector_text([math.degrees(v) for v in obj.rotation_euler])
              + ' scale=' + vector_text(obj.scale)
              + ' local_center=' + vector_text(center)
              + ' local_size=' + vector_text(size)
              + ' world_center=' + vector_text(world_center)
              + ' transform_authored=' + str(is_transform_authored_mesh(obj)).lower())

def rotate_axis_apply():
    axis = 'X'
    degrees = -90.0
    rotation = mathutils.Matrix.Rotation(math.radians(degrees), 4, axis)
    rotated = 0
    preserved = 0
    for obj in meshes():
        if is_transform_authored_mesh(obj):
            preserved += 1
            continue
        obj.data.transform(rotation)
        obj.data.update()
        rotated += 1
    print('BLENDER_DECIMATE_RESULT rotate_axis_apply=' + axis + ',' + str(int(degrees)) + ',' + str(rotated) + ',preserved=' + str(preserved))

def rename_meshes_for_output(output_path, log_prefix):
    base_name = os.path.splitext(os.path.basename(output_path))[0]
    renamed = []
    mesh_objects = meshes()
    for index, obj in enumerate(mesh_objects):
        new_name = base_name if index == 0 else base_name + '_' + str(index).zfill(2)
        old_object_name = obj.name
        old_mesh_name = obj.data.name
        obj.name = new_name
        obj.data.name = new_name
        renamed.append(old_object_name + '/' + old_mesh_name + '->' + new_name)
    if renamed:
        print(log_prefix + ' rename_meshes=' + ' | '.join(renamed))
    else:
        print(log_prefix + ' rename_meshes=none')

def main():
    parsed = args()
    clear_scene()
    mark_time('clear_scene')
    import_model(os.path.abspath(parsed.input))
    mark_time('import')
    before = triangle_count()
    mark_time('count_before')
    if before <= 0:
        raise RuntimeError('No mesh triangles found after import.')
    ratio = parsed.target_triangles / before if parsed.target_triangles > 0 else parsed.ratio
    ratio = max(0.01, min(1.0, ratio))
    decimate(ratio, parsed.preserve_uvs)
    mark_time('decimate')
    recalculate_normals()
    mark_time('normals')
    log_axis_diagnostics()
    if parsed.axis_fix == 'x_minus_90':
        rotate_axis_apply()
    else:
        print('BLENDER_DECIMATE_RESULT rotate_axis_apply=none,0,0')
    mark_time('rotate_axis_apply')
    after = triangle_count()
    mark_time('count_after')
    rename_meshes_for_output(parsed.output, 'BLENDER_DECIMATE_RESULT')
    export_model(os.path.abspath(parsed.output))
    mark_time('export')
    print('BLENDER_DECIMATE_RESULT input=' + os.path.abspath(parsed.input))
    print('BLENDER_DECIMATE_RESULT output=' + os.path.abspath(parsed.output))
    print('BLENDER_DECIMATE_RESULT triangles_before=' + str(before))
    print('BLENDER_DECIMATE_RESULT axis_fix=' + parsed.axis_fix)
    print('BLENDER_DECIMATE_RESULT ratio=' + ('%.6f' % ratio))
    print('BLENDER_DECIMATE_RESULT triangles_after=' + str(after))

main()
";
    }
}
