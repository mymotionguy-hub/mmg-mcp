// Executed only by the native installer, using its bundled Node runtime.
import {existsSync,readFileSync,cpSync,mkdirSync,renameSync,rmSync,writeFileSync,readdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
export function install({payload,home=homedir(),platform=process.platform,appdata=process.env.APPDATA}){
 const parent=platform==='win32'?join(appdata,'Adobe','CEP','extensions'):join(home,'Library','Application Support','Adobe','CEP','extensions');
 const ext=join(parent,'com.mmg.mcp');
 const ours=p=>/ExtensionBundleId\s*=\s*["']com\.mmg\.mcp["']/.test(readFileSync(join(p,'CSXS','manifest.xml'),'utf8'));
 if(existsSync(ext)&&!ours(ext))throw Error('Refusing to replace unrelated extension');
 const roots=[parent,...(platform==='win32'?['ProgramFiles','ProgramFiles(x86)'].filter(k=>process.env[k]).map(k=>join(process.env[k],'Common Files','Adobe','CEP','extensions')):['/Library/Application Support/Adobe/CEP/extensions'])];
 for(const root of roots)if(existsSync(root))for(const item of readdirSync(root,{withFileTypes:true})){const p=join(root,item.name);if(p===ext||!item.isDirectory()||!existsSync(join(p,'CSXS','manifest.xml')))continue;if(ours(p))throw Error('Duplicate MMG panel at '+p+'. Remove the old MMG installation before continuing.');}
 mkdirSync(parent,{recursive:true});const stage=join(parent,'.mmg-stage-'+randomUUID()),backup=ext+'.backup-'+randomUUID();let moved=false;
 try{cpSync(join(payload,'panel'),stage,{recursive:true});if(existsSync(ext)){renameSync(ext,backup);moved=true;}renameSync(stage,ext);if(moved)rmSync(backup,{recursive:true});}catch(e){rmSync(stage,{recursive:true,force:true});if(moved&&!existsSync(ext))renameSync(backup,ext);throw e;}
 // Pairing lives outside the installation; upgrades and uninstall retain it.
}
export function uninstall({home=homedir(),platform=process.platform,appdata=process.env.APPDATA}){
 const ext=platform==='win32'?join(appdata,'Adobe','CEP','extensions','com.mmg.mcp'):join(home,'Library','Application Support','Adobe','CEP','extensions','com.mmg.mcp');
 if(existsSync(ext)){if(!/ExtensionBundleId\s*=\s*["']com\.mmg\.mcp["']/.test(readFileSync(join(ext,'CSXS','manifest.xml'),'utf8')))throw Error('Refusing to remove unrelated extension');rmSync(ext,{recursive:true});}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const payload=resolve(process.argv[3]||new URL('.',import.meta.url).pathname),home=process.argv[4]||homedir();
 if(process.argv[2]==='install')install({payload,home});else if(process.argv[2]==='uninstall')uninstall({home});else throw Error('Unknown installer action');
}
