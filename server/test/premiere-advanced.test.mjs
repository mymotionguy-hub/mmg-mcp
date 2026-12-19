import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { analyzeAudio, beatEstimate, detectScenes, estimateAudioSync, makeSrt, mediaJobStatus, parseSilence, parseWhisper, submitJob } from '../dist/premiere-media.js';
import { advancedPremiereTools } from '../dist/tools/ppro-advanced.js';
const require=createRequire(import.meta.url);
const ffmpeg=require('ffmpeg-static');
const dir=realpathSync(mkdtempSync(join(tmpdir(),'mmg-pr-test-')));
const map=new Map(advancedPremiereTools.map(t=>[t.name,t]));
const run=(name,a)=>map.get(name).run(a);
const data=r=>JSON.parse(r.content[0].text);
const sleep=async id=>{
 for(let i=0;i<80;i++){const j=data(await run('pr_mediaJobStatus',{jobId:id}));if(j.state!=='running')return j;await delay(100);}
 throw Error('Timed out waiting for job');
};
test('registry adds 36 distinct Premiere tools',()=>{
 assert.equal(map.size,36);for(const n of map.keys())assert.ok(n.startsWith('pr_'));
});
test('silence parser pads source ranges and handles final silence',()=>{
 assert.deepEqual(parseSilence('silence_start: 1\nsilence_end: 3\nsilence_start: 4',5,10,.1),[{start:11.1,end:12.9},{start:14.1,end:14.9}]);
});
test('SRT round trip and invalid cues',()=>{
 assert.equal(makeSrt([{start:1.123,end:2.456,text:'Hello'}]),'1\n00:00:01,123 --> 00:00:02,456\nHello\n');
 assert.throws(()=>makeSrt([{start:2,end:1,text:'Bad'}]),/valid times/);
 assert.throws(()=>makeSrt([{start:1,end:2,text:'One'},{start:1.5,end:3,text:'Two'}]),/non-overlapping/);
});
test('whisper.cpp segment JSON parser does not invent word timestamps',()=>{
 assert.deepEqual(parseWhisper({transcription:[{offsets:{from:0,to:1000},text:' hello '},{offsets:{from:1000,to:1800},text:'world'}]},5),[{start:5,end:6,text:'hello'},{start:6,end:6.8,text:'world'}]);
});
test('synthetic 120 BPM onset track',()=>{
 const sr=8000,s=Buffer.alloc(sr*12*2);
 for(let i=0;i<sr*12;i++){const t=i/sr,phase=t%0.5;if(phase<.03)s.writeInt16LE(Math.round(20000*Math.sin(2*Math.PI*440*t)),2*i);}
 const b=beatEstimate(s);assert.ok(b.beats.length>=10,JSON.stringify(b));assert.ok([60,120].some(v=>Math.abs(b.bpm-v)<=2),JSON.stringify(b));
 assert.equal(beatEstimate(Buffer.alloc(sr*5*2)).bpm,null);
});
test('audio-sync estimate recovers delayed synthetic recording',()=>{
 const sr=8000,a=Buffer.alloc(sr*10*2),b=Buffer.alloc(sr*10*2),delaySamples=Math.round(.73*sr);
 for(const t of [.4,1.1,2.5,3.1,5.25,6.9,8.1])for(let i=0;i<.05*sr;i++){const j=Math.round(t*sr)+i,v=Math.round(18000*Math.sin(2*Math.PI*470*i/sr));a.writeInt16LE(v,j*2);b.writeInt16LE(v,(j+delaySamples)*2);}
 const r=estimateAudioSync(a,b,0,0,2);assert.ok(Math.abs(r.offsetSeconds+.73)<.04,JSON.stringify(r));
});
test('job completion and cancellation observable',async()=>{
 const j=submitJob('test',async()=>({ok:true}));await delay(10);assert.deepEqual(mediaJobStatus(j.jobId).result,{ok:true});
 const k=submitJob('test',async signal=>{await delay(1000,undefined,{signal});});assert.equal(mediaJobStatus(k.jobId,true).state,'cancelled');
});
test('real FFmpeg silence/peak analysis and scoped tool jobs',async()=>{
 const file=join(dir,'tones.wav');
 execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-f','lavfi','-i',"aevalsrc=if(between(t\\,1\\,2)\\,0\\,0.25*sin(2*PI*440*t)):s=16000:d=3",'-c:a','pcm_s16le',file]);
 const r=await analyzeAudio(ffmpeg,file,0,3,-35,.3,.1);
 assert.ok(r.peakDbfs>-13&&r.peakDbfs<-11,JSON.stringify(r));
 assert.ok(r.silence.some(x=>Math.abs(x.start-1.1)<.06&&Math.abs(x.end-1.9)<.06),JSON.stringify(r));
 const grant=join(dir,'grants.json');writeFileSync(grant,JSON.stringify([dir]));const old=process.env.MMG_FOLDER_GRANTS;process.env.MMG_FOLDER_GRANTS=grant;
 try{
   const meta=data(await run('pr_probeFootage',{files:[file]}));assert.equal(meta[0].audio.channels,1);
   const j=data(await run('pr_analyzeAudio',{file,duration:3,minSilence:.3,thresholdDb:-35,padding:.1}));
   assert.equal(j.state,'running');const result=await sleep(j.jobId);assert.equal(result.state,'completed',JSON.stringify(result));assert.ok(result.result.silence.length);
   await assert.rejects(run('pr_probeFootage',{files:['/etc/passwd']}),/Unsupported/);
   await assert.rejects(run('pr_createSrt',{output:'/tmp/unsafe-mmg.srt',cues:[{start:0,end:1,text:'x'}]}),/Folder access not granted/);
   const out=join(dir,'captions.srt');await run('pr_createSrt',{output:out,cues:[{start:0,end:1,text:'hello'}]});assert.match(readFileSync(out,'utf8'),/hello/);
   await assert.rejects(run('pr_createSrt',{output:out,cues:[{start:0,end:1,text:'x'}]}),/already exists/);
 }finally{if(old===undefined)delete process.env.MMG_FOLDER_GRANTS;else process.env.MMG_FOLDER_GRANTS=old;}
});
test('FFmpeg scene change detection with generated color scene',async()=>{
 const file=join(dir,'scene.mp4');
 execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=red:s=160x120:r=10:d=1','-f','lavfi','-i','color=c=white:s=160x120:r=10:d=1','-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0[v]','-map','[v]','-pix_fmt','yuv420p','-threads','1',file]);
 const r=await detectScenes(ffmpeg,file,0,2,.2);assert.ok(r.cuts.some(x=>Math.abs(x-1)<.15),JSON.stringify(r));
});
test('host mock: property changes, stale IDs, range dry run and cloned edits',()=>{
 const resultKeys=[],p={displayName:'Scale',value:100,timeVarying:false,areKeyframesSupported:()=>true,isTimeVarying(){return this.timeVarying;},setTimeVarying(v){this.timeVarying=v;return 0;},setValue(v){this.value=v;return 0;},getValue(){return this.value;},getKeys(){return resultKeys.map(k=>k.t);},getValueAtKey(t){return resultKeys.find(k=>k.t.seconds===t.seconds)?.v;},addKey(t){resultKeys.push({t});return 0;},setValueAtKey(t,v){resultKeys.find(k=>k.t.seconds===t.seconds).v=v;return 0;},setInterpolationTypeAtKey(){return 0;}};
 const props=[p];props.numItems=1;const comps=[{displayName:'Motion',matchName:'AE.ADBE Motion',properties:props}];comps.numItems=1;
 const clip={nodeId:'stable',components:comps,inPoint:{seconds:0},outPoint:{seconds:5}},tr={name:'V1'};
 let locked=false,clones=0,cut=[];
 const s={name:'Original',end:10};
 const ctx=vm.createContext({MMG:{fns:{pr_cut:a=>{cut.push(a);return {removedRange:a.range};}},fail:m=>{throw Error(m);},round:x=>x,pr:{findSequence:()=>s,findClip:()=>({clip,track:tr}),isLocked:()=>locked,sec:x=>x,snap:(_,x)=>x,fps:()=>25,T:x=>({seconds:x}),sequences:()=>[s],tracks:()=>[tr],cloneSequence:(_,name)=>{clones++;return {name};}}}});
 vm.runInContext(readFileSync(new URL('../../host/ppro/advanced.jsx',import.meta.url),'utf8'),ctx);
 const f=ctx.MMG.fns,a={clip:{track:'V1',index:1,id:'stable'},component:'Motion',property:'Scale'};
 f.pr_setEffectProperties({...a,properties:[{property:'Scale',value:120}]});assert.equal(p.value,120);
 assert.throws(()=>f.pr_setKeyframes({...a,clip:{...a.clip,id:'old'},keys:[{sourceTime:0,value:100}]}),/identity changed/);
 f.pr_setKeyframes({...a,keys:[{sourceTime:0,value:100},{sourceTime:1,value:125}]});assert.equal(resultKeys.length,2);
 assert.throws(()=>f.pr_setKeyframes({...a,keys:[{sourceTime:0,value:100}]}),/already animated/);
 const plan={ranges:[{start:1,end:2},{start:4,end:5}],copyName:'Copy'};
 assert.equal(f.pr_removeRanges(plan).dryRun,true);assert.equal(clones,0);
 locked=true;assert.throws(()=>f.pr_removeRanges({...plan,apply:true}),/Unlock/);locked=false;
 const r=f.pr_removeRanges({...plan,apply:true});assert.equal(r.copy,'Copy');assert.equal(clones,1);assert.equal(cut[0].range.start,4);assert.equal(cut[0].sequence,'Copy');
});
test.after(()=>rmSync(dir,{recursive:true,force:true}));
