// One mutable vote per owner's persisted result. No prompt or model to the API.
export function rating(item,request,ar){
  const t=(a,b)=>ar?a:b;
  const root=document.createElement('details'),summary=document.createElement('summary'),status=document.createElement('small');
  root.className='result-rating';root.dir=ar?'rtl':'ltr';
  const controls=document.createElement('div');
  status.setAttribute('role','status');
  const score=()=>item.satisfaction||0;
  function paint(){
    summary.textContent=score()?t('تقييمك ','Your rating ')+score()+' / 5':t('قيّم النتيجة','Rate result');
    controls.replaceChildren();
    for(const n of [1,2,3,4,5,0]){
      if(!n&&!score())continue;
      const button=document.createElement('button');button.type='button';
      button.textContent=n?n+' ★':t('حذف','Remove');
      button.setAttribute('aria-label',n?t('تقييم ','Rate ')+n+t(' من ٥',' of 5'):button.textContent);
      if(n)button.setAttribute('aria-pressed',String(n===score()));
      button.onclick=async()=>{
        for(const b of controls.children)b.disabled=true;
        status.textContent=t('جارٍ الحفظ…','Saving…');
        try{
          const result=await request('/api/feedback',{id:item.id,score:n});
          item.satisfaction=result.score;
          status.textContent=n?t('شكرًا، اتسجل تقييمك.','Thanks. Rating saved.'):t('تم حذف التقييم.','Rating removed.');
        }catch{status.textContent=t('تعذر الحفظ. جرّب تاني.','Could not save. Try again.')}
        paint();
      };
      controls.append(button);
    }
  }
  paint();root.append(summary,controls,status);return root;
}
