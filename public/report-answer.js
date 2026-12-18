// Report only the selected saved answer. Never upload the prompt, attachment or thread.
export function reportAnswer(request,lang,id){
  const t=(ar,en)=>lang()==='ar'?ar:en;
  const control=document.createElement('button');
  control.type='button';control.className='flag-reply';
  control.textContent=t('إبلاغ عن الرد','Report answer');
  control.setAttribute('aria-live','polite');
  control.onclick=async()=>{
    if(control.disabled||!confirm(t(
      'إبلاغ فريق Lord AI عن هذا الرد؟ سيشاهد الفريق الرد المحدد، وقد يتضمن معلومات خاصة. لن نرفق سؤالك أو بقية المحادثة.',
      'Report this answer to Lord AI? The team can read this answer, which may contain personal information. Your question and the rest of this conversation will not be attached.')))return;
    control.disabled=true;
    try{
      await request('/api/answer-report',{id});
      control.textContent=t('تم الإبلاغ','Reported');
    }catch{
      control.textContent=t('تعذّر الإبلاغ. حاول مجددًا','Report failed. Retry');
      control.disabled=false;
    }
  };
  return control;
}
