// Keep source access separate from the writable destination. A failed picker
// should never open another system dialog without an explicit user action.
const isRawName=name=>/^.+\.(iiq|kdc)$/i.test(name)&&!name.startsWith('._');
const orderByPath=new Intl.Collator(undefined,{numeric:true});
const pauseForUI=()=>new Promise(resolve=>setTimeout(resolve,0));
const isBusy=()=>!!job||scanning||choosingFolder;
let currentScan=null;

function add(items,skipped=0,unreadable=0){
  const known=new Set(photos.map(p=>p.key));
  const batch=[];
  let duplicates=0;
  for(const item of items){
    const file=item.file||item;
    const path=item.path||file.webkitRelativePath||file.name;
    if(!isRawName(file.name)){skipped++;continue}
    const key=JSON.stringify([path,file.size,file.lastModified]);
    if(known.has(key)){duplicates++;continue}
    known.add(key);
    batch.push({file,key,path,status:'pending'});
  }
  if(batch.length){
    archive=null;
    batch.sort((a,b)=>orderByPath.compare(a.path,b.path));
    for(const p of batch)photos.push(p);
    displayPage(pageIndex);
  }
  const note=[];
  if(!batch.length&&!duplicates)note.push('No supported files found. Choose a photo folder with .iiq or .kdc files.');
  else if(skipped)note.push('Skipped '+plural(skipped,'unrelated file')+'.');
  if(duplicates)note.push('Already listed '+plural(duplicates,'file')+'.');
  if(unreadable)note.push('Could not read '+plural(unreadable,'item')+'. Check folder access and the card connection.');
  setNotice(note.join(' '),!!unreadable||(!batch.length&&!duplicates));
  update();
}

function choose(which){
  if(isBusy())return;
  const el=$(which);
  el.value='';
  el.click();
}

function offerSource(){
  if(isBusy())return;
  // On Windows a failing shell dialog can take down the browser before any
  // script can catch an error. Make invoking the native chooser optional.
  if(/^win/i.test(navigator.userAgentData?.platform||navigator.platform)){
    show('Add a source folder',$('sourceOptions').content.cloneNode(true));
    $('browseSource').onclick=()=>{
      $('modal').close();
      pickSource();
    };
  }else pickSource();
}

async function pickSource(){
  if(isBusy())return;
  if(!folderAvailable){
    // Firefox, WebKit and older browsers expose a directory input instead.
    choose('folder');
    return;
  }
  let dir;
  choosingFolder=true;
  try{
    // Call directly from the gesture. A separate ID avoids the previous
    // upload dialog's last-used path and the output picker's location.
    dir=await window.showDirectoryPicker({mode:'read',id:'iiq-kdc-source-v12',startIn:'pictures'});
  }catch(e){
    if(e.name!=='AbortError'){
      setNotice('Could not open that folder. Drag the photo folder into this window, or use Choose files.',true);
    }
  }finally{choosingFolder=false}
  if(dir)await scanSources([{entry:dir,path:dir.name}]);
}

// Chrome's read-only picker and drag-and-drop use different directory APIs.
// Read every batch from legacy readers, including directories over 100 files.
async function* childrenOf(dir){
  if(dir.kind==='directory'){
    yield* dir.values();
  }else{
    const reader=dir.createReader();
    while(true){
      const batch=await new Promise((ok,fail)=>reader.readEntries(ok,fail));
      if(!batch.length)return;
      yield* batch;
    }
  }
}
function isDirectory(entry){
  return entry.kind==='directory'||entry.isDirectory;
}
async function sourceFile(entry){
  if(entry.kind==='file')return entry.getFile();
  if(entry.isFile)return new Promise((ok,fail)=>entry.file(ok,fail));
  return entry;
}

async function scanSources(roots){
  if(isBusy())return;
  const state={cancelled:false};
  currentScan=state;
  scanning=true;
  $('scanText').textContent='Looking for IIQ and KDC files…';
  $('scanPanel').hidden=false;
  $('cancelScan').disabled=false;
  update();
  const out=[],waiting=[],dirs=[];
  let skipped=0,unreadable=0,last=performance.now();
  async function flush(){
    const requests=waiting.splice(0);
    await Promise.all(requests.map(async ({entry,path})=>{
      try{
        const file=await sourceFile(entry);
        if(!state.cancelled)out.push({file,path});
      }catch{unreadable++}
    }));
  }
  async function visit(entry,path){
    if(isDirectory(entry))dirs.push({entry,path});
    else if(!isRawName(entry.name))skipped++;
    else waiting.push({entry,path});
    // Only open matching file handles. Keep card I/O and metadata requests bounded.
    if(waiting.length>=8)await flush();
    if(!state.cancelled&&performance.now()-last>90){
      $('scanText').textContent=plural(out.length+waiting.length,'RAW file')+' found';
      await pauseForUI();
      last=performance.now();
    }
  }
  try{
    for(const {entry,path} of roots){
      if(state.cancelled)return;
      await visit(entry,path);
    }
    while(dirs.length&&!state.cancelled){
      const dir=dirs.pop();
      try{
        for await(const entry of childrenOf(dir.entry)){
          if(state.cancelled)return;
          await visit(entry,dir.path+'/'+entry.name);
        }
      }catch{unreadable++}
    }
    if(waiting.length&&!state.cancelled)await flush();
    if(!state.cancelled)add(out,skipped,unreadable);
  }catch{
    if(!state.cancelled)setNotice('This folder could not be read. Check the card connection or drag in a smaller folder.',true);
  }finally{
    if(currentScan===state){
      currentScan=null;scanning=false;
      $('scanPanel').hidden=true;
      update();
    }
  }
}
$('cancelScan').onclick=()=>{
  if(!currentScan)return;
  currentScan.cancelled=true;
  currentScan=null;scanning=false;
  $('scanPanel').hidden=true;
  setNotice('Scan cancelled. The previous file list is unchanged.');
  update();
};
for(const id of ['addFiles','moreFiles'])$(id).onclick=()=>choose('pick');
for(const id of ['addFolder','moreFolder'])$(id).onclick=offerSource;
for(const id of ['pick','folder'])$(id).onchange=ev=>{
  if(isBusy())return;
  const files=Array.from(ev.target.files);
  ev.target.value='';
  if(files.length)add(files);
};
$('clear').onclick=()=>{
  photos=[];archive=null;
  displayPage(0);setNotice();update();
};

function dragIsFiles(e){return Array.from(e.dataTransfer?.types||[]).includes('Files')}
window.addEventListener('dragover',e=>{
  if(!dragIsFiles(e))return;
  e.preventDefault();e.dataTransfer.dropEffect=isBusy()?'none':'copy';
  if($('modal').open&&$('folderDrop'))$('folderDrop').classList.add('over');
  else $('dragging').hidden=isBusy();
});
window.addEventListener('dragleave',e=>{
  if(!e.relatedTarget){$('dragging').hidden=true;$('folderDrop')?.classList.remove('over')}
});
window.addEventListener('drop',async e=>{
  e.preventDefault();$('dragging').hidden=true;
  if(isBusy()||!dragIsFiles(e))return;
  if($('modal').open)$('modal').close();
  // Capture drag items synchronously, before their event-bound access expires.
  const data=e.dataTransfer;
  const backup=Array.from(data.files);
  const tasks=Array.from(data.items||[]).filter(item=>item.kind==='file').map(async item=>{
    // getAsFileSystemHandle must be invoked for every item in this event turn.
    // Legacy file:// drag entries can fail with EncodingError in Chromium.
    let request;
    try{request=item.getAsFileSystemHandle?.()}catch{}
    const legacy=item.webkitGetAsEntry?.()||item.getAsFile?.();
    try{return (await request)||legacy}catch{return legacy}
  });
  const entries=(await Promise.all(tasks)).filter(Boolean);
  if(isBusy())return;
  if(entries.length){
    await scanSources(entries.map(entry=>({entry,path:entry.name})));
  }else{
    add(backup);
  }
});
