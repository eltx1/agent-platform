// Registry text is displayed with textContent only. Do not parse Markdown,
// embed remote resources, or place registry instructions in the task draft.
const el=(tag,text='',style='')=>{
  const n=document.createElement(tag);n.className=style;n.textContent=text;return n;
};
function box(parent,title){
  const area=el('details','','workspace-section'),inside=el('div','','engine-panel');
  area.append(el('summary',title),inside);parent.append(area);return inside;
}
function field(parent,label,max,short=false){
  const wrap=el('label',label),input=el(short?'input':'textarea');
  if(short)input.type='search';else input.rows=5;
  input.maxLength=max;input.dir='auto';wrap.append(input);parent.append(wrap);return input;
}
function helpers({request,tr:t,active},section,admin=false){
  const notice=el('small');notice.setAttribute('role','status');section.append(notice);
  const path=admin?'/api/admin/skill-library':'/api/skill-library';
  let busy=false;
  const current=()=>active()&&section.isConnected;
  const api=async body=>{
    if(!current())throw Error('stale');
    const response=await request(path,body);
    if(!current())throw Error('stale');
    return response;
  };
  function button(label,handler,primary=false,feedback=notice){
    const b=el('button',label,primary?'primary':'');b.type='button';
    b.onclick=async()=>{
      if(!current()||!b.isConnected)return;
      if(busy){
        if(!b.disabled&&feedback!==notice)feedback.textContent=t('طلب آخر قيد الفحص. أعد المحاولة بعد انتهائه.','A check is in progress. Try again when it finishes.');
        return;
      }
      b.disabled=busy=true;notice.textContent='';feedback.textContent=t('جارٍ التحقق…','Checking…');
      try{
        const message=await handler();
        if(current())feedback.textContent=typeof message==='string'?message:'';
      }catch(e){
        if(!current())return;
        const errors={
          skill_republished:t('تغيّر محتوى نفس الإصدار المحفوظ. احتفظ بنسختك واطلب إصدارًا جديدًا من الناشر.','The publisher changed a saved version. Your copy is unchanged. Check for a new version.'),
          skill_ineligible_license:t('تغيّر ترخيص الإصدار أو تعذر التحقق منه.','This release license changed or could not be verified.'),
          skill_ineligible_files:t('تعذّر تحديد ملف SKILL.md واحد في المجلد الرئيسي للإصدار.','Could not identify a single SKILL.md at the top level of this release.'),
          skill_ineligible_attachments:t('الإصدار فيه ملفات إضافية غير مدعومة. اختار مهارة نصية مستقلة.','This release includes unsupported files. Choose a standalone text skill.'),
          skill_ineligible_size:t('حجم ملف المهارة خارج النطاق المسموح من بايت واحد إلى ١٨ ألف بايت.','The file must be between 1 and 18,000 bytes.'),
          skill_ineligible_digest:t('تعذّر التحقق من تطابق الملف مع البصمة والحجم المنشورين.','The file could not be verified against its published size and checksum.'),
          skill_ineligible_registry:t('حالة الإصدار أو مصدر التثبيت في السجل لا يسمحان باستخدامه هنا.','The registry status or installation source is unsupported.'),
          skill_ineligible_scan:t('لم يؤكد السجل اكتمال فحص هذا الإصدار بنتيجة سليمة.','The registry has not confirmed a completed clean scan for this version.'),
          skill_ineligible_warnings:t('لم يؤكد السجل خلوّ هذا الإصدار من التحذيرات.','The registry has not confirmed that this version is free of warnings.'),
          skill_ineligible_format:t('يلزم نص صالح مع بيانات تعريف المهارة في أول الملف.','The file must contain valid text and a skill metadata header.'),
          skill_ineligible_version:t('رقم الإصدار في ملف المهارة لا يطابق إصدار السجل أو يصعب التحقق منه.','The version declared in the guide does not match the registry release or cannot be verified.'),
          skill_ineligible_requirements:t('المهارة تطلب أدوات أو إعدادات تشغيل إضافية. اختار مهارة نصية مستقلة.','This skill declares additional tools or runtime requirements. Choose a standalone text skill.'),
          skill_ineligible:t('المتاح ملفات SKILL.md منفردة بفحص سليم دون برامج أو متطلبات إضافية.','Only single, cleanly scanned SKILL.md files without dependencies are supported.'),
          stale:t('تغيّر الإصدار أو الطلب. حدّث القائمة.','The version or request changed. Refresh the list.'),
          library_full:t('احذف مهارة أو طلبًا لإضافة غيره.','Remove a request or skill to free a slot.'),
          upgrade_pending:t('هذه الميزة تحتاج تحديث مشغّل المهام.','The task runtime needs an update.'),
          registry_unavailable:t('تعذّر الوصول للسجل أو قراءة الإصدار. حاول لاحقًا.','Could not read the registry or release. Try again later.'),
          forbidden:t('راجع صلاحيات الحساب.','Check your account permissions.'),
          invalid:t('راجع النص والطول المسموح به.','Check your input and its length.')
        };
        feedback.textContent=Object.hasOwn(errors,e.message)?errors[e.message]:t('تعذّر إتمام الطلب. راجع الحصة والصلاحيات.','Could not complete the request. Check your balance and permissions.');
      }finally{b.disabled=busy=false}
    };
    return b;
  }
  return {button,api};
}
function preview(area,item,t){
  area.replaceChildren();
  if(item.changed){
    area.append(el('strong',t('النص المحفوظ لا يطابق البصمة. المراجعة متاحة للرفض أو سحب الإذن فقط.',
      'The saved text no longer matches its digest. Only decline or revoke is available.')));
    return;
  }
  const diff=item.comparison;
  if(diff?.invalid)area.append(el('small',t('تعذرت مطابقة بصمة النسخة السابقة. راجع النص الكامل.',
    'Previous digest mismatch. Review the full text.')));
  else if(diff){
    const label=diff.scope==='installed'?t('مقارنة مع نسختك المثبّتة','Compare with your installed version'):
      t('مقارنة مع الإصدار المنشور','Compare with the published version');
    const details=el('details');
    details.append(el('summary',label+' · '+diff.version),el('small','SHA-256 · '+diff.sha));
    if(diff.identical)details.append(el('small',t('النص متطابق بالكامل.','The text is identical.')));
    else{
      details.append(el('small',t('من أول اختلاف لآخر اختلاف، بداية من سطر ','Span from first to last change, starting on line ')+diff.line));
      for(const [title,version,body,count] of [[t('قبل','Before'),diff.version,diff.before,diff.beforeLines],
        [t('بعد','After'),item.version,diff.after,diff.afterLines]]){
        const name=title+' · '+version+' · '+count+t(' سطر',' lines');
        const text=el('textarea');text.readOnly=true;text.dir='auto';text.rows=Math.min(9,Math.max(2,count));
        text.value=body;text.setAttribute('aria-label',name);
        details.append(el('strong',name),text);
      }
    }
    area.append(details);
  }
  const code=el('textarea');
  code.readOnly=true;code.rows=9;code.dir='auto';code.value=item.body;code.setAttribute('aria-label','SKILL.md');
  area.append(el('strong','@'+item.publisher+'/'+item.slug+' · '+item.version),
    el('small','SHA-256 · '+item.sha),code);
}
function launcher(opts,parent,actions,item){
  const {tr:t,launch,open}=opts,{api,button}=actions;
  const form=box(parent,item?t('تشغيل المهارة','Run skill'):t('مهمة برمجية','Coding task'));
  const title=field(form,t('تعليمات المهمة','Task instructions'),1500);
  const source=item||!opts.engine.acpSource?null:field(form,t('مقتطف كود اختياري بدون أسرار، حتى ٢٠ ألف بايت','Optional code without secrets, up to 20,000 bytes'),20000);
  if(opts.prepareTask){
    title.addEventListener('focus',opts.prepareTask);
    source?.addEventListener('focus',opts.prepareTask);
  }
  if(source)source.spellcheck=false;
  else if(!item)form.append(el('small',t('أضف الكود داخل التعليمات.','Include code inside the instructions.')));
  if(!item&&opts.engine.python)form.append(button(t('أضف طلب اختبارات Python','Request Python tests'),()=>{
    const guide=t('اعرض حلاً كاملاً مع اختبارات assert في كتلة Python واحدة محاطة بعلامات ```python. استخدم المكتبة القياسية فقط، من غير شبكة أو ملفات. لا تدّعي تشغيل الاختبارات.',
      'Return a complete solution with assert tests in one fenced ```python block. Use only the standard library, no network or files. Do not claim to have run the tests.');
    if(!title.value.includes(guide)){
      const next=(title.value.trim()+'\n'+guide).trim();
      if(next.length>1500)throw Error('invalid');
      title.value=next;
    }
    title.focus();
  }));
  let stamp,request;
  form.append(el('small',t('يُحتسب التشغيل من رصيد الإيجنت. يظهر الناتج في مهامي.','Uses your agent balance. Results appear in My tasks.')),
    button(t('تشغيل الآن','Run now'),async()=>{
      if(!title.value.trim())return title.focus();
      if(source&&new TextEncoder().encode(source.value).length>20000)throw Error('invalid');
      const data=item?{action:'run',title:title.value,id:item.id}:{action:'acp',title:title.value,source:source?.value||''};
      const next=JSON.stringify(data);
      if(stamp!==next){stamp=next;request=crypto.randomUUID()}
      const result=await api({...data,request});
      if(result.review)await open('reviews');else await launch(result.id);
    },true));
}
export function skillPanels(opts){
  const {root,tr:t,engine,active}=opts,{access}=engine;
  if(access.coding){
    const area=box(root,t('وكيل البرمجة عبر ACP','Coding agent via ACP'));
    area.append(el('small',t('يراجع وكيل البرمجة المعزول الكود ويقترح تعديلات واختبارات نصية. لا يشغّل أوامر ولا يغيّر ملفاتك.','Your isolated coding agent can review code and propose patches and tests as text. No commands or file edits.')));
    if(engine.python&&engine.acp)area.append(el('small',t('افتح النتيجة في محرر Python لمراجعة الكود ثم اختباره بنفسك.','Open a single Python block from the answer in the Python editor to review and test it yourself.')));
    if(engine.acp)launcher(opts,area,helpers(opts,area));
    else area.append(el('small',t('بانتظار تفعيل جسر ACP على مشغّل المهام.','Waiting for the ACP bridge on the task runtime.')));
  }
  if(!access.skills)return;
  const area=box(root,t('مكتبة ClawHub','ClawHub library'));
  const actions=helpers(opts,area),{api,button}=actions;
  const state={pending:t('بانتظار مراجعة الأدمن','Awaiting admin review'),approved:t('جاهزة للتثبيت','Ready to install'),
    installed:t('مثبتة','Installed'),declined:t('مرفوضة','Declined'),revoked:t('سُحب الإذن','Revoked')};
  const list=el('div','','suite-panel'),hits=el('div','','suite-panel');
  async function refresh(){
    const response=await api({action:'list'});
    list.replaceChildren();
    if(!response.items.length)list.append(el('small',t('ما عندكش طلبات أو مهارات مثبّتة.','No requests or installed skills yet.')));
    for(const item of response.items){
      const pane=box(list,'@'+item.publisher+'/'+item.slug+' · '+item.version+' · '+state[item.state]);
      const details=el('div','','suite-panel');
      pane.append(button(t('اعرض الملف','View file'),async()=>preview(details,await api({action:'read',id:item.id}),t)),details);
      if(access.executeSkills&&item.state==='approved')pane.append(button(t('تثبيت هذا الإصدار','Install this version'),async()=>{
        await api({action:'install',id:item.id,sha:item.sha});await refresh();
        return t('تم التثبيت في مكتبتك الخاصة.','Installed in your private library.');
      },true));
      if(access.executeSkills&&item.state==='installed')launcher(opts,pane,actions,item);
      pane.append(button(t('إزالة من مكتبتي','Remove from library'),async()=>{
        if(!confirm(t('إزالة المهارة أو الطلب؟ لن تتأثر النتائج المحفوظة.','Remove this skill or request? Saved results will remain.')))return;
        await api({action:'remove',id:item.id});await refresh();
      }));
    }
  }
  area.append(el('small',t('ثبّت إصدارًا نصيًا في مكتبتك الخاصة بعد مراجعة الأدمن. لا تُثبّت برامج أو إضافات على النظام.','Install a text skill in your private library after admin review. No software or plugins are installed on the system.')),
    button(t('مهاراتي وطلباتي','My skills and requests'),refresh),list,
    el('small',t('ابحث بكلمة أو اكتب ‎@publisher/skill‎ لفحص أحدث إصدار. تُرسل عبارة البحث إلى سجل ClawHub العام.','Search by term or enter @publisher/skill for the latest release. Your query goes to the public ClawHub registry.')));
  const query=field(area,t('ابحث عن مهارة','Find a skill'),100,true);
  let rev=0;
  query.oninput=()=>{rev++;hits.replaceChildren()};
  area.append(el('small',t('اقتراحات للفحص قبل التثبيت','Suggested releases to inspect')));
  for(const [publisher,slug] of [['harrylabsj','decision-matrix'],['mmsample97','prd-template'],['linuszz','root-cause-analysis'],['terrycarter1985','markdown-table-generator'],['mike47512','release-notes'],['huajianjiu000','professional-email-writer']]){
    const b=el('button',slug);b.type='button';
    b.onclick=()=>{if(active()){query.value='@'+publisher+'/'+slug;query.oninput();query.focus()}};
    area.append(b);
  }
  area.append(button(t('بحث في ClawHub','Search ClawHub'),async()=>{
    if(!query.value.trim())return query.focus();
    const pass=++rev;
    hits.replaceChildren();
    const {items}=await api({action:'search',query:query.value});
    if(pass!==rev)return;
    if(!items.length)return t('لم نجد إصدارات مطابقة.','No matching releases.');
    for(const {slug,publisher,version,summary} of items){
      const pane=el('div','','work-source'),details=el('div','','suite-panel');
      const descriptor={slug,publisher,version};
      const feedback=el('small');feedback.setAttribute('role','status');
      pane.append(el('strong','@'+publisher+'/'+slug+' · '+version),el('small',summary),
        button(t('فحص الإصدار','Inspect release'),async()=>{
          details.replaceChildren();
          let item;
          try{item=await api({action:'inspect',...descriptor})}
          catch(error){
            if(pass!==rev)return;
            throw error;
          }
          if(pass!==rev)return;
          preview(details,item,t);
          if(item.omitted)details.prepend(el('small',t(
            'هنستخدم نص المهارة بس. استبعدنا ملفات التوثيق والبيانات وعددها '+item.omitted+'.',
            'Only the guide will be used. We excluded '+item.omitted+(item.omitted===1?' supporting file.':' supporting files.'))));
          if(!access.executeSkills)return;
          const submit=button(t('طلب موافقة الأدمن','Request admin approval'),async()=>{
            await api({action:'request',...descriptor,sha:item.sha});
            submit.remove();await refresh();
            return t('تابع الموافقة من مهاراتي وطلباتي.','Track approval under My skills and requests.');
          });
          details.append(submit);
        },false,feedback),feedback,details);
      hits.append(pane);
    }
  }),hits);
}
export function skillApprovals(opts){
  const {root,tr:t}=opts;
  const area=box(root,t('مراجعة مهارات ClawHub','ClawHub skill reviews'));
  const {api,button}=helpers(opts,area,true),list=el('div','','suite-panel');
  async function page(after){
    const data=await api({action:'queue',after});
    list.replaceChildren();
    if(!data.items.length)list.append(el('small',t('لا توجد طلبات نشطة.','No active requests.')));
    for(const row of data.items){
      const pane=el('div','','work-source'),details=el('div','','suite-panel');
      pane.append(el('small',row.state==='pending'?t('طلب جديد','New request'):t('سبق اعتماده','Previously approved')),
        button('@'+row.publisher+'/'+row.slug+' · '+row.version,async()=>{
          const item=await api({action:'review',id:row.id});
          preview(details,item,t);
          if(!item.changed&&['approved','installed'].includes(item.state))details.append(button(t('إتاحة هذا النص لكل المشتركين','Publish guide to all eligible members'),async()=>{
            if(!confirm(t('إتاحة النسخة المعروضة للجميع بعد مراجعتها؟','Make this reviewed text available to all eligible members?')))return;
            await api({action:'publish',id:item.id,sha:item.sha});await page(after);
            return t('أُضيف لمكتبة لورد','Published to Lord Skills');
          }));
          for(const [action,label] of item.state==='pending'?[['approve',t('اعتماد','Approve')],['decline',t('رفض','Decline')]]:
            ['approved','installed'].includes(item.state)?[['revoke',t('سحب الإذن','Revoke')]]:[]){
            if(item.changed&&action==='approve')continue;
            details.append(button(label,async()=>{
              if(!confirm(label+' · @'+item.publisher+'/'+item.slug+' · '+item.version+'?'))return;
              await api({action,id:item.id,sha:item.sha});await page(after);
            }));
          }
        }),details);
      list.append(pane);
    }
    if(data.after!==null)list.append(button(t('التالي','Next'),()=>page(data.after)));
  }
  area.append(button(t('فحص المهارات المقترحة','Review selected releases'),async()=>{
    const {items}=await api({action:'shortlist'});
    list.replaceChildren(el('small',t('إصدارات من مجتمع ClawHub. راجع النص كاملًا. يُعاد التحقق من الترخيص والبصمة والفحص قبل الإتاحة للمشتركين.','Community releases from ClawHub. Review the full text. Publication rechecks the license, digest and scan.')));
    for(const row of items){
      const name='@'+row.publisher+'/'+row.slug+' · '+row.version;
      const publication=el('small',row.active?t('متاحة بالفعل','Already published'):t('للمراجعة','For review'));
      const panel=el('div','','work-source'),details=el('div','','suite-panel');
      const feedback=el('small');feedback.setAttribute('role','status');
      panel.append(button(name,async()=>{
        details.replaceChildren();
        const item=await api({action:'inspectCandidate',sha:row.sha});
        preview(details,item,t);
        if(item.active)return t('متاحة بالفعل','Already published');
        details.append(button(t('اعتماد ونشر هذا النص','Approve & publish this guide'),async()=>{
          if(!confirm(t('إتاحة النسخة المعروضة لكل المشتركين المؤهّلين؟','Publish the displayed version to all eligible members?')+' '+name))return;
          await api({action:'publishCandidate',sha:item.sha,revision:item.revision});
          details.replaceChildren();publication.textContent=t('متاحة بالفعل','Already published');
          return t('تم نشر النسخة','Published this release');
        },true,feedback));
      },false,feedback),publication,details,feedback);
      list.append(panel);
    }
  }));
  area.append(button(t('المهارات المشتركة','Published guides'),async()=>{
    const show=async()=>{
      const {items}=await api({action:'published'}); list.replaceChildren();
      for(const x of items)list.append(el('strong','@'+x.publisher+'/'+x.slug+' · '+x.version),button(t('سحب من الجميع','Unpublish for everyone'),async()=>{
        if(!confirm(t('سحب هذه النسخة من المكتبة المشتركة؟','Remove this version from the shared library?')))return;
        await api({action:'unpublish',id:x.id,sha:x.sha});await show();
      }));
      if(!items.length)list.append(el('small',t('لا توجد إصدارات مشتركة','No shared releases.')));
    };await show();
  }));
  area.append(el('small',t('اعتمادك يخص النص المعروض وحده لصاحب الطلب. ارفض أي تعليمات تتطلب ملفات إضافية أو أسرارًا أو برامج أو إجراءات خارجية.','Approval covers only the displayed guide for this requester. Reject instructions requiring other files, credentials, software or external actions.')),
    button(t('عرض الطلبات والصلاحيات','View requests and approvals'),()=>page(null)),list);
}
