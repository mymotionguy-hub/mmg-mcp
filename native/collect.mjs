// Assemble independently signed build-host outputs into one immutable local release.
// No publishing, uploading, credentials or remote API calls.
import {readFileSync,existsSync,mkdirSync,cpSync,writeFileSync,rmSync,renameSync,statSync} from 'node:fs';
import {resolve,join,basename} from 'node:path';
import {randomUUID} from 'node:crypto';
import {targets,sha256} from './common.mjs';
const [destination,...sources]=process.argv.slice(2);
if(!destination||!sources.length)throw Error('Usage: node native/collect.mjs OUTPUT MAC_BUILD_DIR WINDOWS_BUILD_DIR');
const output=resolve(destination);if(existsSync(output))throw Error('Release destination already exists; choose a new version directory');
let manifest;const files=new Map();
for(const source of sources){
 const dir=resolve(source),m=JSON.parse(readFileSync(join(dir,'manifest.json'),'utf8'));
 if(m.channel!=='production')throw Error('Only signed production builds can be collected');
 if(!manifest)manifest={version:m.version,origin:m.origin,channel:'production',artifacts:{}};
 if(m.version!==manifest.version||m.origin!==manifest.origin)throw Error('Version/origin mismatch between build hosts');
 for(const target of targets){const a=m.artifacts?.[target];if(!a)continue;
  if(!a.signed||!a.cepSigned||typeof a.file!=='string'||basename(a.file)!==a.file)throw Error('Invalid signed artifact metadata');
  const path=join(dir,a.file);if(statSync(path).size!==a.size||sha256(path)!==a.sha256)throw Error('Artifact checksum mismatch: '+target);
  if(files.has(target)&&manifest.artifacts[target].sha256!==a.sha256)throw Error('Conflicting build for '+target);
  files.set(target,path);manifest.artifacts[target]=a;
 }
}
if(targets.some(t=>!files.has(t)))throw Error('All three supported platforms are required for a production release');
const stage=output+'.staging-'+randomUUID();mkdirSync(stage,{recursive:true});
try{for(const [target,path] of files)cpSync(path,join(stage,manifest.artifacts[target].file));writeFileSync(join(stage,'manifest.json'),JSON.stringify(manifest,null,2));renameSync(stage,output);}finally{rmSync(stage,{recursive:true,force:true});}
console.log('Prepared local production release directory: '+output);
