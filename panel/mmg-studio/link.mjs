// Runs as a child of the CEP panel, using the existing Node runtime.
import {readFileSync,writeFileSync,mkdirSync,existsSync,unlinkSync,renameSync} from 'node:fs';
import {randomBytes,createHash} from 'node:crypto';
import {hostname,homedir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import net from 'node:net';
import {spawn} from 'node:child_process';
const here=dirname(fileURLToPath(import.meta.url));
const settings=JSON.parse(readFileSync(join(here,'settings.json'),'utf8'));
if(settings.bundled){settings.node=process.execPath;settings.entry=join(here,'..','server','dist','index.js');}
const app=process.argv[process.argv.indexOf('--app')+1]==='pr'?'pr':'ae';
const base=new URL(settings.origin);if(base.protocol!=='https:'&&!(base.protocol==='http:'&&['localhost','127.0.0.1'].includes(base.hostname)))throw Error('HTTPS required');
const studioDir=join(process.platform==='win32'?process.env.LOCALAPPDATA:join(homedir(),'Library','Application Support'),'MMG MCP','Studio');
// Local website tests must never reuse, rewrite, or revoke production credentials.
const dir=(settings.development===true||base.protocol==='http:')?join(studioDir,'Development',createHash('sha256').update(base.origin).digest('hex').slice(0,16)):studioDir;mkdirSync(dir,{recursive:true,mode:0o700});const cfg=join(dir,app==='pr'?'device-pr.json':'device.json');const grants=join(dir,'folders-'+app+'.json');function revokeFolders(){try{unlinkSync(grants);}catch(e){if(e.code!=='ENOENT')throw e;}}
function save(c){const temp=cfg+'.tmp-'+process.pid;writeFileSync(temp,JSON.stringify(c),{mode:0o600});renameSync(temp,cfg);}
const emit=(type,value)=>console.log(JSON.stringify({type,value}));
function openBrowser(url){const p=process.platform==='win32'?spawn('rundll32.exe',['url.dll,FileProtocolHandler',url],{stdio:'ignore',windowsHide:true}):spawn(process.platform==='darwin'?'open':'xdg-open',[url],{stdio:'ignore'});p.on('error',()=>emit('status','Open the authorization page using the panel button.'));p.on('exit',code=>{if(code)emit('status','Browser launch failed. Use Open authorization page.');});}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function post(path,b){const r=await fetch(new URL(path,base),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b),redirect:'error',signal:AbortSignal.timeout(10000)});const v=await r.json();if(!r.ok)throw Error(v.error||`HTTP ${r.status}`);return v;}
let child,stopping=false;function stop(){stopping=true;child?.stdin?.end();if(child)setTimeout(()=>process.exit(0),2000).unref();else process.exit(0);}process.on('SIGTERM',stop);process.on('SIGINT',stop);if(!process.argv.includes('--forget')&&!process.argv.includes('--open')){process.stdin.resume();process.stdin.on('end',stop);}
try{if(process.argv.includes('--open')){const u=new URL(process.argv[process.argv.indexOf('--open')+1]);if(u.origin!==base.origin||u.pathname!=='/'||! /^[a-f0-9]{64}$/.test(u.searchParams.get('workstation')||''))throw Error('Invalid authorization URL');openBrowser(u.href);await sleep(1500);process.exit(0);}
 if(process.argv.includes('--forget')){if(existsSync(cfg)){const c=JSON.parse(readFileSync(cfg,'utf8'));if(c.gateway!==base.origin)throw Error('Saved origin differs; ask IT to revoke old credentials');const r=await fetch(new URL('/agent/'+c.id+'/disconnect',base),{method:'POST',headers:{authorization:'Bearer '+c.agentToken},redirect:'error',signal:AbortSignal.timeout(10000)});if(!r.ok&&r.status!==401)throw Error('Gateway refused disconnect: '+r.status);unlinkSync(cfg);}revokeFolders();process.exit(0);}
 // OS-owned socket lock: automatically released after crashes; no stale PID files.
 const lock=net.createServer(socket=>socket.end());
 const lockPath=process.platform==='win32'?'\\\\.\\pipe\\mmg-'+createHash('sha256').update(dir+app).digest('hex').slice(0,24):join('/tmp','mmg-'+createHash('sha256').update(dir+app).digest('hex').slice(0,32)+'.sock');
 if(process.platform!=='win32'&&existsSync(lockPath)){
  const active=await new Promise(resolve=>{const s=net.connect(lockPath);s.on('connect',()=>{s.end();resolve(true);});s.on('error',()=>resolve(false));});
  if(active){emit('status','MCP is already managed by another '+app+' panel.');process.exit(0);}unlinkSync(lockPath);
 }
 await new Promise((resolve,reject)=>{lock.once('error',reject);lock.listen(lockPath,resolve);});
 process.on('exit',()=>{lock.close();if(process.platform!=='win32')try{unlinkSync(lockPath);}catch{}});
 if(!existsSync(settings.entry))throw Error('MCP executable missing. Reinstall MMG MCP from the website. Path: '+settings.entry);
 if(!existsSync(cfg)){if(!process.argv.includes('--connect')){emit('status','Not connected');process.exit(0);}revokeFolders();const secret=randomBytes(32).toString('hex');const r=await post('/workstation/start',{label:hostname(),app,secretHash:createHash('sha256').update(secret).digest('hex')});if(new URL(r.url).origin!==base.origin)throw Error('Gateway URL mismatch: installer '+base.origin+'; server '+new URL(r.url).origin+'. Reinstall from the correct Studio website.');emit('browser',r.url);emit('status','Waiting for browser authorization');openBrowser(r.url);const until=Date.now()+600000;while(Date.now()<until){const p=await post('/workstation/poll',{id:r.id,secret});if(p.agent){if(p.agent.gateway!==base.origin)throw Error('Gateway mismatch');save({...p.agent,command:process.execPath,args:[settings.entry]});break;}await sleep(2000);}if(!existsSync(cfg))throw Error('Authorization expired');}
 const c=JSON.parse(readFileSync(cfg,'utf8'));if(c.gateway!==base.origin)throw Error('Saved gateway differs. Ask IT to revoke the previous device before reconnecting.');// Refresh runtime paths from the latest installer; keep device credentials unchanged.
 c.allowedPrefixes=app==='pr'?['pr_','fs_']:['ae_','fs_'];c.allowedNames=[];c.env={MMG_FOLDER_GRANTS:grants,MMG_STUDIO_APP:app};c.command=settings.node;c.args=[settings.entry];save(c);emit('status','Starting local MCP');let failures=0;function launch(){if(stopping)return;child=spawn(process.execPath,[join(here,'agent.mjs'),cfg],{stdio:['pipe','pipe','pipe'],windowsHide:true});child.stdout.on('data',b=>{if(String(b).includes('tools discovered'))emit('status','MCP ready — connecting to website');if(String(b).includes('MMG_GATEWAY_ONLINE')){emit('status','Connected to MMG Studio');emit('connected',true);}});let lastError='';child.stderr.on('data',b=>{lastError=String(b).replace(/[a-f0-9]{64}/gi,'[redacted]').trim().slice(0,240);emit('status',lastError||'Connection interrupted');});child.on('error',e=>{emit('status',e.message);process.exit(1);});child.on('exit',()=>{child=null;if(stopping)return process.exit(0);if(/Gateway 401/.test(lastError)){try{unlinkSync(cfg);revokeFolders();}catch{}}if(/Gateway (401|409)/.test(lastError)){emit('status','Connection revoked or already active. Reconnect from the panel.');return process.exit(1);}emit('status','MCP stopped; restarting…');setTimeout(launch,Math.min(30000,1000*2**Math.min(failures++,5)));});}launch();
}catch(e){emit('status',e.message);process.exit(1);}
