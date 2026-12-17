import {privateInbox} from './inbox.js';
import {observeRewardCard,stopRewardObservers} from './creator-rewards.js';
export function center({request,state,lang,reload,auth,report,notify,useInAgent}){
  const tr=(ar,en)=>lang()==='ar'?ar:en;
  function el(tag,value,cls){
    const n=document.createElement(tag);
    if(value!=null)n.textContent=value;
    if(cls)n.className=cls;
    return n;
  }
  const group=(cls,...children)=>{const n=el('div',null,cls);n.append(...children);return n;};
  function button(label,fn,cls){
    const n=el('button',label,cls);
    n.type='button';
    n.onclick=async()=>{n.disabled=true;try{await fn();}catch(e){report(e);}finally{n.disabled=false;}};
    return n;
  }
  const signed=fn=>async()=>state().user?fn():auth();
  function linkField(label,input){
    const n=el('label',label);
    n.append(input);return n;
  }
  function input(value,type='text'){
    const n=el('input');n.type=type;n.value=value??'';
    if(type==='number'){n.min='0';n.step='1';}
    return n;
  }
  function select(options,value){
    const n=el('select');
    for(const v of options){const opt=el('option',v);opt.value=v;n.append(opt);}
    n.value=value;return n;
  }
  const section=(title,...children)=>group('panel',el('h2',title),...children);
  const surface=()=>{
    if(navigator.userAgent.includes('AgentPlatformAndroid/'))return 'android';
    if(navigator.userAgent.includes('AgentPlatformIOS/'))return 'ios';
    return matchMedia('(display-mode: standalone)').matches||navigator.standalone?'pwa':'web';
  };
  const inbox=privateInbox({request,state,tr,lang,el,button,group,linkField,report});
  let sequence=0,stream='all',author='',query='',peer='';
  let threadPost='',quoteSource=null,parts=[],publication;
  function renderComposerExtras(focusPart=-1){
    const form=document.getElementById('postForm');
    let panel=document.getElementById('threadComposer');
    if(!panel){panel=el('div');panel.id='threadComposer';form.insertBefore(panel,document.getElementById('publish'));}
    panel.replaceChildren();
    if(quoteSource){
      panel.append(group('result',el('small',tr('اقتباس من ','Quoting ')+'@'+quoteSource.handle),
        el('p',quoteSource.body),button(tr('إزالة الاقتباس','Remove quote'),()=>{quoteSource=null;renderComposerExtras();})));
    }
    for(const [i,part] of parts.entries()){
      const field=el('textarea');field.maxLength=1000;field.required=true;field.value=part;
      field.oninput=()=>{parts[i]=field.value;};
      const label=tr('المنشور ','Post ')+(i+2);
      panel.append(group('thread',linkField(label,field),button(tr('إزالة','Remove')+' '+label,()=>{parts.splice(i,1);renderComposerExtras();})));
      if(i===focusPart)field.focus();
    }
    if(parts.length<11)panel.append(button(tr('＋ أضف منشورًا للسلسلة','＋ Add thread post'),()=>{
      parts.push('');renderComposerExtras(parts.length-1);
    }));
  }
  function socialPostExtras(){
    const payload={};
    if(parts.length)payload.parts=[...parts];
    if(quoteSource)payload.quote=quoteSource.id;
    return payload;
  }
  function socialRequestId(payload){
    const content=JSON.stringify(payload);
    if(publication?.content!==content)publication={content,key:crypto.randomUUID()};
    return publication.key;
  }
  function resetSocialPost(){quoteSource=null;parts=[];publication=null;renderComposerExtras();}
  async function quotePost(p){
    if(quoteSource && quoteSource.id!==p.id && !confirm(tr('تغيير المنشور المقتبس؟','Replace the quoted post?')))return;
    quoteSource={id:p.id,body:p.body,handle:p.handle};
    stream='all';author='';threadPost='';query='';await social();
    document.getElementById('post').focus();
  }
  async function viewThread(post){
    threadPost=post;
    await social();
    document.getElementById('social').scrollIntoView({block:'start'});
  }
  async function social(){
    inbox.stop();
    stopRewardObservers();
    const seq=++sequence;
    const container=document.getElementById('feed');
    const privatePanel=stream==='inbox'||stream==='activity';
    renderComposerExtras();
    const visitor=!state().user;
    document.getElementById('postForm').hidden=visitor||privatePanel||stream==='saved'||Boolean(author)||Boolean(threadPost);
    document.getElementById('socialGuestAccess').hidden=!visitor;
    document.getElementById('socialGuestNote').textContent=tr('تقدر تتصفح المجتمع. لو حابب تنشر أو ترد، اعمل حساب.','Browse the community freely. Create an account to post or reply.');
    document.getElementById('socialJoin').textContent=tr('انضم للمجتمع','Join the community');
    document.getElementById('feedTitle').textContent=({inbox:tr('الرسائل الخاصة','Private messages'),activity:tr('الإشعارات','Notifications'),saved:tr('المحفوظات','Bookmarks')})[stream]||(author?'@'+author:tr('المجتمع','Community'));
    if(threadPost)document.getElementById('feedTitle').textContent=tr('المنشور','Post');
    const socialView=threadPost?'thread':author?'profile':stream;
    document.getElementById('social').dataset.socialView=socialView;
    document.getElementById('socialEyebrow').textContent=tr('مجتمع Lord AI','Lord AI Community');
    document.getElementById('socialDescription').textContent=({
      thread:tr('المنشور والردود في مكان واحد.','One post and its conversation.'),
      profile:tr('معلومات العضو وآخر ما نشره.','Member details and recent posts.'),
      saved:tr('المنشورات اللي اخترت ترجع لها.','Posts you saved for later.'),
      inbox:tr('المحادثات الخاصة بينك وبين الأعضاء.','Private conversations with other members.'),
      activity:tr('آخر التفاعلات معاك ومع منشوراتك.','Recent interactions with you and your posts.')
    })[socialView]||tr('أفكار ومنشورات عامة. تقدر تبدأ مهمة خاصة من أي فكرة تعجبك.','Public posts and ideas. Turn a useful idea into a private task.');
    document.getElementById('socialComposerNote').textContent=tr('هينزل في المجتمع باسم حسابك.','This will appear publicly under your handle.');
    if(privatePanel||threadPost)container.replaceChildren();
    const source=threadPost?'/api/thread?post='+encodeURIComponent(threadPost):'/api/posts?'+new URLSearchParams({feed:stream,author,search:query});
    const [posts,{ad}]=privatePanel?[[],{ad:null}]:await Promise.all([request(source),threadPost?{ad:null}:request('/api/placement?surface='+surface())]);
    if(seq!==sequence)return;
    const bar=group('filterbar');
    function filter(label,on,fn){const n=button(label,()=>{threadPost='';query='';return fn();});n.setAttribute('aria-pressed',on&&!threadPost);bar.append(n);}
    filter(tr('الأحدث','Latest'),stream==='all'&&!author,()=>{author='';stream='all';return social();});
    filter(tr('اكتشف','Discover'),stream==='discover',()=>{author='';stream='discover';return social();});
    filter(tr('المتابَعون','Following'),stream==='following',signed(()=>{author='';stream='following';return social();}));
    filter(tr('المحفوظات','Bookmarks'),stream==='saved',signed(()=>{author='';stream='saved';return social();}));
    filter(tr('الإشعارات','Notifications'),stream==='activity',signed(()=>{author='';stream='activity';return social();}));
    filter(tr('الرسائل','Inbox'),stream==='inbox',signed(()=>{peer='';stream='inbox';author='';return social();}));
    const communityLink=el('a',tr('مجتمعات','Communities'));communityLink.href='#communities';bar.append(communityLink);
    if(state().user)filter(tr('ملفي','My profile'),author===state().user.handle,()=>{author=state().user.handle;stream='all';query='';return social();});
    const term=input(query,'search');term.placeholder=tr('اسم أو نص منشور','Username or post text');
    term.setAttribute('aria-label',term.placeholder);
    const find=()=>{threadPost='';query=term.value.trim();author='';stream='all';return social();};
    term.onkeydown=e=>{if(e.key==='Enter')find().catch(report);};
    document.getElementById('socialTabs').replaceChildren(bar);
    container.replaceChildren(group('timeline-search',term,button(tr('بحث','Search'),find)));
    if(threadPost)container.replaceChildren(button(tr('الرجوع إلى الفيد','Back to feed'),()=>viewThread('')));
    if(stream==='discover'&&!threadPost)container.append(el('p',tr('منشورات عامة مرتّبة حسب الحداثة والمتابعة والتفاعل.','Public posts ranked by recency, follows and engagement.'),'muted'));
    if(stream==='inbox')return inbox.mount(container,peer,handle=>{peer=handle;return social();});
    if(stream==='activity'){
      const events=await request('/api/notifications');if(seq!==sequence)return;
      const descriptions={follow:tr('تابعك','followed you'),like:tr('أعجب بمنشورك','liked your post'),reply:tr('رد على منشورك','replied to your post')};
      for(const e of events)container.append(section('@'+e.handle+' · '+descriptions[e.kind],el('p',e.body||''),el('small',new Date(e.created).toLocaleString(lang()))));
      if(!events.length)container.append(el('p',tr('لسه مفيش إشعارات.','No notifications yet.'),'empty'));
      return;
    }
    if(author&&!threadPost){
      const profile=await request('/api/profile?handle='+encodeURIComponent(author));if(seq!==sequence)return;
      const actions=group('profile-actions');
      const title=profile.name||'@'+author;
      const identity=group('profile-identity',el('i',author[0].toUpperCase(),'avatar'),group('profile-name',el('h2',title),el('small','@'+author)));
      const stats=group('profile-stats',el('span',profile.followers+tr(' متابِع',' followers')),el('span',profile.following+tr(' يتابعهم',' following')));
      const card=el('section',null,'panel profile-card');
      card.append(identity);
      if(profile.bio)card.append(el('p',profile.bio));
      card.append(stats,actions);
      if(author===state().user?.handle){
        const editor=el('div',null,'profile-edit');
        editor.hidden=true;
        const name=input(profile.name||author),bio=input(profile.bio||'');
        name.maxLength=64;bio.maxLength=240;
        const edit=button(tr('تعديل الملف','Edit profile'),()=>{
          editor.hidden=false;edit.setAttribute('aria-expanded','true');name.focus();
        });
        edit.setAttribute('aria-expanded','false');
        actions.append(edit);
        const cancel=button(tr('إلغاء','Cancel'),()=>{
          name.value=profile.name||author;bio.value=profile.bio||'';
          editor.hidden=true;edit.setAttribute('aria-expanded','false');edit.focus();
        });
        const save=button(tr('حفظ','Save'),async()=>{await request('/api/profile',{name:name.value,bio:bio.value});await social();},'primary');
        editor.append(linkField(tr('الاسم','Display name'),name),linkField(tr('نبذة','Bio'),bio),group('profile-actions',save,cancel));
        card.append(editor);
      }else{
        actions.append(button(profile.followed?tr('إلغاء المتابعة','Unfollow'):tr('متابعة','Follow'),signed(async()=>{await request('/api/follow',{handle:author,on:!profile.followed});await social();})));
        actions.append(button(tr('رسالة خاصة','Message'),signed(()=>{peer=author;author='';stream='inbox';return social();})));
      }
      container.append(card);
    }
    const change=(path,data)=>signed(async()=>{await request(path,data);await social();});
    for(const [index,p] of posts.entries()){
      const card=el('article',null,'post');
      const name=button('@'+p.handle,()=>{author=p.handle;stream='all';query='';threadPost='';return social();},'author');
      const top=group('posthead',el('i',p.handle[0].toUpperCase(),'avatar'),name);
      if(p.handle!==state().user?.handle)top.append(button(p.following?tr('متابَع ✓','Following ✓'):tr('متابعة','Follow'),change('/api/follow',{handle:p.handle,on:!p.following}),'post-follow'));
      top.append(el('time',new Date(p.created).toLocaleDateString(lang()),'meta post-time'));
      if(p.shared)card.append(el('small',tr('أعاد النشر ','Reposted by ')+'@'+p.publisher,'muted'));
      const thread=group('thread');thread.hidden=true;
      const actions=group('postactions',button((p.liked?'♥ ':'♡ ')+p.likes,change('/api/like',{post:p.id,on:!p.liked})));
      actions.firstChild.setAttribute('aria-label',tr('إعجاب','Like')+' '+p.likes);
      actions.firstChild.setAttribute('aria-pressed',Boolean(p.liked));
      actions.append(button(tr('ردود','Replies')+' '+p.replies,async()=>{
        thread.hidden=!thread.hidden;if(thread.hidden)return;
        const replies=await request('/api/replies?post='+p.id);
        const field=input('');field.maxLength=500;field.placeholder=tr('اكتب ردًا','Write a reply');
        thread.replaceChildren(...replies.map(r=>group('comment',el('strong','@'+r.handle),el('p',r.body))),linkField(tr('ردك','Your reply'),field),button(tr('نشر الرد','Reply'),signed(async()=>{await request('/api/reply',{post:p.id,body:field.value});await social();})));
      }));
      const more=el('details',null,'post-more');more.append(el('summary',tr('المزيد','More')),button(tr('إبلاغ','Report'),signed(async()=>{await request('/api/report',{post:p.id});notify(tr('وصل البلاغ للمراجعة','Reported for review'));})));
      more.append(button(tr('اقتباس المنشور','Quote post'),signed(()=>quotePost(p))));
      actions.append(button(p.reposted?tr('تراجع عن إعادة النشر','Undo repost'):tr('إعادة نشر','Repost'),change('/api/repost',{post:p.id,on:!p.reposted})));
      actions.append(button(p.bookmarked?tr('إزالة من المحفوظات','Unsave'):tr('حفظ','Bookmark'),change('/api/bookmark',{post:p.id,on:!p.bookmarked})));
      actions.append(button(tr('استخدم في Agent','Use in Agent'),()=>useInAgent(p.body)));
      if(p.handle!==state().user?.handle)more.append(button(tr('حظر','Block'),signed(async()=>{await request('/api/block',{handle:p.handle,on:true});author='';threadPost='';if(quoteSource?.handle===p.handle)quoteSource=null;await social();})));
      top.append(more);
      card.append(top,el('p',p.body));
      if(p.thread){
        const label=tr('سلسلة','Thread')+' · '+p.thread.position+' / '+p.thread.total;
        card.append(threadPost?el('small',label,'muted'):button(label,()=>viewThread(p.id)));
      }
      if(p.quote){
        const preview=el('blockquote',null,'result');
        if(p.quote.unavailable)preview.append(el('small',tr('المنشور المقتبس غير متاح.','Quoted post unavailable.')));
        else preview.append(button('@'+p.quote.handle,()=>viewThread(p.quote.id)),el('p',p.quote.body));
        card.append(preview);
      }
      if(p.photo){const img=document.createElement('img');img.loading='lazy';img.src='/media/post/'+p.id;img.alt=p.photo.alt;img.className='post-photo';card.append(img);}
      if(p.video){
        const video=el('video');video.controls=true;video.playsInline=true;video.preload='none';video.className='post-photo';
        video.src='/media/video/'+p.id;video.setAttribute('aria-label',p.video.description);card.append(video,el('small',p.video.description,'muted'));
      }
      if(p.poll){
        const poll=group('choices');
        for(const [choice,title] of p.poll.choices.entries()){
          const n=p.poll.votes.find(v=>v.choice===choice)?.n||0;
          const voted=Number.isInteger(p.poll.myVote),closed=Date.now()>=p.poll.expires;
          const btn=button(title+((voted||closed)?' · '+n:''),change('/api/poll/vote',{post:p.id,choice}));
          btn.disabled=voted||closed;btn.setAttribute('aria-pressed',p.poll.myVote===choice);poll.append(btn);
        }
        poll.append(el('small',new Date(p.poll.expires).toLocaleString(lang()),'muted'));card.append(poll);
      }
      if(!threadPost&&!p.thread&&!p.shared)actions.append(button(tr('افتح المنشور','Open post'),()=>viewThread(p.id),'post-open'));
      card.append(actions,thread);container.append(card);
      if(p.rewardToken)observeRewardCard(card,p,request);
      if(ad && index===Math.min(2,posts.length-1)){
        if(ad.network){
          const frame=document.createElement('iframe');
          frame.title=ad.title;frame.loading='lazy';frame.referrerPolicy='no-referrer';
          frame.sandbox='allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox';
          frame.src=ad.url;
          container.append(group('sponsor',el('small',tr('إعلان','Advertisement')),frame));
          continue;
        }
        const a=el('a',ad.title);a.href=ad.url;if(!['ios','android'].includes(surface()))a.target='_blank';a.rel='sponsored noopener noreferrer';
        const sponsor=group('sponsor',el('small',tr('إعلان مدفوع','Sponsored')),a);
        container.append(sponsor);
        const event=kind=>fetch('/api/ad-event',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({surface:surface(),kind}),keepalive:true}).catch(()=>{});
        const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.intersectionRatio>=0.5)){event('view');observer.disconnect();}},{threshold:0.5});
        observer.observe(sponsor);
        a.addEventListener('click',()=>event('click'));
      }
    }
    if(!posts.length)container.append(el('p',tr('لا توجد منشورات هنا حتى الآن.','No posts here yet.'),'empty'));
  }
  const period=(unit)=>unit==='month'?tr('شهريًا','monthly'):tr('يوميًا','daily');
  const number=n=>new Intl.NumberFormat(lang()).format(n);
  const when=time=>new Date(time).toLocaleString(lang(),{dateStyle:'medium',timeStyle:'short'});
  const freeTitle=p=>p.code==='Starter'?tr('Starter · مجانًا','Starter · Free'):p.code;
  const priceLabel=p=>p.code==='Starter'?tr('مجانًا','Free'):p.monthly_cents==null?
    tr('السعر عند الطلب','Price on request'):new Intl.NumberFormat(lang(),{style:'currency',currency:'USD'}).format(p.monthly_cents/100)+tr(' / شهر',' / month');
  const chatLabel=p=>p.chatPeriod==='month'?tr('رسائل شهريًا','Chats per month'):tr('رسائل يوميًا','Chats per day');
  const taskLabel=p=>p.agentPeriod==='day'?tr('مهام يوميًا','Tasks per day'):tr('مهام شهريًا','Tasks per month');
  const tokenLabel=()=>tr('أقصى عدد توكنات لكل رد شات','Max tokens per chat reply');
  function usage(m){
    const meter=(label,used,max,reset)=>{
      const bar=el('progress');bar.max=max||1;bar.value=Math.min(used,max);bar.setAttribute('aria-label',tr('الاستهلاك · ','Usage · ')+label);
      return group('meter',el('span',label),el('bdi',number(used)+' / '+number(max)),bar,
        el('small',tr('التجديد ','Resets ')+when(reset)));
    };
    const meters=group('meters',meter(chatLabel(m),m.chatUsed,m.chat,m.chatResetAt),meter(taskLabel(m),m.agentUsed,m.agent,m.agentResetAt));
    if(m.agentDaily!=null)meters.append(meter(tr('سقف المهام اليومي','Daily task ceiling'),m.agentDailyUsed,m.agentDaily,m.agentDailyResetAt));
    return meters;
  }
  async function plans(){
    const seq=++sequence;const catalog=await request('/api/plans');if(seq!==sequence)return;
    const root=document.getElementById('center');const m=state().user?.membership;
    root.replaceChildren(el('h1',tr('اشتراكي','Membership')));
    if(m){
      const details=section(freeTitle(m),usage(m));
      if(m.outputTokens)details.append(el('small',tokenLabel()+' · '+number(m.outputTokens)));
      if(m.until)details.append(el('small',tr('ينتهي الاشتراك في ','Membership ends ')+when(m.until)));
      root.append(details);
    }
    if(m?.blocked?.length)root.append(section(tr('حسابات محظورة','Blocked accounts'),...m.blocked.map(handle=>button(tr('إلغاء الحظر ','Unblock ')+'@'+handle,async()=>{await request('/api/block',{handle,on:false});await reload();}))));
    if(m?.requested)root.append(button(tr('إلغاء طلب الباقة','Withdraw plan request'),async()=>{await request('/api/subscription/cancel',{});await reload();}));
    const grid=group('plan-grid');
    for(const p of catalog){
      const current=p.code===m?.code,pending=p.code===m?.requested;
      const action=button(current?tr('باقتك الحالية','Current plan'):pending?tr('الطلب قيد المراجعة','Request pending'):tr('طلب الباقة','Request access'),signed(async()=>{await request('/api/subscription',{plan:p.code});await reload();}),current?'':'primary');
      action.disabled=current||pending;
      const features=el('ul',null,'plan-features');
      features.append(el('li',number(p.chat)+tr(' رسالة ',' chats ')+period(p.chatPeriod)),
        el('li',number(p.agent)+tr(' مهمة إيجنت ',' agent tasks ')+period(p.agentPeriod)));
      if(p.agentDaily!=null)features.append(el('li',tr('منها يوميًا حتى ','Up to ')+number(p.agentDaily)+tr(' مهمة',' tasks per day')));
      if(p.outputTokens)features.append(el('li',number(p.outputTokens)+tr(' توكن كحد أقصى للرد',' tokens max per reply')));
      features.append(el('li',tr('متصفح وملفات خاصة','Private browser and files')),el('li',p.adfree?tr('بدون إعلانات','Ad-free'):tr('إعلانات في المجتمع','Ads in Social')));
      const card=section(p.code,el('strong',priceLabel(p),'plan-price'),features);
      if(current)card.classList.add('active-plan');
      if(p.code==='Starter'&&!current)card.append(el('small',tr('متاحة تلقائيًا بدون اشتراك مدفوع.','Included automatically without a paid subscription.')));
      else card.append(action);
      grid.append(card);
    }
    root.append(grid,el('p',tr('يُفعّل المسؤول طلبات الاشتراك. لا تُحصّل مبالغ هنا. تظهر مواعيد التجديد بتوقيت جهازك.','An administrator activates plan requests. No payment is taken here. Reset times use your device time zone.'),'muted'));
  }
  let tab='members',search='',cursors=[''];
  const optional=n=>n.value===''?null:Number(n.value);
  const metric=(label,value)=>group('admin-metric',el('small',label),el('bdi',value));
  function operationsPanel(root,seq){
    const summary=group('operation-summary'),controls=group('operation-controls');
    let version,refreshing=false;
    const sync=async()=>{
      if(refreshing||seq!==sequence||!state().user?.admin)return;
      refreshing=true;
      try{
        const {now,accounts,enrolled,automatic,jobs:j,policy:p,runtime:r,worker:w,browserWaiting}=await request('/api/admin/operations');
        if(seq!==sequence)return;
        const healthy=automatic&&enrolled===accounts,applied=w?.online&&w.version===p.version;
        const stateLabel=!w?.online?tr('لا توجد إشارة حديثة من عامل المهام','No recent worker heartbeat'):
          !applied?tr('في انتظار تطبيق التعديل','Waiting for worker acknowledgement'):p.paused?tr('إسناد المهام متوقف','Dispatch paused'):tr('عامل المهام متصل','Worker online');
        summary.replaceChildren(group('admin-metrics',
          metric(tr('حسابات معزولة','Enrolled accounts'),enrolled+' / '+accounts),
          metric(tr('مهام جارية','Running tasks'),j.running),
          metric(tr('مهام منتظرة','Queued tasks'),j.queued),
          metric(tr('انتهت في ٢٤ ساعة','Completed in 24 h'),j.completedDay)),
          group('admin-line',el('strong',stateLabel,applied&&!p.paused?'ok':'attention'),
            el('small',tr('آخر تحديث ','Updated ')+new Date(now).toLocaleTimeString(lang()))),
          el('p',healthy?tr('عزل الحسابات الجديدة تلقائي.','Automatic isolation is on for new accounts.'):
            tr('راجع تغطية العزل وإعداد الحسابات الجديدة.','Check enrollment coverage and automatic isolation.'),healthy?'muted':'attention'));
        const runtime=section(tr('الموارد المشتركة','Shared resources'));
        if(r){
          runtime.append(group('admin-metrics',
            metric(tr('رام متاحة على الخادم','Host RAM available'),(r.availableMiB/1024).toFixed(1)+' GiB'),
            metric(tr('إيجنت يعمل أو جاهز','Active or warm agents'),r.agents),
            metric(tr('متصفحات خاصة','Private browsers'),r.privateSessions),
            metric(tr('بيئات تبدأ الآن','Starting'),r.starting)),
            el('p',r.draining?tr('جارٍ إيقاف التشغيل بأمان','Draining for maintenance'):r.cpuPressure?tr('ضغط على المعالج','CPU under pressure'):
              r.shared?tr('يُحسب الاستهلاك الفعلي لمجموعة التشغيل.','Using measured memory for the shared pool.'):
              tr('تقدير احتياطي للذاكرة لحين التحقق من القياسات.','Conservative memory accounting until measurements are verified.')),
            el('small',tr('بدء إيجنت جديد','New agent')+' · '+(r.canStartAgent?tr('سعة متاحة','Room available'):tr('انتظار','Wait'))+
              '  /  '+tr('متصفح جديد','New browser')+' · '+(r.canStartPrivate?tr('سعة متاحة','Room available'):tr('انتظار','Wait'))));
        }else runtime.append(el('p',tr('بيانات محرك التشغيل غير متاحة حاليًا.','Runtime telemetry unavailable.'),'attention'));
        summary.append(runtime,section(tr('الانتظار والمراجعة','Queue and review'),
          group('admin-metrics',metric(tr('حسابات في الانتظار','Accounts waiting'),j.waitingUsers),
            metric(tr('أقدم انتظار','Longest wait'),j.oldest==null?'—':number(Math.max(0,Math.floor((now-j.oldest)/1000)))+tr(' ث',' s')),
            metric(tr('بانتظار متصفح','Waiting for browser'),browserWaiting),
            metric(tr('نتيجة غير مؤكدة','Uncertain outcomes'),j.uncertain)),
          el('small',number(j.deferred)+tr(' مهمة مؤجلة في الطابور. لا يُعاد تنفيذ المهام غير مؤكدة النتيجة تلقائيًا.',' deferred tasks in queue. Uncertain outcomes are never replayed automatically.'))));
        if(w?.online)summary.append(el('small',tr('المعالجات المتاحة للعامل ','Worker CPUs ')+w.processors+
          tr(' · سقف المهام المحدد ',' · Configured task ceiling ')+(p.parallel??tr('تلقائي','Automatic'))));
        if(version===undefined){
          version=p.version;
          const parallel=input(p.parallel,'number');parallel.min='1';parallel.placeholder=tr('تلقائي','Automatic');
          if(w?.processors)parallel.max=String(w.processors);
          const save=async(paused,limit)=>{
            if(!parallel.reportValidity()&&paused===p.paused)return;
            await request('/api/admin/operations',{version,paused,parallel:limit});
            notify(tr('حُفظت السياسة. راقب تأكيد عامل المهام.','Policy saved. Check the worker acknowledgement.'));
            await admin();
          };
          const toggle=button(p.paused?tr('استئناف إسناد المهام','Resume dispatch'):tr('إيقاف إسناد المهام مؤقتًا','Pause dispatch'),()=>{
            if(!p.paused&&!confirm(tr('تستمر المهام الجارية وتنتظر المهام الجديدة حتى الاستئناف. متابعة؟','Running tasks will continue. New tasks will wait until resumed. Continue?')))return;
            return save(!p.paused,p.parallel);
          });
          const apply=button(tr('حفظ الحد','Save ceiling'),()=>save(p.paused,optional(parallel)),'primary');
          controls.append(section(tr('جدولة مهام الإيجنت','Agent scheduling'),
            el('p',tr('الوضع التلقائي يراعي الموارد المتاحة. كل حساب ينفذ مهمة واحدة في نفس الوقت، والباقي ينتظر دوره.','Automatic mode adapts to available resources. Each account runs one task at a time and queues additional work.')),
            group('admin-line',linkField(tr('سقف اختياري للمهام المتزامنة','Optional concurrent task ceiling'),parallel),apply,toggle),
            el('small',tr('اترك الحقل فارغًا للعودة للتلقائي. لا يغيّر هذا الحد عدد الحسابات أو جلسات المتصفح.','Leave blank for automatic mode. This ceiling applies only to agent tasks.'))));
        }else if(version!==p.version)summary.prepend(el('p',tr('تغيّرت السياسة في صفحة أخرى. أعد تحميل الإعدادات.','Policy changed in another tab. Reload settings.'),'attention'));
      }catch(error){
        if(seq===sequence)summary.replaceChildren(el('p',tr('تعذّر تحديث حالة التشغيل.','Could not refresh runtime status.'),'attention'));
      }finally{refreshing=false}
    };
    const poll=async()=>{
      if(seq!==sequence)return;
      if(!document.hidden)await sync();
      if(seq===sequence)setTimeout(poll,10000);
    };
    root.append(group('admin-line',el('h2',tr('حالة التشغيل','Live operations')),button(tr('تحديث','Refresh'),sync),button(tr('إعادة تحميل الإعدادات','Reload settings'),admin)),summary,controls);
    return poll();
  }
  async function admin(){
    const seq=++sequence;const root=document.getElementById('center');root.replaceChildren(el('h1',tr('إدارة المنصة','Administration')));
    if(!state().user?.admin)return;
    const tabs=group('filterbar admin-tabs');
    for(const [id,label] of [['members',tr('الحسابات','Members')],['operations',tr('التشغيل','Operations')],['plans',tr('الباقات','Plans')],['audit',tr('سجل التعديلات','Audit log')],['ads',tr('الإعلانات','Ads')],['reports',tr('البلاغات','Reports')]]){
      const n=button(label,()=>{tab=id;return admin();});n.setAttribute('aria-pressed',tab===id);tabs.append(n);
    }
    const earnings=el('a',tr('أرباح المنشئين','Creator earnings'));earnings.href='#admin-rewards';tabs.append(earnings);
    root.append(tabs);
    if(tab==='operations')return operationsPanel(root,seq);
    const query=new URLSearchParams({handle:search,after:cursors.at(-1)});
    const data=await request('/api/admin?'+query);if(seq!==sequence)return;
    async function save(path,body){await request('/api/admin/'+path,body);notify(tr('تم الحفظ','Saved'));await reload();}
    const saveBtn=fn=>button(tr('حفظ','Save'),fn,'primary');
    const tokenInput=value=>{const n=input(value,'number');n.min='128';n.max='32768';n.placeholder=tr('تلقائي','Automatic');return n};
    const valid=(...fields)=>fields.every(field=>field.reportValidity());
    if(tab==='audit'){
      const actions={plan:tr('تعديل باقة','Edit plan'),member:tr('تفعيل باقة','Assign plan'),quota:tr('تعديل حصة','Adjust quota'),release:tr('إنهاء تفعيل','End assignment'),decline:tr('رفض طلب','Decline request'),dispatch:tr('جدولة المهام','Scheduling'),placement:tr('الإعلانات','Ads'),moderate:tr('مراجعة بلاغ','Moderation'),'creator-rules':tr('أرباح المنشئين','Creator rules')};
      const list=section(tr('آخر ١٠ تعديلات إدارية','Last 10 admin changes'));
      for(const a of data.audit){
        let target=a.target;
        if(a.action==='dispatch')try{const p=JSON.parse(a.target);target=(p.paused?tr('متوقف','Paused'):tr('مفعّل','Enabled'))+' · '+(p.parallel??tr('تلقائي','Automatic'))}catch{target='—'}
        list.append(group('admin-line audit-event',el('strong',actions[a.action]||a.action),el('bdi',target),el('small',when(a.created))));
      }
      if(!data.audit.length)list.append(el('p',tr('لا توجد تعديلات مسجلة.','No changes recorded.')));
      root.append(list);
    }
    if(tab==='members'){
      const filter=input(search);
      const find=handle=>{search=handle.trim().replace(/^@/,'').toLowerCase();cursors=[''];return admin();};
      filter.maxLength=33;filter.autocomplete='off';
      filter.onkeydown=e=>{if(e.key==='Enter')find(filter.value).catch(report);};
      root.append(group('admin-metrics',...data.plans.map(p=>metric(freeTitle(p),data.planCounts[p.code])),metric(tr('طلبات معلقة','Pending requests'),data.requests.length)));
      if(data.requests.length)root.append(section(tr('طلبات الاشتراك','Plan requests'),...data.requests.map(r=>group('admin-line',button('@'+r.handle+' → '+r.plan,()=>find(r.handle)),
        button(tr('رفض الطلب','Decline request'),()=>save('decline',{handle:r.handle,plan:r.plan}))))));
      root.append(group('filterbar admin-search',linkField(tr('ابحث باسم المستخدم','Search username'),filter),button(tr('بحث','Search'),()=>find(filter.value)),button(tr('عرض الكل','Show all'),()=>find(''))));
      if(!data.accounts.length)root.append(el('p',tr('لا توجد حسابات مطابقة.','No matching accounts.'),'empty'));
      for(const m of data.accounts){
        const row=el('details',null,'panel admin-member');row.open=search===m.handle;
        const title=el('summary');title.append(el('bdi','@'+m.handle),el('span',m.code,'plan-tag'),el('small',m.enrolled?tr('مسجل للعزل','Enrolled'):tr('غير مسجل للعزل','Not enrolled')));row.append(title);
        const choice=select(data.plans.map(p=>p.code),m.requested||m.code);
        const days=input(30,'number'),chat=input(m.chatOverride,'number'),agent=input(m.agentOverride,'number'),tokens=tokenInput(m.outputTokensOverride);
        days.min='1';days.max='3660';days.required=true;
        const overrides=()=>({handle:m.handle,chat:optional(chat),agent:optional(agent),outputTokens:optional(tokens)});
        const explain=el('small'),chatField=linkField(chatLabel(m),chat),taskField=linkField(taskLabel(m),agent);
        function updateHints(){
          const p=data.plans.find(x=>x.code===choice.value);
          chatField.firstChild.textContent=chatLabel(p);
          taskField.firstChild.textContent=taskLabel(p);
          chat.placeholder=p.chat;agent.placeholder=p.agent;tokens.placeholder=p.outputTokens??tr('تلقائي','Automatic');
          explain.textContent=tr('القيم الفارغة تتبع الباقة المحددة. ','Blank fields inherit the selected plan. ')+chatLabel(p)+' · '+taskLabel(p);
        }
        const quotaButton=button(tr('حفظ الكوتا فقط','Save quota only'),()=>{
          if(valid(chat,agent,tokens))return save('quota',overrides());
        });
        choice.onchange=()=>{updateHints();quotaButton.disabled=choice.value!==m.code};
        choice.onchange();
        row.append(usage(m));
        if(m.until)row.append(el('small',tr('ينتهي التفعيل في ','Active until ')+when(m.until)));
        row.append(group('fields',linkField(tr('الباقة','Plan'),choice),linkField(tr('أيام التفعيل من اليوم','Activation days from today'),days)),
          group('fields',chatField,taskField,linkField(tokenLabel(),tokens)),explain);
        const assign=button(m.requested?tr('موافقة وتفعيل','Approve and activate'):tr('تفعيل الباقة','Activate plan'),()=>{
          if(valid(days,chat,agent,tokens))return save('member',{...overrides(),plan:choice.value,days:Number(days.value),requested:m.requested||undefined});
        },'primary');
        if(m.requested)choice.disabled=true;
        row.append(group('filterbar',assign,quotaButton,button(tr('رجوع لحدود الباقة','Inherit plan limits'),()=>save('quota',{handle:m.handle,chat:null,agent:null,outputTokens:null}))));
        if(m.assigned)row.append(button(tr('إنهاء التفعيل اليدوي','End manual assignment'),()=>save('release',{handle:m.handle})));
        root.append(row);
      }
      const nav=group('filterbar');
      if(cursors.length>1)nav.append(button(tr('السابق','Previous'),()=>{cursors.pop();return admin()}));
      if(data.next)nav.append(button(tr('التالي','Next'),()=>{cursors.push(data.next);return admin()}));
      root.append(nav);
    }
    if(tab==='plans')for(const p of data.plans){
      const free=p.code==='Starter',chat=input(p.chat,'number'),agent=input(p.agent,'number'),adfree=input('','checkbox');adfree.checked=Boolean(p.adfree);
      chat.required=agent.required=true;
      const price=input(p.monthly_cents==null?'':p.monthly_cents/100,'number');price.step='0.01';price.disabled=free;if(!free)price.min='0.01';
      const tokens=tokenInput(p.outputTokens),daily=input(p.agentDaily,'number');
      const cycle=value=>{const n=select(['day','month'],value);n.options[0].textContent=tr('يومي','Daily');n.options[1].textContent=tr('شهري','Monthly');return n};
      const chats=cycle(p.chatPeriod),tasks=cycle(p.agentPeriod);chats.disabled=free;
      const extra=linkField(tr('حد مهام يومي إضافي اختياري','Optional daily task limit'),daily);
      tasks.onchange=()=>{extra.hidden=tasks.value!=='month';daily.disabled=extra.hidden};tasks.onchange();
      root.append(section(freeTitle(p),
        group('fields',linkField(tr('السعر الشهري بالدولار','Monthly price (USD)'),price),linkField(tokenLabel(),tokens),linkField(tr('بدون إعلانات','Ad-free'),adfree)),
        group('fields',linkField(tr('رسائل الشات','Chat messages'),chat),linkField(tr('دورة الرسائل','Chat cycle'),chats)),
        group('fields',linkField(tr('مهام الإيجنت','Agent tasks'),agent),linkField(tr('دورة المهام','Task cycle'),tasks),extra),
        el('small',tr('تُطبق التغييرات على الطلبات الجديدة. طول الرد يخضع أيضًا لحد النموذج.','Changes apply to new requests. Model limits can also shorten replies.')),
        saveBtn(()=>{
          if(!valid(chat,agent,tokens,price,daily))return;
          return save('plan',{plan:p.code,chat:Number(chat.value),agent:Number(agent.value),chatPeriod:chats.value,agentPeriod:tasks.value,
            agentDaily:daily.disabled?null:optional(daily),outputTokens:optional(tokens),adfree:adfree.checked,monthly_cents:free?0:price.value===''?null:Math.round(Number(price.value)*100)});
        })));
    }
    if(tab==='ads')for(const [id,name] of [['web','Web'],['pwa','PWA'],['android','Android WebView'],['ios','iOS WebView']]){
      const p=data.placements.find(p=>p.surface===id);const title=input(p?.title),url=input(p?.url,'url'),active=input('','checkbox');active.checked=Boolean(p?.enabled);
      const network=input('','checkbox');network.checked=Boolean(p?.network);network.disabled=!data.networkReady;
      const metric=kind=>data.adStats.find(r=>r.surface===id&&r.kind===kind)?.total||0;
      root.append(section(name,el('p',tr('آخر ٣٠ يومًا · ظهور ','Last 30 days · views ')+metric('view')+tr(' · نقرات ',' · clicks ')+metric('click'),'muted'),group('fields',linkField(tr('عنوان الإعلان','Sponsor headline'),title),linkField(tr('رابط HTTPS','HTTPS destination'),url),linkField(tr('صفحة شبكة الإعلانات','Ad network frame'),network),linkField(tr('نشط','Enabled'),active)),saveBtn(()=>save('placement',{surface:id,title:title.value,url:url.value,enabled:active.checked,network:network.checked}))));
    }
    if(tab==='reports'){
      if(!data.reports.length)root.append(el('p',tr('لا توجد بلاغات مفتوحة.','No open reports.'),'empty'));
      for(const r of data.reports)root.append(section(tr('بلاغات','Reports')+' · '+r.n,el('p',r.body),group('filterbar',button(tr('إخفاء المنشور','Hide post'),()=>save('moderate',{post:r.id,hide:true})),button(tr('إبقاء المنشور','Keep post'),()=>save('moderate',{post:r.id,hide:false})))));
    }
  }
  let walletAttempt;
  async function wallet(){
    const root=document.getElementById('center');const seq=++sequence;
    root.replaceChildren(el('h1',tr('المحفظة التجريبية','Demo wallet')));
    if(!state().user){root.append(button(tr('دخول','Sign in'),auth));return;}
    const data=await request('/api/wallet');if(seq!==sequence)return;
    const handle=input(''),amount=input('','number');
    const submit=button(tr('مراجعة التحويل','Review transfer'),async()=>{
      const name=handle.value.trim().replace(/^@/,'').toLowerCase(),value=Number(amount.value);
      if(!name||!Number.isSafeInteger(value)||value<1)throw Error('invalid');
      if(!confirm(tr('إرسال '+value+' رصيد تجريبي إلى @'+name+'؟ الرسوم صفر.','Send '+value+' demo credits to @'+name+'? Fee: 0.')))return;
      const signature=JSON.stringify([state().user.handle,name,value]);
      if(walletAttempt?.signature!==signature)walletAttempt={signature,id:crypto.randomUUID()};
      await request('/api/wallet/send',{handle:name,amount:value,request:walletAttempt.id});walletAttempt=null;await wallet();
    },'primary');
    root.append(section(tr('رصيد تجريبي','Demo credits')+' · '+data.balance,el('p',tr('للاختبار فقط. لا إيداع أو سحب نقدي.','Test credits only. No deposits or withdrawals.'),'muted'),
      group('fields',linkField(tr('اسم المستلم','Recipient username'),handle),linkField(tr('عدد الوحدات','Credits'),amount)),submit));
    root.append(section(tr('التحويلات','Transfers'),...data.history.map(r=>group('comment',el('strong',(r.sender?'@'+r.sender:tr('رصيد البداية','Pilot grant'))+' → @'+r.recipient+' · '+r.amount),el('small',new Date(r.created).toLocaleString(lang()),'meta')))));
  }
  return {social,plans,admin,wallet,selectPost(id){threadPost=id;stream='all';author='';query='';},socialPostExtras,socialRequestId,resetSocialPost,reset(){tab='members';search='';cursors=[''];threadPost='';resetSocialPost();sequence++;author='';stream='all';query='';peer='';inbox.reset();},invalidate(){inbox.stop();sequence++;}};
}
