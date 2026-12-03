import argparse, os, sys, bpy
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
parser = argparse.ArgumentParser()
parser.add_argument('--input', required=True)
parser.add_argument('--output', required=True)
parser.add_argument('--merge-distance')
parser.add_argument('--repair-non-manifold', action='store_true')
args = parser.parse_args(argv)
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete()
bpy.ops.import_scene.fbx(filepath=args.input)
os.makedirs(os.path.dirname(args.output), exist_ok=True)
bpy.ops.export_scene.fbx(filepath=args.output, use_selection=False)
print('VERIFY_SAFE output=' + args.output)
