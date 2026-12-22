"""Validate the artifacts from browser.py in a fresh background Blender."""
from pathlib import Path
import bpy
import sys
import json
import math
import struct

folder=Path(sys.argv[sys.argv.index('--')+1]).resolve()
motion=json.loads((folder/'Motion.json').read_text(encoding='utf8'))
assert len(motion['frames'])==91 and motion['fps']==30

def reset(fps=30):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps=fps

def check_armature(count,hand):
    rig,=[o for o in bpy.context.scene.objects if o.type=='ARMATURE']
    assert len(rig.data.bones)==count
    assert rig.pose.bones[hand].parent is not None
    a,b=rig.animation_data.action.frame_range
    assert abs(a)<.01 and abs(b-90)<.01, (a,b)
    positions=[]
    for k in range(91):
        bpy.context.scene.frame_set(k)
        p=rig.matrix_world @ rig.pose.bones[hand].head
        assert all(math.isfinite(x) for x in p)
        positions.append(p.copy())
    movement=(positions[42]-positions[0]).length
    assert .49<movement<.52,movement
    print('Verified',rig.name,count,hand,round(movement,5))
    return positions

bpy.ops.wm.open_mainfile(filepath=str(folder/'Take.blend'),load_ui=False,use_scripts=False)
scene=bpy.context.scene
assert (scene.frame_start,scene.frame_end,scene.render.fps)==(0,90,30)
master=check_armature(22,'LeftHand')
reset()
bpy.ops.import_scene.fbx(filepath=str(folder/'Take.fbx'),anim_offset=0)
fbx=check_armature(22,'LeftHand')
assert max((x-y).length for x,y in zip(master,fbx))<.001

def document(path):
    data=path.read_bytes()
    size=struct.unpack_from('<I',data,12)[0]
    return json.loads(data[20:20+size]),data[28+size:]

base,old=document(Path(__file__).resolve().parents[1]/'examples/characters/axes.glb')
for name,n,fps in [('Jab',91,30),('short',13,30),('rig',13,30),('capture',13,24)]:
    doc,binary=document(folder/(name+'.glb'))
    anim,=doc['animations']
    assert anim['extras']=={'frames':n,'fps':fps}
    for channel in anim['channels']:
        sampler=anim['samplers'][channel['sampler']]
        accessor=doc['accessors'][sampler['input']]
        assert accessor['count']==n==doc['accessors'][sampler['output']]['count']
        assert abs(accessor['max'][0]-(n-1)/fps)<1e-5
        assert 'matrix' not in doc['nodes'][channel['target']['node']]
    if name=='rig':
        assert 'meshes' not in doc and 'skins' not in doc
    if name=='Jab':
        for key in ['meshes','skins','images','materials','textures','nodes']:
            assert doc[key]==base[key]
        assert binary.startswith(old)
reset()
bpy.ops.import_scene.gltf(filepath=str(folder/'Jab.glb'))
glb=check_armature(23,'hand.L')
# The importer may add a separate Icosphere as a bone display shape.
mesh=bpy.context.scene.objects['Suit']
assert mesh.type=='MESH'
assert any(m.type=='ARMATURE' for m in mesh.modifiers)
assert len(mesh.vertex_groups)>0 and len(mesh.data.materials)>0
assert any(tuple(image.size)==(2,2) for image in bpy.data.images)
def points(objects):
    graph=bpy.context.evaluated_depsgraph_get()
    return [o.matrix_world @ v.co for o in objects for v in o.evaluated_get(graph).data.vertices]

def joints():
    rig,=[o for o in bpy.context.scene.objects if o.type=='ARMATURE']
    return {b.name:rig.matrix_world @ b.head for b in rig.pose.bones}

def gap(a,b):
    assert len(a)==len(b)>0
    return max((x-y).length for x,y in zip(a,b))

bpy.context.scene.frame_set(42)
skin=points([mesh])
reset()
bpy.ops.import_scene.gltf(filepath=str(Path(__file__).resolve().parents[1]/'examples/characters/axes.glb'))
original=joints()
for name in ['Jab.fbx','Jab_rig.fbx']:
    path=str(folder/name)
    assert str(Path.home()).encode() not in (folder/name).read_bytes()
    reset()
    bpy.ops.import_scene.fbx(filepath=path,anim_offset=0)
    assert gap(glb,check_armature(23,'hand.L'))<.001
    meshes=[o for o in bpy.context.scene.objects if o.type=='MESH']
    if name=='Jab.fbx':
        bpy.context.scene.frame_set(42)
        assert gap(skin,points(meshes))<.001
        assert any(tuple(image.size)==(2,2) for image in bpy.data.images)
    else:
        assert not meshes
    # Without the clip the bones must stand in the original pose of the model.
    reset()
    bpy.ops.import_scene.fbx(filepath=path,use_anim=False)
    pose=joints()
    assert pose.keys()==original.keys()
    assert gap([original[k] for k in original],[pose[k] for k in original])<.001
print('Blender round trip OK')
