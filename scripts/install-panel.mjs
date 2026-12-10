// Install the complete upstream panel, without editing its HTML or manifest.
import {cpSync,existsSync,mkdirSync,readFileSync,readdirSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {homedir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const origin=process.argv[2];
const entry=join(root,'server','dist','index.js');
if(!existsSync(entry))throw Error('Build MCP first: '+entry);
let config;
if(origin){const u=new URL(origin);if(u.protocol!=='https:'&&!(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname)))throw Error('HTTPS required');config={origin:u.origin,node:process.execPath,entry,mcpVersion:'0.2.0',studioVersion:'0.2.0'};}
const win=process.platform==='win32';
const parent=win?join(process.env.APPDATA,'Adobe','CEP','extensions'):join(homedir(),'Library','Application Support','Adobe','CEP','extensions');
const roots=win?[parent,...['ProgramFiles','ProgramFiles(x86)'].filter(k=>process.env[k]).map(k=>join(process.env[k],'Common Files','Adobe','CEP','extensions'))]:[parent,'/Library/Application Support/Adobe/CEP/extensions'];
const ext=join(parent,'com.mmg.mcp');
for(const r of roots){if(!existsSync(r))continue;for(const x of readdirSync(r,{withFileTypes:true})){if(!x.isDirectory())continue;const candidate=join(r,x.name);if(candidate===ext)continue;try{if(/ExtensionBundleId\s*=\s*["']com\.mmg\.mcp["']/.test(readFileSync(join(candidate,'CSXS','manifest.xml'),'utf8')))throw Error('Duplicate MMG extension: '+candidate+'; ask IT to remove it before upgrading.');}catch(e){if(e.code!=='ENOENT'&&e.code!=='ENOTDIR')throw e;}}}
if(existsSync(ext)&&! /ExtensionBundleId\s*=\s*["']com\.mmg\.mcp["']/.test(readFileSync(join(ext,'CSXS','manifest.xml'),'utf8')))throw Error('Refusing to overwrite an unrelated extension');
mkdirSync(parent,{recursive:true});const stage=join(parent,'.mmg-stage-'+randomUUID());const backup=join(dirname(parent),'mmg-backup-'+randomUUID());let moved=false,installed=false;
try{cpSync(join(root,'panel'),stage,{recursive:true});cpSync(join(root,'host'),join(stage,'host'),{recursive:true});if(config)writeFileSync(join(stage,'mmg-studio','settings.json'),JSON.stringify(config));
for(const f of ['index.html','CSXS/manifest.xml','js/main.js','js/bridge.js','host/main.jsx','mmg-studio/link.mjs','mmg-studio/agent.mjs','mmg-studio/studio-panel.js',...(config?['mmg-studio/settings.json']:[])])if(!readFileSync(join(stage,f)).length)throw Error('Empty file '+f);
if(!readFileSync(join(stage,'index.html'),'utf8').includes('./mmg-studio/studio-panel.js'))throw Error('Missing integrated panel script');
if(existsSync(ext)){renameSync(ext,backup);moved=true;}renameSync(stage,ext);installed=true;console.log('Verified integrated panel at '+ext);if(moved)console.log('Previous panel backup: '+backup);
}catch(e){if(installed)rmSync(ext,{recursive:true,force:true});if(moved)renameSync(backup,ext);throw e;}finally{rmSync(stage,{recursive:true,force:true});}
