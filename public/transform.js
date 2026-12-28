import {studioDraft} from './studio-preview.js';
import {readApp} from './interactive-app.js';
import {readCsv} from './agent-csv.js';

const media={docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',wav:'audio/wav'};
const node=(tag,text,cls)=>{
  const el=document.createElement(tag);
  if(text!==undefined)el.textContent=text;
  if(cls)el.className=cls;
  return el;
};
const read=x=>typeof x==='function'?x():x;
const quote=rows=>rows.map(r=>r.map(c=>'"'+String(c).replaceAll('"','""')+'"').join(',')).join('\n');
const tooLong=()=>{throw Error('too_large')};
const check=(s,max=64000)=>{
  if(!s.trim())throw Error('empty');
  if(s.length>max)tooLong();
};
function nativeApp(){
  return Boolean(window.LordFileSave)||/AgentPlatformAndroid\//.test(navigator.userAgent);
}
export async function saveBlob(blob,filename,current=()=>true){
  if(nativeApp()&&(!window.LordFileSave||!/[.](pdf|png|docx)$/.test(filename))){
    alert(document.documentElement.lang==='ar'?'افتح لورد من المتصفح لتنزيل هذه الصيغة.':'Open Lord in a browser to download this format.');
    return false;
  }
  if(nativeApp()&&blob.size>16*1024*1024)tooLong();
  const {saveFile}=await import('./app-lab.js');
  if(!current())return false;
  saveFile(blob,filename);
  return true;
}

function sourceText(value,format,ar){
  if(!value)return '';
  const draft=studioDraft(value,format);
  if(draft.category==='site'){
    try{
      const x=JSON.parse(value.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,''));
      return ['# '+x.title,x.brand,x.summary,x.button,...x.sections.flatMap(s=>['## '+s.title,s.body])].join('\n');
    }catch{return value}
  }
  if(draft.category==='app'){
    const {title,app,columns,rows,unit,operation}=readApp(draft.body);
    if(!rows.length)return ['# '+title,columns.join(' · '),operation,unit].filter(Boolean).join('\n');
    if(app==='ledger')return quote([[columns[0],columns[1]+' ('+unit+')'],...rows.map(([label,type,cents])=>[label,((type==='in'?1:-1)*cents/100).toFixed(2)])]);
    if(app==='tasks')return quote([[...columns,ar?'اكتملت':'Done'],...rows.map(([label,done])=>[label,done?1:0])]);
    return columns.length>1?quote([columns,...rows]):[columns[0],...rows.flat()].join('\n');
  }
  if(format==='csv'||format==='xlsx')try{return quote(readCsv(value))}catch{}
  return draft.category==='pptx'?draft.body:value;
}

// A full table is kept as a table. Mixed prose always survives conversion.
export function csvShape(value){
  if(!value||value.length>64000||!value.includes(',')||!value.includes('\n'))return null;
  try{
    // Explicit tables and Markdown already have an unambiguous converter.
    if(studioDraft(value).category!=='docx')return null;
    const rows=readCsv(value);
    if(rows.some(r=>r.some(c=>c.length>32767)))return null;
    return {columns:rows[0].length,rows:rows.length,
      numeric:rows.slice(1).every(r=>r.some(c=>/^[-+]?[0-9٠-٩]+(?:[.٫][0-9٠-٩]+)?%?$/.test(c.trim())))};
  }catch{return null}
}
export function asSheet(value,ar,csv=false){
  check(value);
  const draft=studioDraft(value);
  if(draft.category==='xlsx')return draft.body;
  if(csv&&csvShape(value))return value;
  const lines=value.split(/\r?\n/);
  return quote([ar?['السطر','النص']:['Line','Text'],...lines.map((s,i)=>[i+1,s])]);
}

function parts(line,limit){
  const out=[];
  while(line.length>limit){
    const i=line.lastIndexOf(' ',limit);
    let split=i>limit/2?i:limit;
    if(/[\ud800-\udbff]/.test(line[split-1]))split--;
    out.push(line.slice(0,split));line=line.slice(split).trimStart();
  }
  if(line)out.push(line);
  return out;
}

// Native editable slides. Respect both the layout and the server-side limits.
export function asDeck(value,title){
  check(value);
  const slides=[];
  let heading=title||'Lord AI',body=[],used=false;
  function push(){
    if(!body.length&&!used)return;
    if(slides.length>=40)tooLong();
    slides.push([heading,...body].join('\n'));body=[];used=false;
  }
  for(const raw of value.split(/\r?\n/)){
    const s=raw.trim();
    if(!s)continue;
    if(s==='---'){push();continue}
    const head=s.match(/^#{1,6}\s+(.{1,90})$/);
    if(head){push();heading=head[1];used=true;continue}
    for(const part of parts(s,78)){
      if(body.length>=7||body.join('').length+part.length>480)push();
      body.push(part);
    }
  }
  push();
  if(!slides.length)throw Error('empty');
  return slides.join('\n---\n');
}

export function asWeb(value,title,ar){
  check(value);
  const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const draft=studioDraft(value);
  const content=draft.category==='xlsx'?'<table>'+readCsv(draft.body).map((row,i)=>{
    const cell=i?'td':'th';
    return '<tr>'+row.map(s=>'<'+cell+' dir="auto">'+esc(s)+'</'+cell+'>').join('')+'</tr>';
  }).join('')+'</table>':value.split(/\r?\n/).map(s=>{
    const match=s.match(/^#{1,6}\s+(.+)$/),tag=match?'h2':'p';
    return '<'+tag+' dir="auto">'+esc(match?.[1]??s)+'</'+tag+'>';
  }).join('\n');
  return `<!doctype html><html lang="${ar?'ar':'en'}" dir="${ar?'rtl':'ltr'}"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>body{margin:0 auto;padding:6vw;max-width:50rem;color:#182d40;background:#f5f8fa;font:1.15rem/1.7 system-ui,sans-serif;overflow-wrap:anywhere}small,h2{color:#00605e}h1,h2{line-height:1.3}article{padding:5%;background:white;border-radius:16px;overflow:auto}p,td{white-space:pre-wrap}table{border-collapse:collapse;width:100%}th,td{padding:.5em;text-align:start;border-bottom:1px solid #cbd7e0}th{background:#e6f2ee}</style>
<main><small>LORD / STUDIO</small><h1 dir="auto">${esc(title)}</h1><article>${content}</article></main></html>`;
}

function wrap(ctx,line,width){
  const out=[];
  let row='';
  for(const word of line.split(/(\s+)/u)){
    if(!word)continue;
    for(const chunk of parts(word,70)){
      if(row&&ctx.measureText(row+chunk).width>width){out.push(row.trimEnd());row=''}
      if(ctx.measureText(chunk).width>width){
        for(const c of chunk){
          if(ctx.measureText(row+c).width>width){out.push(row);row=''}
          row+=c;
        }
      }else row+=chunk;
    }
  }
  if(row.trim())out.push(row.trimEnd());
  return out;
}
function print(ctx,text,x,y,width,rtl){
  const first=text.match(/\p{L}/u)?.[0];
  const right=first?/[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(first):rtl;
  ctx.direction=right?'rtl':'ltr';ctx.textAlign=right?'right':'left';
  ctx.fillText(text,right?x+width:x,y,width);
}
const encoded=(canvas,mime)=>new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('encode')),mime,.94));

async function asPDF(value,title,ar){
  const {imagePDF}=await import('./app-lab.js');
  const canvas=node('canvas');
  canvas.width=1240;canvas.height=1754;
  const ctx=canvas.getContext('2d',{alpha:false}),pages=[];
  const lines=[];
  for(const line of value.split(/\r?\n/)){
    const heading=/^#{1,6}\s/.test(line);
    ctx.font=heading?'bold 33px sans-serif':'27px sans-serif';
    for(const s of wrap(ctx,line.replace(/^#{1,6}\s+/,''),1060))lines.push({s,heading});
    if(!line.trim())lines.push({s:'',heading:false});
    if(lines.length>680)tooLong();
  }
  const count=Math.ceil(lines.length/34);
  for(let i=0;i<count;i++){
    ctx.fillStyle='#fff';ctx.fillRect(0,0,1240,1754);
    ctx.fillStyle='#066860';ctx.fillRect(90,70,1060,7);
    ctx.font='bold 35px sans-serif';print(ctx,title,90,145,1060,ar);
    for(const [index,{s,heading}] of lines.slice(i*34,i*34+34).entries()){
      ctx.fillStyle=heading?'#00645f':'#132b42';ctx.font=heading?'bold 33px sans-serif':'27px sans-serif';
      print(ctx,s,90,220+index*42,1060,ar);
    }
    ctx.font='23px sans-serif';ctx.fillStyle='#516376';
    print(ctx,'Lord Studio     /     '+(i+1)+'   ·   '+count,90,1690,1060,false);
    const jpeg=new Uint8Array(await (await encoded(canvas,'image/jpeg')).arrayBuffer());
    pages.push({width:1240,height:1754,w:595,h:842,jpeg});
  }
  return imagePDF(pages);
}

async function asGraphic(value,title,ar){
  const canvas=node('canvas');canvas.width=1080;canvas.height=1350;
  const ctx=canvas.getContext('2d',{alpha:false});
  ctx.fillStyle='#0d2638';ctx.fillRect(0,0,1080,1350);
  ctx.fillStyle='#6ce3c6';ctx.font='bold 24px sans-serif';print(ctx,'LORD   /   STUDIO',64,75,948,false);
  ctx.fillStyle='#fff';ctx.font='bold 52px sans-serif';
  const headings=wrap(ctx,title,944);
  if(headings.length>3)tooLong();
  headings.forEach((s,i)=>print(ctx,s,64,155+i*67,944,ar));
  const points=value.split(/\r?\n/).filter(s=>s.trim()).map(s=>s.replace(/^\s*(?:[-*•]|#{1,6})\s+/,''));
  if(points.length>6)tooLong();
  ctx.font='36px sans-serif';
  const blocks=points.map(s=>wrap(ctx,s,765));
  const start=150+67*headings.length;
  const extra=(1290-start-blocks.reduce((n,rows)=>n+rows.length*51+62,0))/blocks.length;
  if(extra<0)tooLong();
  let y=start;
  for(const [i,lines] of blocks.entries()){
    const height=lines.length*51+44+Math.min(extra,100);
    ctx.fillStyle='#f1f6f5';ctx.beginPath();ctx.roundRect(64,y,952,height,24);ctx.fill();
    const at=ar?934:146;
    ctx.fillStyle=i%2?'#ffca87':'#6ce3c6';ctx.beginPath();ctx.arc(at,y+height/2,42,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#0d2638';ctx.font='bold 35px sans-serif';ctx.textAlign='center';ctx.fillText(String(i+1).padStart(2,'0'),at,y+height/2+12);
    ctx.font='36px sans-serif';
    lines.forEach((s,j)=>print(ctx,s,ar?96:218,y+(height-lines.length*51)/2+38+j*51,765,ar));
    y+=height+18;
  }
  return encoded(canvas,'image/png');
}

export async function convert({value,title,format,ar,request,signal,csv=false}){
  check(value);check(title,90);
  if(format==='html')return new Blob([asWeb(value,title,ar)],{type:'text/html;charset=utf-8'});
  if(format==='pdf')return asPDF(value,title,ar);
  if(format==='png')return asGraphic(value,title,ar);
  if(!Object.hasOwn(media,format))throw Error('invalid');
  if(format==='wav')check(value,1800);
  const body=format==='pptx'?asDeck(value,title):format==='xlsx'?asSheet(value,ar,csv):value;
  check(body);
  const language=/\p{Script=Arabic}/u.test(value)?'ar':'en';
  const {base64}=await request('/api/lord',{action:'transform',format,body,...(format==='wav'?{language}:{})},signal);
  const raw=atob(base64),bytes=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
  return new Blob([bytes],{type:media[format]});
}

export function transformButton({value,title,format,ar,request,current=()=>true}){
  const t=(a,b)=>ar?a:b;
  const launcher=node('button',t('تحويل · Transform','Transform'),'transform-launch');
  launcher.type='button';launcher.setAttribute('aria-haspopup','dialog');
  launcher.onclick=()=>{
    if(!current()||!launcher.isConnected)return;
    const dialog=node('dialog',undefined,'transform-dialog');
    const heading=node('h2',t('تحويل النتيجة','Transform result'));
    dialog.setAttribute('aria-label',heading.textContent);
    const cancel=node('button',t('إغلاق','Close')),header=node('header');
    header.append(heading,cancel);
    const name=node('input'),editor=node('textarea'),choices=node('div',undefined,'transform-options');
    const original=sourceText(read(value),read(format),ar);
    // Never use a private prompt as the automatic title in the exported file.
    name.value=original.match(/^#{1,6}\s+([^\r\n]{1,90})$/m)?.[1]||'Lord AI';
    if(typeof title==='function'&&read(title))name.value=read(title).slice(0,90).toWellFormed();
    name.maxLength=90;name.dir=editor.dir='auto';editor.value=original;editor.rows=7;
    const nameLabel=node('label',t('عنوان الصفحة أو التصميم أو العرض','Page, graphic or presentation title'));
    const editLabel=node('label',t('راجع النص أو عدّله قبل التحويل','Review or edit the text before conversion'));
    nameLabel.append(name);editLabel.append(editor);
    const status=node('p',''),counter=node('small'),audio=node('small');
    status.setAttribute('role','status');
    const details=node('small',t('PDF مصوّر حتى ٢٠ صفحة. الإنفوجرافيك حتى ٦ نقاط قصيرة، كل نقطة في سطر. تُنشأ ملفات Office والصوت على خادم لورد، والباقي على جهازك. لا تتغير النتيجة الأصلية.','Image PDF up to 20 pages. Use up to six short lines for the infographic. Office and audio exports run on the Lord server. Other formats run on this device. The original result stays unchanged.'));
    const controller=new AbortController();
    let supported=[],busy=false;
    const origin=launcher.closest('dialog');
    const active=()=>dialog.open&&current()&&launcher.isConnected&&(!origin||origin.open);
    const recording=node('button',t('تسجيل صوتي · WAV','Voice recording · WAV'));
    const csvOption=node('label'),csv=node('input'),shape=node('span');
    csv.type='checkbox';csvOption.className='sheet-detection';csvOption.append(csv,shape);
    let lastTable;
    const refresh=()=>{
      if(lastTable!==editor.value){
        lastTable=editor.value;
        const match=nativeApp()?null:csvShape(lastTable);
        csvOption.hidden=!match;
        csv.checked=!!match?.numeric;
        shape.textContent=match?t('تقسيم CSV في Excel إلى '+match.columns+' أعمدة و'+match.rows+' صفوف مع العناوين',
          'Split CSV in Excel into '+match.columns+' columns and '+match.rows+' rows including headers'):'';
      }
      csv.disabled=busy;
      const size=editor.value.length;
      counter.textContent=size.toLocaleString(ar?'ar-EG':'en-US')+' / 64,000';
      const ready=supported.includes(/\p{Script=Arabic}/u.test(editor.value)?'ar':'en');
      recording.hidden=nativeApp()||!ready;
      audio.textContent=nativeApp()?t('استخدم المتصفح لتنزيل جميع الصيغ المتاحة.','Use the browser to download all available formats.'):ready?t('التسجيل حتى ١٨٠٠ حرف.','Record up to 1,800 characters.'):
        t('التسجيل غير متاح لهذه اللغة على الخادم حاليًا.','Recording is currently unavailable on this server for this language.');
      for(const button of choices.children)button.disabled=busy;
      editor.readOnly=name.readOnly=busy;
    };
    const buttons=[['pdf','PDF'],['docx','Word'],['xlsx','Excel'],['pptx','PowerPoint'],['html',t('صفحة ويب','Web page')],['png',t('إنفوجرافيك','Infographic')],['wav',recording.textContent]];
    for(const [target,label] of buttons){
      if(nativeApp()&&(!window.LordFileSave||!['pdf','png','docx'].includes(target)))continue;
      const button=target==='wav'?recording:node('button',label);
      button.type='button';button.dataset.format=target;
      button.onclick=async()=>{
        if(!active()||busy)return;
        busy=true;refresh();status.textContent=t('جارٍ التجهيز…','Preparing…');
        try{
          const blob=await convert({value:editor.value,title:name.value.trim()||'Lord AI',format:target,ar,request,signal:controller.signal,csv:!csvOption.hidden&&csv.checked});
          if(!active())return;
          if(!await saveBlob(blob,'Lord-AI.'+target,active)){status.textContent='';return}
          if(!active())return;
          status.textContent=t('الملف جاهز للتنزيل','File prepared for download')+' · '+label;
        }catch(e){
          if(!active())return;
          status.textContent=e.message==='too_large'?t('المحتوى أكبر من مساحة الصيغة. اختصره أو قسّمه ثم أعد المحاولة.','This content exceeds the format limit. Shorten it or split it into parts.'):
            e.message==='empty'?t('اختر نصًا للتحويل أولًا.','Select some text to convert first.'):
            t('تعذّر إنشاء الملف. راجع التنسيق وأعد المحاولة.','Could not create the file. Check the format and try again.');
        }finally{busy=false;refresh()}
      };
      choices.append(button);
    }
    dialog.append(header,nameLabel,editLabel,counter,details,csvOption,choices,audio,status);
    cancel.onclick=()=>dialog.close();
    editor.oninput=()=>{status.textContent='';refresh()};
    const watch=new MutationObserver(()=>{if(!active())dialog.close()});
    dialog.onclose=()=>{watch.disconnect();controller.abort();dialog.remove()};
    document.body.append(dialog);dialog.showModal();refresh();
    watch.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open']});
    if(!nativeApp())request('/api/lord',{action:'transformSupport'},controller.signal).then(r=>{
      if(active()){supported=r.audio;refresh()}
    }).catch(()=>{});
  };
  return launcher;
}
