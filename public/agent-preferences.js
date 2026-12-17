// Loading starts a private workspace on demand. Never save on a selection
// change or retry an unconfirmed write.
export function preferences({root,request,tr,active,access}){
  if(!active()||access?.preferences===false)return;
  const el=(tag,text='',cls='')=>{
    const e=document.createElement(tag);e.className=cls;e.textContent=text;return e;
  };
  const panel=el('section','','suite-panel');
  const picker=el('div','','suite-row'),fields=el('div','','suite-row'),buttons=el('div','','suite-row');
  const status=el('p','','muted');status.setAttribute('role','status');
  function select(parent,label,entries){
    const wrap=el('label',label),input=el('select');
    for(const [value,text] of entries){
      const opt=el('option',text);opt.value=value;input.append(opt);
    }
    input.value=entries[0][0];wrap.append(input);parent.append(wrap);return input;
  }
  function button(parent,text,fn,cls=''){
    const b=el('button',text,cls);b.type='button';
    b.onclick=()=>{if(!b.disabled&&active()&&panel.isConnected)return fn()};
    parent.append(b);return b;
  }
  const roles=[
    ['platform',tr('الإيجنت العام','General agent')],
    ['coding',tr('البرمجة','Programming')],['marketing',tr('التسويق','Marketing')],
    ['research',tr('البحث','Research')],['data',tr('تحليل البيانات','Data analysis')]
  ].filter(([id])=>id==='platform'||!access||access[id]===true);
  const role=select(picker,tr('الإيجنت','Agent'),roles);
  const auto=['auto',tr('تلقائي','Automatic')];
  const options={
    language:[tr('لغة الرد','Reply language'),[auto,['ar',tr('العربية','Arabic')],['en',tr('الإنجليزية','English')]]],
    detail:[tr('التفاصيل','Detail'),[auto,['brief',tr('مختصر','Brief')],['detailed',tr('مفصّل','Detailed')]]],
    format:[tr('التنسيق','Format'),[auto,['bullets',tr('نقاط','Bullet points')],['paragraphs',tr('فقرات','Paragraphs')]]],
    tone:[tr('الأسلوب','Tone'),[auto,['friendly',tr('ودّي','Friendly')],['formal',tr('رسمي','Formal')]]]
  };
  const keys=Object.keys(options),controls={};
  let current=null,busy=false;
  for(const k of keys){
    controls[k]=select(fields,...options[k]);
    controls[k].onchange=()=>{
      status.textContent=changed()?tr('احفظ التغييرات أو تراجع عنها قبل اختيار إيجنت آخر.',
        'Save or discard your changes before selecting another agent.'):'';
      sync();
    };
  }
  const load=button(picker,tr('تحميل التفضيلات','Load preferences'),()=>send(false));
  const save=button(buttons,tr('حفظ التفضيلات','Save preferences'),()=>send(true),'primary');
  const undo=button(buttons,tr('تراجع عن التغييرات','Discard changes'),()=>fill(current));
  function changed(){return current&&keys.some(k=>controls[k].value!==current.choices[k])}
  function sync(){
    role.disabled=load.disabled=busy||!!changed();
    fields.hidden=buttons.hidden=!current;
    for(const k of keys)controls[k].disabled=busy;
    save.disabled=undo.disabled=busy||!changed();
    panel.setAttribute('aria-busy',String(busy));
  }
  function fill(result){
    current=result;
    for(const k of keys)controls[k].value=result?.choices[k]??'auto';
    status.textContent='';sync();
  }
  role.onchange=()=>fill(null);
  async function send(writing){
    if(busy||writing&&(!changed()||current.role!==role.value))return;
    const agent=role.value;
    const body={action:writing?'preferences.set':'preferences.get',role:agent};
    if(writing){
      body.revision=current.revision;
      body.choices=Object.fromEntries(keys.map(k=>[k,controls[k].value]));
    }
    busy=true;sync();
    status.textContent=writing?tr('جارٍ الحفظ والتحقق…','Saving and verifying…'):
      tr('جارٍ تحميل التفضيلات من مساحتك الخاصة. قد يستغرق التشغيل دقيقة.',
        'Loading preferences from your private workspace. Startup can take a minute.');
    try{
      const result=await request('/api/agent-preferences',body);
      if(!active()||!panel.isConnected||role.value!==agent)return;
      if(result?.role!==agent||typeof result.revision!=='string'||!/^[a-f0-9]{64}$/.test(result.revision)||
          !keys.every(k=>options[k][1].some(([v])=>v===result.choices?.[k])&&(!writing||result.choices[k]===body.choices[k])))
        throw Error('unverified');
      fill(result);
      status.textContent=writing?tr('تم حفظ تفضيلات الإيجنت للمهام الجديدة.','Agent preferences saved for new tasks.'):
        tr('تم تحميل التفضيلات.','Preferences loaded.');
    }catch(e){
      if(!active()||!panel.isConnected||role.value!==agent)return;
      fill(null);
      status.textContent=e?.message==='conflict'?tr('اتغيّرت التفضيلات. حمّلها من جديد قبل التعديل.','Preferences changed. Load them again before editing.'):
        e?.message==='workspace_busy'?tr('المساحة مشغولة. حمّل التفضيلات بعد انتهاء المهمة أو التحكم الخاص.','Workspace busy. Load preferences after the current task or private session ends.'):
        e?.message==='forbidden'||e?.message==='service_disabled'?tr('التفضيلات غير متاحة لهذا الحساب الآن.','Preferences are unavailable for this account.'):
        writing?tr('تعذّر تأكيد الحفظ. حمّل التفضيلات للتحقق من حالتها.','Save not confirmed. Load preferences to check their current state.'):
        tr('تعذّر التحقق من تفضيلات الإيجنت. حاول التحميل لاحقًا.','Unable to verify agent preferences. Try loading them later.');
    }finally{busy=false;sync()}
  }
  panel.append(el('strong',tr('تفضيلات الرد','Response preferences')),
    el('small',tr('تُحفظ التفضيلات في مساحة الإيجنت المختار داخل حسابك، ويستخدمها في مهامه الجديدة. تغييرها لا يمسح الردود أو سجل المهام السابقة.',
      'Preferences are saved in the selected agent’s private workspace for your new tasks. Changing them leaves past replies and task history intact.')),
    picker,fields,buttons,status);
  root.append(panel);sync();
}
