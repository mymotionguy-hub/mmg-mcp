// Panel entry: loads the ExtendScript host code, then starts the local HTTP bridge.
(function () {
  var PANEL_VERSION = '6.4.0';
  var cep = window.__adobe_cep__;
  var stateEl = document.getElementById('state');
  var logEl = document.getElementById('log');
  var lines = [];

  function log(msg) {
    var t = new Date().toTimeString().slice(0, 8);
    lines.unshift(t + '  ' + msg);
    if (lines.length > 40) lines.length = 40;
    logEl.textContent = lines.join('\n');
  }
  function setState(text, ok) {
    stateEl.textContent = text;
    stateEl.className = ok ? 'ok' : 'bad';
  }

  if (!cep || typeof require !== 'function') {
    setState('This panel must run inside After Effects or Premiere Pro.', false);
    return;
  }

  var env = JSON.parse(cep.getHostEnvironment());
  var isPremiere = env.appName === 'PPRO';
  var APP = isPremiere
    ? { name: 'Premiere Pro', port: 47822 }
    : { name: 'After Effects', port: 47821 };

  // Same logic as CSInterface.getSystemPath('extension').
  var root = decodeURI(cep.getSystemPath('extension'));
  root = navigator.platform.indexOf('Win') === 0 ? root.replace(/^file:\/{3}/, '') : root.replace(/^file:\/{2}/, '');

  function evalScript(code) {
    return new Promise(function (resolve) { cep.evalScript(code, resolve); });
  }

  function loadHost() {
    var file = JSON.stringify(root + '/host/main.jsx');
    return evalScript(
      'try{$.evalFile(new File(' + file + '));"ok"}catch(e){"ERR: "+e.message+" (line "+e.line+")"}'
    ).then(function (r) {
      if (r !== 'ok') throw new Error('Could not load the host scripts: ' + r);
      log('Host scripts loaded.');
    });
  }

  var fs=require('fs'),path=require('path'),os=require('os');
  var discoveryDir=path.join(process.platform==='win32'?process.env.LOCALAPPDATA:path.join(os.homedir(),'Library','Application Support'),'MMG MCP','Studio');
  fs.mkdirSync(discoveryDir,{recursive:true,mode:448});
  var endpoint=path.join(discoveryDir,isPremiere?'bridge-pr.json':'bridge-ae.json');
  var token=require('crypto').randomBytes(32).toString('hex');
  var bridge = require(root + '/js/bridge.js');

  // Approval actions execute locally only, with exact reviewed args and no automatic retry.
  var approvals=null;
  if(!isPremiere){
    var approvalModule=require(root+'/js/approvals.js');
    var approvalUI=require(root+'/js/approval-ui.js');
    function audit(message){log(message);try{var auditPath=path.join(discoveryDir,'approval-audit.log');if(fs.existsSync(auditPath)&&fs.statSync(auditPath).size>1024*1024){try{fs.unlinkSync(auditPath+'.old');}catch(e){}fs.renameSync(auditPath,auditPath+'.old');}fs.appendFileSync(auditPath,new Date().toISOString()+' '+message+'\n',{mode:384});}catch(e){log('Could not write local approval audit log');}}
    approvals=approvalModule.create({log:audit,onChange:function(){if(refreshApprovals)refreshApprovals();},execute:function(fn,args){
      var command=bridge.toCall(fn,args).replace(/^MMG\.call\(/,'MMG.approvedCall(');
      return evalScript(command).then(function(r){try{return JSON.parse(r);}catch(e){throw Error('Execution result uncertain. Check After Effects; do not retry automatically.');}});
    }});
    var refreshApprovals=approvalUI.mount(document,approvals);
    window.addEventListener('mmg-disconnect',function(){approvals.reset();});
    window.addEventListener('unload',function(){approvals.reset();});
  }
  loadHost()
    .then(function () {
      var server = bridge.start({
        port: APP.port,
        token: token,
        approvals: approvals,
        appName: APP.name,
        appVersion: env.appVersion,
        panelVersion: PANEL_VERSION,
        evalScript: evalScript,
        reloadHost: loadHost,
        log: log,
      });
      server.on('listening', function () {
        var port=server.address().port;
        var temp=endpoint+'.'+process.pid+'.tmp';fs.writeFileSync(temp,JSON.stringify({port:port,token:token,app:APP.name}),{mode:384});fs.renameSync(temp,endpoint);
        setState(APP.name + ' bridge ready · port ' + port, true);
      });
      window.addEventListener('unload',function(){try{if(JSON.parse(fs.readFileSync(endpoint,'utf8')).token===token)fs.unlinkSync(endpoint);}catch(e){}server.close();});
      server.on('error', function (e) {if(e.code==='EADDRINUSE')return;
        setState(
          e.code === 'EADDRINUSE'
            ? 'Port ' + APP.port + ' is busy. Is another ' + APP.name + ' window or panel open? Close it and reopen this panel.'
            : 'Bridge error: ' + e.message,
          false
        );
      });
    })
    .catch(function (e) {
      setState(e.message, false);
    });
})();
