"""TakeLab bake. Run in Blender 4.3+ via the supplied launcher."""
import bpy, json, sys, math
from mathutils import Vector, Quaternion
from pathlib import Path

src, folder = map(Path,sys.argv[sys.argv.index('--')+1:])
folder=folder.resolve()
folder.mkdir(parents=True,exist_ok=True)
data=json.loads(src.read_text(encoding='utf8'))
bones,frames=data['bones'], data['frames']
fps=data['fps']
assert type(fps)==int and 1<=fps<=120 and 2<=len(frames)<=3601 and len(bones)==22
def vec(a):
    assert len(a)==3 and all(math.isfinite(x) and abs(x)<100 for x in a)
    x,y,z=a
    return Vector((x,-z,y))
def quat(a):
    x,y,z,w=a
    assert all(math.isfinite(e) for e in a) and .98<x*x+y*y+z*z+w*w<1.02
    return Quaternion((w,x,-z,y)).normalized()
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
scene.render.fps=fps
scene.frame_start=0
scene.frame_end=len(frames)-1
arm=bpy.data.armatures.new('TakeLab')
obj=bpy.data.objects.new('TakeLabRig', arm)
scene.collection.objects.link(obj)
bpy.context.view_layer.objects.active=obj
obj.select_set(True)
obj.show_in_front=True
bpy.ops.object.mode_set(mode='EDIT')
for i,b in enumerate(bones):
    x=arm.edit_bones.new(b['name'])
    x.head,x.tail=vec(b['head']),vec(b['tail'])
    assert -1<=b['parent']<i
    if b['parent']>=0:x.parent=arm.edit_bones[bones[b['parent']]['name']]
bpy.ops.object.mode_set(mode='POSE')
last={}
for k,f in enumerate(frames):
    for i,b in enumerate(bones):
        pb=obj.pose.bones[b['name']]
        basis=pb.bone.matrix_local.to_quaternion()
        # Rotate from canonical rest axes to this Blender bone's local rest axes.
        rot=basis.inverted() @ quat(f['rot'][i]) @ basis
        if i in last and rot.dot(last[i])<0:rot.negate()
        last[i]=rot
        pb.rotation_mode='QUATERNION'
        pb.rotation_quaternion=rot
        pb.keyframe_insert(data_path='rotation_quaternion',frame=k,group=b['name'])
        if i<2:
            pb.location=basis.inverted() @ vec(f['root' if i==0 else 'hip'])
            pb.keyframe_insert(data_path='location',frame=k,group=b['name'])
action=obj.animation_data.action
action.name=data['name'][:48]
# Blender 5 removed Action.fcurves. The keys are in the channelbag of the action slot.
curves=action.fcurves if hasattr(action,'fcurves') else action.layers[0].strips[0].channelbag(obj.animation_data.action_slot).fcurves
for fc in curves:
    for pt in fc.keyframe_points:pt.interpolation='LINEAR'
bpy.ops.object.mode_set(mode='OBJECT')
scene.frame_set(0)
bpy.ops.wm.save_as_mainfile(filepath=str(folder/'Take.blend'))
# FBX rest transforms for animation-only skeletons must be T-pose.
# An out-of-range key affects only the exporter, not the saved master.
for pb in obj.pose.bones:
    pb.rotation_quaternion=Quaternion()
    pb.keyframe_insert(data_path="rotation_quaternion", frame=-1)
    if pb.name in {"Root","Hips"}:
        pb.location=Vector()
        pb.keyframe_insert(data_path="location", frame=-1)
scene.frame_set(-1)
bpy.ops.export_scene.fbx(filepath=str(folder/'Take.fbx'),use_selection=True,object_types={'ARMATURE'},
    use_armature_deform_only=False,axis_forward='-Z',axis_up='Y',add_leaf_bones=False,apply_unit_scale=True,
    apply_scale_options='FBX_SCALE_UNITS',bake_anim=True,bake_anim_step=1.0,bake_anim_simplify_factor=0.0,
    bake_anim_use_all_bones=True,bake_anim_use_all_actions=False,bake_anim_use_nla_strips=False)

