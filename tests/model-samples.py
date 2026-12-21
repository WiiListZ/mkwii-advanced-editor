# Writes small textured models in every format the editor imports, for the model smokes:
#   blender -b --factory-startup --python model-samples.py -- <folder>
# still: two boxes. rig: two bones and two animations. nested: the same inside scaled and turned empties, with
# a part hung on a bone. moving: an object that slides. empty: objects turned by an empty. shapes: a shape key.
# loose: an edge without faces. heavy and heavystill: the rig and the boxes with more
# triangles than the game takes.
import bpy, sys, math, os
from mathutils import Matrix
out = sys.argv[sys.argv.index('--')+1]
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 60
def material(name, colour):
    im = bpy.data.images.new(name+'_tex', 32, 32)
    px=[]
    for y in range(32):
        for x in range(32):
            k = 1 if (x//8+y//8)%2 else .5
            px += [colour[0]*k, colour[1]*k, colour[2]*k, 1]
    im.pixels = px
    im.filepath_raw = os.path.join(out, name+'_tex.png'); im.file_format='PNG'; im.save()
    m = bpy.data.materials.new(name); m.use_nodes=True
    t = m.node_tree.nodes.new('ShaderNodeTexImage'); t.image=im
    m.node_tree.links.new(t.outputs['Color'], m.node_tree.nodes['Principled BSDF'].inputs['Base Color'])
    return m
def box(name, size, at, mat, cuts=0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=at); o=bpy.context.object; o.name=name; o.data.name=name
    o.scale=size; bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if cuts:
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.subdivide(number_cuts=cuts); bpy.ops.object.mode_set(mode='OBJECT')
    o.data.materials.append(mat); return o
def act(owner, name, frames, setter, path):
    owner.animation_data_create()
    a = bpy.data.actions.new(name); a.use_fake_user=True; owner.animation_data.action=a
    for f,v in frames: setter(v); owner.keyframe_insert(path, frame=f)
    return a
def nla(owner, acts):
    owner.animation_data.action=None
    for a in acts:
        t=owner.animation_data.nla_tracks.new(); t.name=a.name; t.strips.new(a.name,1,a)
def still(cuts=0):
    r=material('red',(1,.2,.2)); b=material('blue',(.2,.3,1))
    box('Body',(2,4,2),(0,0,1),r,cuts); box('Top',(1,1,3),(0,1,3.5),b)
def rig(nested=False, cuts=3):
    r=material('red',(1,.2,.2)); b=material('blue',(.2,.3,1))
    bpy.ops.object.armature_add(enter_editmode=True, location=(0,0,0)); arm=bpy.context.object; arm.name='Rig'
    e=arm.data.edit_bones; e[0].name='Bone'; e[0].head=(0,0,0); e[0].tail=(0,0,2)
    t=e.new('Bone.001'); t.head=(0,0,2); t.tail=(0,0,4); t.parent=e['Bone']; bpy.ops.object.mode_set(mode='OBJECT')
    m=box('Post',(1,1,4),(0,0,2),r,cuts)
    for n,f in (('Bone',lambda z:1-min(1,max(0,(z-1)/2))),('Bone.001',lambda z:min(1,max(0,(z-1)/2)))):
        g=m.vertex_groups.new(name=n)
        for v in m.data.vertices:
            w=f((m.matrix_world@v.co).z)
            if w>0: g.add([v.index],w,'REPLACE')
    m.parent=arm; mod=m.modifiers.new('Armature','ARMATURE'); mod.object=arm
    hat=box('Hat',(2,.5,.5),(0,0,4.25),b)
    if nested:
        hat.parent=arm; hat.parent_type='BONE'; hat.parent_bone='Bone.001'
        bpy.context.view_layer.update()
        hat.matrix_world=Matrix.Translation((0,0,4.25))
        top=None
        for i in range(3):
            n=bpy.data.objects.new('Node%d'%i,None); bpy.context.collection.objects.link(n); n.parent=top; top=n
        n.scale=(.5,.5,.5); n.rotation_euler=(0,0,math.radians(90)); arm.parent=n
    else:
        g=hat.vertex_groups.new(name='Bone.001'); g.add(range(8),1,'REPLACE'); hat.parent=arm; hat.modifiers.new('Armature','ARMATURE').object=arm
    p=arm.pose.bones['Bone.001']; p.rotation_mode='XYZ'
    def s(v): p.rotation_euler=(math.radians(v),0,0)
    path='pose.bones["Bone.001"].rotation_euler'
    a1=act(arm,'Bend',[(1,0),(31,90),(61,0)],s,path); a2=act(arm,'Nod',[(1,0),(21,-45),(41,0)],s,path); s(0)
    nla(arm,[a1,a2])
def moving():
    still(); o=bpy.data.objects['Top']
    def s(v): o.location=(v,1,3.5)
    act(o,'Slide',[(1,0),(31,5),(61,0)],s,'location')
def movingempty():
    still(); n=bpy.data.objects.new('Pivot',None); bpy.context.collection.objects.link(n)
    for k in ('Body','Top'): bpy.data.objects[k].parent=n
    def s(v): n.rotation_euler=(0,0,math.radians(v))
    act(n,'Turn',[(1,0),(31,90),(61,180)],s,'rotation_euler')
def shapes():
    o=box('Blob',(2,2,2),(0,0,1),material('red',(1,.2,.2)),2); o.shape_key_add(name='Basis'); k=o.shape_key_add(name='Tall')
    for v in k.data: v.co.z*=2
    def s(v): k.value=v
    sk=o.data.shape_keys; sk.animation_data_create(); a=bpy.data.actions.new('Grow'); sk.animation_data.action=a
    for f,v in ((1,0),(31,1),(61,0)): k.value=v; k.keyframe_insert('value',frame=f)
def loose():
    still(); o=bpy.data.objects['Top']; n=len(o.data.vertices); o.data.vertices.add(2)
    o.data.vertices[n].co=(0,0,0); o.data.vertices[n+1].co=(0,0,1); o.data.edges.add(1); o.data.edges[-1].vertices=(n,n+1)
kinds={'still':still,'loose':loose,'rig':rig,'nested':lambda:rig(True),'heavy':lambda:rig(False,100),'heavystill':lambda:still(100),'moving':moving,'empty':movingempty,'shapes':shapes}
for kind,make in kinds.items():
    for ext in ('glb','gltf','fbx','dae','blend','obj','stl','ply'):
        if kind=='heavy' and ext!='glb' or kind=='heavystill' and ext not in ('stl','ply','obj'): continue
        if kind not in ('still','loose','heavystill') and ext in ('obj','stl','ply'): continue
        reset(); make(); s=bpy.context.scene; s.frame_start=1; s.frame_end=61; s.frame_set(1)
        p=os.path.join(out,kind+'.'+ext)
        try:
            if ext=='glb': bpy.ops.export_scene.gltf(filepath=p,export_format='GLB')
            elif ext=='gltf': bpy.ops.export_scene.gltf(filepath=p,export_format='GLTF_SEPARATE')
            elif ext=='fbx': bpy.ops.export_scene.fbx(filepath=p,path_mode='COPY',embed_textures=True,bake_anim_use_all_actions=kind in ('rig','nested'),bake_anim_use_nla_strips=False)
            elif ext=='dae':
                arm=bpy.data.objects.get('Rig')
                if arm: arm.animation_data.action=bpy.data.actions['Bend']
                bpy.ops.wm.collada_export(filepath=p)
            elif ext=='blend': bpy.ops.file.pack_all(); bpy.ops.wm.save_as_mainfile(filepath=p,copy=True)
            elif ext=='obj': bpy.ops.wm.obj_export(filepath=p)
            elif ext=='stl': bpy.ops.wm.stl_export(filepath=p)
            elif ext=='ply': bpy.ops.wm.ply_export(filepath=p)
            print('MADE',kind,ext,os.path.exists(p))
        except Exception as e: print('NOTMADE',kind,ext,e)
