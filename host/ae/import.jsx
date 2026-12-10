(function () {
  MMG.fns.ae_importAssets = function (a) {
    if (!app.project) MMG.fail('No project open');
    var files=[], c=a.place?MMG.ae.findComp(a.comp):null;
    for(var j=0;j<a.paths.length;j++){var f=new File(a.paths[j]);if(!f.exists)MMG.fail('File not found: '+f.fsName);files.push(f);}
    return MMG.ae.undo('Import assets',function(){var result=[];for(var i=0;i<files.length;i++){var item=app.project.importFile(new ImportOptions(files[i]));var layer=c?c.layers.add(item):null;result.push({id:item.id,name:item.name,path:files[i].fsName,layer:layer?MMG.ae.layerInfo(layer):null});}return {imported:result};});
  };
})();
