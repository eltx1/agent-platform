// First-party controls only. The console never loads tags or requests impressions.
export function renderAdManager({root,request,tr,notify}){
  const api='/api/admin/ads';
  const node=(tag,cls,text)=>{
    const n=document.createElement(tag);
    if(cls)n.className=cls;
    if(text!==undefined)n.textContent=text;
    return n;
  };
  const box=(cls,...children)=>{const n=node('div',cls);n.append(...children);return n};
  const button=(label,fn,cls='')=>{
    const b=node('button',cls,label);b.type='button';b.addEventListener('click',fn);return b;
  };
  const hint=text=>node('p','gam-note',text);
  const main=node('section','gam-console');
  main.setAttribute('aria-label','Google Ad Manager');
  main.append(hint(tr('جارٍ تحميل إعدادات الإعلانات…','Loading advertising settings…')));
  root.append(main);
  const files=['ads.txt','app-ads.txt'];
  const names={web:tr('الويب','Web'),pwa:'PWA',android:'Android',ios:'iOS'};
  const titles={
    settings:tr('أماكن الإعلانات','Placements'),files:tr('ملفات البائعين','Seller files'),
    history:tr('الإصدارات','History'),restore:tr('استعادة','Restore'),initial:tr('الإعدادات الأولية','Initial settings'),
    imported:tr('استيراد وحدات الإعلانات','Imported inventory')
  };
  const units=/^\/[1-9]\d{0,19}(?:,[1-9]\d{0,19})?(?:\/[\w.-]{1,100}){1,10}$/;
  const maxBytes=128*1024;
  const bytes=text=>new TextEncoder().encode(text).length;
  let page='settings',surface='web',name=files[0],saved,draft,locked=false,conflict=false;
  const changed=key=>key==='settings'
    ?saved.enabled!==draft.enabled||JSON.stringify(draft.surfaces)!==JSON.stringify(saved.surfaces)
    :(saved.files[key]??'')!==(draft.files[key]??'');
  const dirty=()=>saved&&['settings',...files].some(changed);
  const discard=()=>!dirty()||confirm(tr('تجاهل كل التعديلات غير المحفوظة؟','Discard all unsaved advertising edits?'));
  const status=node('p','gam-status');status.setAttribute('role','status');
  const content=node('div','gam-body');
  const badge=node('span','gam-tag');
  const panel=node('fieldset','gam-controls');
  const warn=msg=>{status.textContent=msg;status.toggleAttribute('data-warn',Boolean(msg))};
  const readable=err=>({
    stale_ads:tr('حُفظ إصدار أحدث. انسخ تعديلاتك قبل إعادة التحميل.','A newer version was saved. Copy your edits before reloading.'),
    too_large:tr('حجم الملف أكبر من الحد المسموح.','This file exceeds the size limit.'),
    invalid_ads_txt:tr('راجع أسطر البائعين والتوجيهات. لم يُنشر الملف.','Review seller records and directives. The file was not published.'),
    invalid_ad_unit:tr('راجع مسارات الوحدات في كل المنصات.','Check the ad unit paths across all platforms.'),
    invalid:tr('راجع الحقول وحاول مجددًا.','Check the fields and try again.'),
    forbidden:tr('مطلوب حساب المدير.','Administrator access required.'),
    not_found:tr('الإصدار غير متاح. أعد تحميل الإعدادات.','This version is unavailable. Reload settings.')
  })[err.message]||tr('تعذّر تأكيد النتيجة. أعد تحميل الإعدادات قبل المحاولة مجددًا.','Could not confirm the result. Reload settings before retrying.');
  function setBusy(value){
    locked=value;panel.disabled=value;
    main.setAttribute('aria-busy',String(value));
  }
  function versions(){
    badge.textContent=tr('الإصدار ','Version ')+saved.version+(dirty()?tr(' · تعديلات معلّقة',' · Unsaved'):'');
    badge.toggleAttribute('data-warn',dirty());
  }
  async function refresh(){
    if(locked||!discard())return;
    setBusy(true);
    try{
      saved=await request(api);
      draft=structuredClone(saved);
      conflict=false;
      warn('');render();
    }catch(err){
      if(!saved)main.replaceChildren(hint(readable(err)),button(tr('إعادة المحاولة','Retry'),refresh));
      else warn(readable(err));
    }finally{setBusy(false)}
  }
  async function publish(patch){
    if(locked||conflict)return;
    warn('');setBusy(true);
    try{
      const result=await request(api,{version:saved.version,...patch});
      const next=structuredClone(result);
      // Publishing one section must not drop an unrelated in-progress edit.
      if(!('restore' in patch)){
        if(!patch.surfaces){next.surfaces=draft.surfaces;next.enabled=draft.enabled}
        for(const key of files)if(key!==patch.name)next.files[key]=draft.files[key];
      }
      saved=result;draft=next;
      render();
      notify(tr('حُفظ إصدار الإعلانات ','Saved advertising version ')+saved.version);
    }catch(err){
      conflict=err.message==='stale_ads';
      warn(readable(err));
      status.scrollIntoView({block:'nearest'});
      if(conflict)for(const b of main.querySelectorAll('[data-publish]'))b.disabled=true;
    }finally{setBusy(false)}
  }
  function toggle(text,value,change){
    const label=node('label','gam-switch'),control=node('input');
    control.type='checkbox';control.checked=value;control.setAttribute('role','switch');
    control.addEventListener('change',()=>change(control.checked));
    label.append(control,node('span','',text));return label;
  }
  function actions(key,label,submit){
    const publishBtn=button(label,submit,'gam-primary');publishBtn.dataset.publish='';
    const cancel=button(key==='settings'?tr('تجاهل تعديلات المنصات','Discard platform edits'):tr('تجاهل مسودة الملف','Discard file draft'),()=>{
      if(key==='settings'){
        draft.surfaces=structuredClone(saved.surfaces);draft.enabled=saved.enabled;
      }else draft.files[key]=saved.files[key];
      render();
    });
    const check=()=>{
      versions();
      cancel.disabled=!changed(key);
      publishBtn.disabled=conflict||!changed(key);
    };
    check();
    return {bar:box('gam-actions',cancel,publishBtn),check};
  }
  function choices(labels,active,select,cls,description){
    const row=node('div',cls);
    row.setAttribute('role','group');row.setAttribute('aria-label',description);
    for(const [value,label] of Object.entries(labels)){
      const b=button(label,()=>{
        if(active===value)return;
        select(value);render();
        content.querySelector('.'+cls+' [aria-pressed=true]')?.focus({preventScroll:true});
      });
      b.setAttribute('aria-pressed',String(value===active));b.dataset.choice=value;row.append(b);
    }
    return row;
  }
  function placements(){
    const cfg=draft.surfaces[surface],web='rail' in cfg;
    const picker=choices(names,surface,id=>surface=id,'gam-platforms',tr('المنصة','Platform'));
    const fields=node('div','gam-fields');
    const note=hint('');
    // A schematic only. Operators can inspect positions without loading ad tags.
    const feed=node('span','gam-slot',web?tr('وسط المنشورات','Feed'):tr('بانر التطبيق','Banner'));
    const rail=node('span','gam-slot',tr('جانبي','Rail'));
    const sketch=box(web?'gam-sketch':'gam-sketch gam-phone',
      box('gam-posts',node('i'),feed,node('i')));
    sketch.setAttribute('aria-hidden','true');
    if(web)sketch.append(rail);
    const preview=box('gam-preview',sketch,box('gam-description',
      node('strong','',tr('معاينة المواضع','Placement preview')),note));
    const testPath=value=>!web&&/^\/21775744923\/example\//i.test(value);
    function validPath(value){
      return value.length<=255&&units.test(value)&&!value.split('/').some(s=>s==='.'||s==='..');
    }
    // Read-only inventory comes from the deployment, never from a saved draft.
    // Only the selected platform's paths may be copied into editable settings.
    function inventory(){
      const data=saved.inventory;
      if(!data||typeof data.network!=='string'||!/^\d{1,20}$/.test(data.network))return null;
      const panel=node('section','gam-inventory');
      const title=node('strong','',tr('مرجع الوحدات','Inventory reference'));
      const link=node('a','gam-link',tr('فتح الوحدات في Google Ad Manager ↗','Open units in Google Ad Manager ↗'));
      link.href='https://admanager.google.com/'+data.network+'#inventory/ad_unit/list';
      link.target='_blank';link.rel='noopener noreferrer';
      panel.append(box('gam-tools',title,link));
      const reference=(label,value)=>{
        const code=node('code','',value);code.dir='ltr';
        const copy=button(tr('نسخ','Copy'),async()=>{
          try{
            await navigator.clipboard.writeText(value);
            notify(tr('تم النسخ','Copied'));
          }catch{
            const selection=window.getSelection();
            if(selection)selection.selectAllChildren(code);
            notify(tr('انسخ القيمة المحددة يدويًا.','Copy the selected value manually.'));
          }
        });
        copy.setAttribute('aria-label',tr('نسخ ','Copy ')+label);
        panel.append(box('gam-reference',node('small','',label),code,copy));
      };
      const networkName=typeof data.name==='string'?data.name.trim():'';
      reference(networkName||tr('رقم الشبكة','Network code'),data.network);
      const appId=data.apps?.[surface];
      if(!web&&typeof appId==='string'&&/^ca-app-pub-\d{16}~\d{10}$/.test(appId))
        reference(names[surface]+tr(' · معرّف التطبيق',' app ID'),appId);
      const paths={};
      for(const key of web?['feed','rail']:['feed']){
        const path=data.defaults?.[surface]?.[key];
        if(typeof path!=='string'||!validPath(path)||testPath(path)||
           path.split('/')[1].split(',')[0]!==data.network)continue;
        paths[key]=path;
        reference(key==='rail'?tr('العمود الجانبي','Side rail'):web?tr('المنشورات','Feed'):tr('بانر التطبيق','Native banner'),path);
      }
      const action=box('gam-tools',hint(tr(
        'تُطبّق تغييرات التشغيل والمسارات بعد الحفظ مع الطلب التالي. تغيير معرّف التطبيق يتطلب إصدارًا جديدًا.',
        'Switches and paths apply on the next request after saving. Changing an app ID requires a new build.')));
      if(Object.keys(paths).length){
        action.append(button(tr('إدراج المسارات في المسودة','Use default paths in draft'),()=>{
          Object.assign(cfg,paths);
          render();
          content.querySelector('[name="feed"]')?.focus({preventScroll:true});
          notify(tr('أُدرجت المسارات في المسودة فقط. راجعها قبل الحفظ.','Paths added to this draft. Review before saving.'));
        }));
      }
      panel.append(action);
      if(web){
        const check=node('a','gam-link',tr('فحص إطار الإعلان ↗','Check ad frame ↗'));
        check.href='/publisher-check.html';check.target='_blank';check.rel='noopener noreferrer';
        panel.append(box('gam-tools',hint(tr(
          'يفحص اتصال إطار الإعلان وعزله عن جلسة الحساب من دون طلب إعلان أو التحقق من توفّره.',
          'Checks frame connectivity and session isolation without requesting an ad or verifying fill.')),check));
      }
      return panel;
    }
    function save(){
      for(const [key,p] of Object.entries(draft.surfaces)){
        for(const field of ['feed','rail','interval']){
          const value=p[field];
          if(value===undefined)continue;
          const example=(key==='ios'||key==='android')&&/^\/21775744923\/example\//i.test(value);
          const ok=field==='interval'?Number.isInteger(value)&&value>=3&&value<=20:
            value===''||validPath(value);
          if(!ok||example){
            if(key!==surface){surface=key;render()}
            const invalid=content.querySelector('[name="'+field+'"]');
            invalid.setCustomValidity(example?tr('استخدم مسار وحدة الإنتاج. وحدات الاختبار تُضبط في النسخة التجريبية فقط.','Enter a production unit. Test units are selected in debug builds.'):
              field==='interval'?tr('اختر عددًا صحيحًا من ٣ إلى ٢٠.','Enter a whole number from 3 to 20.'):
              tr('أدخل مسار الوحدة كاملًا بدءًا بشرطة مائلة ثم رقم الشبكة.','Enter the full unit path starting with a slash and the network code.'));
            invalid.focus();invalid.reportValidity();return;
          }
        }
      }
      return publish({enabled:draft.enabled,surfaces:draft.surfaces});
    }
    const {bar,check}=actions('settings',tr('حفظ إعدادات المنصات','Save all platforms'),save);
    function update(){
      check();
      for(const item of picker.children){
        const p=draft.surfaces[item.dataset.choice];
        const count=Number(Boolean(p.feed))+Number(Boolean(p.rail));
        const available=draft.enabled&&p.enabled;
        const detail=available?(count?tr('وحدات مضبوطة · ','Configured · ')+count:tr('بلا وحدات','No units')):tr('متوقف','Paused');
        const summary=item.querySelector('small')||node('small');summary.textContent=detail;
        summary.dataset.state=available&&count?'ready':'off';item.append(summary);
      }
      const enabled=draft.enabled&&cfg.enabled;
      feed.toggleAttribute('data-on',enabled&&validPath(cfg.feed)&&!testPath(cfg.feed));
      rail.toggleAttribute('data-on',enabled&&web&&validPath(cfg.rail));
      note.textContent=!draft.enabled?tr('كل المنصات متوقفة، بما فيها الرعايات المباشرة.','All platforms are paused, including direct sponsors.'):
        !cfg.enabled?tr('كل الإعلانات متوقفة على هذه المنصة.','All advertising is paused on this platform.'):
        tr('المسار الفارغ يوقف الوحدة. ضبط المسار لا يؤكد عرض إعلان أو تحقيق أرباح.','An empty path disables that slot. Configuration does not confirm delivery or earnings.');
    }
    const global=toggle(tr('السماح بالإعلانات على المنصة بالكامل','Allow ads across the service'),draft.enabled,value=>{draft.enabled=value;update()});
    const local=toggle(tr('السماح بالإعلانات على ','Allow ads on ')+names[surface],cfg.enabled,value=>{cfg.enabled=value;update()});
    const input=(key,label,description)=>{
      const group=node('label','gam-field'),field=node('input');
      field.name=key;field.dir='ltr';field.autocomplete='off';
      field.setAttribute('aria-label',label);
      if(key==='interval'){field.type='number';field.min='3';field.max='20';field.required=true}
      else {field.maxLength=255;field.spellcheck=false;field.placeholder='/network_code/unit_name'}
      field.value=cfg[key]??'';
      field.addEventListener('input',()=>{
        field.setCustomValidity('');
        cfg[key]=key==='interval'?(field.value?Number(field.value):null):field.value.trim();
        update();
      });
      group.append(node('strong','',label),field,node('small','',description));fields.append(group);
    };
    input('feed',web?tr('وحدة داخل المنشورات','Feed unit path'):tr('وحدة بانر التطبيق','Native banner path'),
      web?tr('داخل منشورات المجتمع · 300×250 أو 320×50','In the Social feed · 300×250 or 320×50'):
      tr('بانر في المجتمع فقط · 320×50','Social only · 320×50'));
    if(web){
      input('rail',tr('وحدة العمود الجانبي','Side rail unit path'),tr('للشاشات العريضة · 300×250','Wide screens · 300×250'));
      input('interval',tr('عدد المنشورات بين إعلانين','Posts between ads'),tr('من ٣ إلى ٢٠','From 3 to 20'));
    }
    const guidance=hint(web?tr('انسخ مسار الوحدة من Google Ad Manager مع رقم الشبكة. لا تُلصق كود الإعلان.','Paste the full ad unit path from Google Ad Manager, including its network code. Do not paste tag code.'):
      tr('استخدم مسار الوحدة من Google Ad Manager. معرّف التطبيق مطلوب في نسخة التطبيق الموزعة.','Use the Google Ad Manager unit path. The distributed app must also include its app ID.'));
    const applied=Object.values(saved.surfaces).filter(p=>p.enabled&&(p.feed||p.rail)).length;
    const summary=hint(saved.enabled?
      tr('المنصات المسموح لها بطلب إعلانات من وحدات محفوظة · ','Platforms with enabled, saved units · ')+applied+' / 4':
      tr('الإصدار المنشور يوقف كل الإعلانات والرعايات.','All ads and sponsorships are paused in the published version.'));
    content.append(summary,global,picker);
    const reference=inventory();
    if(reference)content.append(reference);
    content.append(box('gam-edit',local,fields,guidance,preview),bar);update();
  }
  async function publicCopy(key,label,importButton){
    const original=saved.files[key];
    label.textContent=tr('جارٍ فحص الرابط العام…','Checking public URL…');
    try{
      const response=await fetch('/'+key,{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(9000)});
      if(response.headers.get('cf-mitigated')==='challenge'){
        label.textContent=tr('طلب Cloudflare التحقق عند الفحص بدون ملفات تعريف الارتباط. راجع حالة الزحف في Google Ad Manager.',
          'Cloudflare challenged the check without cookies. Check crawler status in Google Ad Manager.');
        label.dataset.warn='';
        return;
      }
      if(!response.ok){
        label.textContent=tr('تعذّر فحص الملف العام. استجابة الخادم ','Could not verify the public file. Server response ')+ 'HTTP '+response.status;
        label.dataset.warn='';
        return;
      }
      if(!/^text\/plain\b/i.test(response.headers.get('content-type')||'')||
         Number(response.headers.get('content-length'))>maxBytes)throw Error();
      const copy=(await response.text()).replace(/\r\n?/g,'\n');
      if(!copy.trim()||bytes(copy)>maxBytes||/[<>\0]/.test(copy))throw Error();
      if(!label.isConnected)return;
      const match=original!==null&&copy===original;
      label.textContent=match?tr('نسخة الرابط العام مطابقة للنسخة المحفوظة.','Public URL matches the saved file.'):
        original===null?tr('الملف العام متاح من خارج اللوحة. استورده للمراجعة قبل النشر.','A public file exists outside this console. Import it for review before publishing.'):
        tr('النسخة العامة مختلفة. راجع توجيه الخادم والتخزين المؤقت.','Public content differs. Check server routing and caching.');
      label.toggleAttribute('data-warn',!match);
      if(original===null){
        importButton.hidden=false;
        importButton.onclick=()=>{
          const editor=content.querySelector('textarea');
          if(editor.value.trim()&&!confirm(tr('استبدال المسودة بالنسخة العامة؟','Replace the draft with the public copy?')))return;
          editor.value=copy;editor.dispatchEvent(new Event('input'));editor.focus();
        };
      }
    }catch{
      label.textContent=tr('لم نتمكن من التحقق من الملف العام. راجع الرابط وتوجيه الخادم.','Could not verify the public file. Check the URL and server routing.');
      label.dataset.warn='';
    }
  }
  function sellerFiles(){
    const picker=choices(Object.fromEntries(files.map(key=>[key,key])),name,key=>name=key,'gam-files',titles.files);
    const link=node('a','gam-link','/'+name+' ↗');
    link.href='/'+name;link.target='_blank';link.rel='noopener noreferrer';link.dir='ltr';
    const feedback=node('p','gam-note');feedback.setAttribute('role','status');
    const usePublic=button(tr('استيراد النسخة العامة','Import public copy'));
    usePublic.hidden=true;
    const checkLink=button(tr('فحص الرابط','Check URL'),verify);
    async function verify(){
      checkLink.disabled=true;usePublic.hidden=true;
      await publicCopy(name,feedback,usePublic);
      checkLink.disabled=false;
    }
    const editor=node('textarea');editor.rows=8;editor.dir='ltr';editor.spellcheck=false;
    editor.setAttribute('aria-label',name);editor.value=draft.files[name]??'';
    const info=node('small');
    const {bar,check}=actions(name,tr('نشر ','Publish ')+name,()=>{
      if(!editor.reportValidity())return;
      if(confirm(tr('نشر النسخة الجديدة على الرابط العام ','Publish the new file at ')+link.href+'?'))
        return publish({name,content:editor.value});
    });
    function update(){
      const rows=editor.value.split('\n');
      const directive=/^[a-z][a-z0-9_.-]*\s*=/i;
      const sellers=rows.filter(line=>line.trim()&&!/^\s*#/.test(line)&&!directive.test(line.trim()));
      const size=bytes(editor.value);
      info.textContent=tr('أسطر البائعين · ','Seller lines · ')+sellers.length+'    ·    '+(size/1024).toFixed(1)+' / 128 KiB';
      let problem='';
      if(size>maxBytes)problem=tr('الحد الأقصى 128 KiB.','The file limit is 128 KiB.');
      else if(!sellers.length)problem=tr('أضف سجل بائع واحدًا على الأقل.','Add at least one seller record.');
      else{
        const index=rows.findIndex(line=>{
          const record=line.split('#')[0].trim();
          if(!record||directive.test(record))return false;
          const fields=record.split(';',1)[0].split(',').map(value=>value.trim());
          return fields.length<3||fields.length>4||fields.some(value=>!value)||
            !/^(DIRECT|RESELLER)$/i.test(fields[2])||
            (fields[0].toLowerCase()==='google.com'&&!/^pub-\d{16}$/.test(fields[1]));
        });
        if(index!==-1)problem=tr('راجع بيانات البائع في السطر ','Check the seller record on line ')+(index+1);
      }
      editor.setCustomValidity(problem);
      editor.setAttribute('aria-invalid',String(Boolean(problem&&editor.value)));
      error.textContent=editor.value?problem:'';
      draft.files[name]=editor.value;check();
    }
    const error=node('p','gam-status');error.dataset.warn='';error.setAttribute('role','status');
    editor.addEventListener('input',update);
    const help=hint(name==='ads.txt'?
      tr('أدرج سجلات البائعين المعتمدين للموقع، كل سجل في سطر.','Use one authorized web seller record per line.'):
      tr('استخدم سجلات التطبيقات. يجب أن يطابق النطاق موقع المطوّر في المتجر.','Use the app seller records. The domain must match the developer website in the store listing.'));
    content.append(picker,box('gam-edit',box('gam-tools',link,checkLink,usePublic),feedback,help,
      editor,info,error,hint(tr('استخدم معرّف الناشر المعتمد. قد تستغرق Google بعض الوقت لقراءة الملف بعد نشره.','Use the approved publisher ID. Google may take time to crawl a newly published file.'))),bar);
    update();verify();
  }
  function history(){
    content.append(hint(tr('تستعيد كل عملية إعدادات المنصات وملفي البائعين معًا، وتحتفظ بالنسخة الحالية في السجل.','Restoring brings back all platforms and both seller files together. The current version moves to history.')));
    if(!saved.history.length)content.append(hint(tr('ستظهر الإصدارات السابقة بعد أول تعديل.','Previous versions will appear after the first change.')));
    for(const item of saved.history){
      const label=tr('الإصدار ','Version ')+item.version;
      const restore=button(tr('استعادة','Restore'),()=>{
        if(!confirm(tr('استعادة كل إعدادات الإعلانات وملفي البائعين وتجاهل المسودات؟ ','Restore all platforms and both files, discarding unsaved edits? ')+label))return;
        return publish({restore:item.version});
      });
      restore.setAttribute('aria-label',tr('استعادة ','Restore ')+label);restore.dataset.publish='';
      restore.disabled=conflict;
      const time=item.created?new Date(item.created).toLocaleString(document.documentElement.lang):'';
      content.append(box('gam-revision',box('gam-stamp',node('strong','',label),node('small','',time)),
        node('bdi','',titles[item.action]||item.action),restore));
    }
  }
  function render(){
    if(!conflict)warn('');
    versions();
    const title=box('gam-header',node('h2','','Google Ad Manager'),badge,button(tr('إعادة تحميل','Reload'),refresh));
    const nav=choices({settings:titles.settings,files:titles.files,history:titles.history},page,value=>page=value,'gam-pages','Google Ad Manager');
    content.replaceChildren(nav);
    panel.replaceChildren(title,status,content);
    main.replaceChildren(panel);
    if(page==='settings')placements();
    if(page==='files')sellerFiles();
    if(page==='history')history();
  }
  return refresh();
}
