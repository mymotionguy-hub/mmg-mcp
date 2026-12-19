import { z } from 'zod';
import { createRequire } from 'node:module';
import { existsSync, lstatSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { callHost } from '../bridge.js';
import { authorizedPath } from '../folder-policy.js';
import { footageTools } from './footage.js';
import { jsonResult, type ToolDef } from './types.js';
import { analyzeAudio, beatEstimate, detectScenes, estimateAudioSync, makeSrt, mediaJobStatus, mediaSlice, pcm, probeMedia, submitJob, transcribe, transcriptionAvailable } from '../premiere-media.js';

const require=createRequire(import.meta.url);
const ffmpeg:string=require('ffmpeg-static');
const ffprobe:string=require('ffprobe-static').path;
const sequence=z.string().optional();
const track=z.string().regex(/^[VAva][1-9]\d*$/);
const clip=z.object({track,index:z.number().int().min(1),id:z.string().optional().describe('Stable clip id from sequence state; rejects stale clip index.')});
const ref=z.union([z.string().min(1),z.number().int().min(1)]);
const sec=z.number().finite().min(0);
const range=z.object({start:sec,end:sec});
const val=z.union([z.number().finite(),z.boolean(),z.string().max(16000),z.array(z.number().finite()).min(1).max(4)]);
const prop=z.object({property:ref,value:val});
const cue=z.object({start:sec,end:sec,text:z.string().min(1).max(1000)});
const key=z.object({sourceTime:sec,value:val,interpolation:z.union([z.literal(0),z.literal(4),z.literal(5)]).optional().describe('0 linear, 4 hold, 5 Bezier where supported')});
const db=z.number().min(-96).max(15);
const longInput={file:z.string(),start:sec.optional(),duration:z.number().positive().max(1800).optional().describe('At most 30 minutes per job; default 300 seconds.')};
const mediaExt=/\.(mp4|mov|m4v|mxf|avi|mkv|webm|mts|m2ts|wav|mp3|m4a|aac|aiff?|flac|ogg)$/i;
function localFile(path:string,extension:RegExp){
  if(!isAbsolute(path)||!extension.test(path))throw Error('Unsupported file type or non-absolute path');
  const p=process.env.MMG_FOLDER_GRANTS?authorizedPath(path):realpathSync(path);
  if(!extension.test(p)||!statSync(p).isFile())throw Error('Unsupported local file');
  return p;
}
function mediaFile(path:string){return localFile(path,mediaExt);}
function outputPath(path:string,extension:RegExp){
  if(!isAbsolute(path)||!extension.test(path)||path.includes('\0')||path.split(/[\\/]/).includes('..')||/^[/\\]{2}/.test(path))throw Error('Use a new absolute output file path.');
  const name=basename(path);
  if(name.startsWith('.')||/[<>:"|?*]/.test(name)||/[. ]$/.test(name)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(name))throw Error('Unsafe output filename');
  const dir=process.env.MMG_FOLDER_GRANTS?authorizedPath(dirname(path),'dir'):realpathSync(dirname(path));
  if(!statSync(dir).isDirectory())throw Error('Output directory not found');
  const p=join(dir,name);
  try{lstatSync(p);throw Error('Output already exists; choose a new filename.');}catch(e:any){if(e.code!=='ENOENT')throw e;}
  return p;
}
const host=(name:string,description:string,input:ToolDef['input']):ToolDef=>({name,description,input,app:'ppro',hostFn:name});
const runHost=(name:string,description:string,input:ToolDef['input'],transform:(a:any)=>any=(a)=>a):ToolDef=>({
  name,description,input,app:'ppro',run:async a=>{const r=await callHost('ppro',name,await transform(a),60_000);return r?.partial?{isError:true,...jsonResult(r)}:jsonResult(r);}
});
const paths=(a:any)=>({...a,path:localFile(a.path,/\.mogrt$/i)});
const fileIdentity=(file:string)=>{const st=statSync(file);return {file,size:st.size,mtimeMs:st.mtimeMs};};
function mediaJob(name:string,description:string,extra:ToolDef['input'],fn:(a:any,file:string,start:number,duration:number,signal:AbortSignal)=>Promise<any>):ToolDef{
  return {name,description,input:{...longInput,...extra},app:'ppro',run:async a=>{
    const file=mediaFile(a.file),start=a.start??0,length=a.duration??300,before=fileIdentity(file);
    return jsonResult(submitJob(name,async signal=>{
      // Re-check grants at job start; do not accept remote URLs or arbitrary executables.
      mediaFile(file);const {meta,length:duration}=await mediaSlice(ffprobe,file,start,length,signal);
      const value=await fn(a,file,start,duration,signal);
      const after=fileIdentity(mediaFile(file));
      if(before.size!==after.size||before.mtimeMs!==after.mtimeMs)throw Error('Source file changed during analysis');
      return {...after,meta,...value};
    }));
  }};
}
function finished(id:string,kind:string){
  const j=mediaJobStatus(id);
  if(j.state!=='completed'||j.kind!==kind)throw Error('Need a completed '+kind+' analysis job.');
  const r=j.result as any,st=fileIdentity(mediaFile(r.file));
  if(st.mtimeMs!==r.mtimeMs||st.size!==r.size)throw Error('Source media changed since analysis.');
  return r;
}
async function sameClip(a:any,r:any){
  const c=await callHost('ppro','pr_getClipDetails',{sequence:a.sequence,clip:a.clip});
  if(!c.media||realpathSync(mediaFile(c.media))!==realpathSync(r.file))throw Error('Timeline clip source does not match analyzed file.');
  if(c.speed!==1||c.reversed!==false)throw Error('Retimed/reversed or unverified clips require manual editing.');
  return c;
}
function approvedRanges(a:any){
  if(a.apply&&!a.copyName)throw Error('Supply a unique copyName; destructive changes always use a duplicate.');
  for(const r of a.ranges)if(r.end<=r.start)throw Error('Invalid range');
  return a;
}

export const advancedPremiereTools:ToolDef[]=[
  host('pr_getClipDetails','Inspect all clip components, parameters, keyframes, source file and stable id. Read before changing effects.',{sequence,clip}),
  host('pr_trackControl','Mute/unmute or lock/unlock an existing timeline track. Lock API depends on host version.',{sequence,track,muted:z.boolean().optional(),locked:z.boolean().optional()}),
  runHost('pr_addTracks','Append tracks using experimental QE API. Requires a compatible Premiere version. Inspect resulting track counts.',{sequence,video:z.number().int().min(0).max(8).optional(),audio:z.number().int().min(0).max(8).optional()}),
  host('pr_getEffects','Discover available video or audio effects through version-dependent QE API.',{sequence,media:z.enum(['video','audio']),query:z.string().optional()}),
  runHost('pr_addEffect','Apply a named video/audio effect using experimental QE API. Requires unambiguous clip identity. Inspect properties next.',{sequence,clip,effect:z.string().min(1)}),
  host('pr_setEffectProperties','Set static properties by exact component and parameter name or 1-based index. Inspects result, refuses existing animation.',{sequence,clip,component:ref,properties:z.array(prop).min(1).max(50)}),
  host('pr_setKeyframes','Animate supported component parameter in native source-time seconds (read pr_getClipDetails); optionally replace existing keys. Use native property value units.',{sequence,clip,component:ref,property:ref,keys:z.array(key).min(1).max(250),replace:z.boolean().optional()}),
  host('pr_copyEffectSettings','Copy properties and compatible keyframes between two matching existing clip effects; keyframes offset by source in point. Does not clone custom easing.',{sequence,source:clip,target:clip,component:ref,targetComponent:ref.optional(),replace:z.boolean().optional()}),
  host('pr_motionPreset','Create editable fade-in/fade-out or scale zoom animation on a clip. Use replace only when asked.',{sequence,clip,preset:z.enum(['fadeIn','fadeOut','zoomIn','zoomOut']),duration:z.number().positive().max(30).optional(),amount:z.number().min(1).max(500).optional(),replace:z.boolean().optional()}),
  host('pr_audioGain','Set or adjust audio clip level in dB. Existing keyframes are preserved.',{sequence,clip,db,relative:z.boolean().optional()}),
  host('pr_audioKeyframes','Set editable clip volume automation in dB, with native source-time seconds.',{sequence,clip,keys:z.array(z.object({sourceTime:sec,db})).min(1).max(250),replace:z.boolean().optional()}),
  host('pr_duckMusic','Add volume keyframes around ordered, merged speech intervals in timeline seconds. Refuses existing keyframes unless replace is true.',{sequence,clip,windows:z.array(range).min(1).max(100),baseDb:db.optional(),duckDb:db.optional(),fade:z.number().positive().max(5).optional(),replace:z.boolean().optional()}),
  host('pr_timelineAudit','Inspect timeline gaps, disabled clips, offline media, locked tracks. Gaps may be intentional.',{sequence}),
  runHost('pr_removeRanges','Dry-run by default. If apply=true, duplicate sequence under copyName and remove reviewed nonoverlapping timeline ranges in reverse order, rippling every unlocked track together. Refuses locked tracks. Partial edits remain only in copy.',{sequence,ranges:z.array(range).min(1).max(40),copyName:z.string().min(1).optional(),apply:z.boolean().optional()},approvedRanges),
  runHost('pr_importMogrt','Import approved .mogrt to a dedicated video track after existing clips and an empty audio track, inspect exposed parameters.',{sequence,path:z.string(),track,audioTrack:track,time:sec},paths),
  host('pr_editMogrt','Edit exposed MOGRT parameters by name or index, including compatible text JSON.',{sequence,clip,properties:z.array(prop).min(1).max(50)}),
  runHost('pr_animatedCaptions','Create editable animated caption graphics in a duplicate sequence from ordered cues and a locally approved silent animated MOGRT. The template controls animation and style. Target audio track must be empty; captions must follow any existing target-video-track items. Max 30 cues per call; use a short test first.',{sequence,path:z.string(),track,audioTrack:track,textProperty:ref,cues:z.array(cue).min(1).max(30),copyName:z.string().min(1)},paths),
  runHost('pr_importCaptions','Import an approved SRT and create subtitle track at timeline offset.',{sequence,path:z.string(),offset:sec.optional()},a=>({...a,path:localFile(a.path,/\.srt$/i)})),
  {name:'pr_createSrt',description:'Create a new SRT file from ordered timestamped cues in an approved folder. No overwrite. Times are relative to source/sequence as supplied.',input:{output:z.string(),cues:z.array(cue).min(1).max(2000)},app:'ppro',run:async a=>{
    const path=outputPath(a.output,/\.srt$/i);writeFileSync(path,makeSrt(a.cues),{flag:'wx',encoding:'utf8'});return jsonResult({path,cues:a.cues.length});
  }},
  runHost('pr_queueExport','Queue a sequence to Adobe Media Encoder using an approved .epr preset and new output path. Does not claim render completion.',{sequence,preset:z.string(),output:z.string(),range:z.enum(['full','inOut']).optional()},a=>({...a,preset:localFile(a.preset,/\.epr$/i),output:outputPath(a.output,/\.(mp4|mov|mxf|wav|mp3|m4v|aac|aiff?)$/i)})),
  runHost('pr_startExports','Start the ENTIRE Adobe Media Encoder queue, including manually queued jobs. Only use after user explicitly agrees to start queue.',{confirm:z.literal(true)}),
  {name:'pr_exportStatus',description:'Inspect MMG queued export jobs and callback status. Verify output exists and has bytes; a file alone does not prove completion.',input:{jobId:z.string().optional()},app:'ppro',run:async a=>{
    const data=await callHost('ppro','pr_exportStatus',a);
    for(const j of data.jobs||[]){try{const p=process.env.MMG_FOLDER_GRANTS?authorizedPath(j.output):j.output;const st=statSync(p);j.outputBytes=st.isFile()?st.size:0;j.verifiedOutput=j.state==='completed'&&j.outputBytes>0;}catch{j.verifiedOutput=false;}}
    return jsonResult(data);
  }},
  {name:'pr_mediaCapabilities',description:'Check available local FFmpeg/FFprobe and optional whisper.cpp setup.',input:{},app:'ppro',run:async()=>jsonResult({ffmpeg:!!ffmpeg&&existsSync(ffmpeg),ffprobe:!!ffprobe&&existsSync(ffprobe),localTranscription:transcriptionAvailable(),mediaJobs:true})},
  {name:'pr_probeFootage',description:'Read local approved media metadata: resolution, duration, audio channels, frame rate and codec. Up to 15 files.',input:{files:z.array(z.string()).min(1).max(15)},app:'ppro',run:async a=>{
    const files=(a.files as string[]).map(mediaFile);
    return jsonResult(await Promise.all(files.map(async file=>{try{return {file,...await probeMedia(ffprobe,file)};}catch(e:any){return {file,error:e.message};}})));
  }},
  {name:'pr_viewFootage',description:'Return visual contact sheets for approved local files so Claude can analyze shots, subjects and B-roll. Max two files per call.',input:{files:z.array(z.string()).min(1).max(2),count:z.number().int().min(1).max(9).optional()},app:'ppro',run:async a=>{
    const fn=footageTools.find(t=>t.name==='ft_frames')!.run!;return fn({files:a.files.map(mediaFile),count:a.count});
  }},
  mediaJob('pr_analyzeAudio','Start local audio analysis job: dBFS mean/peak, silence intervals with padding. Poll pr_mediaJobStatus. No timeline change.',{thresholdDb:z.number().min(-80).max(-5).optional(),minSilence:z.number().min(0.1).max(10).optional(),padding:z.number().min(0).max(2).optional()},(a,f,s,d,signal)=>analyzeAudio(ffmpeg,f,s,d,a.thresholdDb??-35,a.minSilence??0.5,a.padding??0.1,signal)),
  mediaJob('pr_detectScenes','Start local scene change analysis. Poll job status for source timestamps; review before cutting.',{threshold:z.number().min(0.05).max(0.99).optional()},(a,f,s,d,signal)=>detectScenes(ffmpeg,f,s,d,a.threshold??0.35,signal)),
  mediaJob('pr_detectBeats','Estimate musical tempo and beat timestamps locally. Poll job status; confidence is onset periodicity, not calibrated probability.',{},async(a,f,s,d,signal)=>beatEstimate(await pcm(ffmpeg,f,s,d,8000,signal),s)),
  mediaJob('pr_transcribe','Start local speech-to-text using a separately installed whisper.cpp binary and model. Poll job status for segment-level captions. No cloud upload.',{language:z.string().regex(/^(auto|[a-z]{2,3})$/).optional()},(a,f,s,d,signal)=>transcribe(ffmpeg,f,s,d,a.language??'auto',signal)),
  {name:'pr_mediaJobStatus',description:'Read a background media analysis/transcription job. Only a completed job has usable results.',input:{jobId:z.string().uuid()},app:'ppro',run:async a=>jsonResult(mediaJobStatus(a.jobId))},
  {name:'pr_cancelMediaJob',description:'Cancel an active local media job.',input:{jobId:z.string().uuid()},app:'ppro',run:async a=>jsonResult(mediaJobStatus(a.jobId,true))},
  {name:'pr_planSilenceRemoval',description:'Map a completed pr_analyzeAudio silence analysis of an unre-timed audio clip to timeline seconds. Returns reviewable cut ranges only; use pr_removeRanges to apply on a copy. Ensure no other dialogue overlaps.',input:{sequence,clip,jobId:z.string().uuid()},app:'ppro',run:async a=>{
    const r=finished(a.jobId,'pr_analyzeAudio'),c=await sameClip(a,r);
    if(!String(c.track).startsWith('A'))throw Error('Select the matching audio clip.');
    const ranges=(r.silence as {start:number;end:number}[]).map(x=>({start:Math.max(x.start,c.inPoint)-c.inPoint+c.start,end:Math.min(x.end,c.outPoint)-c.inPoint+c.start})).filter(x=>x.end-x.start>0.08).map(x=>({start:Math.round(x.start*1000)/1000,end:Math.round(x.end*1000)/1000}));
    return jsonResult({ranges,sequence:a.sequence,source:c.media,clipId:c.id,dryRun:true,truncated:r.truncated,note:'Review other tracks and dialogue before applying ranges; use pr_removeRanges with a copyName.'});
  }},
  {name:'pr_syncAudio',description:'Estimate the relative source-zero offset of two approved recordings with shared audio. Runs as a local background job. No timeline edits; verify alignment, especially if ambiguous.',input:{reference:z.string(),candidate:z.string(),referenceStart:sec.optional(),candidateStart:sec.optional(),duration:z.number().min(3).max(120).optional(),maxOffset:z.number().min(0.1).max(30).optional()},app:'ppro',run:async a=>{
    const ref=mediaFile(a.reference),cand=mediaFile(a.candidate),rs=a.referenceStart??0,cs=a.candidateStart??0,d=a.duration??60;
    return jsonResult(submitJob('pr_syncAudio',async signal=>{
      mediaFile(ref);mediaFile(cand);
      const rm=await mediaSlice(ffprobe,ref,rs,d,signal),cm=await mediaSlice(ffprobe,cand,cs,d,signal);
      const [x,y]=await Promise.all([pcm(ffmpeg,ref,rs,rm.length,8000,signal),pcm(ffmpeg,cand,cs,cm.length,8000,signal)]);
      mediaFile(ref);mediaFile(cand);
      return {reference:ref,candidate:cand,...estimateAudioSync(x,y,rs,cs,a.maxOffset??15)};
    }));
  }},
  {name:'pr_captionFromTranscript',description:'Create an SRT directly from a completed local transcript job, optionally import it as an editable Premiere caption track. Use sourceOffset to shift source timestamps to clip-relative; timelineOffset is the subtitle track insertion offset. No overwrite.',input:{sequence,jobId:z.string().uuid(),output:z.string(),sourceOffset:z.number().finite().optional(),timelineOffset:sec.optional(),importToSequence:z.boolean().optional()},app:'ppro',run:async a=>{
    const r=finished(a.jobId,'pr_transcribe');
    if(r.truncated)throw Error('Transcript truncated; transcribe a shorter segment.');
    const cues=r.cues.map((c:any)=>({...c,start:c.start-(a.sourceOffset??0),end:c.end-(a.sourceOffset??0)})).filter((c:any)=>c.end>0).map((c:any)=>({...c,start:Math.max(0,c.start)}));
    const path=outputPath(a.output,/\.srt$/i);writeFileSync(path,makeSrt(cues),{flag:'wx',encoding:'utf8'});
    if(a.importToSequence){
      try{return jsonResult({path,cues:cues.length,imported:await callHost('ppro','pr_importCaptions',{sequence:a.sequence,path:localFile(path,/\.srt$/i),offset:a.timelineOffset??0})});}
      catch(e:any){return {...jsonResult({path,cues:cues.length,importError:e.message}),isError:true};}
    }
    return jsonResult({path,cues:cues.length});
  }},
  {name:'pr_markMediaEvents',description:'Map completed beat or scene detection timestamps from source into the matching unre-timed clip. Dry run by default; apply=true adds reviewable sequence markers. Does not cut or move media.',input:{sequence,clip,jobId:z.string().uuid(),apply:z.boolean().optional(),maxMarkers:z.number().int().min(1).max(150).optional()},app:'ppro',run:async a=>{
    const j=mediaJobStatus(a.jobId);
    if(j.kind!=='pr_detectScenes'&&j.kind!=='pr_detectBeats')throw Error('Need a beat or scene detection job.');
    const r=finished(a.jobId,j.kind),c=await sameClip(a,r),events:number[]=r.cuts??r.beats??[],name=j.kind==='pr_detectScenes'?'Scene':'Beat';
    const list=events.filter(x=>x>=c.inPoint&&x<c.outPoint).map((x,i)=>({time:c.start+x-c.inPoint,name:name+' '+(i+1),color:name==='Scene'?'orange':'cyan'})).slice(0,a.maxMarkers??100);
    if(a.apply&&list.length)return jsonResult(await callHost('ppro','pr_markers',{sequence:a.sequence,items:list}));
    return jsonResult({dryRun:!a.apply,items:list,confidence:r.confidence,truncated:events.length>list.length});
  }},
  {name:'pr_normalizeAudio' ,description:'Calculate safe peak normalization gain from a completed audio analysis of the full, matching unre-timed clip source span. Dry-run unless apply=true. Sets clip level, not loudness LUFS.',input:{sequence,clip,jobId:z.string().uuid(),targetPeakDb:z.number().min(-24).max(-1).optional(),apply:z.boolean().optional()},app:'ppro',run:async a=>{
    const r=finished(a.jobId,'pr_analyzeAudio'),c=await sameClip(a,r);
    if(!String(c.track).startsWith('A'))throw Error('Select an audio track clip.');
    if(Math.abs(r.sourceStart-c.inPoint)>.05||Math.abs(r.sourceStart+r.analyzedDuration-c.outPoint)>.05||typeof r.peakDbfs!=='number'||r.peakDbfs<-80)throw Error('Analyze the entire visible source span with audible peaks first.');
    const gain=Math.max(-96,Math.min(15,(a.targetPeakDb??-3)-r.peakDbfs));
    if(!a.apply)return jsonResult({dryRun:true,db:gain,sourcePeakDbfs:r.peakDbfs,expectedSourcePeak:r.peakDbfs+gain,note:'Other effects, track faders and master output are not measured.'});
    return jsonResult(await callHost('ppro','pr_audioGain',{sequence:a.sequence,clip:a.clip,db:gain}));
  }},
];
