import {readFileSync} from 'node:fs';
const s=JSON.parse(readFileSync(new URL('./settings.json',import.meta.url),'utf8'));
const base=new URL(s.origin);if(base.protocol!=='https:'&&!(base.protocol==='http:'&&['localhost','127.0.0.1'].includes(base.hostname)))throw Error('Invalid Studio origin');
const target=process.platform==='win32'?'windows-x64':'mac-'+process.arch;
const r=await fetch(new URL('/api/installers',base),{redirect:'error',signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('Update catalogue unavailable');const data=await r.json();const a=data.installers.find(a=>a.target===target);console.log(JSON.stringify(a?{version:a.version}:null));
