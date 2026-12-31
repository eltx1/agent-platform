export async function watchPanel({root,add,field,button,row,tr:t,request,current}){
 const send=async data=>{
  const {items,limit}=await request('/api/watch',data);
  if(!current())return;
  root.replaceChildren(add('h3','Research Watch · '+items.length+' / '+limit),
    add('p',t('تابع صفحة عامة. أول قراءة تحفظ مرجعًا. يظهر تنبيه هنا عند تغيّر عبارات فيها كل كلماتك. نقرأ النص المتاح فقط، بدون تسجيل دخول.','Watch a public page. First read sets the baseline. This tab flags changes in passages containing all your keywords. Only available text is checked, without sign-in.')));
  if(items.length<limit){
   const url=field(root,t('رابط عام','Public URL'),'','url',700),
    topic=field(root,t('كلمات مهمة (اختياري)','Keywords (optional)'),'','text',100),
    period=field(root,t('التكرار','Check'),'86400000',[['3600000',t('كل ساعة','Hourly')],['86400000',t('يوميًا','Daily')],['604800000',t('أسبوعيًا','Weekly')]]);
   root.append(button(t('تابع المصدر','Watch source'),()=>send({action:'create',url:url.value,topic:topic.value,period:Number(period.value)})));
  }
  const states={pending:t('في انتظار أول قراءة','Awaiting baseline'),checked:t('تم الفحص','Checked'),busy:t('إعادة المحاولة عند التفرّغ','Retrying after current work'),disabled:t('راجع صلاحيات البحث أو الباقة','Check research access or plan'),unavailable:t('تعذّر الفحص','Read failed'),excerpt:t('تم فحص مقتطف فقط','Checked excerpt only')};
  for(const i of items){
   const link=add('a',i.url);link.href=i.url;link.target='_blank';link.rel='noreferrer noopener';
   const controls=row(),act=action=>send({action,id:i.id,version:i.version});
   root.append(link,add('small',[i.topic,states[i.status],i.checked&&new Date(i.checked).toLocaleString()].filter(Boolean).join(' · ')));
   if(i.change){
    root.append(add('strong',t('آخر تغيير','Last change')+' · '+new Date(i.change.at).toLocaleString()));
    for(const line of i.change.removed)root.append(add('del',line));
    for(const line of i.change.added)root.append(add('ins',line));
    controls.append(button(t('تمت المراجعة','Mark read'),()=>act('read')));
   }
   controls.append(button(t('إيقاف وحذف','Stop and remove'),()=>confirm(t('حذف المتابعة؟','Remove watch?'))&&act('remove')));
   root.append(controls);
  }
 };
 await send({action:'list'});
}
