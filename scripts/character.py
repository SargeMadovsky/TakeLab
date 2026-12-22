"""GLB with motion from TakeLab to FBX. blender -b -P scripts/character.py -- in.glb out.fbx [--rig]"""
import bpy, json, sys, tempfile
from pathlib import Path

args=sys.argv[sys.argv.index('--')+1:]
src,dst=Path(args[0]).resolve(),Path(args[1]).resolve()
rig_only='--rig' in args
raw=src.read_bytes()
size=int.from_bytes(raw[12:16],'little')
doc=json.loads(raw[20:20+size])
animation,=doc.pop('animations')
extras=animation['extras']
assert 1<=extras['fps']<=120 and extras['frames']>=2

def load(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    # The importer converts seconds to frames of the scene.
    bpy.context.scene.render.fps=extras['fps']
    # Bones keep the axes of the glTF nodes, so the clip fits other exports of the same rig.
    bpy.ops.import_scene.gltf(filepath=str(path),bone_heuristic='BLENDER',disable_bone_shape=True)
    rigs={o.name:o for o in bpy.context.scene.objects if o.type=='ARMATURE'}
    assert rigs
    return rigs

def base_color(socket):
    """Texture output and constant factor behind a Base Color input."""
    if not socket.is_linked:return None,list(socket.default_value)
    link=socket.links[0]
    if link.from_node.type=='TEX_IMAGE':return link.from_socket,[1,1,1,1]
    texture,factor=None,[1,1,1,1]
    if link.from_node.type=='MIX':
        for s in link.from_node.inputs:
            if s.type=='RGBA' and s.enabled:
                t,f=base_color(s)
                texture=texture or t
                factor=[a*b for a,b in zip(factor,f)]
    return texture,factor

# The importer applies the clip at once, so read the original pose from a copy without it.
with tempfile.TemporaryDirectory(prefix='takelab-') as d:
    still=Path(d)/'still.glb'
    still.write_bytes(raw[:20]+json.dumps(doc).encode().ljust(size)+raw[20+size:])
    rest={(name,b.name):(b.location[:],b.rotation_quaternion[:]) for name,o in load(still).items() for b in o.pose.bones}
rigs=load(src)
scene=bpy.context.scene
scene.frame_start=0
scene.frame_end=extras['frames']-1
# FBX names the clip after the scene.
scene.name=animation['name']
# The rest transform of an FBX node is its current pose. Put the original pose of
# the model in a key outside the exported range, as in bake.py.
for name,obj in rigs.items():
    if not obj.animation_data:continue
    action=obj.animation_data.action
    curves=action.fcurves if hasattr(action,'fcurves') else action.layers[0].strips[0].channelbag(obj.animation_data.action_slot).fcurves
    # The FBX importer of Blender connects a bone that lies exactly on the axis of its
    # parent and then ignores its location, so move the bone aside by about 0.02 mm.
    bpy.context.view_layer.objects.active=obj
    bpy.ops.object.mode_set(mode='EDIT')
    for path in {fc.data_path for fc in curves if fc.data_path.endswith('.location')}:
        bone=obj.data.edit_bones[obj.path_resolve(path.rpartition('.')[0]).name]
        if bone.parent:
            aside=bone.parent.x_axis*(bone.head-bone.parent.head).length*2e-5
            bone.head+=aside
            bone.tail+=aside
    bpy.ops.object.mode_set(mode='OBJECT')
    for bone in obj.pose.bones:
        bone.location,bone.rotation_quaternion=rest[name,bone.name]
    for fc in curves:
        fc.keyframe_points.insert(-1,obj.path_resolve(fc.data_path)[fc.array_index]).interpolation='LINEAR'
scene.frame_set(-1)
# The exporter reads a texture only when it is connected to Base Color directly.
for material in bpy.data.materials:
    node=material.node_tree and next((n for n in material.node_tree.nodes if n.type=='BSDF_PRINCIPLED'),None)
    if not node:continue
    socket=node.inputs['Base Color']
    texture,factor=base_color(socket)
    socket.default_value=factor
    if texture:material.node_tree.links.new(texture,socket)
# Engines recognize an extracted texture by its extension.
for image in bpy.data.images:
    image.filepath_raw='//'+bpy.path.clean_name(image.name)+('.jpg' if image.file_format=='JPEG' else '.png')
bpy.ops.export_scene.fbx(filepath=str(dst),object_types={'ARMATURE'} if rig_only else {'ARMATURE','MESH','EMPTY'},
    use_armature_deform_only=False,axis_forward='-Z',axis_up='Y',add_leaf_bones=False,apply_unit_scale=True,
    apply_scale_options='FBX_SCALE_UNITS',path_mode='COPY',embed_textures=True,bake_anim=True,bake_anim_step=1.0,
    bake_anim_simplify_factor=0.0,bake_anim_use_all_bones=True,bake_anim_use_all_actions=False,bake_anim_use_nla_strips=False)
# FBX stores absolute texture paths. Hide the folder, it may contain the user name.
folder=str(dst.parent).encode()
dst.write_bytes(dst.read_bytes().replace(folder,b'_'*len(folder)))
