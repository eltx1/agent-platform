import {csvTools,templateInputs,skillSource,comparisonFiles,skillMarketplace} from './skill-tools.js';
import {fromBrief,readApp,previewApp,appHTML,appPages,appBook,newPage} from './interactive-app.js';
import {targetOptions,targetFor,appTargetFromTask,editInstruction} from './studio-targets.js';
import {transformButton,saveBlob} from './transform.js';
import {studioDraft,previewNode,studioBrief,siteFields,revisionSpan,replaceInDraft} from './studio-preview.js';
import {studioMedia} from './media-editor.js';
import {documentFile} from './documents.js';

export function estimateBox({root,add,button,field,tr:t,request,read,current,prepareEstimate,guides,perCall=false}){
  const box=add('details','','lord-budget'),out=add('p'),rev=()=>JSON.stringify(read());
  box.append(add('summary',perCall?t('تكلفة استدعاء واحد','Single call estimate'):t('تقدير التكلفة وخطة التنفيذ','Estimate cost & plan')));
  const guide=guides?.length?field(box,t('أضف تعليمات مهارة للتقدير','Include skill instructions in estimate'),'',
    [['',t('الطلب وحده','Brief only')],...guides.map(x=>[x.id,t(...guideLabels(x))])]):null;
  let revision=0;
  const clear=()=>{revision++;out.textContent=''};
  if(guide)guide.onchange=clear;
  const goal=field(box,t('هدف اختياري بالتوكنات','Optional token target'),'','text',10);
  goal.inputMode='numeric';goal.dir='ltr';out.setAttribute('role','status');
  box.append(button(t('احسب تقديرًا','Estimate'),async()=>{
    const run=++revision,initial=rev(),{text,channel,calls=1}=read(),targetText=goal.value;
    out.textContent='';
    const skill=guides?.find(x=>x.id===guide?.value);
    const fresh=()=>run===revision&&current()&&initial===rev()&&targetText===goal.value&&(skill?.id||'')===(guide?.value||'');
    let bytes=new TextEncoder().encode(text).length;
    if(skill){
      if(!Number.isSafeInteger(skill.bytes)||skill.bytes<1){out.textContent=t('حدّث قائمة المهارات أولًا.','Refresh the skill catalog first.');return}
      bytes+=skill.bytes;
    }
    if(prepareEstimate){
      try{bytes=await prepareEstimate()}
      catch{
        if(fresh())out.textContent=t('راجع الصفحات والمصادر أولًا. اختر حتى ٨ صفحات نصية متتالية وبحد ٢٤٠٠٠ بايت للأدلة.','Check the selection. Use up to 8 consecutive text pages and at most 24,000 evidence bytes.');
        return;
      }
    }
    if(!fresh())return;
    let stats;
    try{stats=await request('/api/lord',{action:'estimate',bytes,calls,channel})}
    catch(error){
      if(!fresh())return;
      if(error.message!=='service_disabled')throw error;
      out.textContent=t('التقدير غير متاح لهذا المسار حاليًا. لم يتم تشغيل المهمة.','Estimates are unavailable for this route. No task has started.');
      return;
    }
    if(!fresh())return;
    const amount=stats.input+stats.output;
    const raw=targetText.trim().replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)&15));
    const target=/^(?:\d+|\d{1,3}(?:[,٬\s]\d{3})+)$/.test(raw)?Number(raw.replace(/[,٬\s]/g,'')):0;
    const price=stats.usd==null?t('السعر غير متاح لغياب التعرفة وبيانات التكلفة.','Price unavailable. No complete tariff or recent cost data.'):
      (stats.usd>0&&stats.usd<.00001?'< $0.00001':'≈ $'+stats.usd.toFixed(5))+
      (stats.usdSource==='history'?t(' · سعر تقديري للتوكن من سجلّك، عدد العينات ',' · Blended token price from your history, samples ')+stats.priceSamples:
       stats.usdSource==='configured'?t(' · بالتعرفة الحالية',' · Current tariff'):'');
    const comparison=target>0?(
      amount>target?t('أعلى من الهدف بمقدار ','Above target by ')+(amount-target):
      t('ضمن الهدف، الهامش ','Within target, margin ')+(target-amount)+
        (stats.p90>target?t(' · قد يتجاوز الاستهلاك الهدف',' · A higher-usage run may exceed your target'):'')
    ):raw?t('اكتب رقمًا صحيحًا موجبًا لمقارنة الهدف.','Enter a positive whole number to compare your target.'):'';
    out.textContent=[skill?t(...guideLabels(skill))+' · '+t('مراجعة الطلب ← تطبيق التعليمات ← تسليم النتيجة','Read brief → apply instructions → deliver result'):prepareEstimate?t('مراجعة الأدلة ← المقارنة ← كتابة التقرير بالإحالات','Review evidence → compare → report with citations'):channel==='chat'?t('مراجعة السياق ← الرد','Read context → respond'):
      calls>1?(read().parallel===false?t('تقسيم المهمة ← تنفيذ بالتتابع ← مراجعة القائد','Divide brief → sequential work → lead review'):
        t('تقسيم المهمة ← تنفيذ متوازٍ ← مراجعة القائد','Divide brief → parallel work → lead review')):
      t('تحليل الطلب ← تنفيذ ← مراجعة النتيجة','Assess brief → execute → review'),
      t('تقدير النص الأساسي','Base text estimate')+' · '+stats.input+' '+t('دخول','in')+' + '+stats.output+' '+t('خروج','out')+' ≈ '+amount,
      t('الاستدعاءات المخططة ','Planned calls ')+calls,
      stats.samples===0?t('تقدير مبدئي من دون سجل حديث.','Initial estimate without recent history.'):
        stats.samples>0?t('عدد العينات خلال ٣٠ يومًا ','Samples in 30 days ')+stats.samples+
          (stats.samples<10?t(' · عيّنة صغيرة',' · Small sample'):''):'',
      stats.p90==null?'':t('نطاق الاستهلاك من الوسيط حتى المئين ٩٠ ','Median to 90th percentile ')+amount+' – '+stats.p90+t(' توكن',' tokens'),
      price,comparison,
      stats.remaining==null?'':t('المتبقي','Available')+' '+stats.remaining+
        (stats.remaining<amount?t(' · قد لا يكفي الرصيد',' · Balance may be insufficient'):''),
      t('التقدير استرشادي. الملفات والأدوات قد تزيد الاستهلاك. يظل حد الباقة ساريًا.','Advisory only. Files and tools may increase usage. Plan limits still apply.')].filter(Boolean).join('\n');
  }),out);
  goal.oninput=clear;
  root.append(box);
  return ()=>{clear();goal.value='';box.open=false};
}

// These labels aid discovery only. Eligibility and revocation always come
// from the authenticated catalog. Keep registry attribution visible.
export function guideLabels(x){
  if(x.en)return [x.ar,x.en];
  if(x.personal){
    const [ar,en]=guideLabels({...x,personal:false});
    return [ar+' · نسختي الخاصة',en+' · Private copy'];
  }
  if(x.publisher==='terrycarter1985'&&x.slug==='markdown-table-generator')
    return ['تنسيق جداول ماركداون','Markdown table generator'];
  if(x.publisher==='huajianjiu000'&&x.slug==='professional-email-writer')
    return ['كتابة البريد الإلكتروني ورسائل الأعمال','Professional email writer'];
  if(x.publisher==='mike47512'&&x.slug==='release-notes')
    return ['كتابة ملاحظات الإصدار وسجل التغييرات','Release notes and changelog'];
  if(x.publisher==='harrylabsj'&&x.slug==='decision-matrix')return ['مصفوفة قرارات مرجّحة','Weighted decision matrix'];
  if(x.publisher==='mmsample97'&&x.slug==='prd-template')return ['وثيقة متطلبات المنتج','Product requirements document'];
  if(x.publisher==='linuszz'&&x.slug==='root-cause-analysis')return ['تحليل الأسباب الجذرية','Root cause analysis'];
  return [x.slug,x.slug];
}

export async function lordPanel({prepareTask,tab,focus,d,root,field,button,add,row,request,launch,open,current,tr:t,status,close}){
  const api=async(action,body={})=>{
    if(!current())throw Error('stale');
    const value=await request('/api/lord',{action,...body});
    if(!current())throw Error('stale');
    return value;
  };
  const send=async(r)=>{if(current())return r.review?open('reviews'):launch(r.id)};
  const panel=add('div','','suite-panel lord-panel'),dt=ms=>new Date(ms).toLocaleString();
  root.append(panel);
  const heading=key=>panel.append(add('h3','Lord '+key));
  const shortcut=(name,id)=>button(name,()=>{const b=document.getElementById(id);if(b&&!b.hidden){close();b.click()}});
  if(tab==='computer'){
    heading('Computer');
    panel.append(add('p',t('تابع عمل المتصفح، وتولَّ التحكم لإدخال بياناتك. كل حساب له ملفات وجلسات منفصلة.','Watch the browser or take private control to sign in. Each account has separate files and sessions.')));
    if(!document.getElementById('openBrowser').hidden)panel.append(shortcut(t('فتح المتصفح المعزول','Open isolated browser'),'openBrowser'));
    if(d.engine?.python&&d.engine.access?.coding){
      const lab=add('div','','work-source');
      lab.append(add('strong',t('تحليل البيانات والبرمجة','Data analysis & coding')),
        add('small',t('حلل ملف CSV أو اختبر كود Python في حاوية مؤقتة. تختار الملف وتراجع الكود قبل كل تشغيل.','Analyze a CSV file or test Python in a disposable container. Choose the input and review the code before running.')),
        button(t('فتح محرر Python','Open Python editor'),()=>open('code','py')));
      panel.append(lab);
    }
    panel.append(row(button(t('الملفات والنتائج','Files & results'),()=>open('files')),
      button(t('موافقات التنفيذ','Approvals'),()=>open('reviews')),
      button(t('تشغيل الكود وPython','Code & Python'),()=>open('code')),
      button(t('مسارات Lobster','Lobster workflows'),()=>open('workflows')),
      button(t('متخصصو OpenClaw','OpenClaw specialists'),()=>open('start'))));
    return;
  }
  const kind=tab==='memory'?'memory':tab==='skills'?'template':'draft';
  const templates=kind==='template',memory=kind==='memory',studio=kind==='draft';
  const categories=memory?[['style',t('الأسلوب','Style')],['preference',t('تفضيل','Preference')],['project',t('مشروع','Project')],['decision',t('قرار','Decision')]]:
    templates?[['task',t('مهمة يدوية','Manual task')]]:[['docx','Word'],['xlsx','Excel · CSV'],['pptx','PowerPoint'],['site',t('موقع ويب','Website')],['app',t('تطبيق تفاعلي','Interactive app')],['txt',t('نص','Text')]];
  heading(memory?'Memory':templates?'Skills':'Studio');
  if(templates){
    const call=async data=>{
      if(!current())throw Error('stale');
      const result=await request('/api/skill-library',data);
      if(!current())throw Error('stale');
      return result;
    };
    const {items}=await call({action:'catalog'});
    if(!current())return;
    const pending=new Map();
    async function run(x,title,extract=''){
      const stamp=JSON.stringify([x.id,title,extract]);
      if(!pending.has(stamp))pending.set(stamp,crypto.randomUUID());
      const result=await call({action:'run',request:pending.get(stamp),id:x.id,title,...(extract?{extract}:{})});
      await send(result);
      pending.delete(stamp);
    }
    csvTools({panel,items,add,field,button,row,tr:t,current,run,access:d.engine.access});
    const text=field(panel,t('أدخل طلبك ثم اضغط تشغيل بجوار المهارة','Enter the brief, then run a skill'),'','area');
    if(prepareTask&&d.engine.access.executeSkills)text.addEventListener('focus',prepareTask);
    const extract=d.engine.acpSource&&d.engine.access.executeSkills?skillSource({panel,add,field,button,tr:t,current,documentFile,
      changed:()=>{budget.querySelector('p').textContent=''}}):()=>'';
    const budget=add('div');panel.append(budget);
    estimateBox({root:budget,add,button,field,tr:t,request,current,guides:items,read:()=>({text:text.value+extract(),channel:'agent'})});
    text.addEventListener('input',()=>{budget.querySelector('p').textContent=''});
    skillMarketplace({panel,items,add,field,button,row,t,current,run,call,access:d.engine.access,guideLabels,text,extract,budget});
    panel.append(button(t('المهارات الأصلية وطلبات ClawHub','Native skills & ClawHub requests'),()=>open('workspace')),
      add('h3',t('قوالبي اليدوية','My manual templates')));
  }
  if(memory)panel.append(add('small',t('تتحكم في استخدام كل معلومة في الردود المقبلة. الأسلوب والتفضيلات عامة، والمشاريع والقرارات حسب صلتها بالسؤال. تعديلها لا يمحو محادثة سابقة.','Choose which notes inform future replies. Style and preferences are general. Projects and decisions are matched to your question. Edits leave earlier conversations intact.')));
  if(studio)panel.append(row(shortcut(t('إنشاء صورة','Create image'),'imageOpen'),shortcut(t('إنشاء فيديو','Create video'),'videoOpen'),
    button(t('بحث وتقرير','Research report'),()=>open('explore'))));
  const list=add('div','','suite-panel'),editor=add('div','','suite-panel'),sharing=add('div','','suite-panel'),links=add('div','','suite-panel');
  let source='',serial=0,dirty=false;
  const replace=()=>!dirty||confirm(t('تجاهل التعديلات غير المحفوظة؟','Discard unsaved edits?'));
  function build(text,preset,target='auto'){
    if(!replace())return;
    const spec=fromBrief(text,t,preset);
    spec.target=targetFor(text,target);
    edit({name:spec.title,body:JSON.stringify(spec),category:'app'});
    dirty=true;editor.scrollIntoView({block:'nearest'});
  }
  if(studio){
    const builder=add('details','','studio-import app-builder');
    builder.append(add('summary',t('إنشاء تطبيق تفاعلي','Build an interactive app')),
      add('small',t('اكتب ما تحتاجه، وسيختار لورد المنصة تلقائيًا. المعاينة المحلية لا تستهلك توكنات.','Describe your app. Lord picks a platform automatically. Local previews use no tokens.')));
    const brief=field(builder,t('وصف التطبيق','App brief'),'','area',1500);
    brief.placeholder=t('اعملي لوحة لحساب الأرباح والمصاريف بالجنيه','Build a profit and expense dashboard in USD');
    const destination=field(builder,t('نوع التطبيق (اختياري)','App platform (optional)'),'auto',targetOptions(t));
    const preset=field(builder,t('قالب التطبيق','App template'),'auto',[
      ['auto',t('من الوصف','Match brief')],['multi',t('تطبيق متعدد الصفحات','Multi-page app')],['ledger',t('لوحة الأرباح والمصاريف','Profit dashboard')],
      ['tasks',t('قائمة مهام','Task list')],['calculator',t('حاسبة','Calculator')],['register',t('سجل ببيانات مخصصة','Custom register')]]);
    builder.append(button(t('إنشاء ومعاينة','Build & preview'),()=>build(brief.value,preset.value,destination.value),'primary'));
    let lastTask,taskKey;
    async function generate(value,target){
      if(!value.value.trim())return value.focus();
      if(!replace())return;
      const payload=studioBrief('app',value.value,t,target,preset.value),stamp=JSON.stringify(payload);
      if(lastTask!==stamp){lastTask=stamp;taskKey=crypto.randomUUID()}
      await send(await request('/api/work',{...payload,requestId:taskKey,mode:'agent',run:true}));
    }
    if(d.agentReady)builder.append(button(t('صمم بالإيجنت · يستخدم توكنات','Design with Agent · uses tokens'),()=>generate(brief,destination.value)));
    panel.append(builder);
    if(d.agentReady){
      const compose=add('details','','studio-import');
      compose.append(add('summary',t('إنشاء ملف من وصف','Create from a brief')),
        add('small',t('المهمة تستهلك من رصيدك. يُرسل وصفك وحده مع تعليمات التنسيق. بعد اكتمالها، افتح «تحرير أو مشاركة» للمعاينة والتعديل والتنزيل.','This task uses your allowance. It sends your brief and formatting instructions only. When it finishes, choose Edit or share to preview, revise and download.')));
      const type=field(compose,t('نوع الملف المطلوب','Output file'),'docx',categories.filter(([k])=>d.agentExtended||!['site','xlsx'].includes(k)));
      const brief=field(compose,t('وصف الملف','File brief'),'','area',1500);
      if(prepareTask)brief.addEventListener('focus',prepareTask);
      const platform=field(compose,t('المنصة (اختياري)','Platform (optional)'),'auto',targetOptions(t));
      platform.parentNode.hidden=true;
      const requestBody=()=>studioBrief(type.value,brief.value,t,platform.value);
      const budget=add('div');compose.append(budget);
      estimateBox({root:budget,add,button,field,tr:t,request,current,read:()=>({text:requestBody().title,channel:'agent'})});
      platform.onchange=type.onchange=brief.oninput=()=>{
        platform.parentNode.hidden=type.value!=='app';budget.querySelector('p').textContent='';
      };
      let previous,id;
      compose.append(button(t('إنشاء مسودة بالإيجنت','Generate draft with Agent'),async()=>{
        if(type.value==='app')return generate(brief,platform.value);
        if(!brief.value.trim())return brief.focus();
        if(!replace())return;
        const payload=requestBody(),stamp=JSON.stringify(payload);
        if(previous!==stamp){previous=stamp;id=crypto.randomUUID()}
        await send(await request('/api/work',{...payload,requestId:id,mode:'agent',run:true}));
      },'primary'));
      panel.append(compose);
    }
    studioMedia({root:panel,request,button,field,add,t,current});
    const local=add('details','','studio-import');
    local.append(add('summary',t('استيراد ملف من الجهاز','Import from device')),
      add('small',t('نستخرج النص محليًا من Word أو PDF النصي، ونفتح CSV وMarkdown والنص العادي. راجع المحتوى قبل الحفظ. لا تُرفع النسخة الأصلية.','Extract text locally from Word or text PDFs, or open CSV, Markdown and plain text. Review before saving. The original stays on your device.')));
    const file=add('input'),note=add('small');
    file.type='file';file.accept='.docx,.pdf,.csv,.md,.txt';file.setAttribute('aria-label',t('ملف للاستيراد','File to import'));
    note.setAttribute('role','status');local.append(file,note);panel.append(local);
    file.onchange=async()=>{
      const [source]=file.files;file.value='';
      if(!source)return;
      const ticket=serial;
      file.disabled=true;note.textContent=t('جارٍ الاستخراج…','Reading…');
      try{
        const {content}=await documentFile(source);
        if(!current()||ticket!==serial)return;
        note.textContent='';
        if(!replace())return;
        const category=/\.csv$/i.test(source.name)?'xlsx':/\.txt$/i.test(source.name)?'txt':'docx';
        edit({name:source.name.slice(0,100).toWellFormed(),body:content,category});
        dirty=true;editor.scrollIntoView({block:'nearest'});
      }catch{
        if(current())note.textContent=t('تعذر استخراج النص. اختر ملفًا نصيًا أقصر من ٢٤٠٠٠ بايت دون تشفير.','Could not extract the text. Choose an unencrypted document with up to 24,000 bytes of text.');
      }finally{file.disabled=false;if(ticket!==serial)note.textContent=''}
    };
  }
  editor.classList.add('artifact-editor');
  panel.append(list,editor,sharing,links);
  const recall=memory?field(panel,t('ابحث بالمعنى في معلوماتي','Find a saved memory by meaning'),'','search',200):null;
  let noteRequest=0;
  if(recall){
    recall.autocomplete='off';recall.spellcheck=false;recall.dir='auto';
    const find=button(t('بحث في معلوماتي','Find saved notes'),()=>saved(recall.value.trim()));
    const showAll=button(t('الكل','Show all notes'),()=>{recall.value='';return saved()});
    const filter=row(find,button(t('معاينة ذاكرة الشات','Preview chat memory'),()=>{
      if(!recall.value.trim())return recall.focus();
      return saved(recall.value.trim(),true);
    }),showAll);
    recall.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();find.click()}};
    recall.oninput=()=>{
      noteRequest++;list.replaceChildren();
      if(!recall.value)showAll.click();
    };
    list.before(recall.parentNode,filter);
  }
  const saved=async(query='',preview=false)=>{
    const ticket=++noteRequest;
    if(query)list.replaceChildren(add('small',t('جارٍ البحث…','Searching…')));
    let result;
    try{result=await api(preview?'preview':query?'search':'list',{kind,query})}
    catch(e){
      if(ticket!==noteRequest)return;
      if(query)list.replaceChildren();
      throw e;
    }
    const {items,method,bytes}=result;
    if(ticket!==noteRequest)return;
    list.replaceChildren();
    if(memory&&!query)recall.value='';
    if(preview)list.append(add('small',t('معلومات هتتضاف لو بعت النص ده للشات','Notes that would be attached to this chat text')+' · '+bytes+
      t(' بايت من ١٢٠٠. لم يُرسل النص إلى الشات.',' of 1,200 bytes. No chat request was sent.')));
    else if(memory&&query)list.append(add('small',method==='hybrid'?
      t('بحث محلي مع نموذج دلالي للمعلومات المفعّلة.','Local search with neural matching for enabled notes.'):
      method==='fallback'?t('النموذج المحلي غير متاح حاليًا. استخدمنا الكلمات والمفاهيم والسياق.','Local model unavailable. Used words, concepts and context.'):
      t('بحث محلي بالكلمات والمفاهيم والسياق.','Local search using words, concepts and context.')));
    if(query&&!items.length)list.append(add('small',t('لا توجد معلومات مطابقة','No matching notes')));
    if(!templates)list.append(button(memory?t('إضافة معلومة','Add memory'):t('ملف جديد','New file'),()=>{if(replace()){edit({});editor.scrollIntoView({block:'nearest'})}}));
    for(const x of items){
      const line=row(button(x.name,async()=>{
      if(!replace())return;
      const rev=++serial,record=await api('read',{kind,id:x.id});
      if(rev===serial){edit(record);editor.scrollIntoView({block:'nearest'})}
    }),add('small',(memory?categories.find(([key])=>key===x.category)?.[1]||x.category:x.category)+' · '+(memory?(x.enabled?t('مفعّلة','Enabled'):t('خاص','Private')):dt(x.updated))),
      button(t('حذف','Delete'),async()=>{
        if(!confirm(studio?t('حذف الملف وإلغاء كل روابطه؟','Delete this file and revoke all its links?'):t('حذف هذا العنصر نهائيًا؟','Delete this item permanently?')))return;
        await api('delete',{kind,id:x.id,revision:x.revision});
        if(editor.dataset.id===x.id){editor.replaceChildren();sharing.replaceChildren();dirty=false;serial++}
        await saved();if(studio)await refreshLinks();
      }));
      if(memory&&query){
        const card=add('div','','work-source'),text=add('span',x.excerpt);text.dir='auto';
        const method={literal:t('كلمات مطابقة','Keywords'),concept:t('معنى قريب','Related meaning'),
          general:t('تفضيل عام','General preference'),context:t('سياق مشابه','Similar context'),vector:t('تشابه دلالي','Semantic similarity')};
        card.append(line,text,add('small',method[x.match]||''));list.append(card);
      }else list.append(line);
    }
  };
  const site=JSON.stringify({theme:'ink',language:t('ar','en'),brand:'Lord AI',title:t('عنوان','Title'),summary:t('نبذة','Summary'),button:t('استكشف','Explore'),sections:[{title:t('القسم الأول','First section'),body:t('الوصف','Description')}]},null,2);
  function edit(x,from=''){
    const rev=++serial;
    sharing.replaceChildren();source=from;dirty=false;editor.dataset.id=x.id||'';editor.replaceChildren();
    const group=row();editor.append(group);
    const name=field(group,t('الاسم','Name'),x.name||'','text',100);
    const category=field(group,t('النوع','Format'),x.category||categories[0][0],categories);
    const hint=add('small');editor.append(hint);
    const body=field(editor,templates?t('تعليمات قابلة لإعادة الاستخدام','Reusable instructions'):t('المحتوى','Content'),x.body||'','area',memory?380:templates?1500:64000);
    body.dir='auto';if(studio)body.rows=11;
    const outputFormat=templates&&!x.guide&&!x.pair?field(editor,t('صيغة النتيجة','Output format'),x.format||'auto',
      [['auto',t('تلقائي','Auto')],['txt',t('مستند','Document')],['csv',t('جدول Excel','Excel table')],['site',t('موقع','Website')]]):null;
    const enabled=add('input');enabled.type='checkbox';enabled.checked=!!x.enabled;
    const required=templates&&!x.pair?add('input'):null;
    if(required){
      required.type='checkbox';required.checked=!!x.fileRequired;
      const line=add('label','','work-choice');
      line.append(required,add('span',t('اشترط اختيار ملف جديد في كل تشغيل','Require a new file on every run')));
      editor.append(line);
    }
    const binding=resolve=>x.id&&!dirty?{template:{id:x.id,revision:x.revision,values:resolve.argumentsForRun()}}:{};
    async function runTemplate(path,payload){
      if(!current()||rev!==serial||saving)return;
      try{
        const result=await request(path,payload);
        if(current()&&rev===serial)await send(result);
      }catch(e){
        if(!current()||rev!==serial)return;
        if(['stale','not_found'].includes(e.message)){
          status.textContent=t('القالب أو المهارة تغيّرت. افتح النسخة الحالية قبل التشغيل.','The template or guide changed. Reopen the current version before running.');return;
        }
        if(e.message==='file_required'){
          status.textContent=t('اختار ملف جديد للتشغيل.','Choose a new file to run this skill.');return;
        }
        throw e;
      }
    }
    if(memory){
      name.autocomplete=body.autocomplete='off';name.spellcheck=body.spellcheck=false;
      editor.append(add('small',t('بلاش كلمات السر أو مفاتيح الوصول. المعلومات الخاصة تفضل خارج سياق الشات.','Leave out passwords and keys. Private notes stay out of chat context.')));
      const line=add('label','','work-choice');line.append(enabled,add('span',t('استخدمها في المحادثات القادمة','Use in future chats')));editor.append(line);
    }
    const controls=row(),preview=add('div','','lord-preview');
    const syncSite=studio?siteFields({body,category,add,button,field,row,t}):()=>{};
    const describe=()=>{
      hint.textContent=category.value==='pptx'?t('أول سطر عنوان الشريحة. افصل الشرائح بسطر ---، بحد ١٤ سطرًا و٩٠٠ حرف للشريحة.','Start each slide with a heading. Separate slides with --- on its own line. Up to 14 lines and 900 characters per slide.'):
        category.value==='xlsx'?t('جدول CSV بعناوين وأعمدة مفصولة بفواصل.','Enter CSV with column headers and comma-separated cells.'):
        category.value==='app'?t('معاينة معزولة. احفظ لتثبيت البيانات والتصميم. ملف HTML يشمل الصفوف الحالية ويعمل محليًا، وتعديلاته مؤقتة.','Isolated preview. Save to keep data and design. The offline HTML includes current rows. Its edits last until reload.'):
        category.value==='site'?t('صفحة واحدة مع زر داخلي ومن قسم إلى ستة أقسام.','One page with internal navigation and one to six sections.'):''};
    function show(){
      preview.replaceChildren();if(!studio)return;
      try{
        if(category.value==='app'){
          const frame=previewApp(body.value,value=>{
            if(!current()||rev!==serial||category.value!=='app'||frame.parentNode!==preview)return;
            body.value=value;dirty=true;seq++;draftShare.replaceChildren();
            status.textContent=t('تغيّرت البيانات. احفظ النسخة للاحتفاظ بها.','Data changed. Save this version to keep it.');
          },Number(body.dataset.previewPage||0));
          preview.append(frame);
        }else preview.append(previewNode(body.value,category.value,t));
        return true;
      }catch{
        preview.textContent=t('راجع تنسيق الملف لإظهار المعاينة والتنزيل. تقدر تحفظ المسودة دلوقتي.','Check the format to preview and download. You can still save the draft.');
        return false;
      }
    }
    body.addEventListener('previewpage',show);
    category.onchange=()=>{if(!body.value&&category.value==='site')body.value=site;if(!body.value&&category.value==='app')body.value=JSON.stringify(fromBrief('',t,'ledger'));syncSite();describe();show()};
    syncSite();describe();show();
    let seq=0,saving=false;
    const draftShare=add('div');
    const history=add('div','','suite-panel');
    function historyButton(){
      if(!studio||!x.id)return;
      const expected=x.revision;
      history.replaceChildren(button(t('سجل النسخ','Version history')+' · v'+expected,async()=>{
        const record=await api('versions',{kind,id:x.id});
        if(rev!==serial||x.revision!==expected)return;
        if(expected!==record.revision)throw Error('stale');
        history.querySelector('.artifact-revisions')?.remove();
        const list=add('section','','suite-panel artifact-revisions'),view=add('div','','suite-panel');
        list.append(add('h4',t('آخر ٢٥ نسخة سابقة','Up to 25 previous revisions')));
        if(!record.items.length)list.append(add('small',t('هنا هتلاقي النسخ بعد حفظ التعديلات.','Earlier revisions appear here after your next save.')));
        else{
          const select=field(list,t('نسخة سابقة','Earlier revision'),'',[
            ['',t('اختار نسخة للمعاينة','Choose a revision to preview')],
            ...record.items.map(r=>[r.revision,'v'+r.revision+' · '+r.name+' · '+dt(r.updated)])]);
          select.onchange=async()=>{
            view.replaceChildren();
            if(!select.value)return;
            const target=Number(select.value);
            try{
              const file=await api('version',{kind,id:x.id,target});
              if(rev!==serial||x.revision!==expected||target!==Number(select.value))return;
              const preview=add('div','','lord-preview');
              try{preview.append(previewNode(file.body,file.category,t))}catch{preview.textContent=file.body}
              const original=add('details');
              original.append(add('summary',t('النص الكامل','Full source')),add('pre',file.body,'lord-preview'));
              const compare=add('details','','revision-compare'),span=revisionSpan(file.body,x.body);
              compare.append(add('summary',t('مقارنة بالنسخة المحفوظة','Compare with saved version')+' · v'+expected));
              if(span){
                compare.append(add('small',t('نطاق الاختلاف يبدأ من السطر ','Changed range starts at line ')+span.line));
                for(const [version,lines] of [[target,span.earlier],[expected,span.current]]){
                  const block=add('pre',lines.length?lines.join('\n'):t('لا توجد سطور','No lines'),'lord-preview');
                  block.dir='auto';
                  compare.append(add('strong','v'+version+' · '+t('عدد السطور ','Lines ')+lines.length),block);
                }
              }else compare.append(add('small',t('النص متطابق.','Text is identical.')));
              view.replaceChildren(add('strong',file.name+' · '+file.category+' · v'+target),preview,compare,original,
                button(t('استرجاع كنسخة جديدة','Restore as new revision'),async()=>{
                  if(saving||rev!==serial||x.revision!==expected||!replace())return;
                  const count=seq;
                  saving=true;
                  try{
                    const fresh=await api('restore',{kind,id:x.id,target,revision:expected});
                    await saved();
                    if(rev!==serial)return;
                    if(count!==seq){
                      x.revision=fresh.revision;
                      historyButton();
                      status.textContent=t('تم الاسترجاع مع الاحتفاظ بتعديلاتك غير المحفوظة.','Restored on the server. Your unsaved edits are still in the editor.');
                      return;
                    }
                    edit(fresh);
                    status.textContent=t('تم الاسترجاع كنسخة ','Restored as revision ')+fresh.revision;
                  }finally{saving=false}
                },'primary'));
            }catch{if(current()&&rev===serial)status.textContent=t('تعذّر فتح النسخة','Could not load this revision')}
          };
        }
        list.append(view);
        history.append(list);
        list.append(button(t('إخفاء السجل','Hide history'),()=>historyButton()));
      }));
    }
    function reviewRevision(){
      if(!studio||!x.id||dirty)return;
      draftShare.replaceChildren(shareBlock(x.id,x.body,x.revision));
    }
    editor.oninput=event=>{
      if(![name,category,body,enabled,outputFormat,required].includes(event.target))return;
      dirty=true;seq++;draftShare.replaceChildren();if([category,body].includes(event.target))show();
    };
    async function save(){
      const count=seq;
      if(!body.value.trim()||!name.value.trim()){(!name.value.trim()?name:body).focus();return}
      if(saving)return;
      saving=true;
      let r;
      try{r=await api('save',{id:x.id,revision:x.revision,kind,source,name:name.value,body:body.value,category:category.value,enabled:enabled.checked,...(required?{fileRequired:required.checked}:{}),...(outputFormat?{format:outputFormat.value}:{})})}
      catch(e){
        if(!(memory||templates)||e.message!=='unsafe_memory')throw e;
        if(current()&&rev===serial)status.textContent=t('احذف أي كلمات سر أو مفاتيح وصول أو رموز تحكم قبل الحفظ.','Remove credentials and special control characters before saving.');
        return;
      }finally{saving=false}
      if(rev!==serial)return;
      x.id=r.id;x.revision=r.revision;editor.dataset.id=x.id;dirty=seq!==count;
      if(!dirty)x.body=body.value.trim();
      status.textContent=t('اتحفظت النسخة','Saved revision')+' '+r.revision;
      reviewRevision();historyButton();await saved();return rev===serial&&!dirty;
    }
    controls.append(button(t('حفظ','Save'),save,'primary'));
    if(studio){
      const mobile=/AgentPlatformAndroid\//.test(navigator.userAgent);
      const tools=add('div','','studio-delivery'),note=add('small'),feedback=add('small');
      const editBox=add('div','','studio-quick-edit');
      const change=field(editBox,t('تعديل سريع','Quick change'),'','text',140);
      change.placeholder=t('ضيف صفحة عملاء، أو خليه داكن','Add a customers page, or make it dark');
      feedback.setAttribute('role','status');
      const apply=button(t('تطبيق التعديل','Apply change'),()=>{
        const spec=readApp(body.value),edit=editInstruction(change.value);
        if(!edit){
          feedback.textContent=t('جرّب «ضيف صفحة مهام» أو «خليه داكن» أو «غير اسم التطبيق متجري».','Try “Add a tasks page”, “Make it dark” or “Rename to My Shop”.');
          return;
        }
        let next;
        if(edit.page){
          const pages=appPages(spec);
          if(pages.length>=6){feedback.textContent=t('وصلت لحد الست صفحات.','This app has six pages already.');return}
          pages.push(newPage(edit.page,spec.language));
          next=appBook(spec,pages);
        }else next={...spec,...edit};
        const value=JSON.stringify(next);
        try{readApp(value)}catch{feedback.textContent=t('راجع الاسم أو حجم الملف.','Check the name or draft size.');return}
        body.value=value;
        syncSite(edit.page?next.pages.length:Number(body.dataset.previewPage||0));
        body.dispatchEvent(new Event('input',{bubbles:true}));
        feedback.textContent=t('تم تعديل المسودة.','Draft updated.');change.value='';
      });
      change.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();apply.click()}};
      editBox.append(apply,feedback);
      async function deliver(action){
        if(!current()||rev!==serial||category.value!=='app'||saving)return;
        const target=readApp(body.value).target||'web';
        if(!await save()||!current()||rev!==serial||dirty)return;
        if(action==='open'){location.assign('/api/lord/apps/'+x.id+'/');return}
        const params=new URLSearchParams({id:x.id,revision:x.revision});
        if(!mobile)params.set('project',target);
        const link=add('a');link.href='/api/lord/file?'+params;
        link.download='Lord-AI'+(mobile?'':'-'+target)+'.zip';link.click();
      }
      const openApp=button(t('حفظ وفتح التطبيق','Save & open app'),()=>deliver('open'),'primary');
      const sourceZip=button('',()=>deliver('project'));
      tools.append(row(openApp,sourceZip),note,editBox);
      function updateProject(){
        tools.hidden=category.value!=='app';
        if(tools.hidden)return;
        let target;
        try{target=readApp(body.value).target||'web'}catch{tools.hidden=true;return}
        const title=targetOptions(t).find(([id])=>id===target)[1];
        sourceZip.textContent=t('حفظ وتنزيل مشروع ','Save & download project · ')+title+' (.zip)';
        note.textContent=t('افتحه في حسابك من أي جهاز. ملف المشروع يشمل التصميم والكود دون السجلات. تطبيقات الهاتف والكمبيوتر تحتاج بناءً محليًا.',
          'Open from your account on any device. Project ZIPs contain the design and code without records. Phone and desktop projects require a local build.');
      }
      category.addEventListener('change',updateProject);body.addEventListener('input',updateProject);
      updateProject();editor.append(tools);
    }
    if(studio)controls.append(transformButton({value:()=>body.value,title:()=>name.value,format:()=>category.value,request,ar:t(true,false),current:()=>current()&&rev===serial}),
      button(t('تنزيل كود التطبيق','Download app code'),()=>downloadApp(),'app-download'),
      button(t('حفظ وتنزيل','Save & download'),async()=>{
      if(!show()||!await save())return;
      if(category.value==='app'&&/AgentPlatformAndroid\//.test(navigator.userAgent))return downloadApp();
      const a=add('a');a.href='/api/lord/file?'+new URLSearchParams({id:x.id,revision:x.revision});
      a.download='Lord-AI.'+(category.value==='site'?'zip':category.value==='app'?'html':category.value);a.click();
    }));
    async function downloadApp(){
      if(!current()||rev!==serial||category.value!=='app')return;
      return saveBlob(new Blob([appHTML(body.value)],{type:'text/html;charset=utf-8'}),'Lord-Studio.html',()=>current()&&rev===serial);
    }
    if(studio){
      const code=controls.querySelector('.app-download');
      const toggle=()=>{
        const native=category.value==='app'&&/AgentPlatformAndroid\//.test(navigator.userAgent);
        code.hidden=category.value!=='app'||native;
        controls.lastElementChild.hidden=native;
      };
      category.addEventListener('change',toggle);toggle();
    }
    if(templates&&x.pair){
      const resolve=templateInputs({editor,body,hint,add,field,tr:t});
      editor.append(add('small',t('هنبعت للورد عمودي المقارنة بس، من غير ما نرسلهم للمودل. التعليمات عنوان التقرير. الأعمدة','Only these two columns go to Lord for comparison. No model receives the data. Instructions label the report.')+' · '+x.pair.key+' / '+x.pair.amount));
      const left=field(editor,t('ملف CSV السابق','Baseline CSV'),'','file');
      const right=field(editor,t('ملف CSV الجديد','New CSV'),'','file');
      left.accept=right.accept='.csv';
      let previous,id;
      controls.append(button(t('تشغيل يدوي','Run manually'),async()=>{
        const title=resolve();
        if(!title)return;
        if(!left.files.length||!right.files.length)return (!left.files.length?left:right).focus();
        const files=[left.files[0],right.files[0]],bound=binding(resolve),start=seq;
        if(files.some(f=>!f.name.toLowerCase().endsWith('.csv'))){
          status.textContent=t('اختار ملفين بصيغة CSV.','Choose two CSV files.');return;
        }
        let a,b;
        try{
          if(files.some(f=>f.size>524288))throw Error('document_long');
          const raw=await Promise.all(files.map(async f=>new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer())));
          [a,b]=comparisonFiles(raw,x.pair);
        }catch(e){
          if(!current()||rev!==serial||start!==seq||left.files[0]!==files[0]||right.files[0]!==files[1])return;
          status.textContent=e.message==='document_long'?t('الحد ٥١٢ كيلوبايت لكل ملف و٢٤ ألف بايت للعمودين المحددين.','Use up to 512 KB per file and 24,000 bytes for the two selected columns.'):
            e.message==='mixed_currencies'?t('اختر تقريرين بنفس العملة.','Use reports in the same currency.'):
              t('راجع أسماء الأعمدة وترميز CSV والعملة.','Check the column headers, CSV encoding and currency.');
          return;
        }
        if(!current()||rev!==serial||start!==seq||left.files[0]!==files[0]||right.files[0]!==files[1]||resolve()!==title)return;
        const stamp=JSON.stringify([title,a,b]);
        if(stamp!==previous){id=crypto.randomUUID();previous=stamp}
        await runTemplate('/api/agent/reconcile',{...bound,title,requestId:id,left:a,right:b,key:x.pair.key,amount:x.pair.amount});
      }));
    }else if(templates){
      let previous,id;
      const resolve=templateInputs({editor,body,hint,add,field,tr:t,guide:x.guide});
      editor.append(add('small',t('الملفات والموافقات تخص كل تشغيل وحده. لا تحفظ بيانات الدخول في القالب.','Files and approvals apply to one run only. Keep credentials out of saved instructions.')));
      const pick=field(editor,t('ملف جديد لهذا التشغيل','New file for this run'),'','file');
      pick.accept='.txt,.md,.csv,.pdf,.docx,.xlsx';
      let input=null,reading=false,attempt=0,invalid=false;
      const note=add('small');note.setAttribute('role','status');
      const review=add('details','','work-source'),extract=add('pre','','lord-preview');
      extract.dir='auto';review.hidden=true;
      review.append(add('summary',t('راجع النص قبل التشغيل','Review extracted text')),
        add('small',t('عند التشغيل، يُرسل هذا النص ويُحفظ مع المهمة فقط.','Running sends the text below and stores it with this task only.')),extract);
      function resetReview(){extract.textContent='';review.hidden=true;review.open=false}
      const clear=button(t('إزالة الملف','Remove file'),()=>{
        resetReview();
        ++attempt;input=null;invalid=false;reading=false;pick.value='';note.textContent='';clear.hidden=true;
      });
      clear.hidden=true;
      editor.append(row(note,clear),review);
      pick.onchange=async()=>{
        const file=pick.files?.[0],ticket=++attempt;
        resetReview();input=null;invalid=false;clear.hidden=!file;
        reading=!!file;
        if(!file){note.textContent='';return}
        note.textContent=t('جارٍ استخراج النص…','Reading text…');
        try{
          const data=await documentFile(file);
          if(ticket!==attempt||!current()||rev!==serial)return;
          input=data;extract.textContent=data.content;review.hidden=false;
          note.textContent=t('هيتضمّن التشغيل نص الملف ده فقط · ','This run will include the new file text · ')+input.name;
        }catch{
          if(ticket===attempt){
            invalid=true;note.textContent=t('تعذر قراءة الملف. اختار ملفًا آخر أو احذفه.','Could not read this file. Replace or remove it.');
          }
        }finally{if(ticket===attempt)reading=false}
      };
      if(!x.guide?.unavailable&&(!x.guide||d.engine.access.executeSkills))controls.append(button(t('تشغيل يدوي','Run manually'),async()=>{
        if(!current()||rev!==serial)return;
        const title=resolve();
        if(!title)return;
        if(reading||invalid){pick.focus();return}
        if(required.checked&&!input){
          note.textContent=t('اختار ملف جديد للتشغيل.','Choose a new file to run this skill.');
          pick.focus();return;
        }
        const stamp=JSON.stringify([title,input,outputFormat?.value]);
        if(stamp!==previous){id=crypto.randomUUID();previous=stamp}
        const bound=binding(resolve);
        if(x.guide)await runTemplate('/api/skill-library',{...bound,action:'run',title,request:id,id:x.guide.id,...(input?{extract:input.content}:{})});
        else await runTemplate('/api/work',{...bound,title,requestId:id,mode:'agent',run:true,format:outputFormat.value,...(input?{file:input}:{})});
      }));
    }
    editor.append(controls);
    if(studio){
      const canvas=add('div','','artifact-canvas'),code=add('div','','suite-panel');
      const output=add('section','','artifact-preview');
      output.append(add('strong',t('معاينة مباشرة','Live preview')),preview);
      const label=body.parentNode,fields=label.previousElementSibling?.previousElementSibling;
      if(fields?.classList.contains('studio-fields'))code.append(fields,label.previousElementSibling);
      code.append(label);
      const find=add('details','','draft-search'),line=add('div','','lord-grid');
      const needle=field(line,t('ابحث عن','Find text'),'','text',250);
      const substitute=field(line,t('استبدل بـ','Replace with'),'','text',250);
      const feedback=add('small');feedback.setAttribute('role','status');
      let undo;
      const allowed=()=>['txt','docx','pptx'].includes(category.value);
      const update=(value,remember)=>{
        const before=body.value;
        body.value=value;
        body.dispatchEvent(new Event('input',{bubbles:true}));
        if(remember){undo={before,after:body.value};revert.hidden=false}
      };
      const revert=button(t('تراجع عن الاستبدال','Undo replacement'),()=>{
        if(undo&&allowed()&&body.value===undo.after)update(undo.before,false);
      });
      function clearChange(){
        find.hidden=!allowed();
        undo=null;revert.hidden=true;feedback.textContent='';
      }
      const inspect=()=>{
        const result=replaceInDraft(body.value,needle.value,substitute.value,body.maxLength);
        feedback.textContent=result.tooLong?t('النتيجة أطول من حد المحرر.','Result exceeds the editor limit.'):
          needle.value?t('عدد التطابقات ','Matches ')+result.count:'';
        return result;
      };
      const apply=button(t('استبدال الكل','Replace all'),()=>{
        if(!allowed()||!current()||rev!==serial)return;
        const result=inspect();
        if(!needle.value)return needle.focus();
        if(result.value===undefined||result.value===body.value)return;
        if(!result.value.trim()){
          feedback.textContent=t('لا يمكن إفراغ النص بالكامل.','The draft cannot be empty.');return;
        }
        update(result.value,true);
        feedback.textContent=t('تم الاستبدال في المسودة · ','Replaced in draft · ')+result.count;
      });
      const next=button(t('التطابق التالي','Find next'),()=>{
        if(!allowed()||!needle.value)return needle.focus();
        const text=body.value,query=needle.value;
        let start=text.indexOf(query,body.selectionEnd);
        if(start<0)start=text.indexOf(query);
        inspect();
        if(start<0)return;
        body.focus();
        body.setSelectionRange(start,start+query.length);
      });
      needle.oninput=substitute.oninput=inspect;
      body.addEventListener('input',clearChange);
      category.addEventListener('change',clearChange);
      find.append(add('summary',t('بحث واستبدال داخل المسودة','Find and replace in draft')),
        line,row(next,apply,revert),feedback);
      code.append(find);clearChange();
      canvas.append(code,output);
      editor.querySelector('.studio-delivery').before(canvas);
      editor.append(history,draftShare);
      reviewRevision();historyButton();
    }
  }
  await saved();
  if(memory)return;
  const recent=(await api('recent')).items.filter(x=>!templates||x.mode==='agent');
  const sourceBox=add('div','','suite-panel');list.before(sourceBox);
  const selection=field(sourceBox,templates?t('مهمة ناجحة لتحويل تعليماتها إلى قالب','Make a template from a completed task'):t('فتح نتيجة سابقة','Open a previous result'),'',[
    ['',t('اختار نتيجة','Choose a result')],...recent.map(x=>[x.id,x.title.slice(0,85)])]);
  async function refreshLinks(){
    const {items}=await api('links');
    links.replaceChildren();
    if(items.length)links.append(add('h4',t('روابط المشاركة النشطة','Active result links')));
    for(const x of items)links.append(row(add('span',x.excerpt),add('small',(x.revision?t('نسخة ','Revision ')+x.revision:t('النتيجة الأصلية','Original result'))+' · '+dt(x.expires)),
      button(t('إلغاء الرابط','Revoke link'),async()=>{
        await api('revoke',{id:x.id});
        for(const issued of panel.querySelectorAll('[data-issued]'))if(issued.dataset.issued===x.id)issued.remove();
        await refreshLinks();
      })));
  }
  async function load(id){
    if(!id||!replace())return;
    const order=++serial;
    const item=await api('result',{id,...(templates?{template:true}:{})});
    if(order!==serial)return;
    const title=item.title.slice(0,100);
    if(templates){
      edit({name:title,body:item.title.slice(0,1500).toWellFormed(),guide:item.guide,pair:item.pair,fileRequired:item.fileRequired,format:item.format},id);
      if(item.title.length>1500)status.textContent=t('راجع تعليمات القالب. الحد الأقصى ١٥٠٠ حرف.','Review the shortened instructions. Templates support up to 1,500 characters.');
      editor.scrollIntoView({block:'nearest'});return;
    }
    const draft=studioDraft(item.draft??item.result,item.format);
    if(draft.category==='app'){
      const spec=readApp(draft.body),target=appTargetFromTask(item.title);
      if(target){
        const updated=JSON.stringify({...spec,target});
        if(updated.length<=64000)draft.body=updated;
      }
    }
    edit({name:draft.category==='app'?readApp(draft.body).title:title,...draft});
    sharing.replaceChildren(shareBlock(id,item.result));
    editor.scrollIntoView({block:'nearest'});
  }
  function shareBlock(id,preview,revision){
    const block=add('details','','work-source'),draft=revision!==undefined;
    block.append(add('summary',draft?t('مشاركة النسخة المحفوظة ','Share saved revision ')+revision:t('مشاركة نسخة من النتيجة الأصلية','Share the original result')),
      add('p',draft?t('أي شخص معه الرابط هيقدر يقرأ النص التالي بالكامل، بما فيه أي مراجع أو أسماء واردة فيه. احذف المعلومات الخاصة واحفظ من جديد قبل المشاركة. التعديلات اللاحقة لا تغيّر الرابط.','Anyone with the link can read the full text below, including any references or names in it. Remove private details and save again before sharing. Later edits do not update this link.'):t('أي شخص معه الرابط هيقدر يقرأ النص التالي. راجع أي معلومات خاصة داخله. التعديلات في المحرر لا تظهر هنا.','Anyone with the link can read the text below. Check for private information. Edits in the draft are excluded.')),
      add('pre',preview,'lord-preview'));
    const duration=field(block,draft?t('صلاحية رابط النسخة','Revision link lifetime'):t('صلاحية الرابط','Link lifetime'),'24',[[1,t('ساعة','1 hour')],[24,t('يوم','1 day')],[168,t('أسبوع','7 days')],[720,t('٣٠ يوم','30 days')]]);
    const create=button(draft?t('إنشاء رابط للنسخة','Create revision link'):t('إنشاء رابط لهذا النص','Create link for this text'),async()=>{
      if(!block.isConnected)return;
      const r=await api(draft?'shareDraft':'share',{id,hours:Number(duration.value),preview,revision,confirm:true});
      const link=add('input');link.value=location.origin+'/api/shared-result#'+r.key;link.readOnly=true;link.dir='ltr';
      const issued=row(link,button(t('نسخ','Copy'),async()=>{link.select();await navigator.clipboard.writeText(link.value)}));
      issued.dataset.issued=r.id;
      issued.append(add('small',t('متاح حتى ','Available until ')+dt(r.expires)));
      if(block.isConnected){block.append(issued);create.remove();duration.disabled=true}
      else status.textContent=t('تم إنشاء الرابط. يمكنك إلغاؤه من الروابط النشطة.','Link created. You can revoke it under Active result links.');
      await refreshLinks();
    });
    block.append(create);return block;
  }
  selection.onchange=()=>load(selection.value).catch(()=>{status.textContent=t('تعذر فتح النتيجة','Could not open this result')});
  if(studio&&typeof focus?.appBrief==='string')build(focus.appBrief,'auto',focus.target);
  else if(focus){selection.value=focus;await load(focus)}
  if(studio)await refreshLinks();
}
