import {documentFile} from './documents.js';

// Keep editable extracts in this panel only. No browser storage or shared
// agent preferences. Each invocation creates a fresh owner-bound task.
// A new assistant never inherits an identity, tools, files or past tasks
// by copying the owner's role and writing style.
export function duplicateStyle(profile,suffix){
  return {name:profile.name.slice(0,60-suffix.length).toWellFormed().trimEnd()+suffix,
    specialty:profile.specialty,personality:profile.personality};
}

// A real update invalidates outstanding work. Compare the same trimmed
// fields stored by the API, preserving reference order but ignoring grant order.
// No private names, file text or prompt values leave this comparison.
export function assistantChanges(before,after){
  const source=before.files,next=after.files;
  const previous=new Map(source.map(f=>[f.name,f.content]));
  const names=new Set(next.map(f=>f.name.trim()));
  const added=next.filter(f=>!previous.has(f.name.trim())).length;
  const removed=source.filter(f=>!names.has(f.name)).length;
  const replaced=next.filter(f=>previous.has(f.name.trim())&&previous.get(f.name.trim())!==f.content).length;
  const reordered=!added&&!removed&&source.some((f,i)=>next[i].name.trim()!==f.name);
  const style=['name','specialty','personality'].some(k=>before[k]!==after[k].trim());
  const granted=after.tools.filter(k=>!before.tools.includes(k));
  const revoked=before.tools.filter(k=>!after.tools.includes(k));
  if(!style&&!added&&!removed&&!replaced&&!reordered&&!granted.length&&!revoked.length)return null;
  return {style,added,removed,replaced,reordered,granted,revoked};
}

export async function assistantPanel({prepareTask,root,field,button,add,row,request,launch,open,current,tr:t,status,d}){
  const templates=[
    [t('إدارة الشركة','Company operations'),t('تنظيم العمل ومتابعة القرارات','Operations and decision tracking'),
      t('ابدأ بأهم قرار. رتّب المهام حسب الأولوية، وحدد المسؤول والموعد لو مذكورين. وضّح الناقص.','Lead with the decision. Rank next actions and identify owners and due dates where known. Call out missing details.')],
    [t('البرمجة','Programming'),t('مراجعة الكود وحل الأخطاء','Code reviews and debugging'),
      t('اشرح السبب، واقترح أصغر تعديل مفيد مع اختبارات. فرّق بين المتوقع والمجرّب.','Explain the cause, propose a small fix and give tests. Distinguish expected results from actual observations.')],
    [t('التسويق','Marketing'),t('تصميم حملات قابلة للقياس','Measurable campaigns'),
      t('ابدأ بالجمهور والهدف. اقترح رسالتين وتجربة لمقارنتهما ومؤشر نجاح واضح.','Start with audience and goal. Offer two messages, a comparison test and a clear success metric.')],
    [t('الدراسة','Study'),t('فهم الدروس والمراجعة','Learning and revision'),
      t('اشرح ببساطة وبمثال، ثم اسألني سؤالًا قصيرًا يكشف مدى فهمي.','Explain simply with an example. End with a short question that checks my understanding.')],
    [t('تحليل الأرباح','Profit analysis'),t('الإيرادات والمصاريف وهامش الربح','Revenue, expenses and profit margin'),
      t('راجع الفترة والعملة. بيّن المعادلات ومصدر كل رقم. اسأل عن البيانات الناقصة قبل الاستنتاج.','Check the period and currency. Show formulas and the source of each number. Ask about missing data before drawing conclusions.')],
    [t('صناعة المحتوى','Content creation'),t('الكتابة والتحرير للمنصات الرقمية','Writing for digital platforms'),
      t('حافظ على صوتي. قدّم افتتاحية قوية ومسودة مركزة ثم بديلًا أقصر يناسب القناة.','Keep my voice. Give a memorable opening, a focused draft and a shorter version for the chosen channel.')]
  ];
  const labels={web_search:t('البحث على الويب','Search the web'),web_fetch:t('قراءة صفحة عامة','Read a public page')};
  const states={draft:t('مسودة','Draft'),queued:t('في الانتظار','Queued'),running:t('شغالة','Running'),
    complete:t('اكتملت','Complete'),paused:t('متوقفة','Paused'),cancelled:t('ملغاة','Cancelled'),uncertain:t('غير مؤكدة','Unconfirmed')};
  const errors={
    stale:t('نسخة المساعد اتغيّرت. افتحه من القائمة من جديد.','This assistant changed. Open it again from the list.'),
    forbidden:t('الصلاحية دي غير متاحة. راجع إعدادات المساعد وباقتك.','Permission unavailable. Check this assistant and your plan.'),
    invalid:t('راجع الحقول المطلوبة ولو فيه رابط، استخدم صفحة HTTPS عامة.','Check the required fields and use a public HTTPS address for page reads.'),
    invalid_file:t('تعذرت قراءة الملف. جرّب ملفًا نصيًا أو مستندًا مدعومًا.','Could not read the file. Try a text file or supported document.'),
    duplicate_file:t('فيه ملف بنفس الاسم. احذفه الأول أو اختار اسم مختلف.','That filename is already in use. Remove the existing file or rename the new one.'),
    vision_unavailable:t('صفحة في الملف محتاجة تعرّف ضوئي. استخدم PDF فيه نص قابل للتحديد.','One page needs OCR. Use a PDF with selectable text.'),
    document_long:t('المستند أطول من الحد. اختار جزء أصغر.','This document is too long. Choose a shorter extract.'),
    too_large:t('قلّل حجم المرفقات أو اختصر التعليمات.','Reduce attachment size or shorten the instructions.'),
    upgrade_pending:t('التشغيل غير متاح مؤقتًا. تقدر تحفظ المساعد وترجع له بعدين.','Runs are temporarily unavailable. You can still save your assistant.'),
    workspace_busy:t('المساحة مشغولة. استنى لحد ما تنتهي المهمة الحالية.','Workspace busy. Wait for the current operation to finish.'),
    no_sources:t('الأداة مرجّعتش مصادر، فالمهمة ما بدأتش. جرّب استعلام تاني.','No sources returned. The task did not start. Try a different query.'),
    assistant_limit:t('وصلت للحد الأقصى وهو ٤٠ مساعد.','You have reached the limit of 40 assistants.'),
    too_many:t('طلبات كتير في وقت قصير. جرّب بعد دقيقة.','Too many requests. Try again in a minute.')
  };
  const area=add('section','','assistant-panel');
  root.replaceChildren(area);
  const live=()=>current()&&area.parentNode===root;
  const api=body=>request('/api/custom-agents',body);
  let available=[],busy=false;
  async function safe(fn){
    if(!live()||busy)return;
    busy=true;
    status.textContent='';
    area.setAttribute('aria-busy','true');
    try{await fn()}
    catch(e){
      if(live()){
        status.textContent=errors[e.message]||(['token_cap','daily_task_cap','monthly_cap'].includes(e.message)?
          t('راجع الرصيد المتاح للمهام.','Check your remaining task allowance.'):
          t('تعذر تأكيد الطلب. راجع القائمة وسجل المهام قبل المحاولة من جديد.','Request unconfirmed. Check your assistants and recent tasks before trying again.'));
        status.scrollIntoView({block:'nearest'});
      }
    }finally{busy=false;area.removeAttribute('aria-busy')}
  }
  const act=(label,fn,cls)=>button(label,()=>safe(fn),cls);
  const title=text=>{
    const h=add('h3',text);h.tabIndex=-1;h.dir='auto';
    return h;
  };
  const bar=(heading,...controls)=>row(title(heading),...controls);
  const hint=text=>add('small',text,'muted');
  const all=()=>act(t('كل المساعدين','All assistants'),home);
  const focused=()=>area.querySelector('h3')?.focus({preventScroll:true});
  const size=files=>new TextEncoder().encode(JSON.stringify(files)).length;
  function fileEntry(f){
    const details=add('details','','assistant-file'),name=add('summary',f.name),body=add('pre',f.content);
    name.dir=body.dir='auto';body.tabIndex=0;details.append(name,body);return details;
  }
  function card(name,subtitle,fn){
    const b=act('',fn,'assistant-card'),heading=add('strong',name),text=add('span',subtitle);
    heading.dir=text.dir='auto';b.append(heading,text);return b;
  }
  async function home(){
    const result=await api({action:'list'});
    if(!live())return;
    available=result.tools;
    area.replaceChildren(bar(t('مساعديني','My assistants'),act(t('مساعد جديد','New assistant'),()=>edit(), 'primary')));
    if(result.items.length){
      const saved=add('div','','assistant-grid');
      const query=field(area,t('ابحث بالاسم أو التخصص','Search names and specialties'),'','search',140);
      const fold=s=>s.normalize('NFKD').toLowerCase().replace(/[\p{M}ـ]/gu,'');
      const empty=hint(t('لا يوجد مساعد مطابق.','No saved assistants match.'));
      const draw=()=>{
        const words=fold(query.value).trim().split(/\s+/u);
        saved.replaceChildren();
        for(const a of result.items)if(words.every(w=>fold(a.name+' '+a.specialty).includes(w)))
          saved.append(card(a.name,a.specialty,()=>read(a.id)));
        empty.hidden=!!saved.childElementCount;
      };
      query.oninput=draw;
      area.append(saved,empty);draw();
    }
    const cards=add('div','','assistant-grid');
    area.append(add('strong',t('ابدأ بقالب وعدّله على طريقتك','Start from a template')),cards);
    for(const [name,specialty,personality] of templates)cards.append(card(name,specialty,()=>edit({name,specialty,personality})));
    area.append(hint(t('كل مساعد له ملفاته وأدواته. كل مهمة بتبدأ من غير محادثاتك السابقة.','Each assistant has its own files and tools. Every task starts without your previous conversations.')));
    focused();
  }
  function edit(a={}){
    const files=[...(a.files||[])],tools=new Map(),form=add('div','','assistant-form');
    area.replaceChildren(bar(a.id?t('تعديل المساعد','Edit assistant'):t('مساعد جديد','New assistant'),all()),form);
    const name=field(form,t('الاسم','Name'),a.name||'','text',60);
    const specialty=field(form,t('التخصص','Specialty'),a.specialty||'','text',180);
    const personality=field(form,t('الشخصية وطريقة الرد','Personality and response style'),a.personality||'','area',480);
    for(const el of [name,specialty,personality]){el.required=true;el.dir='auto'}
    personality.rows=3;
    const rules=add('fieldset','','assistant-rules');
    rules.append(add('legend',t('الأدوات المسموحة','Allowed tools')));
    for(const [key,label] of Object.entries(labels)){
      const wrap=add('label','','work-choice'),check=add('input');
      check.type='checkbox';check.disabled=!available.includes(key);
      check.checked=!check.disabled&&!!a.tools?.includes(key);tools.set(key,check);
      wrap.append(check,add('span',label));rules.append(wrap);
    }
    form.append(rules,hint(available.length?
      t('كل الأدوات مقفولة افتراضيًا. لكل مهمة اختار أداة واحدة أو بدون أدوات.','Tools start off. Choose one allowed tool or none for each task.'):
      t('البحث والقراءة غير متاحين في الباقة الحالية. الحفظ هيزيل صلاحياتهم.','Web tools are unavailable on this plan. Saving removes their permissions.')));
    const list=add('div','','assistant-files'),meter=hint(''),upload=field(form,t('ملفات مرجعية خاصة','Private reference files'),'','file');
    upload.multiple=true;upload.accept='.txt,.md,.csv,.docx,.xlsx,.pdf';
    function draw(){
      meter.textContent=files.length+'/6 · '+size(files).toLocaleString()+' / 24,000 '+t('بايت بعد استخراج النص','bytes after text extraction');
      list.replaceChildren();
      for(const f of files){
        const remove=act(t('إزالة','Remove'),()=>{files.splice(files.indexOf(f),1);draw()});
        remove.setAttribute('aria-label',t('إزالة ','Remove ')+f.name);
        list.append(row(fileEntry(f),remove));
      }
    }
    draw();
    upload.onchange=()=>{
      const incoming=[...upload.files];upload.value='';
      safe(async()=>{
        if(files.length+incoming.length>6)throw Error('too_large');
        const batch=[...files];
        for(const file of incoming){
          const extract=await documentFile(file);
          if(!live())return;
          if(batch.some(f=>f.name.normalize('NFKC').toLowerCase()===extract.name.normalize('NFKC').toLowerCase()))throw Error('duplicate_file');
          batch.push(extract);
          if(size(batch)>24000)throw Error('too_large');
        }
        files.splice(0,files.length,...batch);draw();
      });
    };
    form.append(meter,list,hint(t('TXT وMD وCSV وWord وExcel وPDF نصّي. راجع النص المستخرج قبل الحفظ. بيتبعت للنموذج مع كل مهمة، فبلاش تضيف أسرار أو كلمات مرور.','TXT, MD, CSV, Word, Excel and text PDFs. Review the extracted text before saving. It goes to the model on each task. Keep secrets and passwords out.')));
    let receipt,last;
    const save=act(t('حفظ المساعد','Save assistant'),async()=>{
      for(const el of [name,specialty,personality])if(!el.value.trim()){el.focus();throw Error('invalid')}
      const profile={name:name.value,specialty:specialty.value,personality:personality.value,
        tools:[...tools].filter(([,check])=>check.checked).map(([key])=>key),files};
      if(a.id){
        const delta=assistantChanges(a,profile);
        if(!delta){
          status.textContent=t('مفيش تغييرات للحفظ. المهام والموافقات زي ما هي.','No changes to save. Tasks and approvals are unchanged.');
          status.scrollIntoView({block:'nearest'});return;
        }
        const summary=[];
        if(delta.style)summary.push(t('الأسلوب السابق هيفضل في السجل.','The previous style will stay in history.'));
        const toolsText=keys=>keys.map(key=>labels[key]||key).join(' · ');
        if(delta.granted.length)summary.push(t('سماح جديد باستخدام ','Allow ')+toolsText(delta.granted));
        if(delta.revoked.length)summary.push(t('إلغاء السماح باستخدام ','Revoke ')+toolsText(delta.revoked));
        if(delta.added)summary.push(t('مراجع جديدة ','References added ')+delta.added);
        if(delta.removed)summary.push(t('مراجع محذوفة ','References removed ')+delta.removed);
        if(delta.replaced)summary.push(t('مراجع تغيّر محتواها ','Reference contents changed ')+delta.replaced);
        if(delta.reordered)summary.push(t('اتغير ترتيب المراجع.','Reference order changed.'));
        summary.push(t('الحفظ هيلغي المهام المنتظرة والموافقات المعلقة ويمنع استئناف النسخة القديمة. تحفظ؟',
          'Saving cancels queued tasks, expires pending approvals and prevents resuming older runs. Save changes?'));
        if(!confirm(summary.join('\n')))return;
      }
      const signature=JSON.stringify(profile);
      if(signature!==last){receipt=crypto.randomUUID();last=signature}
      const result=await api({...profile,...(a.id?{action:'update',id:a.id,revision:a.revision}:{action:'create',request:receipt})});
      if(live())await read(result.id);
    },'primary');
    form.append(row(save,act(t('إلغاء','Cancel'),()=>a.id?read(a.id):home())));
    name.focus();
  }
  function styleHistory(a){
    const ref={id:a.id,revision:a.revision};
    const section=add('div','','assistant-form');
    const display=act(t('سجل الأسلوب','Style history'),async()=>{
      const {items}=await api({action:'styles',...ref});
      if(!live())return;
      section.replaceChildren(row(add('strong',t('سجل الأسلوب','Style history')+' · '+items.length),
        act(t('إغلاق','Close'),()=>section.replaceChildren(display))));
      if(!items.length)return section.append(hint(t('لسه مفيش تعديلات محفوظة للأسلوب.','No previous styles saved yet.')));
      section.append(hint(t('الاسترجاع يغيّر الاسم والتخصص والشخصية فقط. الملفات والصلاحيات الحالية تفضل زي ما هي.',
        'Restore changes the name, specialty and personality. Files and permissions stay as they are.')));
      for(const old of items){
        const details=add('details','','assistant-file');
        const label=add('summary','#'+old.revision+' · '+old.name+' · '+new Date(old.updated).toLocaleString());
        const personality=add('pre',old.personality);
        label.dir=personality.dir='auto';
        details.append(label,add('strong',old.specialty),personality,
          act(t('استرجع الأسلوب','Restore style'),async()=>{
            if(!confirm(t('هنحفظ الأسلوب كنسخة جديدة ونلغي المهام المنتظرة والموافقات القديمة. نكمل؟',
              'Save this style as a new revision and cancel queued tasks and pending approvals?')))return;
            await api({action:'restoreStyle',...ref,from:old.revision,confirm:true});
            if(live())await read(a.id);
          }));
        section.append(details);
      }
      section.append(act(t('مسح سجل الأسلوب','Clear style history'),async()=>{
        if(!confirm(t('مسح كل الأساليب السابقة نهائيًا مع الاحتفاظ بالأسلوب الحالي؟',
          'Permanently delete previous styles and keep the current one?')))return;
        await api({action:'clearStyles',...ref,confirm:true});
        if(live())section.replaceChildren(display);
      }));
    });
    section.append(display);
    return section;
  }
  async function read(id){
    const a=await api({action:'read',id});
    if(!live())return;
    const remove=act(t('حذف','Delete'),async()=>{
      if(!confirm(t('هتحذف المساعد وملفاته وتلغي المهام المنتظرة. النتائج السابقة هتفضل في السجل. متأكد؟','Delete this assistant and its files and cancel queued runs? Existing results stay in your history.')))return;
      await api({action:'delete',id,revision:a.revision,confirm:true});
      if(live())await home();
    });
    const duplicate=act(t('نسخ الأسلوب فقط','Copy style only'),()=>{
      edit(duplicateStyle(a,t(' · نسخة',' · Copy')));
      status.textContent=t('مسودة جديدة بنفس التخصص والأسلوب. الملفات والأدوات غير منسوخة.',
        'New draft with the same specialty and style. No files or tools were copied.');
    });
    area.replaceChildren(bar(a.name,all(),act(t('تعديل','Edit'),()=>edit(a)),duplicate,remove),add('strong',a.specialty));
    const info=add('details','','assistant-file');
    info.append(add('summary',t('الشخصية والملفات','Personality and files')+' · '+a.files.length),add('p',a.personality),...a.files.map(fileEntry));
    area.append(info,styleHistory(a));
    const form=add('div','','assistant-form');area.append(form);
    const prompt=field(form,t('المهمة','Task'),'','area',950);prompt.dir='auto';prompt.rows=4;prompt.required=true;
    const choices=a.tools.filter(k=>available.includes(k)).map(k=>[k,labels[k]]);
    const tool=field(form,t('أداة المهمة','Tool for this task'),'', [['',t('بدون أدوات','No tools')],...choices]);
    tool.disabled=!choices.length;
    const lookup=add('div','','assistant-form'),query=field(lookup,t('الاستعلام الخارجي','External query'));
    const note=hint('');
    form.append(lookup);lookup.append(note);
    tool.onchange=()=>{
      lookup.hidden=!tool.value;
      const fetch=tool.value==='web_fetch';
      query.value='';query.dir='auto';query.maxLength=fetch?700:250;
      query.placeholder=fetch?'https://…':t('كلمات البحث فقط','Search terms only');
      note.textContent=t('الأداة هتستلم بس الرابط أو كلمات البحث اللي كتبتها هنا. النتيجة هتدخل مع ملفاتك في تحليل المهمة.','Only this URL or query goes to the tool. Its result joins your files for analysis.');
    };
    tool.onchange();
    if(prepareTask&&d.engine?.work&&d.agentExtended)prompt.addEventListener('focus',event=>{
      if(live()&&!tool.value)prepareTask(event);
    });
    let last,receipt;
    const run=act(t('تشغيل المهمة','Run task'),async()=>{
      if(!prompt.value.trim()){prompt.focus();throw Error('invalid')}
      if(tool.value&&!query.value.trim()){query.focus();throw Error('invalid')}
      const data={action:'run',id,revision:a.revision,title:prompt.value,tool:tool.value||null,query:query.value};
      const signature=JSON.stringify(data);
      if(last!==signature){last=signature;receipt=crypto.randomUUID()}
      const result=await api({...data,request:receipt});
      if(live())await (result.review?open('reviews'):launch(result.id));
    },'primary');
    if(d.engine?.work&&d.agentExtended)form.append(row(run,hint(t('ضمن حصة المهام','Uses your task allowance'))));
    else form.append(hint(errors.upgrade_pending));
    if(a.recent.length){
      area.append(add('strong',t('آخر المهام','Recent tasks')));
      for(const item of a.recent)area.append(card(item.title,states[item.state]||item.state,()=>launch(item.id)));
    }
    focused();
  }
  await safe(home);
}
