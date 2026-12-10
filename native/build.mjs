// Local-only build. Never publishes or contacts a release service.
import {cpSync,mkdirSync,rmSync,readFileSync,writeFileSync,existsSync,chmodSync,statSync,renameSync,readdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {gunzipSync} from 'node:zlib';
import {signPanel} from './cep-sign.mjs';
import {targets,origin,sha256} from './common.mjs';
const target=process.argv[2]|| (process.platform==='win32'?'windows-x64':'mac-'+process.arch);
if(!targets.includes(target))throw Error('Expected '+targets.join(', '));
const production=process.argv.includes('--production'),channel=production?'production':'development';
const studio=origin(process.env.MMG_INSTALLER_ORIGIN||'http://127.0.0.1:8080');
if(production&&!studio.startsWith('https:'))throw Error('Production requires HTTPS origin');
const win=target==='windows-x64',arch=target.split('-')[1],version=JSON.parse(readFileSync('server/package.json')).version;
if(win&&production&&process.platform!=='win32')throw Error('Production Windows signing requires a Windows build host.');
if(!win&&process.platform!=='darwin')throw Error('macOS build requires a Mac with pkgbuild/productbuild.');
const run=(cmd,args,opts={})=>execFileSync(cmd,args,{stdio:'inherit',...opts});
const cache=resolve('.cache/native'),work=join(cache,target),out=resolve('native/dist',channel);
mkdirSync(cache,{recursive:true});mkdirSync(out,{recursive:true});rmSync(work,{recursive:true,force:true});mkdirSync(work);
// Pin official runtime, validate every cached/downloaded archive against official SHA256 list.
const nodeVersion='v22.23.5';
if(!/^v22\.\d+\.\d+$/.test(nodeVersion))throw Error('Use a supported, pinned Node 22 runtime');
async function download(url,file){if(existsSync(file))return;console.log('Downloading '+url);try{const r=await fetch(url,{signal:AbortSignal.timeout(120000)});if(!r.ok)throw Error('HTTP '+r.status);writeFileSync(file+'.tmp',Buffer.from(await r.arrayBuffer()));renameSync(file+'.tmp',file);}catch(e){throw Error('Download failed: '+url+' — '+e.message,{cause:e});}}
const nodeName=`node-${nodeVersion}-${win?'win':'darwin'}-${arch}`,archive=nodeName+(win?'.zip':'.tar.gz'),base=`https://nodejs.org/dist/${nodeVersion}/`;
await download(base+'SHASUMS256.txt',join(cache,nodeVersion+'-SHASUMS256.txt'));
await download(base+archive,join(cache,archive));
const sum=readFileSync(join(cache,nodeVersion+'-SHASUMS256.txt'),'utf8').split('\n').find(l=>l.endsWith('  '+archive))?.split(' ')[0];
if(!sum||sha256(join(cache,archive))!==sum)throw Error('Node archive checksum mismatch');
if(win)run('tar',['-xf',join(cache,archive),'-C',work]);else run('tar',['-xzf',join(cache,archive),'-C',work]);
const payload=join(work,'payload'),panel=join(payload,'panel');mkdirSync(payload);
cpSync('panel',panel,{recursive:true});cpSync('host',join(panel,'host'),{recursive:true});
cpSync('server',join(panel,'server'),{recursive:true,filter:p=>!/(^|[/\\])(node_modules|dist|test)([/\\]|$)/.test(p)});
mkdirSync(join(panel,'runtime'));const node=join(panel,'runtime',win?'node.exe':'node');
cpSync(join(work,nodeName,win?'node.exe':'bin/node'),node);cpSync(join(work,nodeName,'LICENSE'),join(panel,'runtime','LICENSE'));if(!win)chmodSync(node,0o755);
const hostWin=process.platform==='win32',npm=hostWin?'npm.cmd':'npm';
run(npm,['ci','--no-audit','--no-fund'],{cwd:join(panel,'server'),shell:hostWin,env:{...process.env,npm_config_arch:arch,npm_config_platform:win?'win32':'darwin'}});
run(npm,['run','build'],{cwd:join(panel,'server'),shell:hostWin});run(npm,['prune','--omit=dev','--no-audit','--no-fund'],{cwd:join(panel,'server'),shell:hostWin});
// ffmpeg-static honors npm_config_arch/platform; ffprobe ships all targets. Keep only this target.
const probeRoot=join(panel,'server','node_modules','ffprobe-static','bin');
for(const p of readdirSync(probeRoot))if(p!==(win?'win32':'darwin'))rmSync(join(probeRoot,p),{recursive:true});
for(const a of readdirSync(join(probeRoot,win?'win32':'darwin')))if(a!==arch)rmSync(join(probeRoot,win?'win32':'darwin',a),{recursive:true});
const media=[join(panel,'server','node_modules','ffmpeg-static',win?'ffmpeg.exe':'ffmpeg'),join(probeRoot,win?'win32':'darwin',arch,win?'ffprobe.exe':'ffprobe')];
// ffprobe-static 3.1.0 incorrectly ships Intel bytes in its arm64 directory. Replace with pinned native upstream binary.
if(!win&&arch==='arm64'){const archive=join(cache,'ffprobe-b6.1.1-darwin-arm64.gz');await download('https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffprobe-darwin-arm64.gz',archive);if(sha256(archive)!=='d986a8ec7b030899fe66a8a288ed809a3543338705a3ce178cfb85869c5d80be')throw Error('ffprobe checksum mismatch');writeFileSync(media[1],gunzipSync(readFileSync(archive)),{mode:0o755});}
const ffmpegHashes={'mac-arm64':'a90e3db6a3fd35f6074b013f948b1aa45b31c6375489d39e572bea3f18336584','mac-x64':'ebdddc936f61e14049a2d4b549a412b8a40deeff6540e58a9f2a2da9e6b18894','windows-x64':'04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00'};
if(sha256(media[0])!==ffmpegHashes[target])throw Error('ffmpeg checksum mismatch');
for(const f of media){if(!existsSync(f)||statSync(f).size<10000)throw Error('Missing media executable: '+f);if(!win){chmodSync(f,0o755);const description=execFileSync('file',['-b',f],{encoding:'utf8'});if(!description.includes(arch==='arm64'?'arm64':'x86_64'))throw Error('Wrong media architecture: '+description);}}
writeFileSync(join(panel,'mmg-studio','settings.json'),JSON.stringify({origin:studio,bundled:true,development:!production,mcpVersion:version,studioVersion:version}));
writeFileSync(join(panel,'mmg-installation.json'),JSON.stringify({product:'com.mmg.mcp',version,channel,target}));
cpSync('native/lifecycle.mjs',join(payload,'lifecycle.mjs'));
rmSync(join(panel,'server','node_modules','.bin'),{recursive:true,force:true});
// Production CEP signature is independent of OS package signing. Settings are sealed into the signed panel.
if(production){
 if(!win){if(!process.env.MMG_APPLE_APPLICATION_IDENTITY)throw Error('Missing MMG_APPLE_APPLICATION_IDENTITY');for(const binary of [node,...media])run('codesign',['--force','--options','runtime','--timestamp','--entitlements',resolve('native/node-entitlements.plist'),'--sign',process.env.MMG_APPLE_APPLICATION_IDENTITY,binary]);}
}
await signPanel(panel,work,production);
// ZIP extraction may not preserve Unix executable modes on all signer versions. These modes do not alter file signatures.
if(!win)for(const executable of [node,...media])chmodSync(executable,0o755);
const file=`MMG-Studio-${version}-${target}-${channel}.${win?'exe':'pkg'}`,artifact=join(out,file);
if(win){
 if(production&&!/^[a-f0-9]{40}$/i.test(process.env.MMG_WINDOWS_CERT_SHA1||''))throw Error('Set a Windows certificate SHA1 thumbprint');
 const script=readFileSync('native/windows.nsi','utf8').replaceAll('@SIGN_UNINSTALLER@',production?`!uninstfinalize 'signtool sign /sha1 ${process.env.MMG_WINDOWS_CERT_SHA1} /fd SHA256 /tr https://timestamp.digicert.com /td SHA256 "%1"' = 0`:'').replaceAll('@PAYLOAD@',payload).replaceAll('@OUTPUT@',artifact).replaceAll('@VERSION@',version);
 writeFileSync(join(work,'installer.nsi'),script);run(process.env.MMG_MAKENSIS||(hostWin?'C:\\Program Files (x86)\\NSIS\\makensis.exe':'makensis'),['-V2',join(work,'installer.nsi')]);
 if(production){if(!process.env.MMG_WINDOWS_CERT_SHA1)throw Error('Missing MMG_WINDOWS_CERT_SHA1');run('signtool',['sign','/sha1',process.env.MMG_WINDOWS_CERT_SHA1,'/fd','SHA256','/tr','https://timestamp.digicert.com','/td','SHA256',artifact]);run('signtool',['verify','/pa',artifact]);}
}else{
 const root=join(work,'root'),dest=join(root,'Library','Application Support','Adobe','CEP','extensions','com.mmg.mcp');mkdirSync(dest,{recursive:true});cpSync(panel,dest,{recursive:true});
 const apps=join(root,'Applications');mkdirSync(apps);
 run('osacompile',['-o',join(apps,'Uninstall MMG MCP.app'),resolve('native/uninstall.applescript')]);
 run('/usr/libexec/PlistBuddy',['-c','Add :CFBundleIdentifier string com.mmg.studio.uninstaller',join(apps,'Uninstall MMG MCP.app','Contents','Info.plist')]);
 run('codesign',['--force',...(production?['--options','runtime','--timestamp']:[]),'--sign',production?process.env.MMG_APPLE_APPLICATION_IDENTITY:'-',join(apps,'Uninstall MMG MCP.app')]);
 const scripts=join(work,'scripts');mkdirSync(scripts);for(const [source,dest] of [['mac-common','mac-common'],['mac-preinstall','preinstall'],['mac-postinstall','postinstall'],['mac-migrate-user','migrate-user']]){writeFileSync(join(scripts,dest),readFileSync('native/'+source));chmodSync(join(scripts,dest),0o755);}
 // Script resources are self-contained executable UTF-8 files, not links into the build repository.
 for(const f of readdirSync(scripts)){const body=readFileSync(join(scripts,f),'utf8');if(body.includes('\r')||body.charCodeAt(0)===0xfeff)throw Error('Invalid installer script encoding: '+f);}
 const component=join(work,'component.pkg');run('pkgbuild',['--root',root,'--scripts',scripts,'--identifier','com.mmg.studio.mcp','--version',version,'--install-location','/',component]);
 writeFileSync(join(work,'distribution.xml'),`<?xml version="1.0"?><installer-gui-script minSpecVersion="2"><title>MMG Studio MCP (${channel})</title><options customize="never" hostArchitectures="${arch==='arm64'?'arm64':'x86_64'}"/><domains enable_localSystem="true" enable_currentUserHome="false" enable_anywhere="false"/><choices-outline><line choice="default"/></choices-outline><choice id="default" visible="false"><pkg-ref id="com.mmg.studio.mcp"/></choice><pkg-ref id="com.mmg.studio.mcp" version="${version}">component.pkg</pkg-ref></installer-gui-script>`);
 const args=['--distribution',join(work,'distribution.xml'),'--package-path',work];
 if(production){if(!process.env.MMG_APPLE_INSTALLER_IDENTITY||!process.env.MMG_NOTARY_PROFILE)throw Error('Missing Apple installer identity/notary keychain profile');args.push('--sign',process.env.MMG_APPLE_INSTALLER_IDENTITY);}
 run('productbuild',[...args,artifact]);
 if(production){run('xcrun',['notarytool','submit',artifact,'--keychain-profile',process.env.MMG_NOTARY_PROFILE,'--wait']);run('xcrun',['stapler','staple',artifact]);run('xcrun',['stapler','validate',artifact]);run('pkgutil',['--check-signature',artifact]);}
}
const manifestFile=join(out,'manifest.json');let manifest={version,origin:studio,channel,artifacts:{}};
if(existsSync(manifestFile)){const old=JSON.parse(readFileSync(manifestFile));if(old.version===version&&old.origin===studio&&old.channel===channel)manifest=old;}
manifest.artifacts[target]={file,size:statSync(artifact).size,sha256:sha256(artifact),signed:production,cepSigned:true};writeFileSync(manifestFile+'.tmp',JSON.stringify(manifest,null,2));renameSync(manifestFile+'.tmp',manifestFile);
console.log('Prepared '+artifact);
