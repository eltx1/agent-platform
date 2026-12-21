import {readCsv} from './agent-csv.js';

export function estimateBox({root,add,button,field,tr:t,request,read,current,prepareEstimate,guides}){
  const box=add('details','','lord-budget'),out=add('p'),rev=()=>JSON.stringify(read());
  box.append(add('summary',t('تقدير التكلفة وخطة التنفيذ','Estimate cost & plan')));
  const guide=guides?.length?field(box,t('أضف تعليمات مهارة للتقدير','Include skill instructions in estimate'),'',
    [['',t('الطلب وحده','Brief only')],...guides.map(x=>[x.id,t(...guideLabels(x))])]):null;
  if(guide)guide.onchange=()=>{out.textContent=''};
  const goal=field(box,t('هدف اختياري بالتوكنات','Optional token target'),'','text',10);
  goal.inputMode='numeric';goal.dir='ltr';out.setAttribute('role','status');
  box.append(button(t('احسب تقديرًا','Estimate'),async()=>{
    const initial=rev(),{text,channel,calls=1}=read(),targetText=goal.value;
    out.textContent='';
    const skill=guides?.find(x=>x.id===guide?.value);
    const fresh=()=>current()&&initial===rev()&&targetText===goal.value&&(skill?.id||'')===(guide?.value||'');
    let bytes=new TextEncoder().encode(text).length;
    if(skill){
      if(!Number.isSafeInteger(skill.bytes)||skill.bytes<1){out.textContent=t('حدّث قائمة المهارات أولًا.','Refresh the skill catalog first.');return}
      bytes+=skill.bytes;
    }
    if(prepareEstimate){
      try{bytes=await prepareEstimate()}
      catch{
        if(current()&&initial===rev())out.textContent=t('راجع الصفحات والمصادر أولًا. اختر حتى ٨ صفحات نصية متتالية وبحد ٢٤٠٠٠ بايت للأدلة.','Check the selection. Use up to 8 consecutive text pages and at most 24,000 evidence bytes.');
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
    const amount=stats.input+stats.output,target=Number(goal.value.replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)&15)).replace(/[,٬\s]/g,''));
    out.textContent=[skill?t(...guideLabels(skill))+' · '+t('مراجعة الطلب ← تطبيق التعليمات ← تسليم النتيجة','Read brief → apply instructions → deliver result'):prepareEstimate?t('مراجعة الأدلة ← المقارنة ← كتابة التقرير بالإحالات','Review evidence → compare → report with citations'):channel==='chat'?t('مراجعة السياق ← الرد','Read context → respond'):
      calls>1?t('تقسيم المهمة ← تنفيذ متوازٍ ← مراجعة القائد','Divide brief → parallel work → lead review'):
      t('تحليل الطلب ← تنفيذ ← مراجعة النتيجة','Assess brief → execute → review'),
      t('تقدير النص الأساسي','Base text estimate')+' · '+stats.input+' '+t('دخول','in')+' + '+stats.output+' '+t('خروج','out')+' ≈ '+amount,
      stats.usd==null?t('سعر الموديل غير مسجّل','Price unavailable'):'≈ $'+stats.usd.toFixed(5),
      stats.remaining==null?'':t('المتبقي','Available')+' '+stats.remaining,
      target>0?(amount>target?t('أعلى من الهدف','Above target'):t('ضمن الهدف','Within target')):'',
      t('التقدير استرشادي. الملفات والأدوات قد تزيد الاستهلاك. يظل حد الباقة ساريًا.','Advisory only. Files and tools may increase usage. Plan limits still apply.')].filter(Boolean).join('\n');
  }),out);
  goal.oninput=()=>{out.textContent=''};
  root.append(box);
  return ()=>{out.textContent='';goal.value='';box.open=false};
}

// These labels aid discovery only. Eligibility and revocation always come
// from the authenticated catalog. Keep registry attribution visible.
export function guideLabels(x){
  if(x.en)return [x.ar,x.en];
  if(x.publisher==='terrycarter1985'&&x.slug==='markdown-table-generator')
    return ['تنسيق جداول ماركداون','Markdown table generator'];
  if(x.publisher==='huajianjiu000'&&x.slug==='professional-email-writer')
    return ['كتابة البريد الإلكتروني ورسائل الأعمال','Professional email writer'];
  if(x.publisher==='mike47512'&&x.slug==='release-notes')
    return ['كتابة ملاحظات الإصدار وسجل التغييرات','Release notes and changelog'];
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
    templates?[['task',t('مهمة يدوية','Manual task')]]:[['docx','Word'],['xlsx','Excel · CSV'],['pptx','PowerPoint'],['site','Website · JSON'],['txt',t('نص','Text')]];
  heading(memory?'Memory':templates?'Skills':'Studio');
  if(templates){
    const call=async data=>request('/api/skill-library',data);
    const {items}=await call({action:'catalog'});
    if(!current())return;
    const text=field(panel,t('أدخل طلبك ثم اضغط تشغيل بجوار المهارة','Enter the brief, then run a skill'),'','area');
    if(prepareTask&&d.engine.access.executeSkills)text.addEventListener('focus',prepareTask);
    const query=field(panel,t('تصفية المهارات','Filter skills'),'','search',100);
    const budget=add('div');panel.append(budget);
    estimateBox({root:budget,add,button,field,tr:t,request,current,guides:items,read:()=>({text:text.value,channel:'agent'})});
    text.addEventListener('input',()=>{budget.querySelector('p').textContent=''});
    const grid=add('div','','lord-grid');panel.append(grid);
    function render(){
      grid.replaceChildren();
      for(const x of items.filter(x=>[...guideLabels(x),x.slug,x.publisher,x.role].join(' ').toLowerCase().includes(query.value.toLowerCase().trim()))){
        const card=add('div','','work-source lord-card'),info=add('pre','','lord-preview');
        info.hidden=true;
        const name=t(...guideLabels(x));
        let stamp,id;
        const controls=row(button(t('التعليمات','Instructions'),async()=>{
          if(!info.hidden){info.hidden=true;return}
          const r=await call({action:'guide',id:x.id});
          if(current()&&r.sha===x.sha){info.textContent=r.body;info.hidden=false}
        }));
        if(d.engine.access.executeSkills)controls.append(button(t('تشغيل','Run'),async()=>{
          const title=text.value.trim();if(!title)return text.focus();
          if(stamp!==title){stamp=title;id=crypto.randomUUID()}
          await send(await call({action:'run',request:id,id:x.id,title}));
        },'primary'));
        card.append(add('strong',name),add('small',(x.en?'Lord AI':'ClawHub · @'+x.publisher+'/'+x.slug)+' · '+x.version),controls,info);
        grid.append(card);
      }
    }
    query.oninput=render;render();
    panel.append(button(t('المهارات الأصلية وطلبات ClawHub','Native skills & ClawHub requests'),()=>open('workspace')),
      add('h3',t('قوالبي اليدوية','My manual templates')));
  }
  if(memory)panel.append(add('small',t('تتحكم في استخدام كل معلومة في الردود المقبلة. الأسلوب والتفضيلات عامة، والمشاريع والقرارات حسب صلتها بالسؤال. تعديلها لا يمحو محادثة سابقة.','Choose which notes inform future replies. Style and preferences are general. Projects and decisions are matched to your question. Edits leave earlier conversations intact.')));
  if(studio)panel.append(row(shortcut(t('إنشاء صورة','Create image'),'imageOpen'),shortcut(t('إنشاء فيديو','Create video'),'videoOpen'),
    button(t('بحث وتقرير','Research report'),()=>open('explore'))));
  const list=add('div','','suite-panel'),editor=add('div','','suite-panel'),sharing=add('div','','suite-panel'),links=add('div','','suite-panel');
  let source='',serial=0,dirty=false;
  const replace=()=>!dirty||confirm(t('تجاهل التعديلات غير المحفوظة؟','Discard unsaved edits?'));
  panel.append(list,editor,sharing,links);
  const recall=memory?field(panel,t('ابحث بالمعنى في معلوماتي','Find a saved memory by meaning'),'','search',200):null;
  if(recall){
    const filter=row(button(t('بحث في معلوماتي','Find saved notes'),()=>saved(recall.value.trim())),button(t('الكل','Show all notes'),()=>{recall.value='';return saved()}));
    list.before(recall.parentNode,filter);
  }
  const saved=async(query='')=>{
    const {items}=await api(query?'search':'list',{kind,query});
    list.replaceChildren();
    if(query&&!items.length)list.append(add('small',t('لا توجد معلومات مطابقة','No matching notes')));
    if(!templates)list.append(button(memory?t('إضافة معلومة','Add memory'):t('ملف جديد','New file'),()=>{if(replace()){edit({});editor.scrollIntoView({block:'nearest'})}}));
    for(const x of items)list.append(row(button(x.name,async()=>{
      if(!replace())return;
      const rev=++serial,record=await api('read',{kind,id:x.id});
      if(rev===serial){edit(record);editor.scrollIntoView({block:'nearest'})}
    }),add('small',x.category+' · '+(memory?(x.enabled?t('مفعّلة','Enabled'):t('خاص','Private')):dt(x.updated))),
      button(t('حذف','Delete'),async()=>{
        if(!confirm(t('حذف هذا العنصر نهائيًا؟','Delete this item permanently?')))return;
        await api('delete',{kind,id:x.id,revision:x.revision});
        if(editor.dataset.id===x.id){editor.replaceChildren();dirty=false;serial++}
        await saved();
      })));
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
    const enabled=add('input');enabled.type='checkbox';enabled.checked=!!x.enabled;
    if(memory){
      const line=add('label','','work-choice');line.append(enabled,add('span',t('استخدمها في المحادثات القادمة','Use in future chats')));editor.append(line);
    }
    const controls=row(),preview=add('div','','lord-preview');
    const describe=()=>{
      hint.textContent=category.value==='pptx'?t('أول سطر عنوان الشريحة. افصل الشرائح بسطر ---، بحد ١٤ سطرًا و٩٠٠ حرف للشريحة.','Start each slide with a heading. Separate slides with --- on its own line. Up to 14 lines and 900 characters per slide.'):
        category.value==='xlsx'?t('جدول CSV بعناوين وأعمدة مفصولة بفواصل.','Enter CSV with column headers and comma-separated cells.'):
        category.value==='site'?t('حرر بيانات الصفحة بصيغة JSON.','Edit structured page content in JSON.'):''};
    function show(){
      preview.replaceChildren();if(!studio)return;
      try{
        if(category.value==='xlsx'){
          const table=add('table');
          for(const [i,cells] of readCsv(body.value).slice(0,60).entries()){
            const line=add('tr');for(const cell of cells.slice(0,20))line.append(add(i?'td':'th',cell));table.append(line);
          }
          preview.append(table);
        }else if(category.value==='pptx'){
          for(const slide of body.value.split(/\r?\n---[ \t]*\r?\n/).slice(0,40)){
            const [heading,...rest]=slide.trim().split('\n'),page=add('section','','lord-slide');
            page.append(add('h3',heading),add('p',rest.join('\n')));preview.append(page);
          }
        }else if(category.value==='site'){
          const a=JSON.parse(body.value);
          preview.append(add('b',a.brand),add('h2',a.title),add('p',a.summary));
          for(const s of a.sections.slice(0,6))preview.append(add('h3',s.title),add('p',s.body));
        }else preview.textContent=body.value;
      }catch{preview.textContent=t('راجع تنسيق الملف لإظهار المعاينة.','Check the format to preview this file.')}
    }
    category.onchange=()=>{if(!body.value&&category.value==='site')body.value=site;describe();show()};
    describe();show();
    let seq=0;
    editor.oninput=()=>{dirty=true;seq++;show()};
    async function save(){
      const count=seq;
      if(!body.value.trim()||!name.value.trim()){(!name.value.trim()?name:body).focus();return}
      const r=await api('save',{id:x.id,revision:x.revision,kind,source,name:name.value,body:body.value,category:category.value,enabled:enabled.checked});
      if(rev!==serial)return;
      x.id=r.id;x.revision=r.revision;editor.dataset.id=x.id;dirty=seq!==count;
      status.textContent=t('اتحفظت النسخة','Saved revision')+' '+r.revision;
      await saved();return rev===serial&&!dirty;
    }
    controls.append(button(t('حفظ','Save'),save,'primary'));
    if(studio)controls.append(button(t('حفظ وتنزيل','Save & download'),async()=>{
      if(!await save())return;
      const a=add('a');a.href='/api/lord/file?'+new URLSearchParams({id:x.id,revision:x.revision});
      a.download='Lord-AI.'+(category.value==='site'?'zip':category.value);a.click();
    }));
    if(templates){
      let previous,id;
      controls.append(button(t('تشغيل يدوي','Run manually'),async()=>{
        const title=body.value.trim();
        if(!title)return body.focus();
        if(title!==previous){id=crypto.randomUUID();previous=title}
        await send(await request('/api/work',{title,requestId:id,mode:'agent',run:true}));
      }));
    }
    editor.append(controls);if(studio)editor.append(preview);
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
    for(const x of items)links.append(row(add('span',x.excerpt),add('small',dt(x.expires)),
      button(t('إلغاء الرابط','Revoke link'),async()=>{
        await api('revoke',{id:x.id});sharing.querySelector('[data-issued]')?.remove();await refreshLinks();
      })));
  }
  async function load(id){
    if(!id||!replace())return;
    const order=++serial;
    const item=await api('result',{id});
    if(order!==serial)return;
    const title=item.title.slice(0,100);
    if(templates){edit({name:title,body:item.title.slice(0,1500)},id);return}
    edit({name:title,category:item.format==='csv'?'xlsx':item.format==='site'?'site':'docx',body:item.draft??item.result});
    const block=add('details','','work-source');
    block.append(add('summary',t('مشاركة نسخة من النتيجة الأصلية','Share the original result')),
      add('p',t('أي شخص معه الرابط هيقدر يقرأ النص التالي. راجع أي معلومات خاصة داخله. التعديلات في المحرر لا تظهر هنا.','Anyone with the link can read the text below. Check for private information. Edits in the draft are excluded.')),
      add('pre',item.result,'lord-preview'));
    const duration=field(block,t('صلاحية الرابط','Link lifetime'),'24',[[1,t('ساعة','1 hour')],[24,t('يوم','1 day')],[168,t('أسبوع','7 days')],[720,t('٣٠ يوم','30 days')]]);
    const create=button(t('إنشاء رابط لهذا النص','Create link for this text'),async()=>{
      const r=await api('share',{id,hours:Number(duration.value),preview:item.result,confirm:true});
      const link=add('input');link.value=location.origin+'/api/shared-result#'+r.key;link.readOnly=true;link.dir='ltr';
      const issued=row(link,button(t('نسخ','Copy'),async()=>{link.select();await navigator.clipboard.writeText(link.value)}));
      issued.dataset.issued='';block.append(issued);create.remove();await refreshLinks();
    });
    block.append(create);sharing.replaceChildren(block);
  }
  selection.onchange=()=>load(selection.value).catch(()=>{status.textContent=t('تعذر فتح النتيجة','Could not open this result')});
  if(focus){selection.value=focus;await load(focus)}
  if(studio)await refreshLinks();
}
