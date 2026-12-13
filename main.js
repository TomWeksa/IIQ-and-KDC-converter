'use strict';
const $=id=>document.getElementById(id);
const modes=[{ext:'dng',type:'image/x-adobe-dng'},{ext:'jpg',type:'image/jpeg'},{ext:'tif',type:'image/tiff'},{ext:'',type:'application/octet-stream'}];
const ic=name=>'<svg aria-hidden="true"><use href="#i-'+name+'"/></svg>';
const plural=(n,noun)=>n+' '+noun+(n===1?'':'s');
const fmt=n=>n>=1024**3?(n/1024**3).toFixed(2)+' GB':n>=1024**2?(n/1024**2).toFixed(1)+' MB':n?Math.ceil(n/1024)+' KB':'0 MB';
let photos=[],destination=null,job=null,archive=null,wasmBytes,workerURL;
let scanning=false, choosingFolder=false;
const folderAvailable=typeof window.showDirectoryPicker==='function';
const zipName='IIQ-and-KDC-photos.zip';
const mode=()=>Number(document.querySelector('input[name=format]:checked').value);
const completed=()=>photos.filter(p=>p.blob);
const pending=()=>photos.filter(p=>p.status==='pending');
const nameSafe=n=>{
  const a=n.replace(/[<>:"/\\|?*\x00-\x1F\x7F\u202A-\u202E\u2066-\u2069]/g,'_').replace(/^[. ]+|[. ]+$/g,'');
  return (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(a)?'_':'')+(a||'photo');
};
function outputName(file,m){
  const base=file.name.slice(0,-4);
  return nameSafe(base)+'.'+(modes[m].ext||file.name.slice(-3));
}
function setNotice(msg='',warn=false){
  $('notice').textContent=msg;$('notice').classList.toggle('warn',warn);$('notice').hidden=!msg;
}
function resetExport(){
  archive=null;
  for(const p of photos){
    p.status='pending';p.blob=null;p.out=null;p.error=null;p.nbytes=0;
    paint(p);
  }
  setNotice();update();
}
function paint(p){
  const row=p.row;
  if(!row)return;
  row.className='row '+p.status;
  row.querySelector('.state').textContent=({pending:'Queued',active:'Working',ready:p.blob?'Ready':'Saved',failed:'Failed'})[p.status];
  const sub=row.querySelector('small');
  sub.textContent=p.error||(p.out?p.out+' · '+fmt(p.nbytes):p.file.name.slice(-3).toUpperCase()+' · '+fmt(p.file.size));
  sub.title=p.error||p.path;
  row.querySelector('.save').hidden=!p.blob;
}
function update(){
  const n=photos.length, busy=!!job||scanning||choosingFolder;
  syncPages();
  $('count').textContent=n;
  $('size').textContent=fmt(photos.reduce((s,p)=>s+p.file.size,0));
  $('empty').hidden=n>0;$('list').hidden=!n;$('addMore').hidden=!n;
  $('settings').disabled=busy;
  for(const id of ['addFiles','addFolder','moreFiles','moreFolder','clear'])$(id).disabled=busy;
  for(const b of document.querySelectorAll('.remove'))b.disabled=busy;
  $('work').hidden=!job;
  const nDone=photos.filter(p=>p.status==='ready').length;
  const nPending=pending().length;
  const nFailed=photos.filter(p=>p.status==='failed').length;
  const downloadable=completed().length;
  $('footText').innerHTML=!n?ic('layers')+'Folders include all subfolders':ic('layers')+(nDone?nDone+' of '+n+(destination?' saved':' ready')+(nFailed?' · '+nFailed+' failed':''):nFailed?nFailed+' failed':plural(n,'file')+' selected');
  $('run').disabled=scanning||choosingFolder||!n||!!job?.stopping;
  if(job) $('run').innerHTML=ic('stop')+(job.stopping?'Stopping…':'Stop');
  else if(scanning)$('run').textContent='Reading folders…';
  else if(nPending||!n)$('run').innerHTML=(n&&nDone?'Continue with ':mode()===3?'Copy ':'Convert ')+(n?plural(nPending,'file'):'files')+' '+ic('arrow');
  else if(downloadable)$('run').innerHTML=ic('download')+'Download ZIP · '+plural(downloadable,'file');
  else if(nFailed)$('run').innerHTML='Retry '+plural(nFailed,'file')+' '+ic('arrow');
  else {$('run').innerHTML=ic('check')+'Files saved';$('run').disabled=true;}
}
// Limit DOM nodes and thumbnail memory even when a full card is selected.
// Pagination never changes which items are converted.
const pageSize=60;
let pageIndex=0,displayed=[],renderId=0;
function syncPages(){
  const total=Math.max(1,Math.ceil(photos.length/pageSize));
  $('pages').hidden=total===1;
  $('pageInfo').textContent=(pageIndex+1)+' / '+total;
  $('previous').disabled=pageIndex===0||!!job||scanning;
  $('next').disabled=pageIndex+1>=total||!!job||scanning;
}
function displayPage(index){
  const list=$('list'),top=index===pageIndex?list.scrollTop:0;
  pageIndex=Math.max(0,Math.min(index,Math.ceil(photos.length/pageSize)-1));
  for(const p of displayed)p.row=null;
  displayed=photos.slice(pageIndex*pageSize,(pageIndex+1)*pageSize);
  const group=document.createDocumentFragment();
  for(const p of displayed){
    const row=makeRow(p);
    row.querySelector('.remove').disabled=!!job||scanning;
    group.append(row);
  }
  list.replaceChildren(group);list.scrollTop=top;
  syncPages();makeThumbnails(displayed,++renderId);
}
$('previous').onclick=()=>displayPage(pageIndex-1);
$('next').onclick=()=>displayPage(pageIndex+1);
async function makeThumbnails(batch,id){
  for(const p of batch){
    if(id!==renderId)return;
    if(!p.row?.isConnected)continue;
    try{
      const url=await readThumbnail(p.file);
      if(url&&id===renderId&&p.row?.isConnected){
        const img=new Image();img.src=url;img.alt='';
        p.row.querySelector('.thumb').replaceChildren(img);
      }
    }catch{}
  }
}
function makeRow(p){
  const row=document.createElement('div');p.row=row;
  row.innerHTML='<div class="thumb">'+ic('photo')+'</div><div class="info"><b></b><small></small></div><span class="state"></span><button class="plain save" hidden>'+ic('download')+'</button><button class="plain remove">'+ic('x')+'</button>';
  const title=row.querySelector('b');title.textContent=p.file.name;title.title=p.path;
  for(const [key,verb] of [['save','Download'],['remove','Remove']]){
    const b=row.querySelector('.'+key);
    b.title=verb+' '+p.file.name;b.setAttribute('aria-label',b.title);
  }
  row.querySelector('.save').onclick=()=>{if(p.blob)download(p.blob,p.out)};
  row.querySelector('.remove').onclick=()=>{
    if(job||scanning||choosingFolder)return;archive=null;
    photos=photos.filter(q=>q!==p);displayPage(pageIndex);setNotice();update();
  };
  paint(p);return row;
}
for(const el of document.querySelectorAll('[name=format]'))el.addEventListener('change',resetExport);
function show(title,content){
  $('modalTitle').textContent=title;$('dialogBody').replaceChildren(content);
  $('modal').showModal();
}
$('close').onclick=()=>$('modal').close();
$('modal').onclick=ev=>{if(ev.target===$('modal')){
  const r=$('modal').getBoundingClientRect();if(ev.clientX<r.left||ev.clientX>r.right||ev.clientY<r.top||ev.clientY>r.bottom)$('modal').close();
}};
$('help').onclick=()=>show('How to use', $('helpInfo').content.cloneNode(true));
$('about').onclick=()=>{
  show('About IIQ and KDC converter', $('aboutInfo').content.cloneNode(true));
  $('sourceDownload').onclick=()=>{
    const data=atob($('sources').textContent),bytes=new Uint8Array(data.length);
    for(let i=0;i<data.length;i++)bytes[i]=data.charCodeAt(i);
    download(new Blob([bytes],{type:'application/zip'}),'IIQ-and-KDC-converter-source.zip');
  };
};
function drawDestination(){
  const dir=destination;
  $('zipBtn').setAttribute('aria-pressed',String(!dir));
  $('destBtn').setAttribute('aria-pressed',String(!!dir));
  $('destBtn').disabled=!folderAvailable;
  $('destAction').textContent=dir?'Change folder':'Choose folder';
  $('destName').hidden=!dir;
  $('destName').textContent=dir?.name||'';
  $('destName').title=dir?.name||'';
  $('destDetail').textContent=dir?'Each photo saves here as it finishes.':
    folderAvailable?'One ZIP downloads when the batch finishes.':
    'ZIP only in this browser. For folder saving, try desktop Chrome or Edge.';
}
function setDestination(dir){
  if(destination===dir)return;
  destination=dir;
  drawDestination();
  resetExport();
}
$('zipBtn').onclick=()=>setDestination(null);
$('destBtn').onclick=async()=>{
  if(!folderAvailable||job||scanning||choosingFolder)return;
  choosingFolder=true;update();
  try{
    // Keep this in the click event. The picker requires a user gesture.
    const dir=await window.showDirectoryPicker({mode:'readwrite',id:'iiq-kdc-output'});
    if(destination&&await destination.isSameEntry(dir))return;
    setDestination(dir);
  }catch(e){
    if(e.name!=='AbortError')setNotice('Folder access was blocked. Choose another folder and allow writing, or select ZIP archive.',true);
  }finally{choosingFolder=false;update()}
};
drawDestination();
function download(blob,filename){
  const link=document.createElement('a');
  const url=URL.createObjectURL(blob);
  link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}
async function uniqueName(file,m,dir,taken){
  const proposed=outputName(file,m),dot=proposed.lastIndexOf('.');
  for(let i=0;i<=99999;i++){
    const val=i?proposed.slice(0,dot)+' ('+i+')'+proposed.slice(dot):proposed;
    const key=val.normalize('NFC').toLowerCase();
    if(taken.has(key))continue;
    if(dir){
      try{await dir.getFileHandle(val);continue}
      catch(e){if(e.name==='TypeMismatchError')continue;if(e.name!=='NotFoundError')throw e}
    }
    taken.add(key);return val;
  }
  throw Error('Too many files with this name. Choose a different folder.');
}
async function saveToFolder(dir,name,blob){
  const file=await dir.getFileHandle(name,{create:true});
  const stream=await file.createWritable();
  try{await stream.write(blob);await stream.close()}
  catch(e){try{await stream.abort()}catch{}throw e}
}
function progress(label,fraction){
  $('workText').textContent=label;$('progress').value=fraction;
}
function stop(){
  if(!job)return;
  job.stopping=true;job.ctrl.abort();update();
}
function prepareEngine(){
  if(!workerURL)workerURL=URL.createObjectURL(new Blob([$('worker').textContent],{type:'text/javascript'}));
  if(!wasmBytes){
    const raw=atob($('codec').textContent);
    wasmBytes=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)wasmBytes[i]=raw.charCodeAt(i);
  }
}
async function convert(file,m,signal,onStep){
  if(m===3)return file;
  if(!file.size)throw Error('The file is empty.');
  if(file.size>512*1024**2)throw Error('File exceeds the 512 MB input limit.');
  if(!window.WebAssembly||!window.Worker)throw Error('This browser needs WebAssembly and web workers.');
  prepareEngine();
  const buffer=await file.arrayBuffer();
  if(signal.aborted)throw Error('Stopped');
  return new Promise((resolve,reject)=>{
    const worker=new Worker(workerURL);
    const done=(err,blob)=>{
      worker.terminate();signal.removeEventListener('abort',abort);
      if(err)reject(err);else resolve(blob);
    };
    const abort=()=>done(Error('Stopped'));
    signal.addEventListener('abort',abort,{once:true});
    worker.onerror=e=>{e.preventDefault();done(Error(e.message||'Browser could not start the offline decoder. Try a current desktop browser.'))};
    worker.onmessage=({data})=>{
      if(data.step){onStep(data.step);return}
      if(data.error){done(Error(data.error));return}
      try{done(null,new Blob([data.output],{type:modes[m].type}))}catch(e){done(e)}
    };
    try{worker.postMessage({buffer,mode:m,wasm:wasmBytes},[buffer])}catch(e){done(e)}
  });
}
async function exportArchive(){
  const results=completed();
  if(!results.length)return;
  const failed=photos.filter(p=>p.status==='failed').length;
  const note=failed?plural(failed,'file')+' failed and '+(failed===1?'was':'were')+' left out. ':'';
  try{
    if(!archive){
      progress('Preparing ZIP…',0);
      archive=await zipFiles(results.map(p=>({blob:p.blob,name:p.out})),
        n=>progress('Preparing ZIP · '+Math.round(n*100)+'%',n),job.ctrl.signal);
    }
    download(archive,zipName);
    setNotice(note+'ZIP ready with '+plural(results.length,'file')+'. If the download did not start, click Download ZIP.',!!failed);
  }catch(e){
    setNotice(job.stopping?'ZIP preparation stopped. Click Download ZIP to try again.':
      'The browser could not save this ZIP. Download the ready files individually using the arrows.',!job.stopping);
  }
}
async function processQueue(){
  if(job||scanning||choosingFolder||!photos.length)return;
  let jobs=pending();
  if(!jobs.length&&completed().length){
    job={ctrl:new AbortController()};update();
    try{await exportArchive()}finally{job=null;update()}
    return;
  }
  if(!jobs.length)jobs=photos.filter(p=>p.status==='failed');
  if(!jobs.length)return;
  const m=mode(),dir=destination;
  let finished=photos.filter(p=>p.status==='ready').length;
  for(let i=0;i<photos.length;i++)photos[i].position=i;
  let lastPaint=0;
  const taken=new Set(photos.filter(p=>p.out).map(p=>p.out.normalize('NFC').toLowerCase()));
  job={ctrl:new AbortController()};archive=null;setNotice();progress('Starting…',0);update();
  const steps=['Reading','Opening','Identifying','Decoding',m===0?'Writing DNG':'Developing',m===1?'Encoding JPEG':'Writing TIFF','Finishing'];
  try{
    for(let i=0;i<jobs.length&&!job.stopping;i++){
      const p=jobs[i];
      const step=k=>progress((i+1)+' of '+jobs.length+' · '+steps[k]+' '+p.file.name,(i+[.01,.06,.12,.22,.46,.79,.96][k])/jobs.length);
      const index=Math.floor(p.position/pageSize);
      if(index!==pageIndex)displayPage(index);
      p.status='active';p.error=null;paint(p);step(0);
      // Throttle scrolling and yield between short copies so Stop stays usable.
      if(i===0||performance.now()-lastPaint>80){
        const list=$('list');
        if(p.row.offsetTop<list.scrollTop||p.row.offsetTop+p.row.offsetHeight>list.scrollTop+list.clientHeight)list.scrollTop=p.row.offsetTop;
        lastPaint=performance.now();
        if(i)await pauseForUI();
        if(job.stopping){p.status='pending';paint(p);break}
      }
      let saving=false;
      try{
        const blob=await convert(p.file,m,job.ctrl.signal,step);
        if(job.stopping)throw Error('Stopped');
        saving=!!dir;
        const out=await uniqueName(p.file,m,dir,taken);
        if(job.stopping)throw Error('Stopped');
        if(dir){
          progress((i+1)+' of '+jobs.length+' · Saving '+out,(i+.98)/jobs.length);
          await saveToFolder(dir,out,blob);
        }else p.blob=blob;
        p.out=out;p.status='ready';p.nbytes=blob.size;
      }catch(e){
        if(job.stopping)p.status='pending';
        else if(saving){
          // A missing drive, denied access or a full disk may affect the whole card.
          // Keep this frame queued and leave previously completed files alone.
          p.status='pending';p.error=(e.message||'Could not write to the selected folder.').slice(0,180);
          paint(p);
          setNotice('Saving paused at '+p.file.name+'. Check folder access and free space, then resume or select ZIP archive.',true);
          return;
        }
        else{p.status='failed';p.error=(e.message||'File could not be converted.').slice(0,180)}
      }
      paint(p);
      if(p.status==='ready')finished++;
      $('footText').textContent=finished+' of '+photos.length+(dir?' saved':' ready');
    }
    const failed=photos.filter(p=>p.status==='failed').length;
    if(job.stopping)setNotice('Stopped. Completed photos are still available. Remove any queued files you want to skip, or resume.');
    else if(!dir&&completed().length)await exportArchive();
    else if(failed)setNotice(plural(failed,'file')+' failed. Check the message beside each photo and retry.',true);
    else if(dir)setNotice('Saved '+plural(jobs.length,'photo')+' to '+dir.name+'.');

  }finally{job=null;update()}
}
$('run').onclick=()=>{if(job)stop();else processQueue().catch(e=>setNotice(e.message||'Could not complete the operation.',true))};
update();
