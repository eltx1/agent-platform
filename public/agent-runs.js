import {rating} from './quality-rating.js';
import {transformButton} from './transform.js';
import {studioDraft} from './studio-preview.js';
import {appTargetFromTask} from './studio-targets.js';
import {citationReview,reportText,sourceLabel} from './research-evidence.js';
import {taskSpace} from './task-space.js';
import {reportAnswer} from './report-answer.js';
const labels={
  list:['مهامي','My tasks'],detail:['المحادثة','Conversation'],back:['كل المهام','All tasks'],
  you:['أنت','You'],earlier:['الرسائل السابقة','Earlier messages'],next:['الرجوع للرد','Back to reply'],
  openTask:['افتح المهمة','Open task'],answerActions:['خيارات الرد','Response actions'],
  close:['إغلاق','Close'],refresh:['تحديث','Refresh'],more:['عرض مهام أقدم','Show older tasks'],
  empty:['هتلاقي مهامك هنا أول ما تبدأ أو تحفظ مسودة.','Start a task or save a draft to see it here.'],
  showPrompt:['عرض الطلب بالكامل','Show full request'],hidePrompt:['اختصر الطلب','Collapse request'],
  loading:['جارٍ التحميل…','Loading…'],failed:['فشلت المهمة','Task failed'],refreshError:['تعذّر التحديث. جرّب مرة تانية.','Could not refresh. Please try again.'],
  source:['المحادثة الأصلية','Source conversation'],archived:['مؤرشفة','Archived'],previous:['المهمة السابقة','Previous task'],
  timeline:['سجل المهمة','Task timeline'],start:['تشغيل المهمة','Run task'],
  cancel:['إلغاء قبل التنفيذ','Cancel before execution'],offline:['تقدر تشغّل المسودة لما يتفعّل الوكيل.','You can run this draft when the agent is available.'],
  queued:['في الانتظار','Queued'],running:['قيد التنفيذ','Running'],cancelled:['أُلغيت قبل التنفيذ','Cancelled before execution'],
  paused:['متوقفة','Paused'],draft:['مسودة','Draft'],complete:['اكتملت','Completed'],uncertain:['تحتاج مراجعة','Needs review'],
  'privacy-wait':['الإيجنت متوقف لحماية خصوصيتك. اقفل البيانات الحساسة واستأنف الإيجنت من المتصفح الخاص عشان تكمل المهمة.','Your agent is paused for privacy. Close sensitive pages, then resume the agent from your private browser to continue.'],
  capacity:['المهمة محفوظة ومستنية موارد متاحة. هتبدأ تلقائيًا من غير خصم إضافي.','Waiting for capacity. Your task will start automatically without another quota charge.'],
  maintenance:['المهمة محفوظة. هتكمل تلقائيًا لما التشغيل يرجع.','Your task is saved and will continue when service resumes.'],
  turn:['المهمة مستنية دورها في الطابور.','Waiting for a free task slot.'],
  pending:['تقدر ترجع للمحادثة من «مهامي» في أي وقت.','You can come back to this conversation in My tasks.'],
  working:['بجهّز الرد…','Preparing a response…'],waiting:['مستني دورك…','Waiting to start…'],
  review:['تعذّر تأكيد النتيجة. احتفظنا بمعرّف المهمة للمراجعة ولم نكرر التنفيذ تلقائيًا.','We couldn’t confirm the result. The task ID is saved for review. We have not retried it automatically.'],
  reference:['معرّف المهمة','Task ID'],referenceMessage:['الرسالة المحددة مرفقة كمرجع','Selected message included as reference'],
  files:['ملفّا المقارنة','Source files'],attachment:['الملف المرجعي','Reference attachment'],restored:['أُعيدت حصة هذه المهمة إلى رصيد فترة الحجز.','The reserved task was returned to its original quota period.'],
  daily_task_cap:['استهلكت حصة المهام اليوم. راجع موعد التجديد في الباقات.','Daily task limit reached. Check Plans for the reset time.'],
  token_cap:['التوكنات مش كافية. راجع الباقات وكمّل لما يتوفر رصيد.','Not enough tokens. Check Plans and resume when more are available.'],
  monthly_cap:['استهلكت حصة المهام لهذا الشهر.','Monthly task limit reached.'],
  cannot_cancel:['بدأ التنفيذ بالفعل.','This task has already started.'],actionError:['تعذّر تأكيد الإجراء. حدّث حالة المهمة.','Could not confirm this action. Refresh the task status.'],
  print:['طباعة أو حفظ PDF','Print / Save PDF'],
  download:['نزّل الملف','Download file'],copy:['نسخ','Copy'],copied:['تم النسخ','Copied'],
  copyError:['تعذّر النسخ. حدّد النص وانسخه يدويًا.','Could not copy. Select the text and copy it manually.'],
  followUp:['افتح المحرر الكامل لإضافة ملف أو تغيير الصيغة','Open full composer to attach files or change format'],
  reply:['اكتب متابعة للرد…','Ask a follow-up…'],send:['إرسال المتابعة','Send follow-up'],
  sending:['جارٍ إرسال المتابعة…','Sending follow-up…'],quota:['المتابعة بتستهلك من رصيد الباقة.','Follow-ups use your plan allowance.'],
  sendError:['تعذّر تأكيد الإرسال. راجع «مهامي» قبل تعديل الطلب.','Couldn’t confirm delivery. Check My tasks before editing the request.'],
  too_large:['الرد كبير على المتابعة. ابدأ مهمة جديدة بالجزء المطلوب.','This reply is too long to include. Start a new task with the relevant section.'],
  not_found:['المهمة السابقة لم تعد متاحة.','The previous task is no longer available.'],
  website:['افتح معاينة الصفحة','Open website preview'],
  inputRows:['صفوف الملف الأصلي','Source rows'],outputRows:['صفوف النتيجة','Result rows'],columns:['الأعمدة','Columns'],
  preview:['معاينة الجدول','Table preview'],partial:['المعاينة مختصرة. نزّل الملف لعرض الجدول كاملًا.','Showing a sample. Download the file for the full table.'],
  comparison:['نتيجة المطابقة','Reconciliation'],key:['المعرّف','Key'],amount:['المبلغ','Amount'],
  left_total:['إجمالي الملف الأول','First total'],right_total:['إجمالي الملف الثاني','Second total'],delta:['الفرق','Difference'],
  deltaNote:['الفرق يساوي إجمالي الملف الثاني ناقص إجمالي الأول.','Difference is the second total minus the first.'],
  left_rows:['صفوف الأول','First rows'],right_rows:['صفوف الثاني','Second rows'],reason:['السبب','Reason'],
  matched:['متطابق','Matched'],amount_changed:['فرق في المبلغ','Amount changed'],
  left_only:['في الملف الأول فقط','First file only'],right_only:['في الملف الثاني فقط','Second file only'],
  duplicates:['معرّفات متكررة جمعنا قيمها','Repeated keys summed before comparison']
};

// Only event codes are sent to the member. Never display raw gateway data,
// browser arguments, page contents or reasoning as progress messages.
const milestones={
  'task-review':['طلب موافقة على المهمة','Task approval requested'],
  'page-review':['طلب موافقة لفتح الصفحة','Permission requested to open the page'],
  'page-released':['أُرسل طلب فتح الصفحة','Page open request sent'],
  'page-read':['وصل نص الصفحة','Page text received'],
  'page-analysis':['بدأ تحليل الصفحة','Page analysis started'],
  'agent-request':['بدأ الإيجنت معالجة الطلب','Agent started processing a request'],
  'agent-response':['وصل رد للإيجنت','Agent received a response'],
  'browser-tab-loaded':['تأكد انتقال التبويب للرابط المطلوب','Tab reached the requested address'],
  'browser-tab-open':['فتح الإيجنت تبويبًا فارغًا','Agent opened a blank tab'],
  'browser-read':['طلب الإيجنت قراءة من المتصفح','Agent requested a browser read'],
  'browser-review':['طلب موافقة على خطوة بالمتصفح','Browser step submitted for approval'],
  'browser-released':['أُرسلت الخطوة المعتمدة للإيجنت','Approved step sent back to the agent'],
  'browser-blocked':['توقفت الخطوة بسبب صلاحيات المتصفح','Browser permissions blocked the step'],
  'repository-list':['استعرض الإيجنت ملفات المستودع','Agent listed repository files'],
  'repository-read':['قرأ الإيجنت ملف من المستودع','Agent read a repository file'],
  'repository-stage':['جهّز الإيجنت تعديل للمراجعة','Agent staged an edit for review'],
  'repository-restore':['تراجع الإيجنت عن تعديل مقترح','Agent discarded a proposed edit'],
  approved:['وافقت على الطلب','You approved the request'],
  declined:['رفضت الطلب','You declined the request'],
  expired:['انتهت مهلة الموافقة','Approval window closed']
};

async function sha256(input){
  const bytes=await crypto.subtle.digest('SHA-256',input);
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}

// Bind a portable receipt to the exact UTF-8 answer the owner can see. A
// cleaned, edited or truncated result cannot inherit an earlier receipt.
// Export no answer, quotes, model identifiers, tool details or private IDs.
export async function verifiedReceipt(job){
  const v=job?.verification;
  if(job?.state!=='complete'||v?.passed!==true||typeof job.result!=='string'||!job.result.trim()||
     !Array.isArray(v.checks)||!v.checks.length||!v.checks.every(x=>x===true)||
     !Number.isSafeInteger(v.checkedAt)||v.checkedAt<1||v.checkedAt>8640000000000000||
     !/^[a-f0-9]{64}$/.test(v.resultSha256)||!globalThis.crypto?.subtle)return;
  const hash=await sha256(new TextEncoder().encode(job.result));
  if(hash!==v.resultSha256)return;
  const evidence={},e=v.evidence||{};
  for(const key of ['json','arithmetic','browser','viewport','responsiveGrid','internalButton','reusedCell','noTools','agentNoTools'])
    if(e[key]===true)evidence[key]=true;
  for(const key of ['rows','columns','sections','studioPages','wordTarget','whitespaceWordCount'])
    if(Number.isSafeInteger(e[key])&&e[key]>=0)evidence[key]=e[key];
  if(e.python==='done')evidence.python='done';
  if(e.codeReview==='static')evidence.codeReview='static';
  if(['xlsx','docx','index.html'].includes(e.file))evidence.file=e.file;
  const receipt={version:1,scope:'result-text-utf8',sha256:hash,checkedAt:new Date(v.checkedAt).toISOString(),
    passedChecks:v.checks.length,repaired:v.repaired===true,evidence};
  if(Array.isArray(v.spans)&&v.spans.length===v.checks.length&&v.spans.every(pair=>Array.isArray(pair)&&
      pair.length===2&&pair.every(Number.isSafeInteger)&&pair[0]>=0&&pair[1]>0&&pair[0]+pair[1]<=job.result.length))
    receipt.checkSpansUtf16=v.spans;
  return receipt;
}

// The last attempt can resume from a saved response without dispatching.
// Expose only measured, non-overlapping intervals for this attempt.
export function attemptDurations({phases,events=[],activity=[]}){
  const {attempt,sent,returned,reviewed}=phases;
  const queued=events.filter(e=>e.state==='queued'&&e.created<=attempt).at(-1)?.created;
  const elapsed=(a,b)=>Number.isSafeInteger(a)&&Number.isSafeInteger(b)&&a>=0&&b>=a?b-a:null;
  // During deployment an older server may only have a short activity log.
  const start=Object.hasOwn(phases,'admitted')?phases.admitted:activity?.length<80?
    activity.find(e=>e.created>=sent&&e.created<=returned&&['agent-request','page-analysis'].includes(e.kind))?.created:null;
  const roundTrip=elapsed(sent,returned),before=elapsed(sent,start),after=elapsed(start,returned);
  const split=roundTrip!=null&&before!=null&&after!=null;
  return {queue:elapsed(queued,attempt),dispatch:elapsed(attempt,sent),
    beforeModel:split?before:null,execution:split?after:null,broker:split?null:roundTrip,
    checks:elapsed(returned,reviewed)};
}

function element(tag,text,cls){
  const node=document.createElement(tag);
  if(text!==undefined)node.textContent=text;
  if(cls)node.className=cls;
  return node;
}

function icon(name){
  const paths={
    back:'M20 12H4m7-7-7 7 7 7',close:'M6 6l12 12M18 6 6 18',
    refresh:'M20 5v5h-5M4 19v-5h5M20 10a8 8 0 0 0-15-2M4 14a8 8 0 0 0 15 2',
    download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',copy:'M9 9h11v12H9zM5 16H3V3h12v2',
    followUp:'M14 4h6v6m0-6-6 6M10 20H4v-6m0 6 6-6',send:'M12 20V4m-7 7 7-7 7 7',
    next:'M4 12h16m-7 7 7-7-7-7',website:'M14 4h6v6m0-6L10 14M9 5H4v15h15v-5',
    print:'M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zM17 11h1',
    file:'M6 2h8l5 5v15H5V2zM14 2v6h5M9 12h6M9 16h5',
    check:'M4 12l5 5L20 6',chevron:'m6 9 6 6 6-6',clock:'M12 6v6l4 2M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0'
  };
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  const path=document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  svg.classList.add('run-icon','icon-'+name);
  path.setAttribute('d',paths[name]);svg.append(path);
  return svg;
}

// All model output is text. Only a small set of presentation markers can create elements.
function documentView(text){
  const article=element('article',undefined,'run-document');
  article.dir='auto';
  const lines=text.split(/\r\n?|\n/);
  // Bound DOM size for long, densely formatted output without discarding any text.
  if(lines.length>1200){article.textContent=text;return article;}
  function inline(parent,value){
    let offset=0;
    for(const m of value.matchAll(/\*\*([^*\n]+)\*\*|`([^`\n]+)`/g)){
      parent.append(value.slice(offset,m.index),element(m[1]?'strong':'code',m[1]||m[2]));
      offset=m.index+m[0].length;
    }
    parent.append(value.slice(offset));
  }
  // Render simple Markdown tables as data, without interpreting HTML or URLs.
  const cells=line=>line.trim().replace(/^\||\|$/g,'').split('|').map(x=>x.trim());
  let list=null,paragraph=null;
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    const item=/^\s*(?:[-*+•]|([0-9٠-٩]{1,5})[.)])\s+(.+)$/.exec(line);
    if(item){
      const kind=item[1]?'ol':'ul';
      if(list?.localName!==kind){
        list=element(kind);list.dir='auto';article.append(list);
      }
      const li=element('li');li.dir='auto';
      if(item[1])li.value=Number(item[1].replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-0x660)));
      inline(li,item[2]);list.append(li);paragraph=null;continue;
    }
    list=null;
    if(!line.trim()){paragraph=null;continue;}
    if(line.includes('|')&&lines[i+1]?.includes('|')){
      const columns=cells(line),rule=cells(lines[i+1]);
      if(columns.length>1&&columns.length<=20&&columns.length===rule.length&&rule.every(x=>/^:?-{3,}:?$/.test(x))){
        const wrap=element('div',undefined,'run-grid'),table=element('table');
        wrap.tabIndex=0;table.dir='auto';wrap.append(table);
        const add=(row,values,header=false)=>{
          for(const value of values){
            const cell=element(header?'th':'td');
            if(header)cell.scope='col';
            cell.dir='auto';inline(cell,value);row.append(cell);
          }
        };
        add(table.createTHead().insertRow(),columns,true);
        const body=table.createTBody();
        i++;
        while(lines[i+1]?.includes('|')){
          const values=cells(lines[i+1]);
          if(values.length!==columns.length)break;
          add(body.insertRow(),values);i++;
        }
        article.append(wrap);paragraph=null;continue;
      }
    }
    if(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)){
      article.append(element('hr'));paragraph=null;continue;
    }
    const quote=/^>\s+(.+)$/.exec(line);
    if(quote){
      const block=element('blockquote');block.dir='auto';inline(block,quote[1]);article.append(block);
      paragraph=null;continue;
    }
    if(/^\s*```/.test(line)){
      const start=++i;
      while(i<lines.length&&!/^\s*```\s*$/.test(lines[i]))i++;
      const pre=element('pre',lines.slice(start,i).join('\n'));
      pre.dir='ltr';article.append(pre);paragraph=null;continue;
    }
    const title=/^#{1,6}\s+(.+)$/.exec(line);
    if(title){
      const h=element('h4');h.dir='auto';inline(h,title[1]);article.append(h);paragraph=null;continue;
    }
    if(paragraph)paragraph.append('\n');
    else{paragraph=element('p');paragraph.dir='auto';article.append(paragraph);}
    inline(paragraph,line);
  }
  return article;
}

// Only one complete, explicitly labelled block can be offered for review.
// Nothing is inferred from inline prose and this never executes a response.
export function pythonSnippet(result){
  if(typeof result!=='string'||result.length>64000)return null;
  const lines=result.replaceAll('\r\n','\n').split('\n');
  const edges=[];
  for(let i=0;i<lines.length;i++)if(/^\s*(?:```|~~~)/.test(lines[i]))edges.push(i);
  if(edges.length!==2||!/^```(?:py|python3?)[ \t]*$/i.test(lines[edges[0]])||
     !/^```[ \t]*$/.test(lines[edges[1]]))return null;
  const code=lines.slice(edges[0]+1,edges[1]).join('\n');
  return code.trim()&&code.length<=12000&&new TextEncoder().encode(code).length<=24000&&code.isWellFormed()&&
    !/[\u0000\r\u202a-\u202e\u2066-\u2069]/u.test(code)?code:null;
}

export function agentRuns({prepareTask,updateRecentTask,preparePageRead,capabilities=()=>({}),review,editResult,request,lang,owner,enabled,reload,refreshUsage,report,openSource,followUp,canFollowUp=()=>true}){
  const dialog=element('dialog',undefined,'agent-runs');
  const heading=element('h2');
  heading.id='agentRunHeading';heading.tabIndex=-1;
  dialog.setAttribute('aria-labelledby',heading.id);
  const header=element('div',undefined,'dialog-head');
  const content=element('div',undefined,'run-content');
  const footer=element('div',undefined,'run-footer');
  const status=element('p',undefined,'run-status muted');
  status.setAttribute('role','status');
  const back=button('',()=>open(),'run-icon-button');
  const nextReply=button('',()=>open(later.at(-1),later.slice(0,-1)),'run-icon-button');
  const reloadButton=button('',()=>refresh(),'run-icon-button');
  const close=button('',()=>dialog.close(),'run-icon-button');
  back.append(icon('back'));nextReply.append(icon('next'));reloadButton.append(icon('refresh'));close.append(icon('close'));
  header.append(back,heading,nextReply,reloadButton,close);
  const announcement=element('span',undefined,'sr');
  announcement.setAttribute('role','status');
  const filters=element('div',undefined,'run-filters'),tools=element('div',undefined,'run-sections');
  dialog.append(header,filters,status,content,footer,announcement);
  document.body.append(dialog);

  let failedReads=0;
  let selected=null,session=null,language='',version=0,next=null,rows=[],detail=null,timer=null;
  // Only keep already-viewed turns in memory and only for the signed-in owner.
  let earlier=[],later=[],draftOwner=null;
  const drafts=new Map();
  function checkOwner(){
    if(draftOwner!==owner()){draftOwner=owner();drafts.clear();earlier=[];later=[];}
  }
  const tr=(ar,en)=>lang()==='ar'?ar:en;
  const t=key=>labels[key]?.[lang()==='ar'?0:1]??key;
  const active=state=>state==='queued'||state==='running';
  const current=ticket=>dialog.open&&owner()===session&&ticket===version;
  const number=n=>new Intl.NumberFormat(lang()).format(n);

  const space=taskSpace({lang,tr,state:t,request,capabilities,artifactPreview,refreshUsage,
    voiceState:(key,language)=>labels[key]?.[language==='ar'?0:1]??key,
    voiceEvent:(e,language)=>Object.hasOwn(milestones,e.kind)?milestones[e.kind][language==='ar'?0:1]:null,
    milestone:e=>Object.hasOwn(milestones,e.kind)?milestones[e.kind][lang()==='ar'?0:1]:null,
    get:()=>dialog.open&&session===owner()?detail:null,stream:()=>feed?.id===selected?feed.text:'',
    controls:()=>content.querySelector('.work-controls textarea,.run-reply textarea')||footer.querySelector('.run-reply textarea')});
  const search=element('input');search.type='search';search.maxLength=128;
  const queue=element('small',undefined,'muted');
  queue.hidden=true;
  filters.append(search,tools,queue);
  let group='all',term='',debounce,badgeTimer,badgeOwner,badgeEpoch=0,unread=0,interventions=0;
  let approvals=0,nextDeadline;
  const rootButton=document.getElementById('runsButton');
  const alertStatus=element('span',undefined,'sr');
  alertStatus.setAttribute('role','status');
  rootButton?.after(alertStatus);
  function renderBadge(){
    if(!rootButton)return;
    if(approvals)rootButton.dataset.alerts='!';
    else if(unread)rootButton.dataset.alerts=String(Math.min(unread,99));
    else delete rootButton.dataset.alerts;
    const important=interventions?tr(' · محتاجة تدخل ',' · Action needed ')+number(interventions):'';
    const deadline=approvals&&nextDeadline?tr('قرار مطلوب قبل ','Decision needed by ')+new Date(nextDeadline).toLocaleString(lang()):'';
    const description=[deadline,unread?tr('إشعارات غير مقروءة ','Unread notifications ')+number(unread)+important:''].filter(Boolean).join(' · ');
    rootButton.setAttribute('aria-description',description);
    if(alertStatus.textContent!==description)alertStatus.textContent=description;
    const attention=tools.querySelector('[data-group=attention]');
    if(attention)attention.textContent=tr('تحتاج تدخلك','Needs attention')+(interventions?tr(' · جديد ',' · New ')+number(interventions):'');
    const alerts=tools.querySelector('[data-group=alerts]');
    if(alerts)alerts.textContent=tr('الإشعارات','Notifications')+(unread?' · '+number(unread):'');
    const decisions=tools.querySelector('[data-group=approvals]');
    if(decisions)decisions.textContent=tr('موافقات مطلوبة','Needs approval')+(approvals?' · '+number(approvals):'');
  }
  async function checkBadge(){
    const user=owner(),epoch=++badgeEpoch;
    let reminderIn=Infinity;
    clearTimeout(badgeTimer);
    if(badgeOwner!==user){unread=interventions=approvals=0;nextDeadline=null;badgeOwner=user;renderBadge()}
    if(!user||document.hidden||!rootButton)return;
    try{
      const r=await request('/api/agent/center',{view:'badge'});
      if(owner()!==user||epoch!==badgeEpoch)return;
      if(Number.isSafeInteger(r.unread)){
        unread=r.unread;
        if(Number.isSafeInteger(r.reminderIn))reminderIn=r.reminderIn;
        interventions=Number.isSafeInteger(r.interventions)?r.interventions:0;
        approvals=Number.isSafeInteger(r.approvals)?r.approvals:0;
        nextDeadline=Number.isSafeInteger(r.nextDeadline)?r.nextDeadline:null;
        renderBadge();
      }
    }catch{} // A badge failure cannot disrupt the active task.
    if(epoch===badgeEpoch&&user===owner()){
      const delay=nextDeadline>Date.now()?Math.min(20000,Math.max(1000,nextDeadline-Date.now()+1)):20000;
      badgeTimer=setTimeout(checkBadge,Math.min(delay,Math.max(1000,reminderIn)));
    }
  }
  function centerFilters(){
    filters.hidden=!!selected;
    if(selected)return;
    search.placeholder=tr('ابحث في كل المهام','Search all tasks');search.setAttribute('aria-label',search.placeholder);
    search.value=term;
    tools.replaceChildren();
    for(const [key,ar,en] of [['all','الكل','All'],['attention','تحتاج تدخلك','Needs attention'],['active','جارية','Active'],['paused','متوقفة','Paused'],
        ['failed','فشلت','Failed'],
        ['complete','مكتملة','Completed'],['verified','اجتازت المراجعة','Passed review'],['draft','مسودات','Drafts'],['alerts','الإشعارات','Notifications'],
        ['approvals','موافقات مطلوبة','Needs approval'],['unread','غير مقروءة','Unread'],['reminders','التذكيرات','Reminders']]){
      const node=button(tr(ar,en),async()=>{
        clearTimeout(debounce);term=search.value.trim();group=key;
        for(const b of tools.children)b.setAttribute('aria-pressed',String(b.dataset.group===key));
        queue.hidden=true;rows=[];next=null;drawList();
        content.scrollTop=0;await refresh();
      });
      node.dataset.group=key;
      node.setAttribute('aria-pressed',String(group===key));tools.append(node);
    }
    renderBadge();
  }
  search.oninput=()=>{
    clearTimeout(debounce);
    debounce=setTimeout(()=>{if(dialog.open&&!selected&&session===owner()){term=search.value.trim();void refresh()}},240);
  };
  function button(label,fn,cls){
    const node=element('button',label,cls);
    node.type='button';
    node.onclick=async()=>{
      if(!session||owner()!==session)return;
      node.disabled=true;
      try{await fn();}catch(e){report(e);}finally{node.disabled=false;}
    };
    return node;
  }
  function stop(){clearTimeout(timer);timer=null;}
  let feed;
  function disconnect(){
    clearTimeout(feed?.activityTimer);
    feed?.source.close();
    if(feed?.text){
      feed.text='';
      paintPreview();
    }
    feed=null;
  }
  function paintPreview(){
    const node=content.querySelector('.run-current .run-delta');
    if(!node||!feed||feed.id!==selected||owner()!==session)return;
    const stick=content.scrollHeight-content.scrollTop-content.clientHeight<90;
    node.textContent=feed.text?(lang()==='ar'?'مسودة أثناء التنفيذ':'Draft in progress')+'\n'+feed.text:'';
    node.hidden=!feed.text;space.draft();
    if(stick)content.scrollTop=content.scrollHeight;
  }
  function live(job){
    const attempt=job.control?.attempt;
    if(!window.EventSource||document.hidden||job.state!=='running'||!attempt){disconnect();return}
    if(feed?.id===job.id&&feed.attempt===attempt)return;
    disconnect();
    const activityOnly=job.format&&job.format!=='txt';
    const source=new EventSource('/api/agent/stream?id='+encodeURIComponent(job.id)+
      '&attempt='+attempt+(activityOnly?'&activityOnly=1':''));
    const entry=feed={id:job.id,attempt,source,text:''};
    const visible=()=>feed===entry&&owner()===session&&dialog.open&&!document.hidden&&selected===job.id;
    // Coalesce bursts, including updates received while fetching the actual
    // review. No event payload can add an approval button or set its target.
    function syncActivity(){
      if(!visible()||entry.activityTimer)return;
      if(entry.updating){entry.pending=true;return}
      entry.activityTimer=setTimeout(async()=>{
        entry.activityTimer=null;
        if(!visible())return;
        entry.updating=true;
        try{await refresh()}finally{
          entry.updating=false;
          if(entry.pending){entry.pending=false;syncActivity()}
        }
      },60);
    }
    source.onopen=syncActivity;
    source.addEventListener('activity',e=>{
      if(!visible())return;
      let data;
      try{data=JSON.parse(e.data)}catch{return}
      if(data?.attempt===attempt)syncActivity();
    });
    source.onmessage=e=>{
      if(!visible())return source.close();
      const packet=JSON.parse(e.data);
      if(packet.type==='close'){disconnect();void refresh();return}
      if(activityOnly||packet.type!=='text'||packet.at!==entry.text.length||typeof packet.delta!=='string')return disconnect();
      entry.text+=packet.delta;
      paintPreview();
    };
    source.onerror=()=>{source.close();if(feed===entry)disconnect()};
  }
  function schedule(){
    stop();
    const pending=selected?active(detail?.state):['alerts','unread','approvals','active','attention','reminders'].includes(group)||rows.some(row=>active(row.state)||row.review);
    if(!dialog.open||document.hidden||!pending||(!selected&&rows.length>20))return;
    if(failedReads>=3){disconnect();return}
    timer=setTimeout(()=>refresh(),failedReads?3000*failedReads:selected?(detail?.state==='queued'&&!detail?.waitingFor?.match(/^(maintenance|capacity|privacy-wait)$/)&&Date.now()-detail.created<6000?360:2000):4000);
  }
  function labelHeader(){
    centerFilters();
    heading.textContent=t(selected?'detail':'list');
    dialog.setAttribute('data-view',selected?'conversation':'list');
    back.hidden=!selected;
    nextReply.hidden=!later.length;
    for(const [control,label] of [[back,'back'],[nextReply,'next'],[reloadButton,'refresh'],[close,'close']]){
      control.title=t(label);control.setAttribute('aria-label',t(label));
    }
  }
  function time(stamp,precise=false){
    const date=new Date(stamp);
    const options={year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'};
    if(precise)options.second='2-digit';
    const el=element('time',date.toLocaleString(lang(),options),'meta');
    el.dateTime=date.toISOString();return el;
  }
  function badge(state){
    return element('span',t(state),'run-badge is-'+state);
  }
  // Keep the editor outside the live list. Polls can move an intervention,
  // but saving still targets the exact notice and previous reminder shown.
  let reminderDialog;
  function editReminder({id,title,notice,reminderAt,reminderMinutes}){
    if(reminderDialog||!dialog.open||selected)return;
    const user=session,editor=reminderDialog=element('dialog');
    const caption=element('h2',tr('تذكير داخل لورد','In-app reminder'));
    caption.id='reminderHeading';editor.setAttribute('aria-labelledby',caption.id);
    const task=element('strong',title);task.dir='auto';task.style.overflowWrap='anywhere';
    const note=element('p',tr('هنفكّرك لما تفتح لورد لو حالة المهمة متغيّرتش. مفيش استئناف تلقائي.',
      'You’ll see a reminder in Lord if this task still needs you. It won’t resume automatically.'));
    const minutes=element('input'),label=element('label',tr('بعد كام دقيقة؟','Remind me in minutes'));
    minutes.type='number';minutes.min='1';minutes.max=String(reminderMinutes);minutes.required=true;
    minutes.inputMode='numeric';label.append(minutes);
    const buttons=element('div',undefined,'actions');
    const valid=()=>editor.open&&dialog.open&&!selected&&session===user&&owner()===user;
    async function save(cancel){
      if(!valid()||!cancel&&!minutes.reportValidity())return;
      for(const b of buttons.children)b.disabled=true;
      try{
        const result=await request('/api/agent/center',{id,notice,reminderAt,
          ...(cancel?{view:'cancel-reminder'}:{view:'remind',minutes:minutes.valueAsNumber})});
        if(!valid())return;
        editor.close();
        await Promise.all([checkBadge(),refresh()]);
        if(!dialog.open||selected||session!==user||owner()!==user)return;
        status.textContent=result.cancelled?tr('اتلغى التذكير.','Reminder cancelled.'):
          result.scheduled?tr('هنفكّرك في ','Reminder set for ')+new Date(result.scheduled).toLocaleString(lang()):
            tr('اتغيرت حالة المهمة أو التذكير. راجع القائمة.','The task or reminder changed. Check the list.');
      }catch{
        if(valid()){
          note.setAttribute('role','alert');
          note.textContent=tr('تعذر تأكيد الحفظ. اقفل النافذة وحدّث التذكيرات قبل المحاولة تاني.',
            'Save unconfirmed. Close this dialog and refresh Reminders before trying again.');
        }
      }finally{for(const b of buttons.children)b.disabled=false}
    }
    if(reminderMinutes>0)buttons.append(button(tr('حفظ التذكير','Save reminder'),()=>save(false)));
    else label.hidden=true;
    if(reminderAt)buttons.append(button(tr('إلغاء التذكير','Cancel reminder'),()=>save(true)));
    buttons.append(button(t('close'),()=>editor.close()));
    editor.append(caption,task,note,label,buttons);
    editor.onclose=()=>{editor.remove();if(reminderDialog===editor)reminderDialog=null};
    document.body.append(editor);editor.showModal();
  }
  function drawList(){
    const list=element('ul',undefined,'run-list');
    const focusId=document.activeElement?.dataset.runId;
    const lanes={
      primary:tr('مساحة العمل الأساسية','Main workspace'),
      independent:tr('نص مستقل في مساحة منفصلة','Isolated text task'),
      text:tr('نص مرشح للتوازي حسب الرصيد والسعة','Text task · parallelism depends on balance and capacity'),
      shared:tr('تنتظر مساحة العمل الأساسية','Waiting for the main workspace'),
      capacity:tr('تنتظر موارد الخادم','Waiting for server capacity'),
      privacy:tr('راجع المتصفح الخاص لاستئناف الإيجنت','Check the private browser to resume the agent')
    };
    let focused;
    for(const [index,row] of rows.entries()){
      const li=element('li'),link=button('',async()=>{
        if(!link.isConnected||!rows.some(r=>r.id===row.id&&r.notice===row.notice&&r.reminderAt===row.reminderAt))return;
        if(row.unread)request('/api/agent/center',{view:'seen',id:row.id,notice:row.notice,...(row.reminderAt?{reminderAt:row.reminderAt}:{})}).then(checkBadge).catch(()=>{});
        if(row.review==='task'){dialog.close();return review()}
        return open(row.id);
      },'run-title');
      const title=element('strong',row.title),state=badge(row.state),stamp=time(['alerts','unread','approvals','attention','failed'].includes(group)?row.stamp:row.created);
      if(row.review){
        state.textContent=tr('موافقة مطلوبة','Approval needed');
        if(Number.isSafeInteger(row.reviewExpires)){
          stamp.textContent=tr('القرار قبل ','Decide by ')+new Date(row.reviewExpires).toLocaleTimeString(lang());
          stamp.dateTime=new Date(row.reviewExpires).toISOString();
        }
      }
      else if(row.verified)state.textContent=tr('اجتازت المراجعة','Passed review');
      else if(group==='active'&&Object.hasOwn(lanes,row.lane))stamp.textContent+=' · '+lanes[row.lane];
      if(row.reminderAt){
        stamp.textContent=tr('تذكير · ','Reminder · ')+new Date(row.reminderAt).toLocaleString(lang());
        stamp.dateTime=new Date(row.reminderAt).toISOString();
      }
      if(row.unread){link.classList.add('run-unread');stamp.textContent=tr('جديد · ','New · ')+stamp.textContent}
      title.dir='auto';title.id='run-title-'+index;
      state.id='run-state-'+index;stamp.id='run-time-'+index;
      link.setAttribute('aria-labelledby',title.id);
      link.setAttribute('aria-describedby',state.id+' '+stamp.id);
      link.dataset.runId=row.id;
      if(row.id===focusId)focused=link;
      link.append(title,state,stamp);li.append(link);list.append(li);
      if(!row.review&&(row.reminderMinutes>0||row.reminderAt)&&
          ['alerts','unread','reminders','attention','paused','failed'].includes(group)){
        const edit=button(row.reminderAt?tr('تعديل التذكير','Edit reminder'):tr('فكّرني بعدين','Remind me later'),
          ()=>edit.isConnected&&editReminder(row),'run-open-space');
        edit.setAttribute('aria-describedby',title.id);li.append(edit);
      }
    }
    content.replaceChildren(rows.length?list:element('p',term||group!=='all'?tr('مفيش نتائج هنا حاليًا.','No matching tasks right now.'):t('empty'),'empty'));
    const done=rows.filter(r=>r.unread&&!r.review&&r.state==='complete').slice(0,20);
    if(done.length&&['alerts','unread'].includes(group)){
      const receipts=done.map(({id,notice})=>({id,notice}));
      content.prepend(button(tr('تحديد إشعارات المهام المكتملة كمقروءة','Mark completed notices as read')+' · '+number(done.length),async()=>{
        const user=session;
        await request('/api/agent/center',{view:'seen-completed',receipts});
        if(user!==owner()||!dialog.open||selected)return;
        await Promise.all([checkBadge(),refresh()]);
      },'run-more'));
    }
    if(next)content.append(button(t('more'),()=>refresh(true),'run-more'));
    focused?.focus({preventScroll:true});
  }
  async function action(path,id){
    const user=session;
    stop();
    let failure;
    try{const response=await request(path,{id});if(response?.review&&owner()===user){dialog.close();await review();return}}catch(e){failure=e;}
    if(!dialog.open||session!==user||owner()!==user||selected!==id)return;
    await refresh();
    if(session!==user||owner()!==user)return;
    if(failure&&selected===id){
      status.textContent=t(['token_cap','monthly_cap','daily_task_cap','offline','cannot_cancel'].includes(failure.message)?failure.message:'actionError');
    }
    await reload();
  }
  function summaryView(summary){
    const section=element('section',undefined,'run-comparison');
    const totals=element('dl');
    for(const [label,value] of [['left_total',summary.leftTotal],['right_total',summary.rightTotal],['delta',summary.delta]]){
      const part=element('div'),amount=element('dd',value);
      amount.dir='ltr';part.append(element('dt',t(label)),amount);totals.append(part);
    }
    const counts=element('ul');
    for(const [label,count] of [['matched',summary.matched],['amount_changed',summary.changed],['left_only',summary.leftOnly],['right_only',summary.rightOnly]]){
      const li=element('li');li.append(element('b',number(count)),t(label));counts.append(li);
    }
    const mapping=element('p',undefined,'muted');
    mapping.append(t('key')+' · ',element('bdi',summary.key),'  /  '+t('amount')+' · ',element('bdi',summary.amount));
    section.append(mapping,totals,element('p',t('deltaNote'),'muted'),counts);
    if(summary.duplicates)section.append(element('p',t('duplicates')+' · '+number(summary.duplicates),'muted'));
    return section;
  }
  function tableView(job){
    const wrap=element('div',undefined,'run-grid');
    wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label',t('preview'));
    const table=element('table');
    if(job.summary)table.className='run-differences';
    const head=table.createTHead(),body=table.createTBody();
    for(const [i,row] of job.preview.entries()){
      const line=(i===0?head:body).insertRow();
      // Put the key, difference and explanation first on small screens.
      const columns=job.summary?[0,5,6,3,4,1,2]:row.keys();
      for(const j of columns){
        const value=row[j];
        const translate=job.summary&&(i===0||j===6)&&Object.hasOwn(labels,value);
        const cell=element(i===0?'th':'td');
        const text=element('bdi',translate?t(value):value);
        if(!i)cell.scope='col';
        if(/^[+-]?[0-9٠-٩]/.test(value))text.dir='ltr';
        cell.append(text);line.append(cell);
      }
    }
    wrap.append(table);return wrap;
  }
  function resultApp(job){
    if(job.format!=='txt'||!job.result||!/^\s*(?:\{|\x60{3}(?:json|lord-app))/i.test(job.result))return null;
    const draft=studioDraft(job.result);
    return draft.category==='app'?JSON.parse(draft.body):null;
  }
  function artifactPreview(job){
    const block=element('section',undefined,'run-artifact');
    const site=job.format==='site',csv=job.format==='csv';
    if(job.summary)block.append(element('h4',t('comparison')),summaryView(job.summary));
    if(job.csv){
      const {before,after,columns}=job.csv;
      const facts=[[t('outputRows'),after],[t('columns'),columns]];
      if(before!=null)facts.unshift([t('inputRows'),before]);
      block.append(element('p',facts.map(([text,value])=>text+' '+number(value)).join(' · '),'muted'));
    }
    const app=resultApp(job);
    if(app){
      const card=element('div',undefined,'run-site run-app');
      const kind=app.pages?tr('تطبيق متعدد الصفحات','Multi-page app'):{ledger:tr('لوحة مالية','Profit dashboard'),calculator:tr('حاسبة','Calculator'),
        tasks:tr('قائمة مهام','Task list'),register:tr('سجل مخصص','Custom register')}[app.app];
      const name=element('h4',app.title),info=element('p',(app.pages?[app.home,...app.pages.map(p=>p.title)]:[...app.columns,app.unit]).filter(Boolean).join(' · '));
      name.dir=info.dir='auto';
      const source=element('details');
      source.append(element('summary',tr('تعريف التطبيق الأصلي','Original app definition')),element('pre',job.result,'run-document'));
      card.append(element('strong','Lord Studio · '+kind),name,info,source);
      block.append(card);
    }else if(site){
      // Render the validated description as plain text. Open the page only via the private preview endpoint.
      const raw=job.result.trim();
      const spec=JSON.parse(raw.match(/^```(?:json)?([\s\S]*)```$/i)?.[1]??raw);
      const card=element('div',undefined,'run-site');
      card.dir=spec.language==='ar'?'rtl':'ltr';card.lang=spec.language;
      card.append(element('strong',spec.brand),element('h4',spec.title),element('p',spec.summary));
      block.append(card);
    }else if(csv&&job.preview?.length){
      block.append(tableView(job));
      if(job.preview.length-1<job.csv?.after||job.preview[0].length<job.csv?.columns){
        block.append(element('p',t('partial'),'muted'));
      }
    }else{
      const article=csv?element('pre',job.result,'run-document'):documentView(job.result);
      article.dir='auto';block.append(article);
    }
    return block;
  }
  function resultView(job,prior=false){
    const block=element('section',undefined,'run-output');
    const assets=element('div',undefined,'run-assets');
    assets.setAttribute('role','group');assets.setAttribute('aria-label',t('answerActions'));
    const site=job.format==='site',csv=job.format==='csv';
    const query=new URLSearchParams({id:job.id});
    function download(ext,office=false){
      const label=office?(csv?'Excel':'Word'):t('download');
      const link=element('a');
      link.title=label+' (.'+ext+')';link.setAttribute('aria-label',link.title);
      link.append(icon(office?'file':'download'),element('bdi',office?label:ext.toUpperCase()));
      link.href='/api/agent/artifact?'+query+(office?'&as='+ext:'');
      link.download=site?'lord-ai-site.zip':'lord-ai-result.'+ext;
      return link;
    }
    if(site){
      const preview=element('a',t('website'),'run-preview');
      preview.href='/api/agent/site-preview?'+query;
      preview.target='_blank';preview.rel='noopener noreferrer';
      preview.prepend(icon('website'));assets.append(preview);
    }else{
      const copy=button(t('copy'),async()=>{
        try{
          await navigator.clipboard.writeText(job.result);
          copy.replaceChildren(icon('check'),t('copied'));
          setTimeout(()=>copy.replaceChildren(icon('copy'),t('copy')),2200);
        }catch{if(dialog.open&&selected===job.id&&owner()===session)status.textContent=t('copyError');}
      });
      copy.setAttribute('aria-live','polite');copy.prepend(icon('copy'));assets.append(copy);
    }
    assets.append(download(site?'zip':job.format));
    if(job.state==='complete'&&job.title?.startsWith('Lord Translator DOCX ')&&job.result){
      import('./lord-apps.js').then(({translatedDownload})=>{
        const box=translatedDownload(job,tr);
        if(box&&assets.isConnected)assets.append(box);
      }).catch(()=>{});
    }
    if(job.office&&!site)assets.append(download(csv?'xlsx':'docx',true));
    if(job.result){
      const ar=lang()==='ar',sources=job.control?.sources;
      const value=sources?.length&&job.format==='txt'?reportText(job.result,sources,citationReview(job.result,sources),ar):job.result;
      assets.append(transformButton({value,format:job.format,ar,request,current:()=>dialog.open&&session===owner()}));
      if(editResult&&resultApp(job)){
        assets.prepend(button(tr('فتح التطبيق','Open app'),()=>{dialog.close();return editResult(job.id)},'primary'));
      }else if(editResult&&job.format==='txt'&&job.title?.includes('\n\nReturn only JSON for Lord Studio. ')){
        const appBrief=job.title.split('\n\nReturn only JSON for Lord Studio. ')[0];
        assets.prepend(button(tr('جرّب قالبًا محليًا من وصفك','Try a local template from your brief'),()=>{
          if(owner()!==session)return;
          dialog.close();return editResult({appBrief,target:appTargetFromTask(job.title)||'auto'});
        }));
      }
    }
    if(editResult&&!job.summary)assets.append(button(lang()==='ar'?'تحرير أو مشاركة':'Edit or share',()=>{dialog.close();return editResult(job.id)}));
    if(editResult)assets.append(button(tr('حفظ كمهارة','Save as Skill'),()=>{dialog.close();return editResult(job.id,'skills')}));
    if(editResult&&!job.summary&&job.format==='txt'&&pythonSnippet(job.result)){
      assets.append(button(lang()==='ar'?'مراجعة في محرر Python':'Review in Python editor',()=>{
        if(owner()!==session)return;
        dialog.close();return editResult(job.id,'code');
      }));
    }
    block.append(...Array.from(artifactPreview(job).children));
    if(!site&&!csv&&typeof window.print==='function'){
      const print=button('',()=>window.print());
      print.title=t('print');print.setAttribute('aria-label',print.title);print.append(icon('print'),'PDF');
      assets.append(print);
    }
    if(!prior)block.append(assets);
    if(!prior&&job.state==='complete'&&job.result)block.append(rating(job,request,lang()==='ar'));
    if(job.id)block.append(reportAnswer(request,lang,job.id));
    return block;
  }
  function paintActivity(job){
    const updates=(job.activity??[]).filter(e=>Object.hasOwn(milestones,e.kind));
    const message=e=>milestones[e.kind][lang()==='ar'?0:1];
    const latest=content.querySelector('.run-live-step');
    const f=job.phases;
    const step=content.querySelector('.run-working');
    if(step&&f&&job.state==='running'&&!job.review){
      const admitted=updates.some(e=>e.created>=f.attempt&&['agent-request','page-analysis','page-released'].includes(e.kind));
      step.textContent=f.returned?tr('وصلت النتيجة وبدأ فحصها','Result received · checking output'):
        admitted?t('working'):f.sent?tr('أُرسلت المهمة لتجهيز مساحة العمل','Dispatched to the workspace'):tr('استلم العامل المهمة','Worker accepted the task');
    }
    latest.hidden=job.state!=='running'||!updates.length;
    latest.textContent=latest.hidden?'':message(updates.at(-1));
    const timeline=content.querySelector('.run-timeline');
    // Preflight decisions can share a millisecond with queue admission.
    // Keep execution events between running and completion on timestamp ties.
    const entries=[...job.events,...updates.map((e,i)=>({...e,
      preflight:e.kind==='task-review'||updates[i-1]?.kind==='task-review'&&['approved','declined','expired'].includes(e.kind)
    }))];
    const rank=e=>e.state==='draft'?0:e.preflight?1:e.state==='queued'?2:e.state==='running'?3:e.kind?4:5;
    entries.sort((a,b)=>a.created-b.created||rank(a)-rank(b));
    timeline.replaceChildren(...entries.map(e=>{
      const line=element('li',undefined,e.kind?'run-milestone':'');
      line.append(element('span',e.kind?message(e):t(e.state)),time(e.created,true));
      return line;
    }));
    announcement.textContent=latest.hidden?(content.querySelector('.run-limit-review')?.textContent||t(job.state)):latest.textContent;
  }
  function userMessage(job,prior=false){
    const user=element('section',undefined,'run-user');
    user.setAttribute('aria-label',t('you'));
    const prompt=element('p',job.title,'run-prompt');prompt.dir='auto';
    user.append(prompt);
    if(prior)return user;
    const lines=job.title.split(/\r\n?|\n/);
    if(job.title.length>220||lines.length>4){
      const appendix=lines.at(-1)?.startsWith('Return only JSON for Lord Studio. ')&&lines.at(-2)==='';
      const brief=appendix?lines.slice(0,-2):lines;
      const excerpt=Array.from(brief.slice(0,4).join('\n')).slice(0,205).join('')+'…';
      let expanded=Boolean(content.querySelector('.run-expand[aria-expanded=true]'));
      const toggle=button('',()=>{expanded=!expanded;paint();},'run-expand');
      prompt.id='runPrompt';toggle.setAttribute('aria-controls',prompt.id);
      function paint(){
        prompt.textContent=expanded?job.title:excerpt;
        toggle.textContent=t(expanded?'hidePrompt':'showPrompt');toggle.setAttribute('aria-expanded',String(expanded));
      }
      paint();user.append(toggle);
    }
    return user;
  }
  function references(job){
    const context=element('div',undefined,'run-context');
    if(job.source){
      const ref=!job.source.archived&&openSource
        ?button('',()=>{dialog.close();return openSource(job.source.thread,job.source.entry);})
        :element('p');
      ref.append(t('source')+' · ',element('bdi',job.source.title),job.source.archived?' · '+t('archived'):'');
      context.append(ref);
    }
    if(job.context?.previous)context.append(button(t('previous'),()=>open(job.context.previous,[...later,job.id])));
    if(job.context?.message&&!job.context.previous)context.append(element('p',t('referenceMessage')));
    if(job.control?.assistantTool){
      const tool=job.control.assistantTool;
      const label=tool==='web_search'?tr('بحث الويب','Web search'):tool==='web_fetch'?tr('قراءة صفحة','Page read'):tr('بدون أدوات','No tools');
      context.append(element('p',(job.control.assistantName||tr('نسخة سابقة من مساعد','Earlier assistant version'))+' · '+label));
    }else if(job.context?.attachment){
      const ref=element('p',t(job.summary?'files':'attachment')+' · ');
      ref.append(element('bdi',job.context.attachment));context.append(ref);
    }
    return context;
  }
  function assistantLabel(){
    const label=element('h3',undefined,'run-author');
    const mark=element('img');
    mark.src='/icon-192.png';mark.width=26;mark.height=26;mark.alt='';
    label.append(mark,element('bdi','Lord AI'));
    return label;
  }
  function previousTurns(job){
    // Only show turns from this open conversation, in the order confirmed
    // by the server's previous references. Older jobs still have full links.
    const history=element('details',undefined,'run-earlier');
    history.open=content.querySelector('.run-earlier')?.open??true;
    const label=element('summary');
    label.append(icon('chevron'),t('earlier'));
    history.append(label);
    const chain=[];
    let parent=job.context?.previous;
    for(const prior of earlier){
      if(!parent||prior.id!==parent||prior.state!=='complete')break;
      chain.unshift(prior);
      parent=prior.context?.previous;
    }
    for(const prior of chain){
      const entry=element('div',undefined,'run-past');
      entry.append(userMessage(prior,true),assistantLabel(),resultView(prior,true),
        button(t('openTask'),()=>open(prior.id,[...later,job.id]),'run-open-task'));
      history.append(entry);
    }
    return chain.length?history:null;
  }
  const canReply=job=>job?.state==='complete'&&!job.summary&&job.control?.assistantName!==null&&Boolean(followUp&&enabled()&&canFollowUp());
  function drawReply(job){
    footer.replaceChildren();
    if(!canReply(job))return;
    const user=session;
    const draft=drafts.get(job.id)??{text:'',busy:false};
    const form=element('form',undefined,'run-reply');
    const box=element('div',undefined,'run-field');
    const note=element('p',undefined,'run-reply-note');
    note.id='runReplyNote';note.setAttribute('role','status');
    const input=element('textarea');
    const custom=!!job.control?.assistantTool;
    input.value=draft.text;input.rows=1;input.maxLength=custom?950:2000;
    input.placeholder=t('reply');input.setAttribute('aria-label',t('reply'));
    input.setAttribute('aria-describedby',note.id);
    const selectedJob=()=>dialog.open&&user===session&&owner()===user&&selected===job.id;
    if(prepareTask)input.addEventListener('focus',event=>{
      if(selectedJob()&&!draft.busy&&canReply(detail)&&!/https:\/\//i.test(input.value))prepareTask(event);
    });
    const expand=button('',async()=>{
      if(!selectedJob()||draft.busy||!canReply(detail))return;
      if(await followUp(job,input.value)===false)return;
      if(selectedJob()){drafts.delete(job.id);dialog.close();}
    },'run-follow-up');
    expand.title=t('followUp');expand.setAttribute('aria-label',expand.title);expand.append(icon('followUp'));
    const send=element('button',undefined,'run-send');
    send.type='submit';send.title=t('send');send.setAttribute('aria-label',send.title);send.append(icon('send'));
    if(!custom)box.append(expand);
    box.append(input,send);form.append(box,note);footer.append(form);
    function paint(){
      input.dir=input.value?'auto':lang()==='ar'?'rtl':'ltr';
      input.readOnly=expand.disabled=draft.busy;
      send.disabled=draft.busy||!input.value.trim();
      const message=custom&&!draft.busy&&!draft.error?
        tr('المتابعة بنفس المساعد وملفاته، بدون أدوات. بتستهلك من حصتك.','Follow up with the same assistant and files, without tools. Uses your allowance.'):
        t(draft.busy?'sending':draft.error||'quota');
      if(note.textContent!==message)note.textContent=message;
      note.setAttribute('data-error',String(Boolean(draft.error)));
    }
    let continuation;
    if(job.control?.parts?.some(p=>p.replyLimitReached&&!job.control.team.includes(p.role))){
      continuation=button(lang()==='ar'?'تجهيز طلب استكمال الرد':'Draft a continuation',()=>{
        if(!selectedJob()||draft.busy||input.value||!canReply(detail))return;
        input.value=lang()==='ar'?'أكمل الإجابة من آخر جملة غير مكتملة فقط، من غير أدوات.':
          'Continue from the last incomplete sentence only. No tools.';
        input.dispatchEvent(new Event('input'));input.focus();
      });
      continuation.hidden=Boolean(input.value||draft.busy);
      form.prepend(continuation);
    }
    input.oninput=()=>{
      if(continuation)continuation.hidden=Boolean(input.value||draft.busy);
      draft.text=input.value;draft.error=null;
      if(draft.text||draft.request)drafts.set(job.id,draft);
      else drafts.delete(job.id);
      paint();
    };
    input.onkeydown=e=>{
      if(e.key!=='Enter'||e.isComposing||e.shiftKey||e.altKey)return;
      if(!e.ctrlKey&&!e.metaKey&&window.matchMedia('(pointer: coarse)').matches)return;
      e.preventDefault();
      if(!e.repeat&&!send.disabled)form.requestSubmit();
    };
    form.onsubmit=async event=>{
      event.preventDefault();
      const title=input.value.trim();
      if(!selectedJob()||!canReply(detail)||draft.busy||!title||title.length>input.maxLength)return;
      // Retain the receipt across connection loss and retries. A changed
      // prompt represents a different request to the existing task queue.
      if(draft.request?.title!==title)draft.request={title,requestId:crypto.randomUUID()};
      draft.text=input.value;draft.busy=true;draft.error=null;
      drafts.set(job.id,draft);paint();
      let result;
      try{
        result=custom?await request('/api/custom-agents',{action:'follow',previous:job.id,title,request:draft.request.requestId}):
          await request('/api/work',{mode:'agent',run:true,format:'auto',previous:job.id,...draft.request});
        if(!result?.id)throw Error('unexpected_reply');
      }catch(e){
        draft.busy=false;
        draft.error=['token_cap','monthly_cap','daily_task_cap','too_large','not_found'].includes(e.message)?e.message:'sendError';
        if(!selectedJob())return;
        if(e.message==='login'){dialog.close();return;}
        if(form.isConnected){paint();input.focus();}else drawReply(detail);
        return;
      }
      if(user!==owner()||drafts.get(job.id)!==draft)return;
      drafts.delete(job.id);
      try{
        if(selectedJob()){
          if(result.review){dialog.close();await review();}
          else await open(result.id,[],[job,...earlier].slice(0,3));
        }
        if(user===owner())await reload();
      }catch(e){if(user===owner())report(e);}
    };
    paint();
  }
  function taskOptions(job,answer){
    const c=job.control;
    if(!c)return;
    const canResume=c.canResume!==false&&(c.resumeLimit==null||c.resumes<c.resumeLimit);
    const tr=(ar,en)=>lang()==='ar'?ar:en;
    const limits=[];
    if(c.externalObservation){
      const effect={unknown:tr('غير معروف','Unknown'),confirmed:tr('تم التنفيذ','Completed'),absent:tr('لم يحدث','Did not happen')}[c.externalObservation.effect];
      answer.append(element('p',tr('آخر إفادة منك عن الإجراء الخارجي','Your last report on the external action')+' · '+effect+
        ' · '+new Date(c.externalObservation.recorded).toLocaleString(lang())+
        tr(' · دي إفادتك أنت، ومش هنكرر الإجراء عند الاستئناف.',' · Owner report only. Recovery will not repeat this action.'),'muted'));
    }
    if(c.checkpoint){
      const stage={draft:tr('المسودة','Draft'),requirements:tr('المتطلبات','Requirements'),
        checked:tr('فحص النتيجة','Output checks'),repair:tr('التصحيح','Correction')}[c.checkpoint.stage];
      answer.append(element('p',tr('آخر نقطة استعادة','Last checkpoint')+' · '+stage+' · '+new Date(c.checkpoint.saved).toLocaleString()));
    }
    const roles={coding:tr('البرمجة','Programming'),research:tr('البحث','Research'),data:tr('البيانات','Data'),marketing:tr('التسويق','Marketing')};
    if(c.team?.length)answer.append(element('p',tr('المشاركون','Contributors')+' · '+c.team.map(x=>roles[x]).join(' + ')));
    if(c.parts?.length){
      const labels={waiting:tr('بالانتظار','Waiting'),running:tr('قيد العمل','Running'),settled:tr('تأكيد الرد','Confirming'),
        cancelled:tr('مستبعد','Excluded'),quota:tr('الرصيد غير كافٍ','Balance too low'),limit:tr('بلغ الحد التقني للدور','Role capacity reached'),
        done:tr('اكتمل','Complete'),failed:tr('لم يكتمل','Incomplete')};
      const list=element('section',undefined,'run-approval');
      list.append(element('strong',tr('أجزاء الفريق','Parallel team')));
      if(['paused','uncertain'].includes(job.state)){
        const billed=c.parts.filter(p=>p.used>0&&['failed','settled','running'].includes(p.state));
        if(billed.length)list.append(element('p',tr(
          'اتسجّل استهلاك من غير نتيجة مؤكدة للأدوار دي. الاستئناف ممكن يستهلك توكنات جديدة للأجزاء الناقصة فقط وللدمج.',
          'Usage was recorded without a confirmed result for these roles. Resuming can use more tokens for unfinished parts and synthesis.'
        )+' '+billed.map(p=>roles[p.role]).join(' · ')));
      }
      for(const p of c.parts){
        const leader=!c.team.includes(p.role);
        const line=element('div',undefined,'suite-row');
        const name=roles[p.role]+(leader?tr(' (القائد)',' (lead)'):'');
        const stalled=['paused','uncertain','cancelled'].includes(job.state)&&['waiting','running','settled'].includes(p.state);
        line.append(element('strong',name+' · '+labels[stalled?'failed':p.state]));
        if(p.replyLimitReached)line.append(element('small',tr('بلغ حد الرد الفعلي · ','Effective reply limit reached · ')+number(p.replyLimitReached),'attention'));
        if(p.delivery&&Number.isSafeInteger(p.elapsedMs)){
          const method=p.delivery==='subagent'?tr('وكيل فرعي','Subagent'):p.delivery==='lead'?tr('دمج النتائج','Synthesis'):tr('جلسة مستقلة','Independent session');
          line.append(element('small',method+' · '+(p.elapsedMs/1000).toFixed(1)+tr(' ثانية',' s')));
        }
        if(p.focus)line.append(element('span',p.focus));
        line.append(element('small',tr('الاستهلاك ','Used ')+(p.used||0).toLocaleString()+
          (p.reserved?tr(' · محجوز أو غير مؤكد ',' · Reserved or unconfirmed ')+p.reserved.toLocaleString():'')+
          tr(' · الحد التقني ',' · Role capacity ')+p.limit.toLocaleString()+tr(' · حد الرد ',' · Reply limit ')+p.output.toLocaleString()));
        if(p.input)line.append(element('small',tr('تقدير الإدخال ','Estimated input ')+p.input.toLocaleString()+
          tr(' · المتاح ',' · Available ')+p.available.toLocaleString()));
        if(canResume&&['paused','uncertain'].includes(job.state)&&
           c.partLimits?.some(n=>n>p.limit)&&!['done','cancelled'].includes(p.state)){
          const label=element('label',tr('ميزانية الاستئناف · ','Resume budget · ')+name),select=element('select');
          for(const n of c.partLimits)if(n>=p.limit)select.add(new Option(n.toLocaleString(),String(n)));
          label.append(select);line.append(label);limits.push(select);
        }else limits.push(p.limit);
        if(!leader&&job.state==='running'&&!c.stopping&&['waiting','running'].includes(p.state)){
          const stop=button(tr('استبعاد ','Exclude ')+roles[p.role],async()=>{
            if(!dialog.open||selected!==job.id||session!==owner()||!stop.isConnected)return;
            if(!confirm(tr('هنستبعد الجزء ده ونطلب إيقافه. الاستخدام اللي تم ممكن يتحاسب.','Exclude this part and request a stop? Usage already incurred can still be billed.')))return;
            stop.disabled=true;
            try{
              const r=await request('/api/agent/control',{action:'stop',id:job.id,attempt:c.attempt,part:p.role});
              if(selected===job.id&&session===owner()&&r.excluded&&!r.stopped)
                status.textContent=tr('تم الاستبعاد، ولم يؤكد المحرك الإيقاف بعد.','Excluded. Native stop has not been confirmed.');
            }catch{
              if(selected===job.id&&session===owner())status.textContent=tr('اتغيّرت حالة الجزء. راجع النتيجة.','Part changed. Check its status.');
            }finally{
              if(selected===job.id&&session===owner())await refresh();
              stop.disabled=false;
            }
          },'run-cancel');
          line.append(stop);
        }
        list.append(line);
      }
      answer.append(list);
    }
    if(c.done?.length)answer.append(element('small',tr('آراء محفوظة','Saved assessments')+' · '+c.done.map(x=>roles[x]).join(' + ')));
    if(c.skill)answer.append(element('small',tr('المهارة','Skill')+' · '+c.skill));
    if(c.direction)answer.append(element('p',tr('آخر توجيه','Latest direction')+' · '+c.direction));
    if(c.sources?.length){
      const list=element('ol',undefined,'work-links');
      const review=job.state==='complete'&&job.result?citationReview(job.result,c.sources):null;
      for(const [n,item] of c.sources.entries()){
        const a=element('a',item.title),li=element('li');
        if(item.page&&item.url==='file:page/'+item.page){
          li.append(element('span',item.title+' · '+tr('صفحة ','Page ')+item.page));
        }else{
          if(!item.url.startsWith('https://'))continue;
          a.href=item.url;a.rel='noopener noreferrer';a.target='_blank';
          li.append(a,element('small',' · '+[item.date,item.checked&&tr('تاريخ البحث ','Retrieved ')+item.checked].filter(Boolean).join(' · ')));
        }
        li.append(element('small',sourceLabel(item,lang()==='ar')));
        if(review?.hits[n]?.length){
          const uses=element('details');
          uses.append(element('summary',tr('مواضع الإحالة في التقرير','Cited in the report')));
          for(const hit of review.hits[n]){
            const line=element('p',hit.line+' · '+hit.text);line.dir='auto';uses.append(line);
          }
          li.append(uses);
        }
        if(item.excerpt){
          const details=element('details'),body=element('p',item.excerpt);
          body.dir='auto';
          details.append(element('summary',tr('المقتطف المستخدم في التحليل','Excerpt used for analysis')),body);
          li.append(details);
        }
        list.append(li);
      }
      answer.append(element('strong',tr('مصادر البحث','Search sources')),list);
      if(review){
        answer.append(button(tr('تنزيل التقرير مع الأدلة','Download report with evidence'),()=>{
          const data=reportText(job.result,c.sources,review,lang()==='ar');
          const link=element('a');
          link.href=URL.createObjectURL(new Blob([data],{type:'text/plain;charset=utf-8'}));
          link.download='lord-research.txt';link.click();
          setTimeout(()=>URL.revokeObjectURL(link.href),30000);
        }));
        answer.append(element('small',tr('المصادر المُستشهد بها ','Sources cited ')+review.used+' / '+c.sources.length));
        if(review.disagreements?.length){
          const checks=element('details');
          checks.append(element('summary',tr('أرقام مختلفة تستحق المراجعة','Figures to reconcile')+' · '+review.disagreements.length),
            element('small',tr('قارن التعريف والفترة والنطاق. نعرض مثالًا لكل قيمة من مواقع مختلفة.','Check the definition, period and scope. One example per value from different sites.')));
          for(const group of review.disagreements){
            const values=element('ul');
            for(const item of group){
              const li=element('li'),a=element('a','['+(item.index+1)+'] '+[item.domain,item.date].filter(Boolean).join(' · '));
              const quote=element('q',item.quote);quote.dir='auto';
              const url=c.sources[item.index].url;
              if(url.startsWith('https://')){a.href=url;a.rel='noopener noreferrer';a.target='_blank'}
              li.append(a,' ',quote);values.append(li);
            }
            checks.append(values);
          }
          answer.append(checks);
        }
        if(review.quotes.length){
          const checks=element('details');
          checks.append(element('summary',tr('اقتباسات لم نجدها في المقتطفات','Quotes absent from cited excerpts')+' · '+review.quotes.length),
            element('small',tr('راجع النص الأصلي. قد يكون الاقتباس مترجمًا أو خارج المقتطف.','Check the original. A translation or text outside the excerpt may explain the difference.')));
          for(const h of review.quotes)checks.append(element('p',tr('سطر ','Line ')+h.line+' · ['+h.ids.join(', ')+'] · '+h.text));
          answer.append(checks);
        }
        if(review.numbers.length){
          const checks=element('details');
          checks.append(element('summary',tr('راجع الأرقام غير الموجودة في المقتطفات','Review figures absent from cited excerpts')+' · '+review.numbers.length),
            element('small',tr('المقارنة حرفية. قد تكون القيم محسوبة أو مذكورة في جزء آخر من المصدر.','Literal comparison only. Figures may be calculated or appear elsewhere in the source.')));
          for(const h of review.numbers)checks.append(element('p',tr('سطر ','Line ')+h.line+' · ['+h.ids.join(', ')+'] · '+h.values.join(' · ')));
          answer.append(checks);
        }
        if(review.missing.length||review.invalid.length||review.pages.length){
          const flags=element('details');
          flags.append(element('summary',tr('إحالات وصفحات تحتاج مراجعة','Check citations and pages')),
            element('small',tr('نطابق أرقام المراجع وصفحات الملف ونرصد جملًا قد تحتاج إلى مصدر. راجع النص الأصلي للتحقق من الاستدلال.','We check reference and file page numbers and flag statements that may need citations. Read the evidence to verify each claim.')));
          for(const hit of review.invalid)flags.append(element('p',tr('سطر ','Line ')+hit.line+' · ['+hit.id+']'));
          for(const hit of review.pages)flags.append(element('p',tr('سطر ','Line ')+hit.line+' · ['+hit.id+'] · '+
            (hit.actual===null?tr('رقم الصفحة غير مذكور','Missing page number'):tr('الصفحة المذكورة ','Cited page ')+hit.actual)+
            tr(' · صفحة المصدر ',' · Source page ')+hit.expected));
          for(const hit of review.missing){
            const line=element('p',hit.line+' · '+hit.text);line.dir='auto';flags.append(line);
          }
          answer.append(flags);
        }
        if(!review.tagged||review.invalid.length||review.pages.length)
          answer.append(element('p',tr('راجع الإحالات. بعض أرقام المراجع أو الصفحات ناقصة أو غير مطابقة.','Check the report for missing or mismatched references and page numbers.')));
      }
    }
    if(!c.attempt||!['running','paused','uncertain'].includes(job.state)||c.assistantName===null&&job.state!=='running')return;
    if(job.state==='running'&&c.stopping){
      answer.append(element('p',tr('طلب الإيقاف وصل. في انتظار تأكيد توقف المهمة…','Stop requested. Waiting for confirmation…')));
      return;
    }
    const box=element('div',undefined,'work-controls'),input=element('textarea');
    const running=job.state==='running';
    input.rows=2;input.maxLength=1000;input.dir='auto';
    input.placeholder=tr('اكتب توجيه جديد…','Add a new direction…');input.setAttribute('aria-label',input.placeholder);
    const feedback=element('small','');
    feedback.setAttribute('role','status');
    let effect;
    if(!running&&c.externalReview){
      const label=element('label',tr('راجع العملية في الموقع الأصلي قبل الاستئناف. مش هنعيد الإجراء.','Check the original service before resuming. The action will not be repeated.'));
      effect=element('select');
      for(const [key,text] of [['',tr('نتيجة العملية الخارجية','External action outcome')],['confirmed',tr('تأكدت من التنفيذ','Confirmed completed')],['absent',tr('تأكدت أنها لم تتم','Confirmed not completed')],['unknown',tr('لم أتمكن من التأكد','Still unknown')]]){
        const option=element('option',text);option.value=key;effect.append(option);
      }
      label.append(effect);box.append(label);
    }
    const act=async action=>{
      if(effect&&!effect.value){effect.focus();return}
      if(!dialog.open||selected!==job.id||session!==owner()||!box.isConnected)return;
      if(action==='steer'&&!input.value.trim())return input.focus();
      if(action==='resume'&&!confirm(c.checkpoint&&!input.value.trim()?tr('هنكمل مراجعة المسودة المحفوظة. المراجعة ممكن تستهلك توكنات.','Continue checking the saved draft? Review may use tokens.'):c.parts?tr('هنحتفظ بالتقييمات المؤكدة ونكمّل الأجزاء الناقصة والدمج. الاستدعاءات الجديدة بتستهلك توكنات. نكمّل؟','Keep confirmed assessments and resume the unfinished parts and synthesis? New calls use tokens.'):
        tr('راجعت نتائج الخطوات الخارجية؟ هنستأنف التحليل من غير تكرارها. الردود الجديدة ممكن تستهلك توكنات.','Have you checked any external effects? Resume analysis without repeating those actions. New responses may use tokens.')))return;
      const controls=box.querySelectorAll('button,textarea');
      controls.forEach(b=>b.disabled=true);
      let ok=false;
      feedback.textContent=action==='resume'?tr('جارٍ الاستئناف…','Resuming…'):tr('جارٍ طلب الإيقاف…','Requesting stop…');
      let problem;
      try{
        await request('/api/agent/control',{id:job.id,attempt:c.attempt,action,effect:effect?.value,direction:input.value,reviewed:action==='resume',
          ...(action==='resume'&&c.parts?{limits:limits.map(x=>typeof x==='number'?x:Number(x.value))}:{})});
        ok=true;
      }catch(e){problem=e.message}
      if(selected!==job.id||session!==owner())return;
      await refresh();
      if(selected!==job.id||session!==owner())return;
      if(!ok&&detail?.control?.attempt===c.attempt&&detail.state===job.state&&!detail.control.stopping){
        const notice=problem==='stop_unconfirmed'?tr('المحرّك ما أكّدش الإيقاف. المهمة ممكن تكمّل.','Stop was not confirmed by the engine. The task may continue.'):
          problem==='conflict'?tr('اتغيّرت المحاولة أو فيه طلب إيقاف بالفعل.','The attempt changed or a stop is pending.'):
          tr('تعذّر تأكيد الإجراء. راجع آخر حالة للمهمة.','Action unconfirmed. Check the latest task status.');
        status.textContent=notice;
        const target=content.querySelector('.work-controls [role="status"]');
        if(target)target.textContent=notice;
      }else feedback.textContent='';
      controls.forEach(b=>b.disabled=false);
    };
    if(running)box.append(button(tr('إيقاف المهمة','Stop task'),()=>act('stop'),'run-cancel'));
    if(canResume){
      if(!running&&prepareTask){
        box.addEventListener('focusin',prepareTask);
        box.addEventListener('pointerenter',prepareTask,{once:true});
      }
      if(!running&&c.checkpoint)box.append(element('small',tr('سيب التوجيه فاضي لاستكمال المراجعة. كتابة توجيه جديد تبدأ مسودة جديدة.','Leave the direction blank to finish review. A new direction starts a new draft.')));
      box.append(element('small',tr('الاستئناف للتحليل فقط. التوجيه يوقف الدور الحالي ويكمل بعد تأكيد التوقف.','Resumes are analysis only. Redirect stops this turn and continues after confirmation.')),input,
        button(running?tr('إيقاف وتوجيه','Stop and redirect'):tr('استئناف المهمة','Resume task'),()=>act(running?'steer':'resume'),'primary'));
    }else if(!running&&c.resumeLimit!=null&&c.resumes>=c.resumeLimit){
      box.append(element('small',tr('وصلت لحد الاستئناف للمهمة دي في باقتك.','This task reached the plan’s resume limit.')));
    }
    box.append(feedback);
    answer.append(box);
  }
  function repositoryReview(job,answer){
    const r=job.github;
    if(!r)return;
    const tr=(ar,en)=>lang()==='ar'?ar:en;
    const box=element('section',undefined,'run-approval');
    answer.append(box);
    box.append(element('strong',r.repo+' · '+r.branch+' @ '+r.base.slice(0,10)));
    if(!r.changes.length){box.append(element('p',tr('لم تُجهّز تعديلات للنشر.','No edits were staged.')));return}
    for(const patch of r.changes){
      const section=element('details');
      section.append(element('summary',patch.path));
      for(const [label,text] of [[tr('قبل','Before'),patch.before],[tr('بعد','After'),patch.after]]){
        const pre=element('pre',text??tr('ملف جديد','New file'),'file-text');
        pre.dir='ltr';section.append(element('strong',label),pre);
      }
      box.append(section);
    }
    if(r.pr){
      const link=element('a','GitHub · PR #'+r.pr);
      link.href='https://github.com/'+r.repo+'/pull/'+r.pr;link.target='_blank';link.rel='noopener noreferrer';
      box.append(link);return;
    }
    box.append(element('p',r.head));
    if(r.state!=='review'){
      box.append(element('p',tr('تعذّر تأكيد النشر. راجع الفرع على GitHub قبل إعادة أي خطوة.','Publication unconfirmed. Inspect this branch on GitHub before any further action.')));return;
    }
    box.append(element('small',tr('النشر ينشئ فرعًا وطلب دمج وقد يشغّل إجراءات المستودع. لن يتم الدمج تلقائيًا.','Publishing creates a branch and pull request and may trigger repository workflows. There is no automatic merge.')));
    box.append(button(tr('موافقة وإنشاء طلب دمج','Approve and create pull request'),async()=>{
      if(selected!==job.id||!box.isConnected||!confirm(tr('أنشر التعديلات المعروضة في فرع جديد على ','Publish these changes on a new branch in ')+r.repo+'?'))return;
      try{await request('/api/agent/github-publish',{id:job.id,digest:r.digest})}
      finally{if(selected===job.id&&session===owner()&&dialog.open)await refresh()}
    },'primary'));
  }
  async function showReceipt(job,section){
    const receipt=await verifiedReceipt(job);
    const visible=()=>dialog.open&&selected===job.id&&owner()===session&&section.isConnected&&
      detail?.result===job.result&&detail.verification?.resultSha256===job.verification.resultSha256;
    if(!receipt||!visible())return;
    const proof=element('details'),e=receipt.evidence;
    const labels=[
      e.json&&tr('صيغة JSON سليمة','Valid JSON'),
      e.file&&tr('فتحنا الملف بعد إنشائه','Reopened export')+' · '+e.file,
      e.rows!=null&&e.columns!=null&&number(e.rows)+tr(' صف بيانات × ',' data rows × ')+number(e.columns)+tr(' عمود',' columns'),
      e.noTools&&tr('الإجابة بدون أدوات','Tool-free answer'),
      e.responsiveGrid&&e.viewport&&tr('فحص تخطيط الصفحة','Responsive layout checks')
    ].filter(Boolean);
    proof.append(element('summary',tr('أدلة المراجعة','Review evidence')),time(job.verification.checkedAt,true));
    if(labels.length)proof.append(element('p',labels.join(' · ')));
    if(receipt.checkSpansUtf16){
      const list=element('ol');
      for(const [start,length] of receipt.checkSpansUtf16){
        const line=element('li',job.result.slice(start,start+Math.min(180,length))+(length>180?'…':''));
        line.dir='auto';list.append(line);
      }
      proof.append(element('small',tr('مقتطف المراجع لكل متطلب بالترتيب','Reviewer excerpt for each requirement, in order')),list);
    }
    proof.append(element('p',tr('الإيصال يخص نص النتيجة فقط. تأكيد الإجراءات الخارجية يكون من الخدمة نفسها.',
      'This receipt covers the answer text. Confirm any external changes with the service itself.'),'muted'),
      button(tr('تنزيل إيصال المراجعة','Download review receipt'),()=>{
        if(!visible())return;
        const link=element('a');
        link.href=URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:'application/json'}));
        link.download='lord-verification.json';link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      }));
    if(['site','txt','csv'].includes(job.format)){
      const formats=[job.format==='site'?'zip':job.format];
      if(job.office&&job.format!=='site')formats.push(job.format==='csv'?'xlsx':'docx');
      const picker=element('input'),label=tr('مقارنة ملف نزّلته','Compare a downloaded file');
      picker.type='file';picker.accept=formats.map(f=>'.'+f).join(',');picker.hidden=true;
      picker.setAttribute('aria-label',label);
      const output=element('p');output.setAttribute('role','status');
      let version=0;
      picker.onchange=async()=>{
        const file=picker.files[0],v=++version;
        picker.value='';output.textContent='';
        if(!file||!visible())return;
        const current=()=>v===version&&visible();
        const format=file.name.split('.').pop().toLowerCase();
        if(!formats.includes(format)){
          output.textContent=tr('اختار ملف بصيغة ','Choose a file in one of these formats ')+picker.accept;
          return;
        }
        const params=new URLSearchParams({id:job.id,manifest:'1'});
        if(format===formats[1])params.set('as',format);
        output.textContent=tr('جارٍ فحص الملف على جهازك…','Checking on this device…');
        try{
          // No file, name, size or local digest leaves this browser.
          const meta=await request('/api/agent/artifact?'+params);
          if(!current())return;
          if(meta?.format!==format||meta.resultSha256!==receipt.sha256||!Number.isSafeInteger(meta.bytes)||
            meta.bytes<1||!/^[a-f0-9]{64}$/.test(meta.sha256))throw Error('unbound');
          const match=file.size===meta.bytes&&await sha256(await file.arrayBuffer())===meta.sha256;
          if(!current())return;
          if(!match)output.textContent=tr('الملف مختلف عن التنزيل الحالي.','File differs from the current download.');
          else if(meta.appendix==='references')output.textContent=tr(
            'الملف مطابق للتنزيل الحالي بمراجعه. الإيصال يخص نص الإجابة قبل إرفاق المصادر.',
            'File matches the current download with references. The receipt covers the answer before references were added.');
          else output.textContent=tr('الملف مطابق للتنزيل الحالي من النص المُراجع.','File matches the current export of the reviewed text.');
        }catch{
          if(current())output.textContent=tr('تعذّرت مطابقة التنزيل مع النص المُراجع.','Cannot bind this download to the reviewed text.');
        }
      };
      proof.append(element('p',tr('اختار تنزيل المهمة الأصلي. المقارنة على جهازك دون رفع الملف.','Choose the original task download. The comparison stays on your device. No upload.')),
        button(label,()=>{if(visible())picker.click()}),picker,output);
    }
    section.append(proof);
  }
  const decisions=new Set();
  let approvalTimer;
  function drawDetail(){
    clearTimeout(approvalTimer);
    const job=detail;
    const thread=element('div',undefined,'run-thread');
    const previous=earlier.length&&previousTurns(job);
    if(previous)thread.append(previous);
    const turn=element('div',undefined,'run-current');
    const answer=element('section',undefined,'run-answer');
    turn.append(userMessage(job),answer);
    thread.append(turn);
    const log=element('details',undefined,'run-log');
    const oldLog=content.querySelector('.run-log');
    log.open=oldLog?.open??false;
    const summary=element('summary');
    summary.append(icon('clock'),element('span',t('timeline')),icon('chevron'),time(job.created));
    const timeline=element('ol',undefined,'run-timeline');
    log.append(summary,timeline);
    const previousScroll=content.scrollTop;
    const atLatest=!oldLog||previousScroll+content.clientHeight>=content.scrollHeight-8;
    const focusLog=document.activeElement?.matches('.run-log summary');
    const author=assistantLabel();
    if(active(job.state))author.append(element('span',undefined,'run-pulse'));
    else if(job.state!=='complete')author.append(badge(job.state));
    answer.append(author,element('p',undefined,'run-live-step'));
    if(job.phases&&job.state==='complete'){
      const {queue,dispatch,beforeModel,execution,broker,checks}=attemptDurations(job);
      const metric=(label,ms)=>Number.isSafeInteger(ms)&&ms>=0?label+' '+(ms/1000).toFixed(2)+' s':null;
      const metrics=[metric(tr('الطابور','Queue'),queue),metric(tr('تجهيز الطلب','Preparation'),dispatch),
        metric(tr('قبل قبول طلب النموذج','Before model admission'),beforeModel),metric(tr('التنفيذ','Execution'),execution),
        metric(tr('وقت الوسيط','Broker round trip'),broker),metric(tr('الفحص','Checks'),checks)].filter(Boolean);
      if(metrics.length)answer.append(element('small',metrics.join(' · '),'usage-note'));
      const relay=job.phases.relay;
      if(relay&&execution!=null&&relay.completeMs<=execution){
        const model=[metric(tr('طلب النموذج ضمن التنفيذ','Model request within execution'),relay.completeMs),
          metric(tr('أول ناتج عند الوسيط','First output at relay'),relay.firstMs)].filter(Boolean);
        if(model.length)answer.append(element('small',model.join(' · '),'usage-note'));
      }
    }
    if(job.estimate&&job.effort){
      const mode=job.effort[0].toUpperCase()+job.effort.slice(1);
      const {low,high}=job.estimate;
      if(job.tokenUsage?.tokens>high)answer.append(element('small',
        tr('تجاوز الاستهلاك التقدير الأولي. كل طلب للنموذج ممكن يحسب السياق من جديد، بما فيه نتائج الأدوات.',
           'Usage exceeded the initial estimate. Each model call can count context again, including tool results.'),'usage-note'));
      answer.append(element('small',mode+tr(' · التقدير قبل التشغيل ',' · Preflight ')+
        '\u2066'+low.toLocaleString(lang())+'–'+high.toLocaleString(lang())+'\u2069'+tr(' توكن',' tokens'),'usage-note'));
    }
    if(job.tokenUsage)answer.append(element('small',(job.tokenUsage.estimated?'≈ ':'')+job.tokenUsage.tokens.toLocaleString(lang())+(lang()==='ar'?' توكن للمهمة':' tokens for this task'),'usage-note'));
    if(job.tokenPaused){
      answer.append(element('p',t('token_cap'),'attention'));
      if(job.pauseEstimate){
        const cost=job.pauseEstimate.input.toLocaleString(lang()),left=job.pauseEstimate.remaining.toLocaleString(lang());
        answer.append(element('small',lang()==='ar'
          ?'وقت التوقف، احتاج سياق الخطوة حوالي '+cost+' توكن قبل الرد. المتاح وقتها '+left+'. لم يُخصم شيء لهذه المحاولة.'
          :'This step needed an estimated '+cost+' input tokens before generating a reply. You had '+left+' available at the time. This attempt was not charged.'));
      }
    }
    if(job.state==='draft'){
      if(enabled())answer.append(button(t('start'),()=>action('/api/agent/submit',job.id),'primary'));
      else answer.append(element('p',t('offline'),'muted'));
    }
    if(active(job.state)&&!job.waitingFor&&!job.review)
      answer.append(element('p',t(job.state==='queued'?'waiting':'working'),'run-working'));
    if(job.state==='running'){
      const preview=element('div',undefined,'run-delta');
      preview.hidden=true;preview.dir='auto';preview.setAttribute('aria-live','off');
      answer.append(preview);
    }
    if(job.review&&!job.control?.stopping){
      const item=job.review;
      const panel=element('fieldset',undefined,'run-approval');
      const info=element('pre',item.detail,'file-text');info.dir='auto';
      const relevant=()=>panel.isConnected&&dialog.open&&selected===job.id&&owner()===session&&detail?.review?.id===item.id&&!detail?.control?.stopping;
      const deadline=element('small');
      const update=()=>{
        const expired=Date.now()>=item.expires;
        panel.disabled=expired||decisions.has(item.id);
        deadline.textContent=expired?tr('انتهت مهلة القرار','Decision expired'):
          tr('القرار قبل ','Decide by ')+new Date(item.expires).toLocaleTimeString(lang());
      };
      const decide=async choice=>{
        if(!relevant()||decisions.has(item.id))return;
        if(Date.now()>=item.expires){update();return refresh()}
        decisions.add(item.id);update();
        try{await request('/api/studio',{action:choice,id:item.id})}catch(e){report(e)}
        finally{decisions.delete(item.id);void checkBadge()}
        if(dialog.open&&selected===job.id&&owner()===session)await refresh();
        if(relevant())update();
      };
      const approve=button(lang()==='ar'?'موافقة مرة واحدة':'Approve once',()=>decide('approve'),'primary');
      const decline=button(lang()==='ar'?'رفض':'Decline',()=>decide('decline'));
      panel.append(element('strong',lang()==='ar'?'مطلوب موافقتك للخطوة دي':'This step needs your approval'),
        info,deadline,approve,decline);
      update();
      if(item.expires>Date.now())approvalTimer=setTimeout(()=>{
        if(relevant()){update();void refresh()}
      },item.expires-Date.now()+1);
      answer.append(panel);
    }
    if(job.waitingFor)answer.append(element('p',t(job.waitingFor)));
    if(active(job.state))answer.append(element('p',t('pending'),'muted'));
    const browser=document.getElementById('openBrowser');
    if(!['draft','cancelled'].includes(job.state)){
      const view=button(tr('مساحة العمل المباشرة','Live workspace'),()=>space.show(),'run-open-space');
      view.prepend(icon('website'));answer.append(view);
    }
    if(job.independent===true)answer.append(element('small',tr('مستقلة · نص فقط','Independent · text only'),'run-independent'));
    if(!job.control?.assistantTool&&job.independent!==true&&job.state==='running'&&browser&&!browser.hidden){
      answer.append(button(lang()==='ar'?'شاهد المتصفح':'View browser',()=>{
        if(!dialog.open||selected!==job.id||owner()!==session)return;
        browser.dispatchEvent(new CustomEvent('preview-task',{detail:job.id}));
      },'run-browser'));
    }
    if(job.state==='queued')answer.append(button(t('cancel'),()=>action('/api/agent/cancel',job.id),'run-cancel'));
    if(job.state==='cancelled'&&!job.control?.resumes)answer.append(element('p',t('cancelled'),'muted'));
    if(job.verification){
      const ar=lang()==='ar',v=job.verification;
      const notes=[];
      if(v.passed){
        const summary=v.evidence.arithmetic===true?
          tr('تم التحقق محليًا من الحساب وصيغة الرقم','Calculation and number format checked locally'):
          tr('تمت مراجعة المتطلبات','Requirements reviewed');
        notes.push(summary+' · '+v.checks.length+'/'+v.checks.length);
        if(v.repaired)notes.push(ar?'تم التصحيح وإعادة الفحص':'Corrected and rechecked');
        if(v.evidence.python==='done')notes.push(ar?'نجحت اختبارات Python':'Python tests passed');
        if(v.evidence.codeReview==='static')notes.push(tr('تمت مراجعة الكود بدون تشغيله','Code reviewed without execution'));
        if(v.evidence.browser)notes.push(ar?'تم فتح الصفحة في المتصفح':'Page opened in browser');
        if(v.evidence.file)notes.push(ar?'تم فحص الملف':'File checked');
      }else{
        const reasons={
          mismatch:['النتيجة لم تستوفِ كل المتطلبات','The result did not meet all requirements'],
          quota:['الرصيد لا يكفي لإكمال المراجعة','Insufficient tokens to finish the review'],
          sandbox:['تعذّر إكمال الفحص في البيئة المعزولة','Sandbox check unavailable'],
          word_count:['لم نقدر نطابق عدد الكلمات بدقة. المسودة محفوظة للمراجعة.','Exact length not yet verified. The draft is saved for review.'],
          audit_cut:['توقّف رد المراجع قبل اكتماله','Review response ended early'],
          audit_format:['لم يقدم المراجع أدلة صالحة لكل متطلب','Reviewer could not provide valid evidence for every requirement'],
          audit_offline:['خدمة المراجعة غير متاحة مؤقتًا','Reviewer temporarily unavailable'],
          review:['تعذّر تأكيد النتيجة','Review inconclusive']
        };
        notes.push((reasons[v.reason]||reasons.review)[ar?0:1]);
      }
      if(Number.isInteger(v.evidence?.wordTarget)&&Number.isInteger(v.evidence.whitespaceWordCount)){
        notes.push(tr('عدد الكلمات مع سطري البداية والنهاية','Word count including opening and closing lines')+' · '+v.evidence.whitespaceWordCount+'/'+v.evidence.wordTarget);
      }
      answer.append(element('p',notes.join(' · '),v.passed?'muted':'attention run-limit-review'));
      if(v.passed&&v.resultSha256){
        const receipt=element('div');
        answer.append(receipt);
        void showReceipt(job,receipt).catch(()=>{}); // Summary still works outside a secure context.
      }
    }
    if(job.state==='uncertain')answer.append(element('p',t('review')),element('p',t('reference')+' · '+job.id,'muted'));
    if(job.canPreparePageRead&&preparePageRead&&enabled()&&['paused','uncertain'].includes(job.state)){
      answer.append(element('p',tr(
        'لقطة الصفحة القديمة غير متاحة. راجع الرابط والسؤال قبل إرسال طلب جديد. القراءة تحتاج موافقة جديدة وقد تستهلك توكنات.',
        'The previous page snapshot is unavailable. Review the address and question before submitting. A new read needs fresh approval and may use tokens.')),
        button(tr('جهّز قراءة جديدة','Prepare new page read'),()=>{
          if(dialog.open&&selected===job.id&&detail?.state===job.state&&preparePageRead(job.title))dialog.close();
        }));
    }
    if(job.state==='complete'){
      if(job.control?.parts?.some(p=>p.replyLimitReached)){
        answer.append(element('p',lang()==='ar'?'بلغ رد واحد على الأقل حد الطول. راجع النتيجة لاحتمال نقصها. إرسال متابعة يستهلك توكنات.':
          'At least one reply reached its limit. Check for missing content. Sending a follow-up uses tokens.','attention run-limit-review'));
      }
      answer.append(resultView(job));repositoryReview(job,answer)
    }
    taskOptions(job,answer);
    turn.append(references(job),log);
    content.replaceChildren(thread);paintPreview();
    if(previous||job.state==='complete'){
      // The first actual block knows its direction even when every paragraph
      // opts into dir=auto and the surrounding article inherits the UI locale.
      for(const message of thread.querySelectorAll('.run-answer,.run-past')){
        const body=message.querySelector('.run-document,.run-site');
        if(!body)continue;
        const first=body.querySelector('h4,p,li,pre,blockquote,th')??body;
        const dir=getComputedStyle(first).direction;
        message.querySelector('.run-author').dir=dir;
        const actions=message.querySelector('.run-assets');
        if(actions)actions.dir=dir;
        if((dir==='rtl')!==(lang()==='ar'))(message===answer?turn:message).classList.add('run-opposite');
      }
    }
    drawReply(job);
    paintActivity(job);
    content.scrollTop=previous&&atLatest?Math.max(0,turn.offsetTop-28):previousScroll;
    if(focusLog)summary.focus({preventScroll:true});
  }
  async function refresh(append=false){
    const ticket=++version;
    stop();
    try{
      if(selected){
        const data=await request('/api/agent/run?id='+encodeURIComponent(selected));
        if(!current(ticket))return;
        if(data.id!==selected)throw Error('not_found');
        const changed=detail?.phases?.sent!==data.phases?.sent||detail?.phases?.returned!==data.phases?.returned||JSON.stringify(detail?.control?.parts)!==JSON.stringify(data.control?.parts)||detail?.control?.stopping!==data.control?.stopping||detail?.github?.state!==data.github?.state||detail?.control?.attempt!==data.control?.attempt||detail?.review?.id!==data.review?.id||detail?.waitingFor!==data.waitingFor||detail?.state!==data.state||detail?.events.length!==data.events.length||
          detail?.control?.checkpoint?.saved!==data.control?.checkpoint?.saved||
          detail?.source?.title!==data.source?.title||detail?.source?.archived!==data.source?.archived;
        const progress=JSON.stringify(detail?.activity)!==JSON.stringify(data.activity);
        const sameTurn=detail?.id===data.id&&detail?.state===data.state&&detail?.control?.attempt===data.control?.attempt;
        const draft=changed&&sameTurn&&content.querySelector('.work-controls textarea');
        const editing=draft&&draft===document.activeElement;
        const notice=changed&&sameTurn&&content.querySelector('.work-controls [role="status"]')?.textContent;
        if(detail?.tokenUsage?.tokens!==data.tokenUsage?.tokens||
           (detail&&detail.state!==data.state&&!active(data.state)))void refreshUsage?.();
        updateRecentTask?.(data.id,data.state);
        detail=data;live(data);
        if(changed){
          drawDetail();
          const feedback=notice&&content.querySelector('.work-controls [role="status"]');
          if(feedback)feedback.textContent=notice;
          const input=draft&&content.querySelector('.work-controls textarea');
          if(input){
            input.value=draft.value;
            if(editing){
              input.focus({preventScroll:true});
              input.setSelectionRange(draft.selectionStart,draft.selectionEnd);
            }
          }
          if(data.review&&!editing)content.querySelector('.run-approval')?.scrollIntoView({block:'nearest'});
        }
        else if(progress)paintActivity(data);
        space.render();
      }else{
        const cursor=append?next:null;
        const beforeDue=cursor&&group==='reminders'?rows.find(row=>row.id===cursor)?.reminderAt:null;
        const data=await request('/api/agent/center',{view:group,term,before:cursor,...(beforeDue?{beforeDue}:{})});
        if(!current(ticket))return;
        queue.hidden=group!=='active'||!data.slots;
        if(!queue.hidden){
          const {running,queued,limit}=data.slots;
          queue.setAttribute('role','status');
          const available=Math.max(0,limit-running);
          const backlog=limit>0&&queued&&available===0?tr(' · المهام المنتظرة تحتاج مكانًا شاغرًا.',' · Waiting for a slot to open.'):'';
          const description=[tr('قيد التنفيذ ','Running ')+number(running),tr('في الانتظار ','Queued ')+number(queued),
            tr('حد الباقة ','Plan limit ')+number(limit)].join(' · ')+backlog+(limit>1?tr(' · التوازي للمهام النصية المستقلة حسب الرصيد وسعة الخادم.',
              ' · Independent text tasks may overlap when balance and server capacity allow.'):'');
          if(queue.textContent!==description)queue.textContent=description;
        }
        const changed=append||Boolean(status.textContent)||next!==data.next||rows.length!==data.items.length||
          rows.some((row,i)=>row.id!==data.items[i]?.id||row.state!==data.items[i]?.state||row.lane!==data.items[i]?.lane||row.notice!==data.items[i]?.notice||
            row.reminderAt!==data.items[i]?.reminderAt||row.reviewExpires!==data.items[i]?.reviewExpires||row.verified!==data.items[i]?.verified||row.unread!==data.items[i]?.unread);
        const firstNew=rows.length;
        const shown=new Set(rows.map(row=>row.id));
        rows=append?[...rows,...data.items.filter(row=>!shown.has(row.id))]:data.items;
        next=data.next;if(changed)drawList();
        if(append)content.querySelectorAll('.run-title')[firstNew]?.focus();
      }
      failedReads=0;
      status.textContent='';
    }catch(error){
      if(!current(ticket))return;
      if(error.message==='login'){dialog.close();return;}
      if(error.message==='not_found'){detail=null;rows=[];earlier=[];content.replaceChildren();footer.replaceChildren();}
      failedReads++;
      status.textContent=failedReads<3&&active(detail?.state)?
        (lang()==='ar'?'بنتأكد من حالة المهمة من غير إعادة تشغيلها…':'Checking the task status without restarting it…'):t('refreshError');
    }finally{if(current(ticket))schedule();}
  }
  async function open(id=null,trail=[],parents=[]){
    if(!owner())return;
    reminderDialog?.close();clearTimeout(debounce);clearTimeout(approvalTimer);space.close();
    if(!dialog.open||session!==owner()){group='all';term=''}
    failedReads=0;stop();disconnect();checkOwner();
    later=trail;earlier=parents;
    selected=id;session=owner();language=lang();detail=null;rows=[];next=null;
    labelHeader();content.replaceChildren();footer.replaceChildren();status.textContent=t('loading');announcement.textContent='';
    if(!dialog.open)dialog.showModal();
    heading.focus();
    await refresh();
  }
  function sync(){
    checkOwner();
    if(badgeOwner!==owner())void checkBadge();
    if(!dialog.open)return;
    if(!owner()||session!==owner()){reminderDialog?.close();space.close();dialog.close();return;}
    if(language!==lang()){
      space.close();
      language=lang();labelHeader();
      if(detail)drawDetail();else if(!selected)drawList();
    }else if(detail&&canReply(detail)!==Boolean(footer.firstElementChild))drawReply(detail);
  }
  // A fixed dialog clips long reports to its first page in print. Print only the
  // rendered document in normal page flow, even for asynchronous print dialogs.
  let paper=null;
  function clearPaper(){
    if(!paper)return;
    paper.remove();paper=null;document.body.classList.remove('printing-result');
  }
  window.addEventListener('beforeprint',()=>{
    const article=content.querySelector('.run-current article.run-document');
    if(!dialog.open||!article||owner()!==session||paper)return;
    paper=article.cloneNode(true);paper.classList.add('run-paper');
    document.body.append(paper);document.body.classList.add('printing-result');
  });
  window.addEventListener('afterprint',clearPaper);
  dialog.addEventListener('close',()=>{
    if(dialog.open)return;
    reminderDialog?.close();clearPaper();space.close();clearTimeout(debounce);clearTimeout(approvalTimer);disconnect();search.value='';term='';group='all';
    stop();version++;session=null;selected=null;detail=null;rows=[];next=null;
    earlier=[];later=[];footer.replaceChildren();content.replaceChildren();status.textContent='';announcement.textContent='';
  });
  document.getElementById('openBrowser')?.addEventListener('return-task',e=>{
    if(dialog.open&&selected===e.detail&&owner()===session)void refresh().then(()=>{
      if(dialog.open&&selected===e.detail&&owner()===session&&['paused','uncertain'].includes(detail?.state)){
        status.textContent=tr('رجّعت التحكم. راجع أي عمليات خارجية قبل استئناف المهمة.','Control returned. Check external actions before resuming this task.');
        content.querySelector('.work-controls')?.scrollIntoView({block:'center'});
      }
    });
  });
  // Losing the network invalidates pending reads and the live panel. On
  // return fetch only the current view. Never resubmit a turn or decision.
  window.addEventListener('offline',()=>{
    clearTimeout(badgeTimer);badgeEpoch++;
    if(!dialog.open||owner()!==session)return;
    version++;stop();disconnect();space.close();
    status.textContent=tr('الاتصال اتقطع. هنحدّث حالة المهمة لما يرجع من غير إعادة التنفيذ.',
      'Offline. Task status will refresh when you reconnect. No actions will be replayed.');
  });
  window.addEventListener('online',()=>{
    if(document.hidden)return;
    void checkBadge();
    if(!dialog.open||owner()!==session)return;
    if(selected||rows.length<=20)void refresh();
    else status.textContent=tr('رجع الاتصال. حدّث القائمة لعرض آخر التغييرات.','Reconnected. Refresh the list for recent changes.');
  });
  document.addEventListener('visibilitychange',()=>{
    void checkBadge();
    if(!dialog.open||document.hidden){stop();disconnect();return;}
    if(selected||rows.length<=20)refresh();
  });
  return {open,sync};
}
