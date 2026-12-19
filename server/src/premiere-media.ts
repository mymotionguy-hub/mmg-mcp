// Local media analysis. No shell, no external network service, no changes to source files.
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, existsSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { randomUUID } from 'node:crypto';

type Range = { start: number; end: number };
export type Cue = Range & { text: string };
const round = (x:number) => Math.round(x * 1000) / 1000;
const numberPattern = '(-?\\d+(?:\\.\\d+)?)';

export function runFile(cmd:string, args:string[], timeout=120_000, signal?:AbortSignal):Promise<{stdout:Buffer;stderr:string}> {
  return new Promise((resolve,reject)=>{
    execFile(cmd,args,{encoding:'buffer',timeout,maxBuffer:64*1024*1024,windowsHide:true,signal},(err,out,errout)=>{
      const stderr=errout.toString('utf8');
      if(err) reject(new Error((err.message+' '+stderr.split(/\r?\n/).slice(-4).join(' ')).slice(0,1000)));
      else resolve({stdout:out,stderr});
    });
  });
}
const input = (file:string, start:number) => ['-hide_banner','-nostdin','-protocol_whitelist','file,pipe','-ss',String(start),'-i',file];

export function parseSilence(log:string,duration:number,offset=0,pad=0):Range[]{
  const out:Range[]=[]; let start:number|null=null;
  const rx=new RegExp('silence_(start|end):\\s*'+numberPattern,'g');
  for(const m of log.matchAll(rx)){
    const t=Number(m[2]);
    if(m[1]==='start')start=Math.max(0,t);
    else if(start!==null){const lo=Math.min(duration,start+pad), hi=Math.min(duration,Math.max(0,t-pad));if(hi>lo)out.push({start:round(lo+offset),end:round(hi+offset)});start=null;}
  }
  if(start!==null&&duration-pad>start+pad)out.push({start:round(start+pad+offset),end:round(duration-pad+offset)});
  return out;
}

export async function probeMedia(ffprobe:string,file:string,signal?:AbortSignal){
  const {stdout}=await runFile(ffprobe,['-v','error','-protocol_whitelist','file,pipe','-show_format','-show_streams','-of','json',file],30_000,signal);
  const d=JSON.parse(stdout.toString()),streams=d.streams||[],a=streams.find((s:any)=>s.codec_type==='audio'),v=streams.find((s:any)=>s.codec_type==='video'&&!s.disposition?.attached_pic);
  const duration=Number(d.format?.duration ?? v?.duration ?? a?.duration);
  if(!Number.isFinite(duration)||duration<=0)throw new Error('Media duration is unavailable');
  return {duration:round(duration),size:statSync(file).size,video:v?{width:v.width,height:v.height,fps:v.avg_frame_rate,codec:v.codec_name}:null,audio:a?{channels:a.channels,sampleRate:Number(a.sample_rate),codec:a.codec_name}:null};
}
export async function mediaSlice(ffprobe:string,file:string,start:number,length:number,signal?:AbortSignal){
  const meta=await probeMedia(ffprobe,file,signal);
  if(start>=meta.duration)throw new Error('Start is beyond the source duration');
  return {meta,length:Math.min(length,meta.duration-start)};
}
export async function analyzeAudio(ffmpeg:string,file:string,start:number,duration:number,threshold:number,minSilence:number,pad:number,signal?:AbortSignal) {
  const {stderr}=await runFile(ffmpeg,[...input(file,start),'-t',String(duration),'-map','0:a:0','-vn','-af',`silencedetect=noise=${threshold}dB:d=${minSilence},volumedetect`,'-f','null','-'],300_000,signal);
  const val=(name:string)=>{const m=stderr.match(new RegExp(name+':\\s*'+numberPattern+' dB'));return m?Number(m[1]):null;};
  const ranges=parseSilence(stderr,duration,start,pad);
  return {sourceStart:start,analyzedDuration:round(duration),meanDbfs:val('mean_volume'),peakDbfs:val('max_volume'),silence:ranges.slice(0,500),truncated:ranges.length>500,thresholdDb:threshold,note:'Mean and peak are dBFS, not LUFS. Silence timestamps are source seconds.'};
}
export async function detectScenes(ffmpeg:string,file:string,start:number,duration:number,threshold:number,signal?:AbortSignal){
  const {stderr}=await runFile(ffmpeg,[...input(file,start),'-t',String(duration),'-map','0:v:0','-an','-vf',`scale=320:-2,select=gt(scene\\,${threshold}),showinfo`,'-f','null','-'],300_000,signal);
  const out:number[]=[];
  for(const m of stderr.matchAll(/pts_time:\s*(-?\d+(?:\.\d+)?)/g)){const v=round(Number(m[1])+start);if(v>=start&&v<=start+duration)out.push(v);}
  return {cuts:out.slice(0,500),truncated:out.length>500,sourceStart:start,analyzedDuration:round(duration),threshold,note:'Estimated scene boundaries; verify before timeline cuts.'};
}
export async function pcm(ffmpeg:string,file:string,start:number,duration:number,rate:number,signal?:AbortSignal){
  const {stdout}=await runFile(ffmpeg,[...input(file,start),'-t',String(duration),'-map','0:a:0','-vn','-ac','1','-ar',String(rate),'-f','s16le','-'],300_000,signal);
  return stdout;
}
export function onsetEnvelope(samples:Buffer,rate=8000,hop=80){
  const env:number[]=[];let last=0;
  for(let i=0;i+hop*2<=samples.length;i+=hop*2){
    let sum=0,hi=0;
    for(let j=i;j<i+hop*2;j+=2){const v=samples.readInt16LE(j)/32768;sum+=v*v;hi+=Math.abs(v-last);last=v;}
    env.push(Math.log1p(100*Math.sqrt(sum/hop))+Math.log1p(20*hi/hop));
  }
  const flux=env.map((v,i)=>i?Math.max(0,v-env[i-1]):0);
  return {flux,hopSeconds:hop/rate};
}
// Periodic onset estimate. Avoid pretending a precise beat grid for sparse/nonmusical audio.
export function beatEstimate(samples:Buffer,offset=0,rate=8000){
  const {flux,hopSeconds}=onsetEnvelope(samples,rate,Math.round(rate/100));
  if(flux.length<400)return {bpm:null,beats:[],confidence:0,note:'At least four seconds of rhythmic audio required'};
  const mean=flux.reduce((s,x)=>s+x,0)/flux.length;
  const norm=flux.reduce((s,x)=>s+x*x,0);
  if(norm<0.001)return {bpm:null,beats:[],confidence:0,note:'No measurable transients'};
  const minLag=Math.round(60/190/hopSeconds),maxLag=Math.round(60/55/hopSeconds);
  let best=0,lag=0;
  for(let l=minLag;l<=maxLag;l++){
    let score=0;for(let i=l;i<flux.length;i++)score+=flux[i]*flux[i-l];
    score/=norm;if(score>best){best=score;lag=l;}
  }
  if(best<0.08||!lag)return {bpm:null,beats:[],confidence:round(best),note:'Weak periodicity; no reliable beat grid detected.'};
  let phase=0,phaseScore=-1;
  for(let p=0;p<lag;p++){let sc=0;for(let i=p;i<flux.length;i+=lag)sc+=flux[i];if(sc>phaseScore){phaseScore=sc;phase=p;}}
  const beats:number[]=[];
  for(let i=phase;i<flux.length&&beats.length<1000;i+=lag){
    let peak=i;for(let j=Math.max(0,i-4);j<=Math.min(flux.length-1,i+4);j++)if(flux[j]>flux[peak])peak=j;
    if(flux[peak]>mean*0.7)beats.push(round(offset+peak*hopSeconds));
  }
  return {bpm:Math.round(60/(lag*hopSeconds)),beats,confidence:round(best),note:'Estimated beats/onsets; half/double tempo and missed beats are possible. Review before editing.'};
}

// Estimate offset via normalized correlation of short-time audio onset envelopes.
// Positive offset means the candidate source must start later on the timeline.
export function estimateAudioSync(reference:Buffer,candidate:Buffer,referenceStart=0,candidateStart=0,maxOffset=15,rate=8000){
  const a=onsetEnvelope(reference,rate,Math.round(rate/100)).flux;
  const b=onsetEnvelope(candidate,rate,Math.round(rate/100)).flux;
  const step=.01,limit=Math.min(Math.round(maxOffset/step),Math.max(a.length,b.length)-100);
  if(limit<0||Math.min(a.length,b.length)<300)throw Error('Need at least three seconds of overlapping audio.');
  let best=-1,lag=0;const scores:{lag:number;score:number}[]=[];
  for(let l=-limit;l<=limit;l++){
    const start=Math.max(0,-l),end=Math.min(a.length,b.length-l);
    if(end-start<300)continue;
    let x=0,y=0,xx=0,yy=0,xy=0;
    for(let i=start;i<end;i++){const v=a[i],w=b[i+l];x+=v;y+=w;xx+=v*v;yy+=w*w;xy+=v*w;}
    const n=end-start,den=Math.sqrt(Math.max(0,xx-x*x/n)*Math.max(0,yy-y*y/n));
    if(den<1e-8)continue;
    const score=(xy-x*y/n)/den*Math.min(1,n/Math.min(a.length,b.length)*1.5);
    scores.push({lag:l,score});
    if(score>best){best=score;lag=l;}
  }
  let second=-1;for(const s of scores)if(Math.abs(s.lag-lag)>15&&s.score>second)second=s.score;
  if(best<.2)return {offsetSeconds:null,correlation:round(Math.max(0,best)),ambiguous:true,note:'No reliable shared audio pattern'};
  const offset=referenceStart-candidateStart-lag*step;
  return {offsetSeconds:round(offset),correlation:round(best),ambiguous:best-second<.06,note:'Candidate source-zero relative to reference source-zero. Estimate only; verify sync visually/audibly before moving clips.'};
}

function srtTime(seconds:number){
  const m=Math.max(0,Math.round(seconds*1000)),fmt=(v:number,n:number)=>String(v).padStart(n,'0');
  return fmt(Math.floor(m/3600000),2)+':'+fmt(Math.floor(m/60000)%60,2)+':'+fmt(Math.floor(m/1000)%60,2)+','+fmt(m%1000,3);
}
export function validateCues(cues:Cue[]){
  let prev=0;
  if(!cues.length||cues.length>2000)throw new Error('Provide 1–2000 caption cues');
  for(const c of cues){
    if(!Number.isFinite(c.start)||!Number.isFinite(c.end)||c.start<prev-0.0001||c.end<=c.start||!c.text.trim()||c.text.length>1000||/\0/.test(c.text))throw new Error('Caption cues must be ordered, non-overlapping, nonempty and have valid times.');
    prev=c.end;
  }
}
export function makeSrt(cues:Cue[]){
  validateCues(cues);
  return cues.map((c,i)=>`${i+1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text.replace(/\r/g,'').replace(/\n{2,}/g,'\n').trim()}\n`).join('\n');
}
export function parseWhisper(json:any,offset=0):Cue[]{
  if(!Array.isArray(json?.transcription))throw new Error('Unrecognized whisper.cpp JSON output');
  const cues:Cue[]=[];
  for(const x of json.transcription){
    const lo=Number(x.offsets?.from)/1000+offset,hi=Number(x.offsets?.to)/1000+offset;
    const text=String(x.text||'').trim();
    if(Number.isFinite(lo)&&Number.isFinite(hi)&&hi>lo&&text)cues.push({start:round(lo),end:round(hi),text});
  }
  // Some models overlap segments slightly. Do not fabricate word-level alignment.
  cues.sort((a,b)=>a.start-b.start);
  const clean:Cue[]=[];
  for(const c of cues){c.start=Math.max(c.start,clean.at(-1)?.end??0);if(c.end>c.start)clean.push(c);}
  return clean;
}
function whisperConfig(){
  const dir=join(process.platform==='win32'?process.env.LOCALAPPDATA||homedir():join(homedir(),'Library','Application Support'),'MMG MCP','Studio');
  let c:{binary?:string;model?:string}={};
  try{c=JSON.parse(readFileSync(join(dir,'whisper-config.json'),'utf8'));}catch{}
  const binary=process.env.MMG_WHISPER_BINARY||c.binary,model=process.env.MMG_WHISPER_MODEL||c.model;
  if(!binary||!model||!isAbsolute(binary)||!isAbsolute(model)||!existsSync(binary)||!existsSync(model)||!statSync(binary).isFile()||!statSync(model).isFile())
    throw new Error('Local whisper.cpp is not configured. Install whisper-cli and a compatible model, then set local whisper-config.json (binary, model). No cloud upload is used.');
  return {binary,model};
}
export function transcriptionAvailable(){try{whisperConfig();return true;}catch{return false;}}
export async function transcribe(ffmpeg:string,file:string,start:number,duration:number,language:string,signal?:AbortSignal){
  const {binary,model}=whisperConfig(),dir=mkdtempSync(join(tmpdir(),'mmg-whisper-')),wav=join(dir,'audio.wav'),out=join(dir,'result');
  try{
    await runFile(ffmpeg,[...input(file,start),'-t',String(duration),'-map','0:a:0','-vn','-ar','16000','-ac','1','-c:a','pcm_s16le','-n',wav],300_000,signal);
    await runFile(binary,['-m',model,'-f',wav,'-l',language,'-oj','-of',out],1_800_000,signal);
    const cues=parseWhisper(JSON.parse(readFileSync(out+'.json','utf8')),start);
    return {cues:cues.slice(0,1500),truncated:cues.length>1500,sourceStart:start,analyzedDuration:round(duration),timing:'segment',note:'Local whisper.cpp segment timestamps; review text/timing, especially for stylized word captions.'};
  }finally{rmSync(dir,{recursive:true,force:true});}
}

type Job = {id:string;kind:string;state:'running'|'completed'|'failed'|'cancelled';created:number;controller:AbortController;result?:unknown;error?:string};
const jobs=new Map<string,Job>();
function publicJob(j:Job){return {jobId:j.id,kind:j.kind,state:j.state,created:j.created,...(j.result===undefined?{}:{result:j.result}),...(j.error?{error:j.error}:{})};}
export function submitJob(kind:string,run:(signal:AbortSignal)=>Promise<unknown>){
  if([...jobs.values()].filter(j=>j.state==='running').length>=2)throw new Error('Two media jobs already running; poll or cancel one.');
  for(const [id,j] of jobs)if(j.state!=='running'&&Date.now()-j.created>3600_000)jobs.delete(id);
  while(jobs.size>=20){const j=[...jobs.values()].find(j=>j.state!=='running');if(!j)break;jobs.delete(j.id);}
  const j:Job={id:randomUUID(),kind,state:'running',created:Date.now(),controller:new AbortController()};jobs.set(j.id,j);
  Promise.resolve().then(()=>run(j.controller.signal)).then(result=>{if(j.state==='running'){j.result=result;j.state='completed';}},e=>{if(j.state==='running'){j.error=String(e?.message||e).slice(0,1000);j.state='failed';}});
  return publicJob(j);
}
export function mediaJobStatus(id:string,cancel=false){
  const j=jobs.get(id);if(!j)throw new Error('Media job not found in this MCP session.');
  if(cancel&&j.state==='running'){j.state='cancelled';j.controller.abort();}
  return publicJob(j);
}
