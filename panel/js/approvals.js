'use strict';
// In-memory, per-panel local approvals. No remote endpoint can approve a request.
var crypto=require('crypto');
var protectedNames=['ae_runScript','ae_saveProject','ae_saveProjectAs','ae_setRenderSettings','ae_startRender'];
function protectedFn(fn){return protectedNames.indexOf(fn)!==-1;}
function create(opts){
 var jobs={},enabled=false,autoApprove=false,active=null,ttl=opts.ttl||120000,now=opts.now||Date.now;
 function prune(){Object.keys(jobs).forEach(function(id){var j=jobs[id];if(j.status==='pending'&&now()>=j.expires){j.status='expired';j.finished=now();delete j.args;}if(j.finished&&now()-j.finished>600000)delete jobs[id];});}
 function view(j){return {requestId:j.id,operation:j.fn,status:j.status,expiresAt:j.expires,result:j.result,error:j.error};}
 function notify(){if(opts.onChange)opts.onChange();}
 function enqueue(fn,args){prune();if(!protectedFn(fn))throw Error('Not an approval operation');if(fn==='ae_runScript'&&!enabled)throw Error('Custom scripts are disabled. Enable them locally in the AE panel for this session.');if(active||Object.keys(jobs).some(function(id){return jobs[id].status==='pending';}))throw Error('Another approval is pending or running. Resolve it in the panel first.');if(Object.keys(jobs).length>=30)throw Error('Too many approval requests. Wait for old results to expire.');var data=JSON.parse(JSON.stringify(args||{}));if(fn==='ae_runScript'&&(typeof data.script!=='string'||!data.script.length||data.script.length>24000||typeof data.reason!=='string'))throw Error('Invalid script request');var j={id:crypto.randomUUID?crypto.randomUUID():uuid(),fn:fn,args:data,status:'pending',expires:now()+ttl};jobs[j.id]=j;if(fn==='ae_runScript'&&autoApprove){j.automatic=true;decide(j.id,true);}else notify();return view(j);}
 function uuid(){var b=crypto.randomBytes(16);b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;var h=b.toString('hex');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);}
 function get(id){prune();if(typeof id!=='string'||!Object.prototype.hasOwnProperty.call(jobs,id))throw Error('Approval request not found or expired');var j=jobs[id];if(!j)throw Error('Approval request not found or expired');return view(j);}
 function pending(){prune();var j=Object.keys(jobs).map(function(id){return jobs[id];}).filter(function(x){return x.status==='pending';})[0];return j?{requestId:j.id,operation:j.fn,args:JSON.parse(JSON.stringify(j.args)),expiresAt:j.expires}:null;}
 function log(j){if(opts.log)opts.log('Approval '+j.fn+' '+j.id+' '+j.status+(j.automatic?' AUTO':'')+(j.digest?' SHA256 '+j.digest:''));}
 function decide(id,allow){prune();var j=jobs[id];if(!j||j.status!=='pending')return false;if(!allow||j.fn==='ae_runScript'&&!enabled){j.status='rejected';j.finished=now();delete j.args;log(j);notify();return true;}if(active)return false;active=id;j.status='running';j.digest=crypto.createHash('sha256').update(JSON.stringify(j.args)).digest('hex');var data=j.args;delete j.args;log(j);notify();Promise.resolve().then(function(){return opts.execute(j.fn,data);}).then(function(r){j.status=r&&r.ok===true?'completed':'failed';if(j.status==='completed')j.result=r.data;else j.error=r&&r.error?r.error.message:'Host returned an invalid result';},function(e){j.status='failed';j.error=String(e&&e.message||e);}).then(function(){active=null;j.finished=now();log(j);notify();});return true;}
 function setEnabled(v){enabled=!!v;if(!enabled){autoApprove=false;var j=pending();if(j&&j.operation==='ae_runScript')decide(j.requestId,false);}notify();}
 function setAutoApprove(v){if(v&&!enabled)throw Error('Enable custom scripts locally first');autoApprove=!!v;notify();}
 function reset(){enabled=false;autoApprove=false;var j=pending();if(j)decide(j.requestId,false);notify();}
 return {enqueue:enqueue,get:get,pending:pending,decide:decide,setEnabled:setEnabled,setAutoApprove:setAutoApprove,isAutoApprove:function(){return autoApprove;},isEnabled:function(){return enabled;},isBusy:function(){return !!active;},reset:reset};
}
module.exports={create:create,protectedFn:protectedFn};
