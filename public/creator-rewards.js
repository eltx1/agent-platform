let observer,visibilityHandler;
const observations=new Map();
function discard(node){
  const item=observations.get(node);
  if(item)clearTimeout(item.timer);
  observer?.unobserve(node);observations.delete(node);
}
function schedule(node,item){
  clearTimeout(item.timer);
  if(!item.visible||document.visibilityState!=='visible')return;
  item.timer=setTimeout(()=>{
    if(node.isConnected&&document.visibilityState==='visible'&&item.visible){
      item.request('/api/creator-rewards/impression',{post:item.post.id,token:item.post.rewardToken}).catch(()=>{});
    }
    discard(node);
  },1000);
}
export function observeRewardCard(node,post,request){
  if(!post.rewardToken||!('IntersectionObserver' in window))return;
  if(!observer){
    observer=new IntersectionObserver(entries=>{
      for(const entry of entries){
        const item=observations.get(entry.target);
        if(!item)continue;
        item.visible=entry.isIntersecting&&entry.intersectionRatio>=0.5;
        schedule(entry.target,item);
      }
    },{threshold:[0,0.5]});
    visibilityHandler=()=>{for(const [card,item] of observations)schedule(card,item);};
    document.addEventListener('visibilitychange',visibilityHandler);
  }
  observations.set(node,{post,request,visible:false});observer.observe(node);
}
export function stopRewardObservers(){
  for(const node of observations.keys())discard(node);
  observer?.disconnect();observer=null;
  if(visibilityHandler){document.removeEventListener('visibilitychange',visibilityHandler);visibilityHandler=null;}
}

export function creatorRewardsPanel({request,state,lang,auth,report}){
  const t=(ar,en)=>lang()==='ar'?ar:en;
  const money=cents=>new Intl.NumberFormat(lang(),{style:'currency',currency:'USD'}).format(cents/100);
  function node(tag,text){
    const item=document.createElement(tag);if(text!==undefined)item.textContent=text;return item;
  }
  function field(form,label,type,value){
    const wrap=node('label',label),input=node('input');input.type=type;input.value=value??'';
    input.required=true;wrap.append(input);form.append(wrap);return input;
  }
  function action(text,fn){
    const button=node('button',text);button.type='button';
    button.onclick=async()=>{
      if(button.disabled)return;button.disabled=true;
      try{await fn();}catch(e){report(e);}finally{button.disabled=false;}
    };
    return button;
  }
  function submit(form,label,fn){
    const btn=node('button',label);btn.type='submit';form.append(btn);
    form.onsubmit=async e=>{e.preventDefault();if(btn.disabled)return;btn.disabled=true;
      try{await fn();}catch(err){report(err);}finally{btn.disabled=false;}};
  }
  function section(container,title){
    const body=node('section');body.className='panel reward-panel';body.append(node('h2',title));container.replaceChildren(body);return body;
  }
  function periodPicker(body,period,change){
    const form=node('form'),input=field(form,t('الشهر بالتوقيت العالمي','UTC month'),'month',period);
    submit(form,t('عرض الشهر','View month'),()=>change(input.value));body.append(form);
  }
  const statusLabel=s=>({
    approved:t('مقبول','Approved'),pending:t('طلبك تحت المراجعة','Pending review'),
    suspended:t('موقوف','Suspended'),none:t('تقدر تقدم لما تستوفي الشروط','Apply once you meet the requirements')
  })[s];
  async function show(container,period=''){
    const body=section(container,t('أرباح المنشئين','Creator rewards'));
    if(!state().user){body.append(action(t('تسجيل الدخول','Sign in'),auth));return;}
    const data=await request('/api/creator-rewards?'+new URLSearchParams({period}));
    if(body.parentNode!==container)return;
    body.append(node('p',statusLabel(data.status)));
    body.append(node('p',t('المنشورات العامة','Public posts')+' '+data.progress.posts+' / '+data.rules.minPosts+
      ' · '+t('المتابعون','Followers')+' '+data.progress.followers+' / '+data.rules.minFollowers));
    if(!data.rules.enabled)body.append(node('p',t('التسجيل واحتساب مشاهدات جديدة متوقفين حاليًا.','Applications and new view counting are paused.')));
    else if(data.status==='none'&&data.progress.posts>=data.rules.minPosts&&data.progress.followers>=data.rules.minFollowers){
      body.append(action(t('قدّم طلب اشتراك','Apply'),async()=>{
        await request('/api/creator-rewards/apply',{});if(body.parentNode===container)await show(container,period);
      }));
    }
    body.append(node('p',t(
      'بنحسب مشاهدة واحدة للمنشور لكل مشترك مدفوع مؤهل شهريًا، لما نص المنشور على الأقل يظهر لمدة ثانية في الصفحة الرئيسية. الحد لكل مشاهد هو '+data.perAudienceLimit+' منشور لنفس المنشئ. نصيبك بيتحسب بنسبة مشاهداتك من إجمالي المشاهدات المؤهلة عند اعتماد الشهر.',
      'Each eligible paid subscriber counts once per post per month after at least half the card is visible for one second in the home feed. Each viewer can count toward up to '+data.perAudienceLimit+' posts per creator. Your share is proportional to eligible views when the month is settled.')));
    periodPicker(body,data.period,p=>show(container,p));
    body.append(node('p',t('ميزانية الشهر','Monthly pool')+' '+money(data.budget)+' · '+t('مشاهداتك المؤهلة','Your eligible views')+' '+data.views));
    const percent=new Intl.NumberFormat(lang(),{style:'percent',maximumFractionDigits:2}).format(data.totalViews?data.views/data.totalViews:0);
    body.append(node('p',t('نسبة مشاهداتك من إجمالي المشاهدات المؤهلة','Your share of all eligible views')+' '+percent+' · '+data.views+' / '+data.totalViews));
    body.append(node('strong',data.closed?t('المبلغ المعتمد للمحفظة','Wallet allocation')+' '+money(data.amountMinor):t('المبلغ بيتحدد بعد إغلاق الشهر واعتماد التوزيع.','The amount is finalized after the month closes and distribution is approved.')));
    if(data.breakdown.length){
      body.append(node('h3',t('أكثر المنشورات مشاهدة','Top posts')));
      for(const row of data.breakdown)body.append(node('p',(row.title||t('منشور غير متاح','Unavailable post'))+' · '+row.views));
    }
    if(data.history.length){body.append(node('h3',t('التوزيعات السابقة','Past allocations')));
      for(const row of data.history)body.append(action(row.period+' · '+money(row.amountMinor),()=>show(container,row.period)));}
  }
  async function admin(container,period='',handle=''){
    const body=section(container,t('إدارة أرباح المنشئين','Manage creator rewards'));
    const data=await request('/api/admin/creator-rewards?'+new URLSearchParams({period,handle}));
    if(body.parentNode!==container)return;
    const save=async(path,values)=>{
      await request('/api/admin/creator-rewards/'+path,values);
      if(body.parentNode===container)await admin(container,data.period,handle);
    };
    const settings=node('form');
    const toggle=node('label',t('قبول طلبات ومشاهدات جديدة','Accept applications and new views'));
    const enabled=node('input');enabled.type='checkbox';enabled.checked=Boolean(data.rules.enabled);toggle.prepend(enabled);settings.append(toggle);
    const posts=field(settings,t('الحد الأدنى للمنشورات العامة','Minimum public posts'),'number',data.rules.minPosts);
    const followers=field(settings,t('الحد الأدنى للمتابعين','Minimum followers'),'number',data.rules.minFollowers);
    for(const f of [posts,followers]){f.min='0';f.max='1000000';f.step='1';}
    submit(settings,t('حفظ الشروط','Save rules'),()=>save('rules',{enabled:enabled.checked,minPosts:posts.valueAsNumber,minFollowers:followers.valueAsNumber}));
    body.append(settings,node('h3',t('طلبات المنشئين','Creator applications')));
    const search=node('form'),term=field(search,t('ابحث باسم المنشئ','Find a creator'),'search',handle);
    term.required=false;term.maxLength=33;
    submit(search,t('بحث','Search'),()=>admin(container,data.period,term.value.trim()));body.append(search);
    if(!data.applications.length)body.append(node('p',t('مفيش طلبات حاليًا.','No applications yet.')));
    for(const app of data.applications){
      const row=node('div');row.className='filterbar';row.append(node('span','@'+app.handle+' · '+statusLabel(app.status)));
      const status=app.status==='approved'?'suspended':'approved';
      row.append(action(status==='approved'?t('قبول','Approve'):t('إيقاف','Suspend'),()=>save('review',{handle:app.handle,status})));body.append(row);
    }
    periodPicker(body,data.period,p=>admin(container,p,handle));
    const pool=data.pool;
    if(!pool){
      if(data.period===data.current){
        const fund=node('form'),amount=field(fund,t('ميزانية الشهر بالدولار','Monthly budget in USD'),'number','');
        amount.min='0.01';amount.max='1000000';amount.step='0.01';
        submit(fund,t('اعتماد الميزانية','Fund period'),()=>{
          const amountMinor=Math.round(amount.valueAsNumber*100);
          if(confirm(t('اعتماد ميزانية داخلية ثابتة قدرها ','Confirm a fixed internal budget of ')+money(amountMinor)+' · '+data.period+'?'))
            return save('fund',{period:data.period,amountMinor,confirm:true});
        });body.append(fund);
      }else body.append(node('p',t('لم تُعتمد ميزانية لهذا الشهر.','No budget was funded for this period.')));
      return;
    }
    body.append(node('p',t('الميزانية','Budget')+' '+money(pool.budget)+' · '+t('المشاهدات المؤهلة','Eligible views')+' '+pool.views));
    for(const row of pool.awards)body.append(node('p','@'+row.handle+' · '+row.views+' · '+money(row.amountMinor)));
    if(pool.closed!==null)body.append(node('strong',t('تم اعتماد التوزيع للمحافظ','Wallet allocation completed')));
    else if(data.period<data.current){
      if(!pool.views)body.append(node('p',t('عند الإغلاق هترجع الميزانية للقيد الداخلي لعدم وجود مشاهدات مؤهلة.','Closing releases the budget because this period has no eligible views.')));
      body.append(action(t('اعتماد التوزيع النهائي','Confirm final allocation'),()=>{
        if(confirm(t('اعتماد توزيع الشهر وإغلاقه نهائيًا؟','Permanently finalize this month’s wallet allocation?')))
          return save('settle',{period:data.period,digest:pool.digest,confirm:true});
      }));
    }
  }
  return {show,admin};
}
