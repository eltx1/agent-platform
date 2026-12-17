import {resolveAgentFormat} from './agent-intent.js';
import {readCsv} from './agent-csv.js';

const $=id=>document.getElementById(id);
const icons={
  draftIdea:'M5 3h10l4 4v14H5z M14 3v5h5 M9 12h6m-6 4h4',
  reconcileTool:'M3 4h18v16H3z M3 9h18M9 9v11 M13 14l2 2 3-4',
  siteIdea:'M3 4h18v16H3z M3 9h18M7 6.5h.2M10 6.5h.2M7 13h5m-5 3h9',
  compareTool:'M3 7h17l-4-4m4 14H3l4 4M7 11l-4-4m13 6 4 4'
};
function icon(name){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  const line=document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  line.setAttribute('d',icons[name]);svg.append(line);return svg;
}

async function readFile(file){
  if(file.size>24000||!file.name.match(/\.(csv|md|txt)$/i))throw Error('invalid_file');
  let content;
  try{content=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());}
  catch{throw Error('invalid_file');}
  if(!content.trim())throw Error('invalid_file');
  return {name:file.name,content};
}

function columnsOf(file){
  if(!file.name.match(/\.csv$/i))throw Error('invalid_csv');
  let headers;
  try{headers=readCsv(file.content)[0].map(value=>value.trim());}catch{throw Error('invalid_csv');}
  if(headers.length>256||new Set(headers.map(h=>h.toLowerCase())).size!==headers.length)throw Error('invalid_columns');
  return headers;
}

export function agentComposer({state,lang,changeTool,translate}){
  let files=[],previous=null,view={},revision=0,slot=null,loading=false,pending=null,failedFile=null,priorDraft=null;
  const tr=(ar,en)=>lang()==='ar'?ar:en;
  function clear(){
    revision++;files=[];previous=null;pending=null;slot=null;loading=false;failedFile=null;priorDraft=null;
    $('agentFile').multiple=true;$('agentFile').accept='.csv,.md,.txt';
    $('agentFile').value='';$('agentFormat').value='auto';
    $('agentIncludeSource').checked=$('agentIncludeFile').checked=false;
    $('keyColumn').replaceChildren();$('amountColumn').replaceChildren();
    $('agentError').hidden=true;$('agentError').textContent='';
  }
  function error(err){
    $('agentError').textContent=translate(err.message);
    $('agentError').hidden=false;
    if(failedFile&&view.tool!=='reconcile'){
      const dismiss=document.createElement('button');dismiss.type='button';
      dismiss.textContent=tr('المتابعة بدون المرفق','Continue without upload');
      dismiss.onclick=()=>{failedFile=null;$('agentError').hidden=true;$('prompt').focus();};
      $('agentError').append(' ',dismiss);
    }
  }
  function follow(job){
    previous={id:job.id,title:job.title,format:job.format};
  }
  function inferColumns(pair){
    const [first,second]=pair.map(columnsOf);
    const choices=first.filter(h=>second.includes(h));
    if(choices.length<2)throw Error('invalid_columns');
    const likely=(pattern)=>choices.find(h=>pattern.test(h))||'';
    const amount=likely(/(?:^|[\s_-])(amount|total|revenue|earnings|sales|net|cost|balance|value|price|المبلغ|مبلغ|قيمة|القيمة|ربح|الإيراد|الأرباح|الإيرادات|إيرادات)(?:$|[\s_-])/i);
    const key=likely(/^(?:id|key|domain|website|sku|site|publisher|invoice|رقم|الكود|الموقع|الناشر|المعرف|المعرّف|الدومين)$|[ _-]id$/i);
    for(const [id,value] of [['keyColumn',key||choices.find(c=>c!==amount)],['amountColumn',amount||choices.find(c=>c!==(key||choices[0]))]]){
      $(id).replaceChildren(...choices.map(c=>new Option(c,c)));
      $(id).value=value;
    }
  }
  function updateIntent(){
    const prompt=$('prompt').value;
    const matchRequest=/(?:مطابق[ةه]|راجع|قارن|طابق|مقارن[ةه]|فروق|فرق).{0,32}(?:كشفين|الكشفين|الملفين|ملفين|تقريرين|التقريرين)|(?:compare|reconcile|match).{0,32}(?:files|reports|statements|csvs)/iu.test(prompt);
    $('offerReconcile').hidden=!(view.agent&&!view.tool&&!previous&&!view.source&&matchRequest&&(!files.length||/\.csv$/i.test(files[0]?.name)));
    if(!view.agent||view.tool)return;
    const requested=$('agentFormat').value;
    const auto=resolveAgentFormat(prompt,'auto',state().agentExtended,previous?.format);
    const labels={txt:tr('مستند','Document'),csv:tr('جدول','Spreadsheet'),site:tr('صفحة ويب','Web page')};
    const label=labels[requested==='auto'?auto:requested];
    $('autoFormat').textContent=tr('تلقائي','Auto')+(prompt.trim()?' · '+labels[auto]:'');
    $('formatHint').textContent=requested==='auto'?(prompt.trim()?label:tr('تلقائي','Auto')):label;
    $('agentFormat').title=tr('تغيير شكل النتيجة','Change result type')+' · '+label;
  }
  function drawFiles(){
    const pair=view.tool==='reconcile';
    const single=view.agent&&!view.tool&&files[0];
    $('workspaceStarters').hidden=!view.agent||Boolean(view.tool||previous||view.source||files.length);
    updateIntent();
    $('agentFiles').hidden=!single;
    $('agentFiles').replaceChildren();
    if(single){
      const remove=document.createElement('button');
      remove.type='button';remove.textContent='×';
      remove.setAttribute('aria-label',tr('إزالة الملف','Remove file'));
      remove.onclick=()=>{files=[];revision++;loading=false;$('agentFile').value='';drawFiles();$('attachTask').focus();};
      const name=document.createElement('bdi');name.textContent=files[0].name;
      $('agentFiles').append(name,remove);
    }
    $('agentIncludeFile').disabled=Boolean(single);
    if(single)$('agentIncludeFile').checked=false;
    $('columnFields').hidden=!pair||!files[0]||!files[1];
    for(const [i,id] of ['firstFile','secondFile'].entries()){
      $(id).textContent=(i?tr('الكشف الثاني','Second file'):tr('الكشف الأول','First file'))+'  ·  '+(files[i]?.name||tr('اختر CSV','Choose CSV'));
      $(id).classList.toggle('has-file',Boolean(files[i]));
    }
    $('taskPrivacy').textContent=single?tr('المرفق هيتبعت للموديل عند التنفيذ.','The model receives this file when you run the task.'):
      pair?tr('المطابقة على السيرفر بدون إرسال للموديل.','Compared on our server without a model call.'):
      view.agent&&!view.tool&&!state().agentReady?tr('تقدر تحفظ مسودة لحد ما الاتصال يرجع.','Offline · You can still save drafts.'):
      tr('خاص بحسابك','Private to you');
  }
  function choose(index){
    slot=index;
    const input=$('agentFile');
    input.value='';input.accept=index===null?'.csv,.md,.txt':'.csv';
    input.multiple=index===null;input.click();
  }
  async function addFiles(list,index){
    if(!list.length||!view.agent||view.tool==='compare')return;
    const ticket=++revision;
    $('agentError').hidden=true;
    loading=true;failedFile=null;
    const target=index??(files[0]?1:0);
    try{
      if(list.length>2)throw Error('file_count');
      const incoming=await Promise.all(list.map(readFile));
      if(ticket!==revision)return;
      if(incoming.length===2||view.tool==='reconcile'){
        if(previous||view.source)throw Error('file_count');
        const pair=incoming.length===2?incoming:[...files];
        if(incoming.length===1)pair[target]=incoming[0];
        if(pair[0]&&pair[1])inferColumns(pair);
        else columnsOf(pair.find(Boolean));
        if(view.tool!=='reconcile')rememberDraft();
        files=pair;
        if(view.tool!=='reconcile')changeTool('reconcile',true);
      }else{
        if(!state().agentExtended)throw Error('offline');
        files=incoming;
      }
    }catch(err){
      if(ticket!==revision)return;
      // A rejected replacement must never silently reuse an old attachment.
      if(view.tool==='reconcile'&&list.length===1)files[target]=undefined;
      else files=[];
      $('agentIncludeFile').checked=false;failedFile=err;pending=null;error(err);
    }finally{
      if(ticket===revision){
        loading=false;$('agentFile').value='';drawFiles();
      }
    }
  }
  function rememberDraft(){
    priorDraft={files:[...files],title:$('prompt').value,format:$('agentFormat').value};
  }
  function back(){
    const restore=priorDraft;
    clear();
    if(restore){
      files=restore.files;$('prompt').value=restore.title;$('agentFormat').value=restore.format;
    }else $('prompt').value='';
  }
  $('offerReconcile').onclick=()=>{rememberDraft();changeTool('reconcile',true);};
  $('attachTask').onclick=()=>choose(null);
  $('firstFile').onclick=()=>choose(0);
  $('secondFile').onclick=()=>choose(1);
  $('agentFile').onchange=event=>addFiles([...event.target.files],slot);
  $('removeReference').onclick=()=>{previous=null;revision++;loading=false;render(view);$('prompt').focus();};
  $('agentFormat').onchange=updateIntent;
  $('prompt').addEventListener('input',updateIntent);
  const form=$('workForm');
  form.addEventListener('change',event=>{
    if(!loading&&['agentFormat','agentIncludeSource','agentIncludeFile','keyColumn','amountColumn'].includes(event.target.id))revision++;
  });
  form.addEventListener('dragover',event=>{
    if(view.agent&&view.tool!=='compare'&&event.dataTransfer.types.includes('Files'))event.preventDefault();
  });
  form.addEventListener('drop',event=>{
    if(!view.agent||view.tool==='compare'||!event.dataTransfer.files.length)return;
    event.preventDefault();addFiles([...event.dataTransfer.files],null);
  });
  form.addEventListener('keydown',event=>{
    if((event.ctrlKey||event.metaKey)&&event.key==='Enter'&&!event.isComposing&&!$('submit').disabled){
      event.preventDefault();form.requestSubmit($('submit'));
    }
  });
  function render(next){
    view=next;
    const {agent,tool,source,sourceFile}=view;
    const main=agent&&!tool,match=agent&&tool==='reconcile',cmp=agent&&tool==='compare';
    const {agentReady,agentExtended,user}=state();
    const extended=main&&agentExtended;
    $('desk').classList.toggle('tool-mode',!!(agent&&tool));
    $('agentRunOptions').hidden=!extended;
    $('agentContextOptions').hidden=!(extended&&source);
    $('agentFileOption').hidden=!sourceFile;
    $('agentSourceLabel').textContent=tr('ضمّ الرسالة المحددة وردّها','Include selected message and reply');
    $('agentFileLabel').textContent=tr('ضمّ الملف ','Include file ')+(sourceFile||'');
    $('agentFormatLabel').textContent=tr('شكل النتيجة','Result type');
    $('agentSiteFormat').textContent=tr('صفحة ويب + ZIP','Website + ZIP');
    $('agentReference').hidden=!(main&&previous);
    $('agentReference').firstElementChild.textContent=previous?tr('متابعة · ','Follow-up · ')+previous.title:'';
    $('removeReference').setAttribute('aria-label',tr('إزالة المرجع','Remove reference'));
    $('attachTask').lastElementChild.textContent=tr('إرفاق','Attach');
    $('attachTask').setAttribute('aria-label',tr('إرفاق ملف','Attach a file'));
    $('attachTask').title=tr('ملف نصي أو كشفين CSV، حتى ٢٤ كيلوبايت لكل ملف','TXT, MD or CSV, or two CSVs · up to 24 KB each');
    $('reconcileFields').hidden=!match;
    $('keyLabel').textContent=tr('طابق الصفوف حسب','Match rows by');
    $('amountLabel').textContent=tr('قارن إجمالي','Compare totals for');
    $('reconcileNote').textContent=tr('اختار كشفين CSV بنفس أسماء الأعمدة، لحد ٢٤ كيلوبايت لكل كشف. بنجمع الصفوف المتكررة ونحسب الفرق بطرح الأول من الثاني.','Use CSVs with matching column names, up to 24 KB each. Repeated keys are summed. Difference = second minus first.');
    $('offerReconcile').textContent=tr('ارفق كشفين لمطابقة المبالغ وحساب الفروق','Attach two CSVs to reconcile amounts and calculate differences');
    $('workspaceStarterTitle').textContent=tr('أفكار وأدوات','Ideas and tools');
    const examples={
      draftIdea:[tr('خطة عمل','Action plan'),tr('رتّب الأولويات','Prioritize notes')],
      reconcileTool:[tr('راجع كشفين','Reconcile files'),tr('طابق الأرقام','Check totals')],
      siteIdea:[tr('صمّم صفحة','Create a page'),tr('معاينة وملف ZIP','Preview and ZIP')],
      compareTool:[tr('قارن قائمتين','Compare lists'),tr('اكتشف التغييرات','Find changes')]
    };
    for(const [id,[label,caption]] of Object.entries(examples)){
      const name=document.createElement('span'),subtitle=document.createElement('small');
      subtitle.textContent=caption;name.append(label,subtitle);
      $(id).replaceChildren(icon(id),name);
    }
    $('siteIdea').hidden=!agentExtended;
    $('workspaceStarterActions').classList.toggle('compact',!agentExtended);
    $('agentMode').textContent=tr('الوكيل','Agent');$('chatMode').textContent=tr('الدردشة','Chat');
    $('threadRail').setAttribute('aria-label',tr('المحادثات','Conversations'));
    $('workspaceModes').setAttribute('aria-label',tr('طريقة العمل','Workspace modes'));
    $('promptLabel').textContent=cmp?tr('اسم المقارنة','Comparison name'):match?tr('اسم المراجعة','Report name'):main?tr('وصف المهمة','Task instructions'):tr('رسالتك','Your message');
    $('promptLabel').classList.toggle('sr',main);
    $('saveTask').hidden=!(main&&agentReady);
    $('saveTask').lastElementChild.textContent=$('saveTask').title=tr('حفظ مسودة','Save draft');
    $('saveTask').setAttribute('aria-label',$('saveTask').title);
    $('freeTool').hidden=!(cmp||match);
    $('freeTool').textContent=tr('رجوع','Back');
    $('visibility').hidden=agent;
    $('agentFoot').hidden=!agent;
    const m=user?.membership;
    $('taskMeter').textContent=m?((m.agentPeriod==='day'?tr('متاح اليوم ','Tasks left today '):tr('المتبقي هذا الشهر ','Tasks left this month '))+
      new Intl.NumberFormat(lang()).format(Math.max(0,m.agent-m.agentUsed))+
      (m.agentDaily==null?'':tr(' · متاح اليوم ',' · Left today ')+Math.max(0,Math.min(m.agent-m.agentUsed,m.agentDaily-m.agentDailyUsed)))):'';
    if(agent){
      $('heading').textContent=cmp?tr('مقارنة قائمتين','Compare lists'):match?tr('مراجعة كشفين','Reconcile files'):previous?tr('نكمل على النتيجة؟','What should change?'):translate('heading');
      $('prompt').placeholder=tool?tr('اسم للمهمة','Name this task'):previous?tr('اكتب التعديلات اللي محتاجها…','Describe your changes…'):tr('اكتب المهمة هنا…','Describe your task…');
      $('submit').textContent=cmp?tr('قارن','Compare'):match?tr('راجع الكشفين','Reconcile'):agentReady?tr('ابدأ المهمة','Run task'):tr('حفظ مسودة','Save draft');
    }
    drawFiles();
  }
  function payload(title,run){
    if(loading)throw Error('file_wait');
    if(failedFile)throw failedFile;
    const pair=view.tool==='reconcile';
    if(pair&&(!files[0]||!files[1]))throw Error('file_pair');
    const data=pair?{title,left:files[0],right:files[1],key:$('keyColumn').value,amount:$('amountColumn').value}:
      {mode:'agent',title,run,sourceEntry:view.source,previous:previous?.id,
        includeSource:Boolean(view.source&&$('agentIncludeSource').checked),
        includeAttachment:Boolean(view.source&&view.sourceFile&&$('agentIncludeFile').checked),
        format:$('agentFormat').value,file:files[0]};
    const signature=JSON.stringify(data);
    if(pending?.signature!==signature)pending={signature,id:crypto.randomUUID()};
    return {path:pair?'/api/agent/reconcile':'/api/work',data:{...data,requestId:pending.id},revision};
  }
  return {render,clear,back,follow,error,payload,changed:ticket=>ticket!==revision,hasFiles:()=>files.length>0};
}
