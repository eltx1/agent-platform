// Local transformations never send file contents to a model. The composer
// receives an explicit, reviewable attachment when the owner asks for one.
import {analyzeSound,compareFrame,delta} from './video-analysis.js';
import {readCsv} from './agent-csv.js';
import {documentFile} from './documents.js';
export function attachment(name,content){
  if(!content.trim()||new TextEncoder().encode(content).length>24000)throw Error('document_long');
  return new File([content],name,{type:'text/plain'});
}
export function mergeTables(tables){
  const rows=tables.map(readCsv);
  const header=rows[0][0].map(c=>c.trim());
  if(new Set(header).size!==header.length||header.length>64)throw Error('columns');
  const combined=[header];
  for(const [head,...data] of rows){
    const names=head.map(c=>c.trim()),order=header.map(c=>names.indexOf(c));
    if(names.length!==header.length||order.includes(-1))throw Error('columns');
    if(combined.length+data.length>201)throw Error('document_long');
    for(const row of data)combined.push(order.map(i=>row[i]));
  }
  // Keep literal signed numbers, neutralize spreadsheet expressions.
  const quote=cell=>'"'+(/^[\s\uFEFF]*[=+\-@]/u.test(cell)&&!/^[-+]?\d+(?:\.\d+)?$/.test(cell)?"'":'')+cell.replaceAll('"','""')+'"';
  return {count:combined.length-1,columns:header.length,text:combined.map(r=>r.map(quote).join(',')).join('\r\n')};
}
export function metrics(kind,fields){
  if(fields.every(v=>v===''))return null;
  if(fields.some(x=>!/^\d{1,12}(?:\.\d{1,4})?$/.test(x)))throw Error('figures');
  const [a,b,c,d]=fields.map(Number),pct=(x,y)=>y?(100*x/y).toFixed(2)+'%':'—',ratio=(x,y)=>y?(x/y).toFixed(2):'—';
  if(kind==='Marketing'){
    if(!Number.isSafeInteger(c)||!Number.isSafeInteger(d)||d>c)throw Error('figures');
    return {ROAS:ratio(b,a),CTR:pct(d,c),CPC:ratio(a,d),CPM:ratio(a*1000,c)};
  }
  return {contribution:(a-b).toFixed(2),operatingResult:(a-b-c).toFixed(2),margin:pct(a-b-c,a),breakEvenSales:a>b?ratio(c*a,a-b):'—'};
}

export async function combineSources(files){
  const parts=[];
  for(const file of files){
    const {content}=await documentFile(file);
    parts.push(JSON.stringify({document:parts.length+1,content}));
  }
  return attachment('documents.txt',parts.join('\n'));
}
export const saveFile=(blob,name)=>{
  if(!blob)throw Error('file');
  if(window.LordFileSave){
    const ar=document.documentElement.lang==='ar';
    const failed=()=>alert(ar?'تعذر حفظ الملف محليًا. حد أندرويد ١٦ ميجابايت.':'Local export failed. Android limit is 16 MB.');
    if(blob.size>16*1024*1024)return failed();
    blob.arrayBuffer().then(data=>window.LordFileSave.postMessage(data)).catch(failed);
    return;
  }
  if(/AgentPlatformAndroid\//.test(navigator.userAgent)){
    alert(document.documentElement.lang==='ar'?'للحفظ المحلي استخدم المتصفح أو إصدار التطبيق الداعم للحفظ.':'Use a browser or a compatible app version to save local files.');
    return;
  }
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),60000);
};
export function poster({headline,caption,brand,square,theme}){
  const c=document.createElement('canvas');c.width=1080;c.height=square?1080:1350;
  const g=c.getContext('2d'),h=c.height;
  const [bg,ink,spot]=[['#171842','#faf8ff','#9d94ff'],['#073832','#effefa','#80e8ba'],['#ffefd3','#271e26','#fc865c']][theme];
  g.fillStyle=bg;g.fillRect(0,0,c.width,h);
  g.fillStyle=spot;
  for(let i=0;i<7;i++){
    g.globalAlpha=1-i*.095;g.beginPath();g.arc(950-i*56,h-82-i*33,245-i*19,0,Math.PI*2);g.fill();
  }
  g.globalAlpha=1;
  const line=(text,y,size,color)=>{
    const rtl=/[\u0600-\u06ff]/.test(text);
    g.textAlign=rtl?'right':'left';g.direction=rtl?'rtl':'ltr';g.fillStyle=color;
    g.font='bold '+size+'px system-ui';g.fillText(text,rtl?993:87,y,905);
  };
  line(brand,140,45,ink);g.fillStyle=spot;g.fillRect(87,210,906,6);
  const words=headline.trim().split(/\s+/);let lines=[''];
  g.font='bold 88px system-ui';
  for(const word of words){
    if(lines.at(-1)&&g.measureText(lines.at(-1)+' '+word).width>900&&lines.length<3)lines.push('');
    lines[lines.length-1]=(lines.at(-1)+' '+word).trim();
  }
  lines.forEach((s,i)=>line(s,380+i*110,88,ink));
  line(caption,725,40,ink);
  return c;
}

// A seek target can be rounded to a different frame by the decoder.
// VideoFrame gives the presentation timestamp of the paused image (the
// same media time as a video frame callback), plus its display duration.
function presentation(video){
  if(!globalThis.VideoFrame)return null;
  let frame;
  try{
    frame=new VideoFrame(video);
    const start=frame.timestamp/1e6,span=frame.duration/1e6;
    if(Number.isFinite(start)&&start>=0&&start<=video.duration)
      return {start,end:span>0&&Number.isFinite(span)?start+span:null};
  }catch{}finally{frame?.close()}
  return null;
}

function transitionWindow(left,right){
  // Plain pixel probes in deterministic callers represent exact times.
  if(!('presentation' in left)&&!('presentation' in right))return [left.at,right.at];
  const a=left.presentation,b=right.presentation;
  if(!a||!b||a.start>=b.start)return null;
  // The change can occur after the last unchanged frame ends and no
  // later than the first changed frame starts. Allow container rounding.
  const lower=a.end!==null&&a.end<=b.start+.002?a.end:a.start;
  return [Math.max(0,Math.min(lower,b.start)-.002),b.start+.002];
}

// Spend at most 15 extra local seeks on strong changes. If a midpoint
// resembles neither side (motion, dissolve or a third shot), don't invent
// an exact cut. Probes are small pixel arrays, never new review thumbnails.
export async function refineCuts(samples,probe,signal){
  const windows=[];
  const edges=samples.map((sample,index)=>({index,score:delta(sample)}))
    .filter(edge=>edge.index&&edge.score>=25).sort((a,b)=>b.score-a.score).slice(0,3);
  for(const {index} of edges){
    let left=samples[index-1],right=samples[index];
    for(let n=0;n<5&&right.at-left.at>.04;n++){
      signal.throwIfAborted();
      const at=(left.at+right.at)/2;
      const result=await probe(at);
      signal.throwIfAborted();
      if(!result)break;
      const middle=result.px?{...result,at}:{px:result,at};
      const {px}=middle;
      const a=delta(compareFrame(px,left.px)),b=delta(compareFrame(px,right.px));
      if(Math.max(a,b)<15||Math.min(a,b)>.65*Math.max(a,b))break;
      if(a<b)left=middle;else right=middle;
    }
    if(left===samples[index-1]&&right===samples[index])continue;
    const bounds=transitionWindow(left,right);
    // No trustworthy timestamp pair: the UI keeps its coarse sample hint.
    if(bounds)windows.push({sampleSecond:samples[index].time,from:Math.floor(bounds[0]*1000)/1000,to:Math.ceil(bounds[1]*1000)/1000});
  }
  return windows.sort((a,b)=>a.from-b.from);
}

// These are measured changes between samples. Only an explicit request
// in the video panel can dispatch selected frames to the vision route.
export async function timeline(file,signal){
  if(!file?.size||file.size>250*1024*1024)throw Error('video');
  const v=document.createElement('video'),url=URL.createObjectURL(file);
  v.muted=true;v.preload='auto';v.playsInline=true;
  function until(name,run,timeout=9000){
    signal.throwIfAborted();
    return new Promise((resolve,reject)=>{
      const done=ok=>{
        clearTimeout(id);v.onloadeddata=v.onerror=v.onseeked=null;signal.removeEventListener('abort',fail);
        if(ok)resolve();else reject(Error('video'));
      };
      const fail=()=>done(false),id=setTimeout(fail,timeout);
      v['on'+name]=()=>done(true);v.onerror=fail;signal.addEventListener('abort',fail,{once:true});
      run();
    });
  }
  try{
    await until('loadeddata',()=>v.src=url);
    if(!Number.isFinite(v.duration)||v.duration<0.3||v.duration>3600||!v.videoWidth||v.videoWidth*v.videoHeight>17000000)throw Error('video');
    const c=document.createElement('canvas');c.width=96;c.height=54;
    const g=c.getContext('2d',{willReadFrequently:true}),frames=[],samples=[];
    let prev;
    const count=Math.min(24,Math.max(4,Math.ceil(v.duration*2)));
    for(let i=0;i<count;i++){
      const at=v.duration*i/count;
      if(i)await until('seeked',()=>v.currentTime=at);
      g.drawImage(v,0,0,c.width,c.height);
      const px=g.getImageData(0,0,c.width,c.height).data;
      const metrics=compareFrame(px,prev);
      prev=px;
      // Preserve geometry for both the preview and the opt-in JPEG relay.
      const thumb=document.createElement('canvas');
      const scale=Math.min(1,480/Math.max(v.videoWidth,v.videoHeight));
      thumb.width=Math.max(1,Math.round(v.videoWidth*scale));
      thumb.height=Math.max(1,Math.round(v.videoHeight*scale));
      thumb.getContext('2d').drawImage(v,0,0,thumb.width,thumb.height);
      const time=+at.toFixed(2);
      samples.push({at,px,time,presentation:presentation(v),...metrics});
      frames.push({time,...metrics,thumb});
    }
    // Additional seeks are optional. Keep slow decoders on the coarse path.
    const deadline=performance.now()+1800;
    const candidateCutWindows=await refineCuts(samples,async at=>{
      const remaining=deadline-performance.now();
      if(remaining<=0)return;
      try{
        await until('seeked',()=>v.currentTime=at,remaining);
        g.drawImage(v,0,0,c.width,c.height);
        return {px:g.getImageData(0,0,c.width,c.height).data,presentation:presentation(v)};
      }catch{signal.throwIfAborted()}
    },signal);
    const {audio,buffer}=await analyzeSound(file,v.duration,signal);
    const details={width:v.videoWidth,height:v.videoHeight,duration:+v.duration.toFixed(2),audio,candidateCutWindows,samples:frames.map(({thumb,...row})=>row)};
    return {details,frames,buffer};
  }finally{v.removeAttribute('src');v.load();URL.revokeObjectURL(url)}
}

// Build a fresh image-only PDF. Never copy actions, forms, annotations or
// embedded objects from the source. Lengths and xref offsets count bytes.
export function imagePDF(pages){
  const encode=s=>new TextEncoder().encode(s);
  const parts=[],offsets=[0];
  let size=0;
  const add=b=>{if(typeof b==='string')b=encode(b);parts.push(b);size+=b.byteLength};
  const object=(id,body,bytes)=>{
    offsets[id]=size;add(id+' 0 obj\n<<'+body);
    if(bytes){add(' /Length '+bytes.length+'>>\nstream\n');add(bytes);add('\nendstream')}
    else add('>>');
    add('\nendobj\n');
  };
  if(!pages.length||pages.length>20)throw Error('pages');
  add('%PDF-1.4\n');
  object(1,' /Type /Catalog /Pages 2 0 R');
  object(2,' /Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,i)=>(3+3*i)+' 0 R').join(' ')+']');
  pages.forEach(({width,height,w,h,jpeg},index)=>{
    if(![width,height,w,h].every(x=>Number.isSafeInteger(x)&&x>0&&x<=10000)||!(jpeg instanceof Uint8Array))throw Error('pages');
    const id=3+3*index;
    object(id,' /Type /Page /Parent 2 0 R /MediaBox [0 0 '+w+' '+h+'] /Resources << /XObject << /P '+(id+1)+' 0 R >> >> /Contents '+(id+2)+' 0 R');
    object(id+1,' /Type /XObject /Subtype /Image /Width '+width+' /Height '+height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode',jpeg);
    object(id+2,'',encode('q '+w+' 0 0 '+h+' 0 0 cm /P Do Q'));
  });
  const end=size;
  add('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
  for(const n of offsets.slice(1))add(String(n).padStart(10,'0')+' 00000 n \n');
  add('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+end+'\n%%EOF\n');
  return new Blob(parts,{type:'application/pdf'});
}
export async function assemblePDF(files,order,stamp,signal){
  if(!files.length||files.length>5||files.some(f=>!f.size||f.size>12*1024*1024))throw Error('pages');
  const pdf=await import('/pdf-core.js?v=5.6.205');
  pdf.GlobalWorkerOptions.workerSrc='/pdf-worker.js?v=5.6.205';
  const pages=[],selection=order.trim()?order.trim().split(/[,\s،]+/).map(Number):null;
  if(selection&&(selection.length>20||selection.some(n=>!Number.isSafeInteger(n)||n<1)))throw Error('pages');
  let count=0;
  for(const file of files){
    signal.throwIfAborted();
    const load=pdf.getDocument({data:await file.arrayBuffer(),isEvalSupported:false,useWasm:false,enableXfa:false,maxImageSize:12000000,stopAtErrors:true});
    const cancel=()=>load.destroy().catch(()=>{}),timer=setTimeout(cancel,45000);
    signal.addEventListener('abort',cancel,{once:true});
    try{
      const doc=await load.promise;
      if(!selection&&count+doc.numPages>20)throw Error('pages');
      for(let n=1;n<=doc.numPages;n++){
        count++;
        if(selection&&!selection.includes(count))continue;
        signal.throwIfAborted();
        const page=await doc.getPage(n),dim=page.getViewport({scale:1});
        const viewport=page.getViewport({scale:Math.min(2,1800/Math.max(dim.width,dim.height))});
        const c=document.createElement('canvas');
        c.width=Math.ceil(viewport.width);c.height=Math.ceil(viewport.height);
        const ctx=c.getContext('2d');
        await page.render({canvasContext:ctx,viewport,background:'white'}).promise;
        if(stamp){
          ctx.save();ctx.globalAlpha=.34;ctx.textAlign='center';ctx.fillStyle='#24375c';
          ctx.font='bold '+Math.max(12,Math.round(c.width/14))+'px system-ui';
          ctx.translate(c.width/2,c.height/2);ctx.rotate(-Math.PI/6);ctx.fillText(stamp,0,0,c.width*.82);ctx.restore();
        }
        const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',.91));
        if(blob?.type!=='image/jpeg')throw Error('pages');
        pages[count]={width:c.width,height:c.height,w:Math.round(dim.width),h:Math.round(dim.height),jpeg:new Uint8Array(await blob.arrayBuffer())};
        c.width=0;page.cleanup();
      }
    }finally{clearTimeout(timer);signal.removeEventListener('abort',cancel);await load.destroy()}
  }
  if(selection?.some(n=>!pages[n]))throw Error('pages');
  return imagePDF(selection?selection.map(i=>pages[i]):pages.slice(1));
}
