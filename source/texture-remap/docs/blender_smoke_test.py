import os
import sys

import bpy


def clear_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()


def create_plane(name, uv_offset, location=(0, 0, 0), scale=(1, 1, 1)):
    mesh = bpy.data.meshes.new(name + "_Mesh")
    mesh.from_pydata(
        [(-1, -1, 0), (1, -1, 0), (1, 1, 0), (-1, 1, 0)],
        [],
        [(0, 1, 2, 3)],
    )
    mesh.update()
    uv_layer = mesh.uv_layers.new(name="UVMap")
    uvs = [(0 + uv_offset, 0), (1 + uv_offset, 0), (1 + uv_offset, 1), (0 + uv_offset, 1)]
    for index, loop in enumerate(mesh.polygons[0].loop_indices):
        uv_layer.data[loop].uv = uvs[index]
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = location
    obj.scale = scale
    return obj


def create_texture(path):
    image = bpy.data.images.new("Smoke_BaseColor", 64, 64, alpha=True)
    pixels = []
    for y in range(64):
        for x in range(64):
            pixels.extend([x / 63.0, y / 63.0, 0.25, 1.0])
    image.pixels[:] = pixels
    image.filepath_raw = path
    image.file_format = "PNG"
    image.save()


def export_obj(obj, path):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.wm.obj_export(filepath=path, export_selected_objects=True)


def main():
    out_dir = sys.argv[sys.argv.index("--") + 1]
    os.makedirs(out_dir, exist_ok=True)
    clear_scene()
    source = create_plane("SourcePlane", 0, location=(3, -2, 0), scale=(1.75, 1.75, 1.75))
    target = create_plane("TargetPlane", 0)
    export_obj(source, os.path.join(out_dir, "source.obj"))
    export_obj(target, os.path.join(out_dir, "target.obj"))
    create_texture(os.path.join(out_dir, "source.png"))
    bpy.ops.wm.quit_blender()


if __name__ == "__main__":
    main()
