// A fresh worker per frame also releases all WebAssembly memory on exit.
self.onmessage=async ({data:{buffer,mode,wasm}})=>{
  let diagnostic='';
  try{
    self.postMessage({step:1});
    const raw=await initRaw({wasmBinary:wasm,printErr:s=>{diagnostic=String(s).slice(0,150)}});
    if(!buffer.byteLength)throw Error('Empty file.');
    if(buffer.byteLength>512*1024*1024)throw Error('This source is over 512 MB. Use a smaller RAW file.');
    const ptr=raw._malloc(buffer.byteLength);
    if(!ptr)throw Error('Insufficient memory for this photo.');
    raw.HEAPU8.set(new Uint8Array(buffer),ptr);
    const length=buffer.byteLength;
    buffer=null;
    const rc=raw._convertRaw(ptr,length,mode);
    raw._free(ptr);
    if(rc)throw Error(raw.UTF8ToString(raw._lastError()));
    const out=raw.FS.lookupPath('/result').node;
    const bytes=out.contents.subarray(0,out.usedBytes);
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    if(bytes.length<128)throw Error('The converter returned an incomplete image.');
    if(mode===1){
      if(view.getUint16(0)!==65496||view.getUint16(bytes.length-2)!==65497)throw Error('Incomplete JPEG image.');
    } else {
      const head=view.getUint32(0);
      if(head!==0x49492a00&&head!==0x4d4d002a)throw Error('Invalid TIFF or DNG header.');
    }
    self.postMessage({step:6});
    const output=bytes.buffer===raw.HEAPU8.buffer ? bytes.slice() : bytes;
    self.postMessage({output},[output.buffer]);
  }catch(e){
    let message=e?.message||diagnostic||'This image could not be converted.';
    if(/memory|alloc|out of bounds/i.test(message))message='The image needs more memory. Try closing other tabs or use a 64-bit desktop browser.';
    else if(/abort|unreach|exit\(|^program terminated/i.test(message))message='The decoder stopped. Check the file or try another format.';
    self.postMessage({error:message.slice(0,190)});
  }
};
