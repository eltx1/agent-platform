// Never copy instructions, links or descriptions from a skills provider into
// a prompt. A draft goes through the usual task form, quota and approvals.
function templates(t){
  return {
    '1password':[t('تنظيم خزائن كلمات المرور','Vault organization'),t('اقترح طريقة لتصنيف خزائن فريق خيالي باستخدام أمثلة وهمية فقط.','Suggest how a fictional team could organize its vaults. Use invented examples only.')],
    'apple-notes':[t('ملاحظات Apple','Apple Notes'),t('نظّم النص المرفق في ملخص وفقرات قصيرة وقائمة متابعة.','Organize the supplied text into a summary, short sections and follow-ups.')],
    'apple-reminders':[t('تذكيرات Apple','Apple Reminders'),t('استخرج من النص قائمة بالتذكيرات المقترحة ومواعيدها للمراجعة.','Extract a proposed list of reminders and dates from the text for review.')],
    'bear-notes':[t('ملاحظات Bear','Bear notes'),t('اقترح عناوين ووسومًا للملاحظات المرفقة.','Suggest titles and tags for these notes.')],
    blucli:[t('صوت BluOS','BluOS audio'),t('اشرح حالة التشغيل الواردة في المثال واقترح خطوات التحقق.','Explain the playback status in the example and suggest checks.')],
    camsnap:[t('مراجعة اللقطات','Snapshot review'),t('راجع إضاءة الصورة المرفقة وتكوينها دون الاتصال بكاميرا.','Review the lighting and framing of the supplied image without connecting to a camera.')],
    clawhub:[t('مراجعة المهارات','Skill review'),t('قارن وصفَي المهارتين المرفقين من حيث الاستخدام والصلاحيات اللازمة.','Compare the two supplied skill descriptions by purpose and required permissions.')],
    'coding-agent':[t('مراجعة الكود','Code review'),t('راجع الكود المرفق واقترح تعديلًا واختبارات في نص الرد.','Review the supplied code and describe a change and tests in your reply.')],
    'control-ui':[t('واجهة التحكّم','Control interface'),t('اشرح عناصر التحكم الظاهرة في لقطة الشاشة المرفقة.','Explain the controls visible in the supplied screenshot.')],
    'create-blobster':[t('تصميم شخصية','Character design'),t('اقترح ملامح شخصية أصلية وألوانها وحركاتها في وصف موجز.','Outline an original character with colors, expressions and movements.')],
    'create-template':[t('قوالب العمل','Work templates'),t('اقترح قالبًا نصيًا لمراجعة عمل الفريق وحدّد أقسامه.','Draft a text outline for a team review template.')],
    eightctl:[t('إعدادات النوم','Sleep system settings'),t('اشرح مؤشرات الجدول المرفق دون تغيير إعدادات الجهاز.','Interpret the supplied schedule without changing any device settings.')],
    'text-assistance':[t('مراجعة النصوص','Text review'),t('قارن بين الصياغتين المرفقتين واقترح نسخة أوضح.','Compare the two drafts and suggest a clearer version.')],
    'gh-issues':[t('فرز تذاكر GitHub','GitHub issue triage'),t('رتّب التذاكر المرفقة وفق الأثر والأولوية واذكر أسباب الترتيب.','Prioritize the supplied issues by impact and explain the ranking.')],
    gog:[t('تنظيم العمل المكتبي','Office planning'),t('استخرج من نص الاجتماع المرفق القرارات والمواعيد والمسؤوليات.','Extract decisions, deadlines and responsibilities from the supplied meeting notes.')],
    healthcheck:[t('فحص حالة الخدمة','Service health review'),t('لخّص مؤشرات الخدمة المرفقة وحدّد القيم التي تتطلب مراجعة.','Summarize the supplied service metrics and flag values worth reviewing.')],
    himalaya:[t('مراجعة البريد','Email review'),t('لخّص نص الرسالة المرفق واقترح ردًا للمراجعة فقط.','Summarize the pasted email and draft a reply for review only.')],
    mcporter:[t('مراجعة أدوات MCP','MCP tool review'),t('اشرح وظيفة كل أداة في القائمة المرفقة باستخدام أمثلة وهمية.','Explain each tool in the supplied list with fictional examples.')],
    'model-usage':[t('تحليل الاستهلاك','Usage analysis'),t('حلّل جدول الاستهلاك المرفق وحدّد أعلى الأيام استخدامًا.','Identify the busiest days in the supplied usage table.')],
    'node-connect':[t('ربط الأجهزة','Device pairing'),t('اشرح متطلبات اقتران الجهاز الموصوف دون تنفيذ الاقتران.','Explain pairing requirements for the described device without pairing it.')],
    'node-inspect-debugger':[t('تشخيص Node.js','Node.js debugging'),t('فسّر رسالة الخطأ المرفقة واقترح حالة اختبار للكود.','Interpret the supplied error and suggest a test case for the code.')],
    notion:[t('تنظيم Notion','Notion structure'),t('اقترح هيكلًا لصفحة مشروع بأقسامها وحالات المهام.','Suggest a project page structure with sections and task states.')],
    obsidian:[t('ربط ملاحظات Obsidian','Obsidian links'),t('حدّد الروابط المنطقية بين الملاحظات المرفقة واقترح عناوين موحّدة.','Find relationships among the supplied notes and suggest consistent titles.')],
    'audio-transcription':[t('مراجعة التفريغ الصوتي','Transcript review'),t('نظّم نص التفريغ المرفق حسب المتحدثين وحدّد العبارات غير الواضحة.','Organize the supplied transcript by speaker and flag unclear phrases.')],
    'local-transcription':[t('تفريغ صوتي محلي','Local transcription'),t('راجع نص التفريغ المرفق واقترح تصحيحات للترقيم.','Review the supplied transcript and suggest punctuation changes.')],
    openhue:[t('تخطيط الإضاءة','Lighting design'),t('اقترح مشهد إضاءة للغرفة الموصوفة في نص الرد.','Describe a proposed lighting scene for this room.')],
    oracle:[t('مراجعة المتطلبات','Requirements review'),t('راجع مواصفات المشروع المرفقة وحدّد الأسئلة اللازمة قبل التنفيذ.','Review the supplied specification and identify open questions.')],
    ordercli:[t('مراجعة الطلبات','Order review'),t('رتّب بيانات الطلبات المرفقة حسب الحالة والتوقيت.','Group the supplied orders by status and time.')],
    peekaboo:[t('مراجعة واجهة macOS','macOS interface review'),t('اشرح عناصر الواجهة في الصورة المرفقة دون التحكم بالجهاز.','Explain the supplied screenshot without controlling the device.')],
    'python-debugpy':[t('تشخيص Python','Python debugging'),t('اشرح تتبع الخطأ المرفق وحدّد اختبارًا مناسبًا للحالة.','Explain the supplied traceback and suggest a test case.')],
    sag:[t('نص التعليق الصوتي','Narration scripts'),t('اقترح صياغة مناسبة للقراءة بصوت عالٍ مع مواضع التوقف.','Suggest narration wording with natural pauses.')],
    'sherpa-onnx-tts':[t('القراءة الصوتية المحلية','Local speech'),t('اقترح تهجئة للكلمات صعبة النطق في النص المرفق.','Suggest pronunciation guides for difficult words in this text.')],
    'skill-creator':[t('تصميم المهارات','Skill design'),t('اكتب مواصفات مقترحة لمهارة، وحدّد مدخلاتها ومخرجاتها وحدودها.','Outline a proposed skill with inputs, outputs and limits.')],
    sonoscli:[t('سماعات Sonos','Sonos speakers'),t('راجع توزيع السماعات الموصوف واقترح تنظيم الغرف.','Review the described speaker layout and suggest room groups.')],
    spike:[t('دراسة الجدوى التقنية','Feasibility review'),t('قارن النهجين المقترحين وحدّد أصغر تجربة لاحقة يمكنها حسم القرار.','Compare these approaches and outline a small experiment to inform the decision.')],
    'spotify-player':[t('قوائم الموسيقى','Music playlists'),t('اقترح ترتيبًا للأغاني المرفقة حسب الإيقاع والمزاج.','Suggest an order for these songs based on tempo and mood.')],
    'things-mac':[t('تنظيم مهام Things','Things task planning'),t('حوّل القائمة المرفقة إلى اقتراح لمشاريع ومهام ومواعيد.','Group this list into proposed projects, tasks and deadlines.')],
    tmux:[t('مراجعة جلسات الطرفية','Terminal session review'),t('فسّر المخرجات النصية المرفقة ووضّح حالة كل جلسة.','Explain the supplied terminal output and summarize each session state.')],
    trello:[t('تخطيط لوحة Trello','Trello board planning'),t('اقترح أعمدة وبطاقات للعمل الموصوف ورتّبها حسب الأولوية.','Suggest columns and prioritized cards for the described work.')],
    xurl:[t('مراجعة المنشورات','Post review'),t('راجع صياغة المنشور المرفق واقترح نسختين للمراجعة.','Review the supplied post and suggest two alternatives for review.')],
    'creative-project':[t('الهوية البصرية','Visual identity'),t('اقترح اتجاهين للهوية البصرية واشرح الألوان والخطوط المناسبة.','Suggest two visual identity directions and explain the color and type choices.')],
    'diagram-maker':[t('المخططات','Diagrams'),t('ارسم خطوات العمل في مخطط نصي بصيغة Mermaid ووضّح نقاط القرار.','Map the workflow in Mermaid and explain its decision points.')],
    visualize:[t('عرض البيانات','Data visualization'),t('اختر أنسب طريقة لعرض الأرقام، ولخّص الاتجاهات في جدول.','Choose a chart for these values and summarize the trends in a table.')],
    'meme-maker':[t('أفكار الميمز','Meme ideas'),t('اقترح ثلاث أفكار أصلية لميم مع نص قصير لكل فكرة.','Propose three original meme concepts with short captions.')],
    summarize:[t('التلخيص','Summaries'),t('لخّص النص التالي وحدّد أهم القرارات والأسئلة المفتوحة.','Summarize the following text, key decisions and open questions.')],
    weather:[t('الطقس','Weather'),t('راجع توقعات الطقس للمدينة والتاريخ المطلوبين واذكر المصدر ووقت التحديث.','Check the forecast for the requested city and date and cite the source and update time.')],
    github:[t('مراجعة تذاكر GitHub','GitHub issue review'),t('راجع التذكرة المرفقة واقترح إصلاحًا واختبارًا دون تعديل المستودع.','Review the supplied issue and propose a fix and test without modifying the repository.')],
    blogwatcher:[t('متابعة المدوّنات','Blog updates'),t('لخّص آخر تحديثات المدوّنة مع تاريخ كل خبر ورابطه.','Summarize the latest posts with dates and links.')],
    gifgrep:[t('البحث عن GIF','GIF search'),t('اقترح عبارات بحث للعثور على صور GIF تناسب الفكرة.','Suggest search terms for GIFs that fit the concept.')],
    goplaces:[t('البحث عن الأماكن','Place search'),t('قارن الأماكن المقترحة وفق الموقع ومواعيد العمل واذكر المصادر.','Compare the suggested places by location and opening hours and cite the sources.')],
    'nano-pdf':[t('مراجعة PDF','PDF review'),t('راجع النص المستخرج من المستند واقترح تعديلات مرتبة حسب الصفحة.','Review the extracted document text and suggest changes by page.')],
    songsee:[t('التحليل الصوتي','Audio analysis'),t('اشرح الرسم الطيفي المرفق ووضّح حدود الاستنتاجات.','Explain the supplied spectrogram and the limits of the analysis.')]
  };
}

export function skills({root,request,tr:t,active,access,compose,runSkill,open}){
  if(!active()||access?.skills!==true)return;
  const catalog=templates(t);
  // Other entries can describe privileged integrations. Their examples are
  // local, text-only exercises and never issue a command to activate a skill.
  const guides=new Set('blogwatcher creative-project diagram-maker gifgrep github goplaces meme-maker nano-pdf songsee summarize visualize weather'.split(' '));
  const roles={platform:t('الإيجنت العام','General agent'),coding:t('البرمجة','Programming'),
    marketing:t('التسويق','Marketing'),research:t('البحث','Research'),data:t('تحليل البيانات','Data analysis')};
  const labels={eligible:t('مؤهلة','Eligible'),disabled:t('معطّلة','Disabled'),restricted:t('مقيّدة','Restricted'),
    missing:t('ينقصها تجهيز','Needs setup'),hidden:t('غير ظاهرة للإيجنت','Hidden from agent')};
  const reasons={software:t('برنامج مساعد','supporting software'),service:t('ربط خدمة','service connection'),
    settings:t('إعدادات الخدمة','service settings'),system:t('نظام تشغيل متوافق','compatible system'),
    files:t('ملفات المهارة','skill files')};
  function el(tag,txt='',cls=''){
    const n=document.createElement(tag);n.textContent=txt;n.className=cls;return n;
  }
  function field(parent,title,options){
    const label=el('label',title),input=el(options?'select':'input');
    if(options){
      for(const [id,text] of Object.entries(options)){
        const opt=el('option',text);opt.value=id;input.append(opt);
      }
      input.value=Object.keys(options)[0];
    }else{input.type='search';input.value=''}
    label.append(input);parent.append(label);return input;
  }
  const panel=el('section','','engine-panel'),picker=el('div','','suite-row'),results=el('div','','engine-result');
  const status=el('p','','muted');status.setAttribute('role','status');
  const visible=Object.fromEntries(Object.entries(roles).filter(([id])=>id==='platform'||access[id]===true));
  const agent=field(picker,t('مهارات الإيجنت','Skills for agent'),visible);
  const load=el('button',t('عرض المهارات','Check skills'));load.type='button';picker.append(load);
  const current=()=>active()&&panel.isConnected;
  if(typeof open==='function'){
    const library=el('button',t('مكتبة لورد والمهارات المعتمدة','Open Lord Skills & approved guides'));
    library.type='button';library.onclick=()=>{if(current())open('skills')};picker.append(library);
  }
  function display({role,items}){
    if(role!==agent.value||!Array.isArray(items)||items.length>Object.keys(catalog).length||
      new Set(items.map(x=>x.id)).size!==items.length||items.some(x=>typeof x.id!=='string'||!Object.hasOwn(catalog,x.id)||
        typeof x.state!=='string'||!Object.hasOwn(labels,x.state)||!Array.isArray(x.missing)||
        x.missing.some(k=>typeof k!=='string'||!Object.hasOwn(reasons,k))||
        x.state==='eligible'&&x.missing.length))throw Error('unverified');
    if(!items.length){
      status.textContent=t('لم تُرجع المساحة مهارات من القائمة المعتمدة لهذا الإيجنت.','No approved skills reported for this agent.');
      return;
    }
    const ready=items.filter(x=>x.state==='eligible').length;
    const summaryText=t('المهارات المؤهلة من المجموعة المعتمدة','Eligible skills in the approved catalog')+' · '+ready+' / '+items.length;
    status.textContent=summaryText;
    const controls=el('div','','suite-row'),list=el('div','','engine-result');
    const query=field(controls,t('ابحث عن مهارة','Search skills'));
    const filter=field(controls,t('الحالة','Status'),{all:t('الكل','All'),eligible:labels.eligible,
      ...(runSkill&&access.executeSkills?{direct:t('تشغيل مباشر','Direct run')}:{}),other:t('غير مؤهلة','Unavailable')});
    results.append(controls,list);
    function render(){
      list.replaceChildren();
      const needle=query.value.toLowerCase().trim();
      let directCount=0;
      const ordered=items.filter(x=>(filter.value==='all'||(['eligible','direct'].includes(filter.value))===(x.state==='eligible'))&&
        (x.id+' '+catalog[x.id][0]).toLowerCase().includes(needle))
        .sort((a,b)=>Number(b.state==='eligible')-Number(a.state==='eligible'));
      for(const {id,state,missing} of ordered){
        const [name,example]=catalog[id];
        const row=el('div','','suite-row');
        row.append(el('strong',name),el('small',id),el('span',labels[state]));
        if(missing.length)row.append(el('small',t('المطلوب','Requires')+' · '+missing.map(k=>reasons[k]).join(' · ')));
        if(state==='eligible'){
          const direct=runSkill?.(row,role,id)===true;
          if(!direct&&filter.value==='direct')continue;
          if(direct){directCount++;row.append(el('small',t('تشغيل مباشر · نص فقط','Direct run · text only')))}
          const summary=el('summary',t('اقتراح لمهمة','Task idea')),details=el('details');
          const draft=(guides.has(id)?t('استعن بمهارة '+id+' للقراءة فقط إذا سمحت الأدوات المتاحة. ','Use the '+id+' skill in read-only mode if the available tools allow it. '):
            t('راجع فقط ما أرفقته هنا دون استخدام أدوات أو الاتصال بخدمات أو أجهزة. ','Review only what I supply here. Do not use tools or connect to services or devices. '))+
            example+'\n'+t('التفاصيل','Details')+' — ';
          details.append(summary,el('p',draft));
          if(role!=='platform'&&compose){
            const use=el('button',t('افتح مسودة للمراجعة','Review task draft'));
            use.type='button';
            use.onclick=async()=>{
              if(use.disabled||!current()||!use.isConnected||role!==agent.value||load.disabled)return;
              use.disabled=true;
              try{await compose(role,draft)}
              catch{if(current())status.textContent=t('تعذّر فتح المسودة.','Could not open the draft.')}
              finally{use.disabled=false}
            };
            details.append(use);
          }else{
            const copy=el('button',t('انسخ المسودة','Copy draft'));
            copy.type='button';
            copy.onclick=async()=>{
              if(copy.disabled||!current()||!copy.isConnected||role!==agent.value||load.disabled)return;
              copy.disabled=true;
              try{
                await navigator.clipboard.writeText(draft);
                copy.textContent=t('تم نسخ المسودة','Draft copied');
              }catch{copy.textContent=t('حدّد نص المسودة وانسخه يدويًا','Select the draft and copy it manually')}
              finally{copy.disabled=false}
            };
            details.append(copy);
          }
          row.append(details);
        }
        list.append(row);
      }
      if(filter.value==='all'&&!needle&&runSkill&&access.executeSkills)status.textContent=summaryText+' · '+t('تشغيل مباشر','Direct run')+' '+directCount;
      if(!list.children.length)list.append(el('small',t('لا توجد نتائج مطابقة.','No matching skills.')));
    }
    query.oninput=filter.onchange=render;render();
  }
  agent.onchange=()=>{status.textContent='';results.replaceChildren()};
  load.onclick=async()=>{
    if(!current()||load.disabled||!Object.hasOwn(visible,agent.value))return;
    const role=agent.value;
    results.replaceChildren();agent.disabled=load.disabled=true;results.setAttribute('aria-busy','true');
    status.textContent=t('جاري فحص مهارات الإيجنت. قد يستغرق التشغيل دقيقة.','Checking this agent’s skills. Startup can take a minute.');
    try{
      const result=await request('/api/agent-skills',{action:'skills.status',role});
      if(current()&&agent.value===role)display(result);
    }catch(e){
      if(!current()||agent.value!==role)return;
      results.replaceChildren();
      status.textContent=e?.message==='workspace_busy'?t('انتظر انتهاء المهمة أو التحكم الخاص ثم أعد الفحص.','Check again when the task or private session ends.'):
        e?.message==='forbidden'||e?.message==='service_disabled'?t('دليل المهارات غير متاح لهذا الحساب.','Skill catalog unavailable for this account.'):
        t('تعذّر التحقق من المهارات. حاول مرة أخرى لاحقًا.','Unable to verify skills. Try again later.');
    }finally{agent.disabled=load.disabled=false;results.setAttribute('aria-busy','false')}
  };
  panel.append(el('strong',t('دليل المهارات','Skill catalog')),
    el('small',t('يعرض الدليل المهارات المضمّنة التي يبلّغ عنها الإيجنت دون خصم من رصيدك. تظهر المهارة كمؤهلة عندما يبلغ المحرك أنها متاحة للإيجنت. يظل التنفيذ مرتبطًا بالأدوات المسموحة والموافقات. يمكنك مراجعة المسودة قبل تشغيلها من حصتك.',
      'Check the bundled skills reported by the agent without using your balance. Eligible means the engine lists the skill for this agent. Tool permissions and approvals still apply. Review each draft before running it.')),
    picker,status,results);
  root.append(panel);
}
