// Structured Premiere operations, ES3. QE functions are best-effort, version-dependent.
(function () {
  var P = MMG.pr;
  function seq(a) { return P.findSequence(a.sequence); }
  function pick(s,a) {
    var f = P.findClip(s,a.clip);
    if (a.clip && a.clip.id && String(f.clip.nodeId) !== String(a.clip.id)) MMG.fail('Clip identity changed; read the timeline again.');
    return f;
  }
  function editable(f) { if (P.isLocked(f.track)) MMG.fail('Track is locked: '+f.track.name); }
  function component(c,ref) {
    var cs=c.components, found=null;
    if(typeof ref==='number') { if(ref<1||ref>cs.numItems) MMG.fail('Component index out of range'); return cs[ref-1]; }
    for(var i=0;i<cs.numItems;i++) if(cs[i].displayName===ref||cs[i].matchName===ref) {
      if(found) MMG.fail('Component name is ambiguous: use its index'); found=cs[i];
    }
    if(!found) MMG.fail('Component not found: '+ref+'; inspect the clip first.');
    return found;
  }
  function param(c,ref) {
    var ps=c.properties, found=null;
    if(typeof ref==='number') { if(ref<1||ref>ps.numItems) MMG.fail('Property index out of range'); return ps[ref-1]; }
    for(var i=0;i<ps.numItems;i++) if(ps[i].displayName===ref) {
      if(found) MMG.fail('Property name is ambiguous: use its index'); found=ps[i];
    }
    if(!found) MMG.fail('Property not found: '+ref); return found;
  }
  function inspect(c) {
    var o={displayName:c.displayName,matchName:c.matchName,properties:[]};
    for(var i=0;i<c.properties.numItems;i++){
      var p=c.properties[i], r={index:i+1,name:p.displayName};
      try { r.keyframeable=!!p.areKeyframesSupported(); r.animated=!!p.isTimeVarying();
        if(r.animated){var ks=p.getKeys();r.keys=[];if(ks)for(var j=0;j<ks.length&&j<500;j++)r.keys.push({sourceTime:ks[j].seconds,value:p.getValueAtKey(ks[j])});}
        else r.value=p.getValue();
      } catch(e){r.error=String(e.message||e);}
      o.properties.push(r);
    }return o;
  }
  function rc(result,action){if(typeof result==='number'&&result!==0||result===false) MMG.fail(action+' failed: '+result);}
  function set(p,v){if(p.isTimeVarying()) MMG.fail('Property already has keyframes; use the keyframe tool.');rc(p.setValue(v,true),'Setting '+p.displayName);}
  function keys(p,arr,replace) {
    if(!p.areKeyframesSupported()) MMG.fail('Property cannot be animated');
    for(var n=0;n<arr.length;n++){if(!isFinite(arr[n].sourceTime)||arr[n].sourceTime<0||n&&arr[n].sourceTime<=arr[n-1].sourceTime)MMG.fail('Keyframe times must be strictly increasing nonnegative seconds.');}
    if(p.isTimeVarying()&&!replace) MMG.fail('Property already animated. Set replace=true to replace keyframes.');
    if(replace&&p.isTimeVarying()){var old=p.getKeys();if(old)for(var i=old.length-1;i>=0;i--)rc(p.removeKey(old[i]),'Remove key');}
    rc(p.setTimeVarying(true),'Enable animation');
    for(var k=0;k<arr.length;k++){
      var t=P.T(arr[k].sourceTime);
      rc(p.addKey(t),'Add keyframe');
      rc(p.setValueAtKey(t,arr[k].value,true),'Set keyframe');
      if(arr[k].interpolation!==undefined)rc(p.setInterpolationTypeAtKey(t,arr[k].interpolation,true),'Set interpolation');
    }
    return {keys:arr.length};
  }
  function volume(c){return param(component(c,'Volume'),'Level');}
  function gain(db){return Math.pow(10,(db-15)/20);}
  function uniqueName(name){
    var all=P.sequences();for(var i=0;i<all.length;i++)if(all[i].name===name)MMG.fail('Sequence name already exists: '+name);
  }
  function ensureUnlocked(s){
    var all=P.tracks(s);for(var i=0;i<all.length;i++)if(P.isLocked(all[i]))MMG.fail('Unlock '+all[i].name+' first; automatic ripple must keep all tracks synchronized.');
  }
  MMG.fns.pr_getClipDetails = function(a){
    var s=seq(a),f=pick(s,a),c=f.clip,out=P.clipInfo(c,P.indexOfClip(s,f.track,c));
    out.id=String(c.nodeId);out.track=f.track.name;out.components=[];
    try{out.speed=c.getSpeed();out.reversed=!!c.isSpeedReversed();}catch(e){}
    try{out.media=c.projectItem.getMediaPath();}catch(e){}
    for(var i=0;i<c.components.numItems;i++){var x=inspect(c.components[i]);x.index=i+1;out.components.push(x);}
    return out;
  };
  MMG.fns.pr_trackControl = function(a){
    var t=P.getTrack(seq(a),a.track);
    if(a.muted!==undefined){if(typeof t.track.setMute!=='function')MMG.fail('Track mute API unavailable');t.track.setMute(a.muted?1:0);}
    if(a.locked!==undefined){if(typeof t.track.setLocked!=='function')MMG.fail('Track locking not available in this Premiere version');t.track.setLocked(a.locked);}
    return {track:t.name,muted:!!t.track.isMuted(),locked:P.isLocked(t)};
  };
  MMG.fns.pr_addTracks = function(a){
    var s=seq(a),q=P.activate(s),bv=s.videoTracks.numTracks,ba=s.audioTracks.numTracks;
    if(typeof q.addTracks!=='function')MMG.fail('Adding tracks through QE is unsupported in this version.');
    // QE signature varies; use append offsets only and verify counts.
    q.addTracks(a.video||0,bv,a.audio||0,0,ba);
    var v=s.videoTracks.numTracks,au=s.audioTracks.numTracks;
    if(v!==bv+(a.video||0)||au!==ba+(a.audio||0))MMG.fail('QE track count did not match request; inspect timeline before retrying.');
    return {videoTracks:v,audioTracks:au,experimental:true};
  };
  MMG.fns.pr_getEffects = function(a){
    P.activate(seq(a));var list,fn=a.media==='audio'?'getAudioEffectList':'getVideoEffectList';
    if(typeof qe.project[fn]!=='function') MMG.fail('Effect discovery unavailable in this Premiere version.');
    list=qe.project[fn]();var names=[];
    if(typeof list==='string')list=list.split(/[,\r\n]+/);
    if(!list||typeof list.length!=='number')MMG.fail('Unrecognized QE effect list.');
    for(var i=0;i<list.length&&names.length<1000;i++){var n=String(list[i]);if(!a.query||n.toLowerCase().indexOf(a.query.toLowerCase())>=0)names.push(n);}
    return {media:a.media||'video',effects:names,experimental:true};
  };
  function qeClip(s,f){
    var q=P.activate(s),t=P.qeTrack(q,f.track),c=f.clip,found=null;
    for(var i=0;i<t.numItems;i++){
      var it=t.getItemAt(i);
      if(!it||it.type==='Empty'||!it.start)continue;
      if(String(it.name)===String(c.name)&&String(it.start.ticks)===String(c.start.ticks)){
        if(found)MMG.fail('QE clip identity ambiguous');found=it;
      }
    }
    if(!found)MMG.fail('Could not safely match clip in QE; no effect added.');
    return found;
  }
  MMG.fns.pr_addEffect = function(a){
    var s=seq(a),f=pick(s,a);editable(f);var q=qeClip(s,f);
    var e=f.track.video?qe.project.getVideoEffectByName(a.effect):qe.project.getAudioEffectByName(a.effect);
    if(!e)MMG.fail('Effect not found: '+a.effect);
    var before=f.clip.components.numItems,clipId=f.clip.nodeId;
    if(f.track.video)q.addVideoEffect(e);else q.addAudioEffect(e);
    var fresh=P.clipById(s,f.track,clipId);if(!fresh||fresh.components.numItems<=before)MMG.fail('Could not verify effect was added; inspect clip before retrying.');
    return {effect:a.effect,components:fresh.components.numItems,experimental:true};
  };
  MMG.fns.pr_setEffectProperties = function(a){
    var s=seq(a),f=pick(s,a);editable(f);var c=component(f.clip,a.component),p=[],i;
    for(i=0;i<a.properties.length;i++){var x=param(c,a.properties[i].property);if(x.isTimeVarying())MMG.fail('Animated parameter: '+x.displayName);p.push(x);}
    for(i=0;i<p.length;i++)set(p[i],a.properties[i].value);
    return inspect(c);
  };
  MMG.fns.pr_setKeyframes = function(a){
    var s=seq(a),f=pick(s,a);editable(f);var p=param(component(f.clip,a.component),a.property);
    return keys(p,a.keys,!!a.replace);
  };
  MMG.fns.pr_copyEffectSettings = function(a){
    var s=seq(a),src=pick(s,{clip:a.source}),dst=pick(s,{clip:a.target});editable(dst);
    var sc=component(src.clip,a.component),dc=component(dst.clip,a.targetComponent||a.component);
    if(sc.matchName!==dc.matchName)MMG.fail('Components must match.');
    var ops=[],srcIn=src.clip.inPoint.seconds,dstIn=dst.clip.inPoint.seconds,dstOut=dst.clip.outPoint.seconds;
    for(var i=0;i<sc.properties.numItems;i++){
      var sp=sc.properties[i],dp=param(dc,sp.displayName);
      if(dp.isTimeVarying()&&!a.replace)MMG.fail('Target already animated: '+dp.displayName);
      if(sp.isTimeVarying()){
        if(!dp.areKeyframesSupported())MMG.fail('Target cannot animate '+dp.displayName);
        var ks=sp.getKeys(),ar=[];
        if(ks)for(var j=0;j<ks.length;j++){var tm=ks[j].seconds-srcIn+dstIn;if(tm>=dstIn&&tm<=dstOut)ar.push({sourceTime:tm,value:sp.getValueAtKey(ks[j])});}
        if(ar.length)ops.push({p:dp,keys:ar});
      }else {if(dp.isTimeVarying())MMG.fail('Static-to-animated copy is not supported: '+dp.displayName);ops.push({p:dp,value:sp.getValue()});}
    }
    for(var k=0;k<ops.length;k++)if(ops[k].keys)keys(ops[k].p,ops[k].keys,!!a.replace);else set(ops[k].p,ops[k].value);
    return {copiedProperties:ops.length,note:'Copies values and in-point-relative keys, not custom easing or spatial tangents.'};
  };
  MMG.fns.pr_motionPreset = function(a){
    var s=seq(a),f=pick(s,a);editable(f);var c=f.clip;
    var st=c.inPoint.seconds,en=Math.min(c.outPoint.seconds,st+(a.duration||0.4));
    if(en<=st)MMG.fail('Clip too short');
    var p,vs;
    if(a.preset==='fadeIn'||a.preset==='fadeOut'){p=param(component(c,'Opacity'),'Opacity');vs=a.preset==='fadeIn'?[0,100]:[100,0];if(a.preset==='fadeOut'){en=c.outPoint.seconds;st=Math.max(c.inPoint.seconds,en-(a.duration||0.4));}}
    else{p=param(component(c,'Motion'),'Scale');var amount=a.amount||115;vs=a.preset==='zoomIn'?[100,amount]:[amount,100];}
    return keys(p,[{sourceTime:st,value:vs[0],interpolation:0},{sourceTime:en,value:vs[1],interpolation:0}],!!a.replace);
  };
  MMG.fns.pr_audioKeyframes = function(a){
    var s=seq(a),f=pick(s,a);editable(f);if(f.track.video)MMG.fail('Choose an audio track clip');
    var ar=[];for(var i=0;i<a.keys.length;i++) ar.push({sourceTime:a.keys[i].sourceTime,value:gain(a.keys[i].db),interpolation:0});
    return keys(volume(f.clip),ar,!!a.replace);
  };
  MMG.fns.pr_audioGain = function(a){
    var s=seq(a),f=pick(s,a);editable(f);if(f.track.video)MMG.fail('Choose an audio track clip');
    var p=volume(f.clip),db=a.db;if(a.relative){if(p.isTimeVarying())MMG.fail('Animated clip');db+=20*Math.log(p.getValue())/Math.LN10+15;}
    db=Math.max(-96,Math.min(15,db));set(p,gain(db));return {db:db};
  };
  MMG.fns.pr_duckMusic = function(a){
    var s=seq(a),f=pick(s,a);editable(f);if(f.track.video)MMG.fail('Choose the music audio clip');
    var c=f.clip,st=c.start.seconds,en=c.end.seconds,ins=c.inPoint.seconds,fade=a.fade||0.2,p=volume(c),ar=[],prev=-1;
    if(c.getSpeed&&Math.abs(c.getSpeed()-1)>0.001)MMG.fail('Use an unre-timed music clip.');
    var base=a.baseDb===undefined?0:a.baseDb,duck=a.duckDb===undefined?-16:a.duckDb;
    function add(t,db){if(ar.length&&Math.abs(ar[ar.length-1].sourceTime-t)<0.00001)ar[ar.length-1].value=gain(db);else ar.push({sourceTime:t,value:gain(db),interpolation:0});}
    for(var i=0;i<a.windows.length;i++){
      var w=a.windows[i],lo=Math.max(st,w.start),hi=Math.min(en,w.end);
      if(hi<=lo)continue;if(lo-fade<prev)MMG.fail('Speech windows overlap or are too close: merge them before ducking.');
      add(ins+Math.max(0,lo-st-fade),base);add(ins+lo-st,duck);add(ins+hi-st,duck);add(ins+Math.min(en-st,hi-st+fade),base);prev=hi+fade;
    }
    if(!ar.length)MMG.fail('No speech windows overlap music.');
    return keys(p,ar,!!a.replace);
  };
  MMG.fns.pr_timelineAudit = function(a){
    var s=seq(a),all=P.tracks(s),out=[];
    for(var i=0;i<all.length;i++){
      var t=all[i],cs=t.track.clips,prev=0,gaps=[],disabled=[],offline=[];
      for(var j=0;j<cs.numItems;j++){
        var c=cs[j],st=c.start.seconds,en=c.end.seconds;
        if(st-prev>0.5/P.fps(s))gaps.push({start:MMG.round(prev),end:MMG.round(st)});
        prev=Math.max(prev,en);if(c.disabled)disabled.push(j+1);
        try{if(c.projectItem.isOffline())offline.push(j+1);}catch(e){}
      }
      out.push({track:t.name,clips:cs.numItems,gaps:gaps,disabled:disabled,offline:offline,locked:P.isLocked(t)});
    }
    return {sequence:P.seqSummary(s),tracks:out,note:'Track gaps can be intentional or covered by other tracks.'};
  };
  MMG.fns.pr_removeRanges = function(a){
    var s=seq(a),dur=P.sec(s.end),ranges=a.ranges.slice(),last=dur+1,clean=[],eps=0.5/P.fps(s);
    ranges.sort(function(x,y){return y.start-x.start;});
    for(var i=0;i<ranges.length;i++){
      var lo=P.snap(s,ranges[i].start),hi=P.snap(s,ranges[i].end);
      if(hi>dur+eps||lo<0||hi-lo<=eps||hi>last+eps)MMG.fail('Invalid, overlapping, or out-of-bounds cut range.');
      clean.push({start:lo,end:hi});last=lo;
    }
    if(!a.apply)return {dryRun:true,sequence:s.name,ranges:clean};
    if(!a.copyName)MMG.fail('A unique copy name is required.');ensureUnlocked(s);uniqueName(a.copyName);var copy=P.cloneSequence(s,a.copyName),done=[];
    for(i=0;i<clean.length;i++){
      try{var r=MMG.fns.pr_cut({sequence:copy.name,range:clean[i],ripple:true});done.push(r.removedRange);}
      catch(e){return {partial:true,copy:copy.name,completed:done,error:String(e.message||e),original:s.name};}
    }
    return {copy:copy.name,completed:done,original:s.name};
  };
  function mogrtParam(c,ref){var m=c.getMGTComponent();if(!m)MMG.fail('This is not an editable AE MOGRT');return param(m,ref);}
  function setMogrt(c,ref,val) {
    var p=mogrtParam(c,ref),cur=p.getValue();
    if(typeof val==='string'&&typeof cur==='string'&&cur.charAt(0)==='{'){
      var obj=null;try{obj=MMG.JSON.parse(cur);}catch(e){}
      if(obj&&typeof obj.textEditValue==='string'){obj.textEditValue=val;val=MMG.JSON.stringify(obj);}
      else if(obj)MMG.fail('Unsupported structured MOGRT text format; use a compatible template.');
    }set(p,val);
  }
  function loadMogrt(s,a){
    var t=P.getTrack(s,a.track),au=P.getTrack(s,a.audioTrack);
    if(!t.video||au.video)MMG.fail('MOGRT requires a video and audio target track.');
    if(P.isLocked(t)||P.isLocked(au))MMG.fail('Target track locked');
    var start=P.snap(s,a.time);var clips=P.fresh(s,t).clips;if(P.fresh(s,au).clips.numItems)MMG.fail('Use an empty audio target track.');
    for(var j=0;j<clips.numItems;j++)if(clips[j].end.seconds>start+0.001)MMG.fail('MOGRT placement must follow existing video track contents.');
    var c=s.importMGT(a.path,P.T(start).ticks,t.index,au.index);if(!c)MMG.fail('MOGRT import failed.');
    return c;
  }
  MMG.fns.pr_importMogrt = function(a){
    var s=seq(a),c=loadMogrt(s,a),m=c.getMGTComponent();return {name:c.name,id:String(c.nodeId),properties:m?inspect(m).properties:[],track:a.track};
  };
  MMG.fns.pr_editMogrt = function(a){
    var s=seq(a),f=pick(s,a);editable(f);
    for(var i=0;i<a.properties.length;i++)setMogrt(f.clip,a.properties[i].property,a.properties[i].value);
    return {name:f.clip.name,properties:inspect(f.clip.getMGTComponent()).properties};
  };
  MMG.fns.pr_animatedCaptions = function(a){
    var s=seq(a),t=P.getTrack(s,a.track),au=P.getTrack(s,a.audioTrack),dur=P.sec(s.end),prev=-1;
    if(!t.video||au.video||P.isLocked(t)||P.isLocked(au))MMG.fail('Select unlocked dedicated video and audio tracks.');
    if(au.track.clips.numItems)MMG.fail('Animated captions require an empty target audio track.');
    for(var j=0;j<t.track.clips.numItems;j++)prev=Math.max(prev,t.track.clips[j].end.seconds);
    uniqueName(a.copyName);
    var cues=[];
    for(var i=0;i<a.cues.length;i++){
      var lo=P.snap(s,a.cues[i].start),hi=P.snap(s,a.cues[i].end);
      if(lo<prev-0.001||hi<=lo||hi>dur+0.001)MMG.fail('Cues must be ordered, nonoverlapping and inside the sequence.');
      cues.push({start:lo,end:hi,text:a.cues[i].text});prev=hi;
    }
    var copy=P.cloneSequence(s,a.copyName),done=0;
    for(i=0;i<cues.length;i++){
      try{
        // Template must be silent and graphics-only. Trim each item before inserting the next.
        var ct=P.getTrack(copy,a.track),ca=P.getTrack(copy,a.audioTrack);
        if(ca.track.clips.numItems)MMG.fail('Template contains audio; stop and use a silent template.');
        var c=copy.importMGT(a.path,P.T(cues[i].start).ticks,ct.index,ca.index);
        if(!c)MMG.fail('MOGRT import failed.');
        if(c.end.seconds+0.001<cues[i].end)MMG.fail('Template too short for caption duration.');
        setMogrt(c,a.textProperty,cues[i].text);c.end=P.T(cues[i].end);
        if(Math.abs(c.end.seconds-cues[i].end)>0.5/P.fps(copy))MMG.fail('Failed to trim MOGRT');
        if(P.getTrack(copy,a.audioTrack).track.clips.numItems)MMG.fail('Template contains audio; stop and use a silent template.');
        done++;
      }catch(e){return {copy:copy.name,completed:done,partial:true,error:String(e.message||e),original:s.name};}
    }
    return {copy:copy.name,completed:done,original:s.name,note:'Animation and styling come from the supplied MOGRT template.'};
  };
  MMG.fns.pr_importCaptions = function(a){
    var s=seq(a),bin=P.ensureBin('MMG Captions'),before={},i;
    for(i=0;i<bin.children.numItems;i++)before[bin.children[i].nodeId]=true;
    if(!app.project.importFiles([a.path],true,bin,false))MMG.fail('Caption file import failed');
    var it=null;for(i=0;i<bin.children.numItems;i++)if(!before[bin.children[i].nodeId]){it=bin.children[i];break;}
    if(!it)MMG.fail('Imported caption source not found');
    if(!s.createCaptionTrack(it,a.offset||0))MMG.fail('Could not create caption track');
    return {sequence:s.name,captionItem:it.name};
  };
  MMG.prExportJobs=MMG.prExportJobs||{};
  MMG.fns.pr_queueExport = function(a){
    var s=seq(a),jobs=MMG.prExportJobs;
    for(var id in jobs)if(jobs.hasOwnProperty(id)&&jobs[id].output===a.output)MMG.fail('Output already reserved by an export job');
    if(new File(a.output).exists)MMG.fail('Output exists; choose a new filename.');
    app.encoder.launchEncoder();
    // Callbacks are best-effort. Do not infer completion from an existing file.
    if(!MMG.prEncoderBound){
      try{app.encoder.bind('onEncoderJobComplete',function(id,path){if(jobs[id]){jobs[id].state='completed';jobs[id].reportedOutput=String(path||'');}});
        app.encoder.bind('onEncoderJobError',function(id,msg){if(jobs[id]){jobs[id].state='failed';jobs[id].error=String(msg);}});
        app.encoder.bind('onEncoderJobCanceled',function(id){if(jobs[id])jobs[id].state='cancelled';});MMG.prEncoderBound=true;}catch(e){}
    }
    var job=app.encoder.encodeSequence(s,a.output,a.preset,a.range==='inOut'?1:0,0);
    if(!job||String(job)==='0')MMG.fail('AME did not queue the sequence');
    jobs[String(job)]={jobId:String(job),sequence:s.name,output:a.output,state:'queued'};
    return jobs[String(job)];
  };
  MMG.fns.pr_startExports = function(a){app.encoder.startBatch();return {requested:true,note:'AME startBatch starts the entire AME queue, including existing external jobs; monitor AME.'};};
  MMG.fns.pr_exportStatus = function(a){var jobs=MMG.prExportJobs,out=[];for(var id in jobs)if(jobs.hasOwnProperty(id)&&(!a.jobId||a.jobId===id))out.push(jobs[id]);return {jobs:out,note:'Status is callback-based; if callbacks are unavailable, verify in Adobe Media Encoder.'};};
})();
