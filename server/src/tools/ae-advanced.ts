import {z} from 'zod';
import {callHost} from '../bridge.js';
import {assetPath} from '../folder-policy.js';
import {ToolDef,jsonResult} from './types.js';
const comp=z.string().optional(),layer=z.union([z.string().min(1),z.number().int().positive()]),id=z.number().int().positive(),num=z.number().finite(),time=num.min(0),pct=num.min(0).max(100),vec=z.tuple([num,num]),color=z.union([z.string().regex(/^#?[0-9a-fA-F]{6}$/),z.tuple([num.min(0).max(1),num.min(0).max(1),num.min(0).max(1)])]);
const path=z.object({vertices:z.array(vec).min(2).max(500),inTangents:z.array(vec).min(2).max(500).optional(),outTangents:z.array(vec).min(2).max(500).optional(),closed:z.boolean().optional()}).refine(p=>(!p.inTangents||p.inTangents.length===p.vertices.length)&&(!p.outTangents||p.outTangents.length===p.vertices.length),'Tangents must match vertices');
const keys=z.array(z.object({time,value:num})).min(1).max(500),group=z.string().optional().describe('Optional group Contents path; default root Contents.');
const page={offset:z.number().int().min(0).optional(),limit:z.number().int().min(1).max(300).optional()};
const host=(name:string,description:string,input:ToolDef['input']):ToolDef=>({name,description,input,app:'ae',hostFn:name});
const approval=(name:string,description:string,input:ToolDef['input']):ToolDef=>({name,description:description+(name==='ae_runScript'?' Runs automatically only if the employee has enabled local script auto-approval for this session; otherwise queues manual approval.':' Queues a local approval; does NOT execute until approved in the Adobe panel.')+' Poll ae_getApprovalStatus using the returned requestId. Do not resubmit on timeout.',input,run:async(a)=>jsonResult(await callHost('ae',name,a,15000))});
export const advancedAeTools:ToolDef[]=[
 host('ae_getProjectState','List project items with stable IDs; paginated.',page),
 {name:'ae_importFiles',description:'Import local media from user-authorized folders. Optionally place each asset in a comp. Returns item IDs. Source files remain unchanged.',input:{files:z.array(z.string()).min(1).max(30),comp,place:z.boolean().optional()},run:async({files,comp,place})=>jsonResult(await callHost('ae','ae_importAssets',{paths:files.map(assetPath),comp,place}))},
 host('ae_addProjectItem','Place an existing footage or comp item by project item ID into a composition.',{comp,itemId:id,name:z.string().optional(),startTime:num.optional()}),
 host('ae_createFolder','Create an AE project bin, not a disk folder.',{name:z.string().min(1),parentId:id.optional()}),
 host('ae_moveProjectItem','Move an AE project item into a project folder; omit folderId for root.',{itemId:id,folderId:id.optional()}),
 {name:'ae_replaceFootage',description:'Replace an existing footage item using a file inside an authorized folder.',input:{itemId:id,file:z.string()},run:async({itemId,file})=>jsonResult(await callHost('ae','ae_replaceFootage',{itemId,path:assetPath(file)}))},
 host('ae_createPath','Create a custom Bézier path on a new or existing shape layer. Vertices and tangents are local coordinates, tangents relative to their vertex. Add fill or stroke separately.',{comp,layer:layer.optional(),name:z.string().optional(),pathName:z.string().optional(),group,path}),
 host('ae_editPath','Set or animate a shape or mask path. Provide one path or keyframes with matching topology.',{comp,layer,property:z.string(),path:path.optional(),keys:z.array(z.object({time,path})).min(1).max(100).optional()}),
 host('ae_addStroke','Add stroke to a shape contents group.',{comp,layer,group,color,width:num.positive().max(1000),opacity:pct.optional()}),
 host('ae_addFill','Add fill to a shape contents group.',{comp,layer,group,color,opacity:pct.optional()}),
 host('ae_addTrimPaths','Add trim paths, optionally animate End from 0–100%.',{comp,layer,group,start:pct.optional(),end:pct.optional(),offset:num.optional(),endKeys:z.array(z.object({time,value:pct})).min(1).max(500).optional()}),
 host('ae_addRepeater','Repeat shape contents with a transform per copy.',{comp,layer,group,copies:num.min(1).max(1000),offset:num.optional(),position:vec.optional(),rotation:num.optional(),scale:vec.optional()}),
 host('ae_addMask','Create a custom Bézier mask on an AV layer.',{comp,layer,path,name:z.string().optional(),mode:z.enum(['add','subtract','intersect','lighten','darken','difference','none']).optional(),inverted:z.boolean().optional(),feather:z.tuple([num.min(0),num.min(0)]).optional(),opacity:pct.optional()}),
 host('ae_setTrackMatte','Assign alpha/luma track matte or remove it (AE 23+).',{comp,layer,matte:layer.optional(),mode:z.enum(['alpha','alpha_inverted','luma','luma_inverted','none'])}),
 host('ae_setBlendMode','Set layer blending mode.',{comp,layer,mode:z.enum(['normal','multiply','screen','overlay','soft_light','hard_light','add','darken','lighten','difference','exclusion','color_dodge','color_burn','hue','saturation','color','luminosity','linear_dodge','linear_burn'])}),
 host('ae_copyLayers','Copy layers to another composition, preserve order and reconnect selected parents. Verify external dependencies and mattes afterward.',{sourceComp:z.string(),targetComp:z.string(),layers:z.array(layer).min(1).max(100)}),
 host('ae_timeRemap','Enable, disable or set time remapping keyframes (source seconds).',{comp,layer,enabled:z.boolean().optional(),keys:z.array(z.object({time,value:time})).min(1).max(500).optional(),clear:z.boolean().optional()}),
 host('ae_copyKeyframes','Copy values and interpolation types between compatible properties in a comp. Does not copy spatial tangents or custom ease.',{comp,layer,target:layer,property:z.string(),targetProperty:z.string().optional(),offset:num.optional(),clear:z.boolean().optional()}),
 host('ae_setMotionBlur','Toggle layer motion blur and enable comp blur if needed.',{comp,layer,enabled:z.boolean()}),
 host('ae_setAudioLevels','Enable/mute layer audio or set stereo dB levels.',{comp,layer,enabled:z.boolean().optional(),levels:z.tuple([num.min(-192).max(24),num.min(-192).max(24)]).optional()}),
 host('ae_addMarker','Add comp or layer marker at a specified time.',{comp,layer:layer.optional(),time,comment:z.string().max(2000),duration:time.optional()}),
 host('ae_setLayerSwitches','Set supported layer switches.',{comp,layer,props:z.object({enabled:z.boolean().optional(),solo:z.boolean().optional(),shy:z.boolean().optional(),locked:z.boolean().optional(),threeDLayer:z.boolean().optional(),adjustmentLayer:z.boolean().optional(),guideLayer:z.boolean().optional(),collapseTransformation:z.boolean().optional()})}),
 host('ae_listFonts','Search installed PostScript font names (AE 24+).',{query:z.string().optional(),...page}),
 host('ae_inspectProperties','Inspect nested property paths, values, keyframes and expressions; bounded response.',{comp,layer,property:z.string().optional(),depth:z.number().int().min(0).max(6).optional(),limit:z.number().int().min(1).max(300).optional()}),
 host('ae_addToRenderQueue','Add a comp to the AE render queue, initially disabled for safety.',{comp}),
 host('ae_applyPreset','Apply a reusable keyframed animation to an existing layer; does not recreate proprietary Yudi presets.',{comp,layer,preset:z.enum(['logoReveal','pulse','spin','lowerThirdIn','fadeOut']),start:time.optional(),duration:num.positive().max(300).optional(),distance:num.positive().optional()}),
 host('ae_getRenderQueue','Inspect all queued compositions and output paths.',{}),
 approval('ae_saveProject','Save the currently named project.',{}),
 approval('ae_saveProjectAs','Save project to a new absolute .aep path. Existing files are not overwritten.',{path:z.string().regex(/^(?:\/|[A-Za-z]:[\\/]).+\.aep$/i)}),
 approval('ae_setRenderSettings','Configure an existing render queue item. Template names must already exist in AE.',{index:id,renderTemplate:z.string().optional(),outputTemplate:z.string().optional(),outputPath:z.string().optional(),enabled:z.boolean().optional()}),
 approval('ae_startRender','Render ALL enabled queue items; may overwrite existing output files. Review the queue first.',{}),
 approval('ae_runScript','Execute custom JSX in After Effects. Disabled by default; employee must opt in locally. Full host privileges, not a filesystem sandbox.',{script:z.string().min(1).max(24000),reason:z.string().min(1).max(500)}),
 {name:'ae_getApprovalStatus',description:'Poll local approval status. Pending is not success; completed contains the host result. Do not resubmit.',input:{requestId:z.string().uuid()},run:async({requestId})=>{const r=await callHost('ae','ae_getApprovalStatus',{requestId},5000);return r.status==='failed'||r.status==='rejected'||r.status==='expired'?{...jsonResult(r),isError:true}:jsonResult(r);}},
];
