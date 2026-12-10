import {existsSync,readFileSync,writeFileSync,chmodSync,rmSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {sha256} from './common.mjs';
// Adobe's official 4.1.3 signing tool. Pin bytes; never execute an unverified download.
const hashes={darwin:'bc773fae0b97416fc7a462e7dadcc00270428a9913480c9b78b5606ff1cfb095',win32:'ffc2223167225ce61d024eb463fc5ad1a1be16133f99ef334a646f7311916c98'};
export async function signPanel(panel,work,production){
 const win=process.platform==='win32',cache=resolve('.cache/native'),tool=process.env.MMG_ZXP_SIGN_TOOL||join(cache,win?'ZXPSignCmd.exe':'ZXPSignCmd');
 if(!process.env.MMG_ZXP_SIGN_TOOL){
  if(!existsSync(tool)){const url='https://raw.githubusercontent.com/Adobe-CEP/CEP-Resources/master/ZXPSignCMD/4.1.3/'+(win?'x64/ZXPSignCmd.exe':'macOS/ZXPSignCmd');const r=await fetch(url,{signal:AbortSignal.timeout(120000)});if(!r.ok)throw Error('Adobe signing tool unavailable');writeFileSync(tool,Buffer.from(await r.arrayBuffer()),{mode:0o755});}
  if(sha256(tool)!==hashes[process.platform])throw Error('Adobe signer checksum mismatch');if(!win)chmodSync(tool,0o755);
 }
 const safe=args=>{try{return execFileSync(tool,args,{stdio:'pipe',timeout:180000}).toString();}catch(e){throw Error('Adobe CEP signing/verification failed (exit '+e.status+'). Check the certificate and signing tool.');}};
 let cert=process.env.MMG_CEP_CERT,password=process.env.MMG_CEP_PASSWORD;
 if(production&&(!cert||!password))throw Error('Production requires MMG_CEP_CERT and MMG_CEP_PASSWORD');
 if(!production){
  const credentials=join(cache,'development-cep.json');
  if(existsSync(credentials)){({cert,password}=JSON.parse(readFileSync(credentials)));}
  else{cert=join(cache,'development-cep.p12');password=randomBytes(32).toString('hex');safe(['-selfSignedCert','US','Development','MMG Studio Local Development','MMG Studio Development',password,cert,'-validityDays','365']);chmodSync(cert,0o600);writeFileSync(credentials,JSON.stringify({cert,password}),{mode:0o600});}
 }
 const zxp=join(work,'panel.zxp');
 safe(['-sign',panel,zxp,cert,password,...(production?['-tsa',process.env.MMG_CEP_TIMESTAMP_URL||'https://timestamp.digicert.com']:[])]);
 safe(['-verify',zxp]);rmSync(panel,{recursive:true});mkdirSync(panel);
 execFileSync(win?'tar':'unzip',win?['-xf',zxp,'-C',panel]:['-q',zxp,'-d',panel],{stdio:'pipe'});
 if(!existsSync(join(panel,'META-INF','signatures.xml')))throw Error('Missing CEP signature');
 safe(['-verify',panel]);
}
