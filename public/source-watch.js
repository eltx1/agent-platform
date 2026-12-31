export async function watchPanel({root,add,field,button,row,tr:t,request,current,watchCount}){
 const send=async data=>{
  const {items,limit}=await request('/api/watch',data);
  if(!current())return;
  watchCount?.(items.filter(i=>i.change).length);
  root.replaceChildren(add('h3','Research Watch · '+items.length+' / '+limit),
    add('p',t('تابع صفحة عامة. أول قراءة تحفظ مرجعًا. يظهر تنبيه هنا عند تغيّر عبارات فيها كل كلماتك. نقرأ النص المتاح فقط، بدون تسجيل دخول.','Watch a public page. First read sets the baseline. This tab flags changes in passages containing all your keywords. Only available text is checked, without sign-in.')));
  if(items.length<limit){
   const url=field(root,t('رابط عام','Public URL'),'','url',700),
    topic=field(root,t('كلمات مهمة (اختياري)','Keywords (optional)'),'','text',100),
    mode=field(root,t('نبّهني عند','Notify me about'),'text',[['text',t('أي تغيير في العبارات','Any passage change')],['numbers',t('تغيّر الأرقام فقط','Figures only')]]),
    period=field(root,t('التكرار','Check'),'86400000',[['3600000',t('كل ساعة','Hourly')],['86400000',t('يوميًا','Daily')],['604800000',t('أسبوعيًا','Weekly')]]);
   root.append(add('small',t('للأرقام فقط، حدّد كلمات تميّز القيمة المطلوبة. نتجاهل إعادة الصياغة لو فضلت نفس الأرقام ووحداتها المعروفة.','For figures only, specify keywords identifying the value. Wording changes with the same numbers and recognized units are ignored.')),button(t('تابع المصدر','Watch source'),()=>send({action:'create',url:url.value,topic:topic.value,mode:mode.value,period:Number(period.value)})));
  }
  const states={pending:t('في انتظار أول قراءة','Awaiting baseline'),checked:t('تم الفحص','Checked'),busy:t('إعادة المحاولة عند التفرّغ','Retrying after current work'),disabled:t('راجع صلاحيات البحث أو الباقة','Check research access or plan'),unavailable:t('تعذّر الفحص','Read failed'),excerpt:t('تم فحص مقتطف فقط','Checked excerpt only'),incomplete:t('قراءة ناقصة، احتفظنا بالمرجع السابق إن وُجد','Incomplete read. Kept the previous reference if available')};
  for(const i of items){
   const link=add('a',i.url);link.href=i.url;link.target='_blank';link.rel='noreferrer noopener';
   const controls=row(),act=action=>send({action,id:i.id,version:i.version});
   root.append(link,add('small',[i.topic,i.mode==='numbers'&&t('الأرقام فقط','Figures only'),states[i.status],i.checked&&new Date(i.checked).toLocaleString()].filter(Boolean).join(' · ')));
   if(i.change){
    const change=i.change,lines=add('div');
    const show=diff=>{
     lines.replaceChildren();
     for(const [key,tag,label] of [['removed','del',t('اختفى','Removed')],['added','ins',t('ظهر','Added')]]){
      if(!diff[key].length)continue;
      const list=add('ul');
      lines.append(add('small',label+' · '+(change[key+'Count']??diff[key].length)),list);
      for(const line of diff[key]){
       const item=add('li');item.dir='auto';item.append(add(tag,line));list.append(item);
      }
     }
    };
    if(change.since!=null)root.append(add('strong',t('صافي التغييرات من ','Net changes since ')+new Date(change.since).toLocaleString()));
    root.append(add('small',t('آخر تغيير ','Last changed ')+new Date(change.at).toLocaleString()));
    if(change.excerpt)root.append(add('small',t('المقارنة تشمل مقتطفًا. قد يكون الظهور بسبب اختلاف الجزء المقروء.','Comparison includes an excerpt. New text may reflect a different visible section.')));
    show(change);root.append(lines);
    if(change.shortened){
     const more=button(t('اعرض كل الفروق','Show all changes'),async()=>{
      const diff=await request('/api/watch',{action:'details',id:i.id,version:i.version});
      if(!current()||!lines.isConnected)return;
      show(diff);more.remove();
     });
     controls.append(more);
    }
    controls.append(button(t('تمت المراجعة','Mark read'),()=>act('read')));
   }
   controls.append(button(t('إيقاف وحذف','Stop and remove'),()=>confirm(t('حذف المتابعة؟','Remove watch?'))&&act('remove')));
   root.append(controls);
  }
 };
 await send({action:'list'});
}
