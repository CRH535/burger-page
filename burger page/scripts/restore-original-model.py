"""Export the original Blender burger with separately baked PBR textures.
Run from this project: uv run --python 3.11 --with bpy==4.5.0 python -u scripts/restore-original-model.py
The source .blend is read with embedded scripts disabled and is never saved.
"""
import bpy
import hashlib
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT.parent / 'Burger' / 'burger.blend'
DEST = ROOT / 'public' / 'models'
TEXTURES = DEST / 'original-textures'
TEXTURES.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.open_mainfile(filepath=str(SOURCE), load_ui=False, use_scripts=False)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 8
scene.cycles.use_denoising = False
scene.render.bake.margin = 8
scene.render.bake.use_clear = True
scene.render.bake.use_selected_to_active = False
try:
    preferences = bpy.context.preferences.addons['cycles'].preferences
    preferences.compute_device_type = 'HIP'
    preferences.get_devices()
    gpu = [d for d in preferences.devices if d.type == 'HIP']
    for device in preferences.devices:
        device.use = device in gpu
    scene.cycles.device = 'GPU' if gpu else 'CPU'
except Exception:
    scene.cycles.device = 'CPU'

names = ['Cylinder', 'Cylinder.001', 'Cylinder.003', 'Cylinder.004', 'Plane.001',
         'Plane.002', 'Plane.004', 'Plane.005', 'Cylinder.005', 'Cylinder.007', 'Cylinder.008']
objects = [bpy.data.objects[name] for name in names]
depsgraph = bpy.context.evaluated_depsgraph_get()
seeds = []
for instance in depsgraph.object_instances:
    if not instance.is_instance or not any(m and m.name == 'pit' for m in instance.object.data.materials):
        continue
    mesh = bpy.data.meshes.new_from_object(instance.object, depsgraph=depsgraph)
    seed = bpy.data.objects.new('Original sesame', mesh)
    scene.collection.objects.link(seed)
    seed.matrix_world = instance.matrix_world.copy()
    seeds.append(seed)

# Apply the author's render modifiers in the saved pose, including the original
# bun displacements. No ingredient is flattened, multiplied or repositioned.
bpy.ops.object.select_all(action='DESELECT')
for obj in objects:
    for modifier in obj.modifiers:
        if modifier.type == 'SUBSURF':
            modifier.levels = modifier.render_levels
        if modifier.type == 'PARTICLE_SYSTEM':
            modifier.show_viewport = False
            modifier.show_render = False
    obj.select_set(True)
bpy.context.view_layer.objects.active = objects[0]
bpy.ops.object.convert(target='MESH')
objects = list(bpy.context.selected_objects)
for obj in scene.objects:
    obj.hide_render = True
texture_paths = []

# Each object owns its UVs and images, so material sharing cannot overwrite
# another ingredient's colors. Original image UVs remain explicitly connected.
for obj in objects:
    print(f'OBJECT START {obj.name}', flush=True)
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    obj.hide_render = False
    bpy.context.view_layer.objects.active = obj
    materials = []
    originals = {}
    for i, original in enumerate(list(obj.data.materials)):
        material = original.copy()
        material.name = original.name + ' | ' + obj.name
        obj.data.materials[i] = material
        materials.append(material)
        originals[material] = original.name
        tree = material.node_tree
        uv_node = tree.nodes.new('ShaderNodeUVMap')
        uv_node.uv_map = 'UVMap'
        for node in list(tree.nodes):
            if node.type == 'TEX_IMAGE' and not node.inputs['Vector'].is_linked:
                tree.links.new(uv_node.outputs['UV'], node.inputs['Vector'])
            if node.type == 'TEX_COORD':
                for link in list(node.outputs['UV'].links):
                    tree.links.new(uv_node.outputs['UV'], link.to_socket)
    uv = obj.data.uv_layers.new(name='WebBake')
    obj.data.uv_layers.active_index = len(obj.data.uv_layers) - 1
    uv.active_render = True
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.008)
    bpy.ops.object.mode_set(mode='OBJECT')
    outputs = {}
    targets = {}
    for material in materials:
        tree = material.node_tree
        output = next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL' and n.is_active_output)
        principal = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
        outputs[material] = (output, output.inputs['Surface'].links[0].from_socket, principal)
        targets[material] = tree.nodes.new('ShaderNodeTexImage')
    is_meat = any(name == 'meat' for name in originals.values())
    size = 2048 if obj.name in ['Cylinder', 'Cylinder.001'] else 1024
    channels = [('color', size), ('roughness', 512), ('normal', size)]
    if is_meat:
        channels.append(('height', 1024))
    images = {}
    for channel, resolution in channels:
        print(f'BAKE {obj.name} {channel}', flush=True)
        image = bpy.data.images.new(f'{obj.name} original {channel}', width=resolution, height=resolution, alpha=False)
        image.colorspace_settings.name = 'sRGB' if channel == 'color' else 'Non-Color'
        emissions = []
        for material in materials:
            tree = material.node_tree
            tree.nodes.active = targets[material]
            targets[material].image = image
            output, original_surface, principal = outputs[material]
            tree.links.new(original_surface, output.inputs['Surface'])
            if channel != 'normal':
                emission = tree.nodes.new('ShaderNodeEmission')
                socket = principal.inputs['Base Color' if channel == 'color' else 'Roughness']
                if channel == 'height':
                    displacement = next(n for n in tree.nodes if n.type == 'DISPLACEMENT')
                    socket = displacement.inputs['Height']
                if socket.is_linked:
                    tree.links.new(socket.links[0].from_socket, emission.inputs['Color'])
                else:
                    value = socket.default_value
                    emission.inputs['Color'].default_value = value if channel == 'color' else (value, value, value, 1)
                tree.links.new(emission.outputs[0], output.inputs['Surface'])
                emissions.append((tree, emission))
        bpy.ops.object.bake(type='NORMAL' if channel == 'normal' else 'EMIT', normal_space='TANGENT', use_clear=True)
        image.filepath_raw = str(TEXTURES / f'{obj.name.lower().replace(".", "-")}-{channel}.png')
        image.file_format = 'PNG'
        image.save()
        texture_paths.append(image.filepath_raw)
        images[channel] = image
        for tree, emission in emissions:
            tree.nodes.remove(emission)
    if is_meat:
        displacement = next(n for n in materials[0].node_tree.nodes if n.type == 'DISPLACEMENT')
        texture = bpy.data.textures.new(obj.name + ' original height', type='IMAGE')
        texture.image = images['height']
        modifier = obj.modifiers.new('Original shader displacement', 'DISPLACE')
        modifier.texture = texture
        modifier.texture_coords = 'UV'
        modifier.uv_layer = 'WebBake'
        modifier.mid_level = displacement.inputs['Midlevel'].default_value
        modifier.strength = displacement.inputs['Scale'].default_value
    for material in materials:
        tree = material.node_tree
        metallic = outputs[material][2].inputs['Metallic'].default_value
        tree.nodes.clear()
        output = tree.nodes.new('ShaderNodeOutputMaterial')
        principal = tree.nodes.new('ShaderNodeBsdfPrincipled')
        principal.inputs['Metallic'].default_value = metallic
        tree.links.new(principal.outputs['BSDF'], output.inputs['Surface'])
        for channel in ['color', 'roughness', 'normal']:
            texture = tree.nodes.new('ShaderNodeTexImage')
            texture.image = images[channel]
            if channel == 'normal':
                normal = tree.nodes.new('ShaderNodeNormalMap')
                tree.links.new(texture.outputs['Color'], normal.inputs['Color'])
                tree.links.new(normal.outputs['Normal'], principal.inputs['Normal'])
            else:
                tree.links.new(texture.outputs['Color'], principal.inputs['Base Color' if channel == 'color' else 'Roughness'])
    obj.hide_render = True
    print(f'OBJECT DONE {obj.name}', flush=True)

bpy.ops.object.select_all(action='DESELECT')
for obj in objects + seeds:
    obj.hide_render = False
    obj.select_set(True)
    if obj in objects:
        for name in [uv.name for uv in obj.data.uv_layers if uv.name != 'WebBake']:
            uv = obj.data.uv_layers.get(name)
            if uv is not None:
                obj.data.uv_layers.remove(uv)
        obj.data.uv_layers.active = obj.data.uv_layers['WebBake']
bpy.context.view_layer.objects.active = objects[0]
target = DEST / 'burger-original.glb'
bpy.ops.export_scene.gltf(filepath=str(target), export_format='GLB', use_selection=True,
    export_apply=True, export_animations=False, export_current_frame=True,
    export_cameras=False, export_lights=False, export_yup=True)
manifest = {
    'source': str(SOURCE), 'source_sha256': hashlib.sha256(SOURCE.read_bytes()).hexdigest(),
    'frame': scene.frame_current, 'objects': [obj.name for obj in objects],
    'sesame_instances': len(seeds), 'output': target.name,
    'output_sha256': hashlib.sha256(target.read_bytes()).hexdigest(), 'textures': texture_paths,
}
(DEST / 'burger-original-manifest.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')
print('RESTORED', json.dumps(manifest), flush=True)
