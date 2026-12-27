import {mediaEditor} from './media-editor.js';
const $=id=>document.getElementById(id);
const el=(name,content,cls)=>{
  const n=document.createElement(name);
  if(content)n.textContent=content;
  if(cls)n.className=cls;
  return n;
};
function problem(reason,tr,admin=false){
  const status={
    no_reservation:tr('مفيش حجز مسجّل للطلب قبل التوليد.','No pre-generation reservation was recorded.'),
    workspace:tr('تعذّر تجهيز مساحة التوليد.','Generation could not start in this workspace.'),
    access:tr('تعذّر تأكيد الصلاحية أو الحصة.','Access or allowance could not be confirmed.'),
    unconfirmed:tr('اتسجّل حجز للطلب. نتيجة التوليد غير مؤكدة.','A reservation was recorded. Generation outcome unconfirmed.'),
    delivery:tr('لم يجتز الملف فحص التسليم.','The file did not pass delivery verification.'),
    download:tr('تعذر استلام الملف من رابط آمن.','Secure file retrieval failed.'),
    size:tr('الملف أكبر من الحد المتاح.','File exceeds the delivery limit.'),
    format:tr('صيغة الملف غير مدعومة.','Unsupported file format.'),
    pending:tr('لم تصل نتيجة نهائية من خدمة التوليد.','The generation service did not return a finished file.'),
    artifact:tr('خدمة التوليد لم تُرجع ملف فيديو صالحًا.','The generation service did not return a usable video.'),
    upstream:tr('خدمة التوليد غير متاحة حاليًا.','The generation service is currently unavailable.'),
    parameter:tr('خدمة التوليد رفضت إعدادات الطلب.','The generation service rejected the request settings.'),
    login:tr('المسار يحتاج تسجيل دخول من المسؤول.','The generation service needs an administrator to sign in.'),
    authorization:tr('خدمة التوليد غير مفعّلة على المسار الحالي.','The current route does not have access to generation.'),
    credit:tr('رصيد خدمة التوليد غير كافٍ.','The generation service has insufficient credit.'),
    timeout:tr('انتهت المهلة والنتيجة غير مؤكدة.','Timed out. Generation outcome unconfirmed.'),
    rate:tr('خدمة التوليد مشغولة.','Generation service busy.'),
    rejected:tr('خدمة التوليد رفضت الطلب.','The generation request was declined.')
  };
  if(admin){
    status.authorization=tr('رفض صلاحيات مسار التوليد.','Generation route authorization denied.');
    status.credit=tr('بوابة التوليد تطلب رصيدًا.','The gateway requires credit.');
  }
  return status[reason]||tr('تعذر تسليم الملف.','File delivery failed.');
}
export function creativePanel({owner,request,lang,refresh,explain}){
  const tr=(ar,en)=>lang()==='ar'?ar:en;
  const dialog=$('mediaDialog'),prompt=$('mediaPrompt'),send=$('generateMedia'),info=$('mediaInfo');
  const list=$('mediaList'),status=$('mediaStatus');
  let session,timer;
  function reset(){
    session=null;clearTimeout(timer);
    for(const item of list.children)item.dispose?.();
    list.replaceChildren();
    prompt.value='';info.textContent=status.textContent='';
    if(dialog.open)dialog.close();
  }
  const live=s=>s===session&&s.account===owner()&&dialog.open;
  function error(code){
    return ({
      media_unavailable:tr('الخدمة مش متاحة حاليًا.','Generation is unavailable right now.'),
      media_limit:tr('استهلكت حصة اليوم.','Daily generation limit reached.'),
      media_storage:tr('مساحة الحفظ ممتلئة. احذف ملف قديم بعد تنزيله.','Storage is full. Download and remove an older file.'),
      media_busy:tr('في طلب قيد التنفيذ. جرّب بعد شوية.','Another request is running. Try again shortly.'),
      network:tr('الاتصال اتقطع. راجع السجل قبل إعادة المحاولة.','Connection lost. Check your history before retrying.')
    })[code]||explain(code);
  }
  function draw(s,data){
    const available=data.available[s.kind],left=data.remaining[s.kind];
    const busy=data.items.some(x=>x.state==='running');
    send.disabled=!available||!left||busy||s.sending;
    info.textContent=(!available?error('media_unavailable'):!left?error('media_limit'):
      tr('المتبقي اليوم ','Remaining today ')+left)+tr(' · ملفات خاصة لمدة ٧ أيام',' · Private files kept for 7 days');
    for(const x of data.items){
      let card=list.querySelector('[data-item="'+x.id+'"]');
      if(card&&card.dataset.state===x.state)continue;
      const item=el('article');item.dataset.state=x.state;item.dataset.item=x.id;
      const caption=el('p',x.prompt);caption.dir='auto';
      const label=x.kind==='image'?tr('صورة','Image'):tr('فيديو','Video');
      item.append(el('small',label+' · '+new Date(x.created).toLocaleString(lang())),caption);
      if(x.state==='ready'){
        const url='/api/creations/file?id='+encodeURIComponent(x.id);
        const preview=el(x.kind==='image'?'img':'video');
        if(x.kind==='image'){preview.alt=x.prompt;preview.loading='lazy'}
        else{preview.controls=true;preview.playsInline=true;preview.preload='metadata'}
        const dimensions=el('small');
        const size=()=>{
          const w=preview.naturalWidth||preview.videoWidth,h=preview.naturalHeight||preview.videoHeight;
          if(w&&h)dimensions.textContent=tr('المقاس الأصلي ','Original size ')+w+' × '+h+' px';
        };
        preview.addEventListener(x.kind==='image'?'load':'loadedmetadata',size,{once:true});
        preview.src=url;
        const download=el('a',tr('تنزيل','Download'));
        download.href=url+'&download=1';download.download='';
        const remove=el('button',tr('حذف','Delete'));remove.type='button';
        remove.onclick=async()=>{
          if(!live(s)||!confirm(tr('حذف الملف من سجلّك؟','Delete this file from your history?')))return;
          try{await request('/api/creations',{action:'remove',id:x.id});if(live(s)){item.dispose?.();item.remove();await update(s)}}
          catch(e){if(live(s))status.textContent=error(e.message)}
        };
        const actions=el('div',null,'creation-actions');actions.append(download,remove);
        const editor=mediaEditor({source:preview,kind:x.kind,el,tr,live:()=>live(s)});
        item.dispose=editor.dispose;
        item.append(preview,dimensions,editor.box,actions);
      }else item.append(el('strong',x.state==='running'?tr('جاري التوليد… تقدر تقفل النافذة وترجع هنا.','Generating… You can close this window and come back.'):
        problem(x.failure,tr)+tr(' ما أعدناش الطلب تلقائيًا.',' No automatic retry was made.')));
      if(card){card.dispose?.();card.replaceWith(item)}else list.append(item);
    }
    for(const item of [...list.children])if(!data.items.some(x=>x.id===item.dataset.item)){item.dispose?.();item.remove()}
    if(data.items.length&&list.firstElementChild?.dataset.item!==data.items[0].id)
      list.prepend(list.querySelector('[data-item="'+data.items[0].id+'"]'));
    if(busy)timer=setTimeout(()=>update(s),3000);
    else refresh();
  }
  async function update(s){
    if(!live(s))return;
    clearTimeout(timer);
    const sequence=++s.sequence;
    try{
      const data=await request('/api/creations');
      if(live(s)&&s.sequence===sequence)draw(s,data);
    }catch(e){if(live(s))status.textContent=error(e.message)}
  }
  function open(kind){
    if(session)reset();
    const s=session={account:owner(),kind,sequence:0,sending:false};
    $('mediaTitle').textContent=kind==='image'?tr('إنشاء صورة','Create an image'):tr('إنشاء فيديو','Create a video');
    $('mediaLabel').textContent=tr('وصف المشهد','Describe your scene');
    prompt.placeholder=kind==='image'?tr('مثلاً، مكتبة هادية بضوء الصبح…','A quiet library in soft morning light…'):
      tr('مثلاً، كاميرا بتتحرك ببطء فوق النيل وقت الغروب…','A slow aerial shot over the Nile at sunset…');
    $('closeMedia').setAttribute('aria-label',tr('إغلاق','Close'));
    $('mediaHistory').textContent=tr('صوري وفيديوهاتي','My images and videos');
    $('refreshMedia').textContent=tr('تحديث','Refresh');
    $('refreshMedia').onclick=()=>update(s);
    send.textContent=tr('توليد','Generate');
    send.disabled=true;
    info.textContent=tr('بنتحقق من الإتاحة…','Checking availability…');
    const draft=$('prompt').value.trim();
    if(draft.length<=1800)prompt.value=draft;
    dialog.showModal();update(s);
  }
  $('generationForm').onsubmit=async e=>{
    e.preventDefault();const s=session;
    if(!s||send.disabled||!live(s)||!prompt.value.trim())return;
    const value=prompt.value.trim();
    if(!s.pending||s.pending.prompt!==value)s.pending={kind:s.kind,prompt:value,requestId:crypto.randomUUID()};
    s.sending=send.disabled=true;
    status.textContent=tr('بنبعت الطلب…','Submitting…');
    try{
      await request('/api/creations',s.pending);
      if(!live(s))return;
      status.textContent='';s.pending=null;
      if(prompt.value.trim()===value)prompt.value='';
    }catch(e){if(live(s))status.textContent=error(e.message)}
    finally{if(live(s)){s.sending=false;await update(s)}}
  };
  $('closeMedia').onclick=reset;
  dialog.onclose=()=>{if(!dialog.open)reset()};
  window.addEventListener('hashchange',reset);
  return {open,reset};
}

export async function creativeAdmin({root,tr,request,notify,active}){
  const endpoint='/api/admin/creative',d=await request(endpoint);
  if(!active()||!root.isConnected)return;
  const area=el('div',null,'creative-admin');
  root.querySelector('.creative-admin')?.remove();root.append(area);
  area.append(el('p',d.talk?tr('الربط مع OpenClaw Talk متاح','OpenClaw Talk bridge available'):tr('ربط الصوت المباشر غير متاح','Talk bridge unavailable')));
  area.append(el('p',d.engine?tr('ربط التوليد متاح في المحرك','Generation bridge available'):tr('المحرك غير جاهز للتوليد','Generation bridge unavailable')));
  area.append(el('small',tr('المسارات من البوابة الحالية. ظهور المسار لا يضمن رصيد المزوّد. الحدود يومية بتوقيت UTC وصفر يوقف الميزة.','Routes from the current gateway. Provider balance is unverified. Daily caps reset at UTC midnight. Zero disables generation.')));
  function field(form,name,input){
    const label=el('label',name);label.append(input);form.append(label);return input;
  }
  function save(form,payload){
    const button=el('button',tr('حفظ','Save'));button.type='submit';form.append(button);area.append(form);
    form.onsubmit=async e=>{
      e.preventDefault();if(button.disabled||!active())return;
      button.disabled=true;
      try{
        await request(endpoint,payload());
        if(active()){notify(tr('تم الحفظ','Saved'));await creativeAdmin({root,tr,request,notify,active})}
      }catch{button.disabled=false;notify(tr('تعذر الحفظ. أعد فتح الإعدادات.','Could not save. Reopen settings.'))}
    };
  }
  const labels={ready:tr('جاهز','Ready'),failed:tr('تعذّر','Failed'),running:tr('جاري','Running'),deleted:tr('محذوف','Deleted')};
  for(const {kind,version,route} of d.routes){
    const form=el('form'),select=field(form,kind==='image'?tr('مسار الصور','Image route'):tr('مسار الفيديو','Video route'),el('select'));
    select.add(new Option(tr('متوقف','Off'),'off'));
    select.add(new Option(tr('تلقائي','Automatic')+(route==='auto'?' · '+(d.selected[kind]||'—'):''),'auto'));
    for(const id of d.models[kind]||[])select.add(new Option(id,id));
    if(![...select.options].some(x=>x.value===route))select.add(new Option(route+' · '+tr('غير متاح','unavailable'),route));
    select.value=route;
    save(form,()=>({kind,version,route:select.value}));
    if(/^(?:veoaifree-web|veo-free)\//i.test(d.selected[kind]||'')){
      area.append(el('small',tr('ده مسار ويب قد يحتاج تسجيل دخول عند المزوّد. ظهوره في الدليل لا يؤكد جاهزيته.','This web route may require a provider login. A catalog listing does not confirm availability.')));
    }
    area.append(el('small',(d.models[kind]===null?tr('فشل تحميل الدليل','Catalog failed'):d.models[kind].length+tr(' مسار',' routes'))+
      ' · '+d.counts.filter(x=>x.kind===kind).map(x=>labels[x.state]+' '+x.n).join(' · ')));
  }
  for(const {kind,n,reason} of d.failures||[]){
    area.append(el('small',(kind==='image'?tr('صور','Images'):tr('فيديو','Videos'))+' · '+n+' · '+problem(reason,tr,true)));
  }
  for(const p of d.plans){
    const form=el('form');form.append(el('strong',p.plan));
    const voice=field(form,tr('الصوت','Voice'),el('input'));voice.type='checkbox';voice.checked=!!p.voice;
    const cap=(key,label)=>{
      const n=field(form,label,el('input'));n.type='number';n.min=0;n.max=100;n.required=true;n.value=p[key];return n;
    };
    const image=cap('image',tr('صور يوميًا','Images per day')),video=cap('video',tr('فيديو يوميًا','Videos per day'));
    save(form,()=>({plan:p.plan,version:p.version,voice:voice.checked,image:+image.value,video:+video.value}));
  }
}
