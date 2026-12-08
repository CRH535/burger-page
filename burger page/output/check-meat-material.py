import bpy
bpy.ops.wm.open_mainfile(filepath='../Burger/burger.blend',load_ui=False,use_scripts=False)
m=bpy.data.materials['meat'];p=next(n for n in m.node_tree.nodes if n.type=='BSDF_PRINCIPLED')
for key in ['Metallic','Roughness','IOR','Specular IOR Level','Subsurface Weight']:
 s=p.inputs[key];print(key,'LINKED' if s.is_linked else s.default_value)
