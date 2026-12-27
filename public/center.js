import {clearPlacements,showPlacements} from './placements.js';
import {watchMonitor,renderMonitor} from './monitor.js';
import {privateInbox} from './inbox.js';
import {observeRewardCard,stopRewardObservers} from './creator-rewards.js';
export function center({request,refreshUsage,state,lang,reload,auth,report,notify,useInAgent}){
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
  let sponsorObserver;
  function clearAds(){
    clearPlacements();
    sponsorObserver?.disconnect();
    sponsorObserver=null;
    document.querySelectorAll('#feed .sponsor').forEach(ad=>ad.remove());
  }
  async function social(){
    clearAds();
    inbox.stop();
    stopRewardObservers();
    const seq=++sequence;
    const container=document.getElementById('feed');
    const privatePanel=stream==='inbox'||stream==='activity';
    renderComposerExtras();
    const visitor=!state().user;
    document.getElementById('postForm').hidden=visitor||privatePanel||stream==='saved'||Boolean(author)||Boolean(threadPost);
    document.getElementById('socialGuestAccess').hidden=!visitor;
    const paused=state().passwordSignup===false&&!state().googleClientId;
    document.getElementById('socialGuestNote').textContent=paused
      ?tr('تقدر تتصفح المجتمع. سجّل الدخول للنشر والرد.','Browse the community freely. Sign in to post or reply.')
      :tr('تقدر تتصفح المجتمع. لو حابب تنشر أو ترد، اعمل حساب.','Browse the community freely. Create an account to post or reply.');
    const join=document.getElementById('socialJoin');
    join.setAttribute('href',paused?'#login':'#signup');
    join.textContent=paused?tr('تسجيل الدخول','Sign in'):tr('انضم للمجتمع','Join the community');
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
    const publicFeed=!threadPost&&!author&&!query&&['all','following','discover'].includes(stream);
    const posts=privatePanel?[]:await request(source);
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
    for(const p of posts){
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
    }
    // The feed renders independently of both sponsorship and network requests.
    if(publicFeed&&posts.length&&!state().user?.membership?.adfree){
      const platform=surface();
      const after=container.querySelectorAll('article.post')[Math.min(2,posts.length-1)];
      request('/api/placement?surface='+platform).then(({ad})=>{
        if(!ad||seq!==sequence||!after?.isConnected)return;
        if(ad.network){
          const frame=document.createElement('iframe');
          frame.title=ad.title;frame.loading='lazy';frame.referrerPolicy='no-referrer';
          frame.sandbox='allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox';
          frame.src=ad.url;
          after.after(group('sponsor',el('small',tr('إعلان','Advertisement')),frame));
          return;
        }
        const a=el('a',ad.title);a.href=ad.url;if(!['ios','android'].includes(platform))a.target='_blank';a.rel='sponsored noopener noreferrer';
        const sponsor=group('sponsor',el('small',tr('إعلان مدفوع','Sponsored')),a);
        after.after(sponsor);
        const event=kind=>fetch('/api/ad-event',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({surface:platform,kind}),keepalive:true}).catch(()=>{});
        sponsorObserver=new IntersectionObserver(entries=>{
          if(seq===sequence&&entries.some(entry=>entry.intersectionRatio>=0.5)){
            event('view');sponsorObserver?.disconnect();
          }
        },{threshold:0.5});
        sponsorObserver.observe(sponsor);
        a.addEventListener('click',()=>event('click'));
      }).catch(()=>{}).then(()=>{
        // Let GAM determine feed spacing after the sponsorship has been placed.
        if(seq===sequence&&after?.isConnected)showPlacements({container,surface:platform,tr});
      }).catch(()=>{});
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
  const sharedLabel=p=>p.tokens.period==='day'?tr('توكنات يومية مشتركة','Daily shared tokens'):tr('توكنات شهرية مشتركة','Monthly shared tokens');
  function usage(m){
    const meter=(label,used,max,reset)=>{
      const bar=el('progress');bar.max=max||1;bar.value=Math.min(used,max);bar.setAttribute('aria-label',tr('الاستهلاك · ','Usage · ')+label);
      return group('meter',el('span',label),el('bdi',number(used)+' / '+number(max)),bar,
        el('small',tr('التجديد ','Resets ')+when(reset)));
    };
    const b=m.tokens;
    if(b?.enabled){
      const main=meter(sharedLabel(m),b.used+b.held,b.cap,b.resetAt);
      if(!m.chat||!m.agent)main.append(el('small',m.chat?tr('الشات فقط','Chat only'):m.agent?tr('الإيجنت فقط','Agent only'):tr('الاستخدام متوقف','Access disabled')));
      const breakdown=group('token-split');
      for(const [label,value] of [[tr('متاح','Available'),b.remaining],[tr('الشات والوسائط','Chat & media'),b.chat],
        [tr('الإيجنت','Agent'),b.agent],[tr('محجوز مؤقتًا','Reserved'),b.held]])
        breakdown.append(group('token-cell',el('small',label),el('bdi',number(value))));
      const body=group('token-usage',main,breakdown);
      if(b.supplement)body.append(el('small',tr('منها رصيد إضافي حتى التجديد · ','Includes extra tokens until reset · ')+number(b.supplement)));
      if(b.estimated)body.append(el('small',tr('استهلاك تقديري غير مخصوم من الرصيد · ','Estimated usage excluded from the balance · ')+number(b.estimated)+tr(' توكن لطلبات بدون تقرير نهائي.',' tokens for calls without final usage.')));
      body.append(el('small',tr('كل استدعاء بيحسب المدخلات والمخرجات، بما فيها سياق المحادثة وخطوات المهمة.','Each call includes input and output, including conversation context and task steps.')));
      return body;
    }
    const meters=group('meters',meter(chatLabel(m),m.chatUsed,m.chat,m.chatResetAt),meter(taskLabel(m),m.agentUsed,m.agent,m.agentResetAt));
    if(m.agentDaily!=null)meters.append(meter(tr('سقف المهام اليومي','Daily task ceiling'),m.agentDailyUsed,m.agentDaily,m.agentDailyResetAt));
    return meters;
  }
  const usd=cents=>new Intl.NumberFormat(lang(),{style:'currency',currency:'USD'}).format(cents/100);
  const storeName=key=>({google:'Google Play',apple:'App Store',web:tr('الويب','Web')})[key];
  function historyPanel(root,seq,handle){
    const pane=section(tr('تفاصيل الاشتراكات والمدفوعات','Subscriptions and payments'));
    pane.append(el('small',tr('جارٍ التحديث…','Refreshing…')));
    root.append(pane);
    request('/api/subscriptions').then(({active,payments})=>{
      if(sequence!==seq||state().user?.handle!==handle||!pane.isConnected)return;
      pane.lastChild.remove();
      if(!active.length&&!payments.length){pane.remove();return}
      for(const a of active)pane.append(group('admin-line',el('bdi',storeName(a.provider)+' · '+a.plan),
        el('small',tr('فعال حتى ','Active through ')+when(a.until))));
      if(payments.length)pane.append(el('small',tr('أحدث المدفوعات والمبالغ المستردة بالدولار','Latest payments and refunds in USD')));
      for(const x of payments)pane.append(group('admin-line',
        el('bdi',[storeName(x.provider),x.plan,when(x.created)].filter(Boolean).join(' · ')),
        el('strong',(x.kind==='refund'?tr('استرداد ','Refund '):tr('دفعة ','Payment '))+usd(x.cents))));
    }).catch(()=>{if(pane.isConnected)pane.lastChild.textContent=tr('تعذّر تحميل سجل المدفوعات.','Could not load payment history.')});
  }
  function salesPanel(data){
    const s=data.subscriptions,net=s.channels.reduce((sum,c)=>sum+c.sales-c.refunded,0);
    const pane=section(tr('الاشتراكات والتحصيل','Subscriptions and collections'),
      group('admin-metrics',metric(tr('حسابات باشتراك خارجي','Provider subscribers'),number(s.subscribers)),
        metric(tr('تنتهي خلال ٧ أيام','Ending within 7 days'),number(s.endingSoon)),
        metric(tr('اشتراكات متداخلة','Overlapping accounts'),number(s.overlaps)),
        metric(tr('تفعيل يدوي له الأولوية','Manual overrides'),number(s.overridden))),
      group('admin-line',el('strong',tr('صافي التحصيل منذ ','Net collections since ')+when(s.start)),el('bdi',usd(net))),
      el('small',tr('مدفوعات مؤكدة ناقص الاستردادات قبل التكاليف. الحساب الواحد قد يشترك على أكثر من متجر.','Verified payments less refunds, before costs. One account can appear in multiple stores.')));
    for(const c of s.channels)pane.append(group('admin-line',el('bdi',storeName(c.provider)+' · '+number(c.active)),
      el('small',tr('مدفوعات ','Payments ')+usd(c.sales)+' · '+tr('استرداد ','Refunds ')+usd(c.refunded))));
    pane.append(el('small',s.adapterKeyConfigured?
      tr('مفتاح استقبال الاشتراكات موجود. يلزم التحقق من بوابة الدفع بشكل منفصل.','Adapter key present. Checkout requires separate verification.'):
      tr('استقبال الاشتراكات الخارجية غير مفعّل.','External billing adapter is disabled.'),s.adapterKeyConfigured?'muted':'attention'));
    const missing=data.plans.filter(p=>p.code!=='Starter'&&!p.monthly_cents).length;
    if(missing)pane.append(el('small',tr('باقات بدون سعر شهري · ','Plans without a monthly price · ')+number(missing),'attention'));
    return pane;
  }
  async function plans(){
    const seq=++sequence,handle=state().user?.handle;
    const [catalog]=await Promise.all([request('/api/plans'),refreshUsage?.()]);
    if(seq!==sequence||handle!==state().user?.handle||location.hash!=='#plans')return;
    const root=document.getElementById('center');const m=state().user?.membership;
    const native=['android','ios'].includes(surface());
    root.replaceChildren(el('h1',tr('اشتراكي','Membership')));
    if(m){
      const details=section(freeTitle(m),usage(m));
      if(m.outputTokens)details.append(el('small',tokenLabel()+' · '+number(m.outputTokens)));
      if(m.until)details.append(el('small',tr('ينتهي الاشتراك في ','Membership ends ')+when(m.until)));
      root.append(details);
      historyPanel(root,seq,state().user.handle);
    }
    if(m?.blocked?.length)root.append(section(tr('حسابات محظورة','Blocked accounts'),...m.blocked.map(handle=>button(tr('إلغاء الحظر ','Unblock ')+'@'+handle,async()=>{await request('/api/block',{handle,on:false});await reload();}))));
    if(m?.requested)root.append(button(tr('إلغاء طلب الباقة','Withdraw plan request'),async()=>{await request('/api/subscription/cancel',{});await reload();}));
    if(native){
      root.append(el('p',tr('تعرض هذه النسخة الاشتراك الحالي فقط. مواعيد التجديد بتوقيت جهازك.','This version displays your current access only. Reset times use your device time zone.'),'muted'));
      return;
    }
    const grid=group('plan-grid');
    for(const p of catalog){
      const current=p.code===m?.code,pending=p.code===m?.requested;
      const action=button(current?tr('باقتك الحالية','Current plan'):pending?tr('الطلب قيد المراجعة','Request pending'):tr('طلب الباقة','Request access'),signed(async()=>{await request('/api/subscription',{plan:p.code});await reload();}),current?'':'primary');
      action.disabled=current||pending;
      const features=el('ul',null,'plan-features');
      if(p.tokens?.enabled){
        features.append(el('li',number(p.tokens.cap)+' · '+sharedLabel(p)),el('li',
          p.chat&&p.agent?tr('رصيد واحد للشات والإيجنت','One balance for Chat and Agent'):
          p.chat?tr('الشات فقط','Chat only'):p.agent?tr('الإيجنت فقط','Agent only'):tr('الاستخدام متوقف','Access disabled')));
      }else features.append(el('li',number(p.chat)+tr(' رسالة ',' chats ')+period(p.chatPeriod)),
        el('li',number(p.agent)+tr(' مهمة إيجنت ',' agent tasks ')+period(p.agentPeriod)));
      if(!p.tokens?.enabled&&p.agentDaily!=null)features.append(el('li',tr('منها يوميًا حتى ','Up to ')+number(p.agentDaily)+tr(' مهمة',' tasks per day')));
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
  let tab='overview',search='',cursors=[''];
  const optional=n=>n.value===''?null:Number(n.value);
  const metric=(label,value)=>group('admin-metric',el('small',label),el('bdi',value));
  function operationsPanel(root,seq){
    const summary=group('operation-summary'),controls=group('operation-controls');
    let version,refreshing=false;
    const sync=async()=>{
      if(refreshing||seq!==sequence||!state().user?.admin)return;
      refreshing=true;
      try{
        const {now,accounts,enrolled,automatic,jobs:j,policy:p,runtime:r,worker:w,schedule,browserWaiting,build,hostCheck,interfaceStatus}=await request('/api/admin/operations');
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
        if(build?.web){
          const live=section(tr('الإصدار العامل الآن','Running release'));
          const label=build.aligned===true?tr('الخدمتان على نفس الإصدار','Services aligned'):
            build.aligned===false?tr('الإصداران مختلفان','Versions differ'):tr('إصدار العامل غير مؤكد','Worker not confirmed');
          live.append(el('strong',label,build.aligned?'ok':'attention'));
          for(const [title,value] of [[tr('الويب','Web'),build.web],[tr('المهام','Worker'),build.worker]]){
            const code=el('code',value||'—');code.dir='ltr';code.style.overflowWrap='anywhere';
            live.append(group('admin-line',el('small',title),code));
          }
          if(interfaceStatus){
            live.append(el('strong',tr('وصول الواجهة الحالية','Current interface delivery')));
            live.append(el('small',interfaceStatus.linked?tr('ملفات الواجهة مرتبطة بالعربي والإنجليزي','Assets linked in English and Arabic'):tr('راجع ملفات الواجهة','Check interface files')));
            for(const [label,key] of [[tr('المتصفح','Browser'),'web'],['Android','android']]){
              live.append(group('admin-line',el('small',label),el('span',interfaceStatus[key]?tr('وصلت إشارة','Signal received'):tr('لا توجد إشارة بعد','No signal yet'))));
            }
            live.append(el('small',tr('إشارات من جلسات مسجّلة منذ بدء خدمة الويب. لا تثبت شكل الشاشة على الجهاز.',
              'Signed-in client reports since web startup. They cannot confirm how the screen looks on a device.')));
          }
          if(hostCheck){
            const ok=hostCheck.state==='aligned'&&build.aligned&&build.web===hostCheck.selected;
            const stateLabel={
              'web-pending':tr('الويب لم يتحول للإصدار المختار','Web switch pending'),
              'health-failed':tr('فشل فحص الويب الداخلي','Local web check failed'),
              'changed':tr('تغير الإصدار أثناء الفحص','Target changed during the check'),
              'worker-pending':tr('العامل لم يؤكد الإصدار','Worker switch pending'),
              'no-heartbeat':tr('لا توجد إشارة حديثة من العامل','No recent worker heartbeat'),
              'stale':tr('نتيجة الفحص قديمة','Check expired')
            }[hostCheck.state]||tr('لم يتأكد الإصدار المحلي','Local version unconfirmed');
            live.append(group('admin-line',el('strong',ok?tr('تطابق الإصدار محليًا','Local release verified'):stateLabel,ok?'ok':'attention'),
              el('small',new Date(hostCheck.checkedAt).toLocaleTimeString(lang()))));
            if(hostCheck.selected){
              const code=el('code',hostCheck.selected);code.dir='ltr';code.style.overflowWrap='anywhere';
              live.append(group('admin-line',el('small',tr('الإصدار المختار على الخادم','Selected host revision')),code));
            }
            live.append(el('small',tr('الفحص الداخلي لا يختبر الوصول عبر Cloudflare.','Local checks do not measure public Cloudflare access.')));
          }
          live.append(el('small',tr('قارن الإصدار برقم النشر على GitHub. التطابق بين الخدمتين وحده لا يثبت اكتمال النشر.','Compare both revisions with the promoted GitHub commit. Older services may also agree.')));
          summary.append(live);
        }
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
        if(schedule){
          const state={
            paused:['توقّف الإسناد مؤقتًا','Dispatch paused'],worker:['انتظار تأكيد العامل','Awaiting worker'],
            serial:['سقف الخادم يسمح بمهمة واحدة','Host limit is one task'],
            unconfirmed:['توافر التزامن غير مؤكد','Parallel support unconfirmed'],draining:['صيانة الخادم','Draining for maintenance'],
            cpu:['انتظار المعالج','Waiting for CPU'],memory:['انتظار سعة ذاكرة مؤكدة','Waiting for verified memory'],
            starting:['بيئة أخرى قيد التجهيز','Another workspace is starting'],ready:['موارد متاحة لفحص طلب إضافي','Resources available to evaluate another task']
          }[schedule.status];
          const card=section(tr('حدود التزامن لكل حساب','Concurrency per account'));
          card.append(group('admin-metrics',...Object.entries(schedule.limits).map(([plan,n])=>
            metric(plan==='Free'?tr('المجانية','Free'):plan,n))),
            el('p',tr('الحدود تخص المهام النصية المستقلة. المتصفح وتعديلات الملفات والمهام المترابطة تنتظر دورها. يحجز النظام الرصيد والموارد قبل قبول مهمة إضافية.',
              'Limits apply to independent text tasks. Browsing, file changes and dependent tasks run in sequence. Extra tasks require a token and resource reservation.')),
            el('strong',state?tr(...state):'—',schedule.status==='ready'?'ok':'attention'),
            group('admin-line',el('small',tr('سقف العامل لكل الحسابات','Worker ceiling across accounts')),el('bdi',schedule.workerCeiling??'—')),
            group('admin-line',el('small',tr('حسابات بأكثر من مهمة جارية','Accounts with overlapping tasks')),el('bdi',schedule.accounts)));
          const overlap=schedule.modelOverlap;
          if(overlap){
            card.append(el('h4',tr('تداخل طلبات الموديل لحساب واحد','Model requests overlapping on one account')),
              el('strong',overlap.width>1?number(overlap.width)+tr(' مهام مختلفة لمدة لا تقل عن ',' distinct tasks for at least ')+
                number(overlap.ms)+tr(' ملّي ثانية',' ms')+' · '+new Date(overlap.at).toLocaleString(lang()):
                tr('لم يتأكد تداخل طلبات بعد','No confirmed overlap yet')),
              el('small',tr('من آخر ٢٠٤٨ طلب إيجنت خلال ٢٤ ساعة. نطابق فترات اتصال الموجّه بإيصالات الاستخدام الفعلي. لا نحسب الانتظار أو التجهيز.',
                'Up to 2,048 recent agent calls in 24 hours. Only measured router intervals with usage receipts count. Queue and setup time are excluded.')));
          }
          if(schedule.latest.length){
            card.append(el('h4',tr('آخر حجوزات التزامن خلال ٢٤ ساعة','Recent parallel admissions in 24 hours')));
            for(const a of schedule.latest)card.append(group('admin-line',
              el('small',new Date(a.accepted).toLocaleTimeString(lang())),
              el('bdi',number(a.width)+tr(' مهام',' tasks')+' · '+number(a.held)+tr(' توكن محجوز',' tokens held')+' · '+number(a.available)+' MiB')));
            card.append(el('small',tr('الأرقام عند القبول تشمل وقت التجهيز وحجوزات المهام المبدئية فقط. راجع النتيجة والاستهلاك النهائي في مركز المهام.',
              'Admissions include startup and initial task holds. Check Task Center for results and final usage.')));
          }
          summary.append(card);
          const d=r?.diagnostic;
          if(d){
            const diagnostic=section(tr('اختبار سعة OpenClaw','OpenClaw capacity test'));
            const states={idle:['لم يُشغّل منذ بدء الخدمة','No run since service start'],starting:['تشغيل البيئات','Starting workspaces'],
              testing:['اختبار طلبات متزامنة','Testing concurrent requests'],cleanup:['إغلاق البيئات','Closing workspaces'],
              failed:['لم يكتمل التحقق','Verification failed'],limited:['توقف عند حد الموارد أو انشغال الخادم','Limited by resources or other work'],
              passed:['اكتمل الاختبار مع تداخل فعلي','Verified concurrent turns']};
            diagnostic.append(el('p',tr('اختبار معزول بردود محلية ثابتة، دون ملفات المستخدمين أو خصم رصيد. يقيس سعة الخادم فقط.',
              'Uses isolated OpenClaw turns with fixed local replies, no account files or token charges. Measures server capacity only.')),
              el('strong',tr(...states[d.state]),d.state==='failed'?'attention':d.state==='passed'?'ok':''));
            if(d.started){
              diagnostic.append(el('small',new Date(d.started).toLocaleString(lang())),
                group('admin-metrics',metric(tr('بيئات جاهزة','Ready at test'),d.boots.length+' / '+d.width),
                metric(tr('ردود سليمة','Verified replies'),d.completed),metric(tr('زمن التداخل','Overlap'),d.overlapMs+' ms'),
                metric(tr('أقل ذاكرة متاحة بعد التجهيز','Least RAM after starts'),d.minMiB+' MiB')));
              if(d.boots.length)diagnostic.append(el('small',tr('أزمنة الإقلاع بالثواني','Boot times in seconds')+' · '+d.boots.map(ms=>(ms/1000).toFixed(2)).join(' / ')));
            }
            const c=d.comparison;
            const active=['starting','testing','cleanup'].includes(d.state)||c?.state==='starting';
            const action=button(tr('اختبر السعة الآن','Run capacity test'),async()=>{
              await request('/api/admin/capacity-test',{});
              await sync();
            });
            action.disabled=!!(active||d.next>now||schedule.status!=='ready'||r.privateSessions||j.queued||j.running);
            diagnostic.append(action);
            if(action.disabled&&!active)diagnostic.append(el('small',d.next>now?
              tr('متاح مرة أخرى بعد ','Available after ')+new Date(d.next).toLocaleTimeString(lang()):
              tr('انتظر خلو طابور المهام وإغلاق المتصفحات الخاصة وتوافر موارد كافية.','Wait for an idle queue, closed private browsers and sufficient resources.')));
            summary.append(diagnostic);
            if(c){
              const cold=section(tr('مقارنة إقلاع OpenClaw','Compare OpenClaw cold starts'));
              cold.append(el('p',tr('٤ بيئات أساسية مؤقتة بالتتابع. الإعداد السابق ثم الحالي ثم الحالي ثم السابق. يتوقف القياس عند الجاهزية دون ملفات الحساب أو طلبات موديل. قد يستغرق عدة دقائق.',
                'Four fresh primary gateways in order of previous, current, current, previous. Stops at readiness with no account files or model requests. Allow several minutes.')));
              if(c.started)cold.append(el('small',new Date(c.started).toLocaleString(lang())));
              if(c.state==='passed'){
                const [a,b,c2,d2]=c.boots,before=(a+d2)/2,after=(b+c2)/2;
                const seconds=ms=>(ms/1000).toFixed(2)+' '+tr('ث','s');
                cold.append(group('admin-metrics',metric(tr('متوسط السابق','Previous mean'),seconds(before)),
                  metric(tr('متوسط الحالي','Current mean'),seconds(after)),
                  metric(tr('فرق الوقت','Change'),(after>before?'+':'')+seconds(after-before))),
                  el('small',tr('عينتان لكل إعداد. زمن ظهور أول رد يعتمد أيضًا على الموديل والحمل.',
                    'Two samples per configuration. Time to first text also depends on model and load.')));
              }else if(c.state!=='idle'){
                cold.append(el('strong',tr(...states[c.state])+' · '+c.boots.length+' / 4',c.state==='failed'?'attention':''));
              }
              if(c.boots.length)cold.append(el('small',tr('القياسات بالثواني','Measurements in seconds')+' · '+c.boots.map(n=>(n/1000).toFixed(2)).join(' / ')));
              const compare=button(tr('قارن زمن الإقلاع','Compare startup times'),async()=>{
                await request('/api/admin/capacity-test',{compareBoots:true});
                await sync();
              });
              compare.disabled=action.disabled;
              cold.append(compare,el('small',tr('يتشارك الاختباران فترة انتظار ٥ دقائق. لا يغيّر الاختبار إعدادات المستخدمين.',
                'Both checks share a five-minute cooldown. User settings are unchanged.')));
              summary.append(cold);
            }
          }
        }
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
            el('p',tr('السقف هنا لكل الحسابات معًا. الوضع التلقائي يراعي الموارد المتاحة وحدود كل باقة.','This ceiling covers all accounts together. Automatic scheduling also checks resources and plan limits.')),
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
  const icons={
    overview:'M3 3h7v7H3z M14 3h7v4h-7z M3 14h7v7H3z M14 11h7v10h-7z',
    members:'M3 20v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2 M13 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0 M16 4a3 3 0 0 1 0 6 M18 14q3 1 3 6',
    intelligence:'M3 4h18v16H3z M8 4v16 M8 10h13 M13 15h4',
    operations:'M2 12h5l3-8 4 16 3-8h5',
    alerts:'M18 10c0-9-12-9-12 0 0 4-1 4-2 7h16c-1-3-2-3-2-7 M10 20q2 2 4 0 M12 2v1',
    plans:'M4 5h16q1 0 1 1v12q0 1-1 1H4q-1 0-1-1V6q0-1 1-1 M3 9h18 M7 15h4',
    audit:'M4 5v5h5 M4 10a8.5 8.5 0 1 1 1 7 M12 7v5l3 2',
    android:'M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2M10 18h4',
    ads:'M3 10h5l11-5v14L8 14H3z M8 10v4 M5 14l2 6h3l-2-6 M21 10v4',
    reports:'M5 21V4q3-2 7 0t7 0v10q-3 2-7 0t-7 0',
    creator:'M4 20h16 M6 16V8 M12 16V4 M18 16v-6',
    arrow:'M5 12h14 M13 6l6 6-6 6',
    shield:'M12 2l8 3v7q0 6-8 10-8-4-8-10V5z M9 12l2 2 4-4'
  };
  function icon(kind){
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    svg.setAttribute('class','admin-icon icon-'+kind);
    path.setAttribute('d',icons[kind]);svg.append(path);return svg;
  }
  const shownCount=(rows,limit)=>number(rows.length)+(rows.length===limit?'+':'');
  function memberSearch(find){
    const filter=input(search,'search');filter.dir='ltr';filter.autocomplete='off';filter.maxLength=33;
    filter.placeholder=tr('اسم الحساب أو بدايته','Username or prefix');
    filter.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)find(filter.value).catch(report)};
    const searchBox=group('admin-search',linkField(tr('ابحث باسم المستخدم','Search username'),filter),
      button(tr('بحث','Search'),()=>find(filter.value),'primary'));
    if(tab==='members'&&search)searchBox.append(button(tr('عرض الكل','Show all'),()=>find('')));
    return searchBox;
  }
  function signupControls(active){
    const path='/api/admin/registration';
    const title=tr('التسجيل باسم مستخدم وكلمة مرور','Password registration');
    const status=el('small');
    status.setAttribute('role','status');
    let policy;
    const toggle=button('',async()=>{
      if(!policy)return load();
      try{
        const saved=await request(path,{revision:policy.revision,passwordSignup:!policy.passwordSignup});
        if(active())paint(saved,tr('تم الحفظ.','Saved.'));
      }catch(error){
        await load(error.message==='policy_changed'?tr('تغيّر الإعداد من جهاز آخر. راجع الحالة الحالية.','Setting changed elsewhere. Review the current status.'):tr('تعذّر تأكيد الحفظ. راجع الحالة الحالية.','Could not confirm this change. Check the current status.'));
      }
    });
    toggle.id='passwordSignupSwitch';
    function paint(value,message){
      policy=value;
      state().passwordSignup=value.passwordSignup;
      toggle.setAttribute('role','switch');
      toggle.setAttribute('aria-label',title);
      toggle.setAttribute('aria-checked',String(value.passwordSignup));
      toggle.textContent=value.passwordSignup?tr('مفتوح','Enabled'):tr('مغلق','Disabled');
      status.textContent=message;
    }
    async function load(message=''){
      try{
        const value=await request(path);
        if(active())paint(value,message);
      }catch{
        if(!active())return;
        policy=null;
        for(const attribute of ['role','aria-label','aria-checked'])toggle.removeAttribute(attribute);
        toggle.textContent=tr('إعادة المحاولة','Retry');
        status.textContent=tr('تعذّر قراءة إعداد التسجيل.','Could not load registration settings.');
      }
    }
    toggle.disabled=true;toggle.textContent=tr('جارٍ التحميل…','Loading…');
    load().finally(()=>toggle.disabled=false);
    const help=state().googleClientId
      ?tr('عند الإغلاق، الحسابات الجديدة بتستخدم Google فقط. دخول الحسابات الحالية بكلمة المرور يفضل شغّال.','When disabled, new members use Google only. Existing passwords still work.')
      :tr('Google غير مُعدّ. إغلاق التسجيل يوقف إنشاء الحسابات الجديدة فقط.','Google is not configured. Disabling registration pauses all new accounts. Existing members can still sign in.');
    return section(title,group('admin-line',toggle,el('span',help)),status);
  }
  function dashboard(root,data,go,find,active){
    const total=Object.values(data.planCounts).reduce((sum,n)=>sum+n,0);
    const summary=group('admin-live');
    const refresh=async()=>{
      if(!active())return;
      try{
        if(document.hidden)return;
        const {now,accounts,enrolled,automatic,worker:w,policy:p,jobs:j,runtime:r}=await request('/api/admin/operations');
        if(!active())return;
        const checks=[
          [!w?.online,tr('لا توجد إشارة حديثة من عامل المهام','No recent worker heartbeat')],
          [w?.version!==p.version,tr('بانتظار تأكيد العامل','Waiting for worker acknowledgement')],
          [!automatic||enrolled!==accounts,tr('راجع عزل الحسابات','Review isolation coverage')],
          [p.paused,tr('إسناد المهام متوقف مؤقتًا','Dispatch paused')],
          [!r,tr('لا توجد بيانات للموارد','Runtime telemetry unavailable')],
          [r?.draining,tr('صيانة قيد التنفيذ','Maintenance in progress')],
          [r?.cpuPressure,tr('ضغط على المعالج','CPU under pressure')],
          [j.uncertain>0,tr('نتائج تحتاج إلى مراجعة','Outcomes need review')]
        ];
        const issue=checks.find(check=>check[0]);
        summary.replaceChildren(
          group('admin-line',el('strong',issue?.[1]??tr('عامل المهام متصل','Worker online'),issue?'status warn':'status ready'),
            el('small',tr('آخر تحديث ','Updated ')+new Date(now).toLocaleTimeString(lang()))),
          group('admin-metrics',
            metric(tr('حسابات معزولة','Isolated accounts'),number(enrolled)+' / '+number(accounts)),
            metric(tr('مهام جارية','Running tasks'),number(j.running)),
            metric(tr('مهام منتظرة','Queued tasks'),number(j.queued)),
            metric(tr('رام متاحة','RAM available'),r?(r.availableMiB/1024).toFixed(1)+' GiB':'—')),
          group('admin-line',el('small',number(j.completedDay)+tr(' مهمة مكتملة خلال ٢٤ ساعة',j.completedDay===1?' task completed in 24 h':' tasks completed in 24 h')),
            button(tr('تفاصيل التشغيل','View operations'),()=>go('operations'),'admin-action')));
      }catch{
        if(active())summary.replaceChildren(el('p',tr('تعذّر تحديث حالة التشغيل.','Could not refresh runtime status.')),
          button(tr('فتح التشغيل','Open operations'),()=>go('operations')));
      }finally{if(active())setTimeout(refresh,15000)}
    };
    summary.append(el('p',tr('جارٍ تحديث حالة التشغيل…','Checking runtime status…')));
    root.append(summary);
    refresh();
    const action=(kind,label,n,onClick)=>{
      const a=button('',onClick,'admin-shortcut');
      a.append(icon(kind),el('span',label),el('bdi',n),icon('arrow'));return a;
    };
    const queue=section(tr('المراجعة والإدارة','Review and manage'),
      action('members',tr('طلبات الاشتراك','Plan requests'),shownCount(data.requests,100),()=>go('members')),
      action('reports',tr('منشورات مُبلّغ عنها','Reported posts'),shownCount(data.reports,50),()=>go('reports')),
      action('ads',tr('إعلانات الويب والتطبيقات','Web and app ads'),'',()=>go('ads')));
    const plans=section(tr('توزيع الحسابات','Account distribution'));
    plans.querySelector('h2').append(el('bdi',number(total),'admin-count'));
    for(const p of data.plans){
      const amount=data.planCounts[p.code];
      const bar=el('progress');bar.max=total||1;bar.value=amount;bar.setAttribute('aria-label',p.code);
      plans.append(group('admin-plan-row',el('bdi',p.code),bar,el('bdi',number(amount))));
    }
    plans.append(button(tr('تعديل الباقات','Edit plans'),()=>go('plans'),'admin-action'));
    root.append(signupControls(active),group('admin-pair',queue,plans),memberSearch(find));
  }
  async function admin(){
    const seq=++sequence,container=document.getElementById('center');
    container.replaceChildren();
    if(!state().user?.admin)return;
    const active=()=>seq===sequence&&Boolean(state().user?.admin);
    const go=id=>{tab=id;return admin()};
    const find=async handle=>{
      const next=handle.trim().replace(/^@/,'').toLowerCase();
      if(next.length>32){notify(tr('اسم المستخدم بحد أقصى ٣٢ حرفًا.','Usernames allow up to 32 characters.'));return}
      search=next;cursors=[''];await go('members');
      if(search===next&&tab==='members'){
        const open=container.querySelector('.admin-member[open] summary');
        if(open){open.focus({preventScroll:true});open.scrollIntoView({block:'nearest'})}
      }
    };
    const sections=[
      ['overview',tr('نظرة عامة','Overview')],['members',tr('الحسابات','Members')],
      ['operations',tr('التشغيل','Operations')],['alerts',tr('التنبيهات','Alerts')],
      ['plans',tr('الباقات','Plans')],['intelligence',tr('الذكاء والتكلفة','AI & costs')],['ads',tr('الإعلانات','Ads')],['android','Android'],
      ['reports',tr('البلاغات','Reports')],['audit',tr('سجل التعديلات','Audit log')]
    ];
    const tabs=group('admin-tabs');tabs.setAttribute('role','group');tabs.setAttribute('aria-label',tr('أقسام الإدارة','Admin sections'));
    const badge=el('span',null,'admin-count');badge.hidden=true;badge.setAttribute('aria-hidden','true');
    const status=el('span',tr('جارٍ فحص التنبيهات…','Checking alerts…'));
    const alerts=button('',()=>go('alerts'),'admin-alert-status');alerts.append(icon('alerts'),status);
    status.setAttribute('role','status');
    const onChange=({open,critical,stale})=>{
      if(!active())return;
      badge.hidden=!open;badge.textContent=number(open);
      const text=stale?tr('تحقق من المراقبة','Check monitoring'):
        !open?tr('لا تنبيهات مفتوحة','No open alerts'):
        tr('تنبيهات مفتوحة ','Open alerts ')+number(open)+(critical?tr(' · خطيرة ',' · Critical ')+number(critical):'');
      if(status.textContent!==text)status.textContent=text;
      alerts.dataset.level=stale||critical?'critical':open?'warning':'ok';
    };
    for(const [id,label] of sections){
      const n=button('',()=>go(id));
      n.append(icon(id),el('span',label));if(id==='alerts')n.append(badge);
      n.setAttribute('aria-pressed',tab===id);n.setAttribute('aria-controls','admin-view');
      tabs.append(n);
    }
    const earnings=el('a');earnings.append(icon('creator'),el('span',tr('أرباح المنشئين','Creator earnings')));earnings.href='#admin-rewards';tabs.append(earnings);
    const heading=el('h1',sections.find(([id])=>id===tab)[1]);heading.id='admin-heading';heading.tabIndex=-1;
    const root=group('admin-view admin-'+tab);root.id='admin-view';root.setAttribute('role','region');root.setAttribute('aria-labelledby',heading.id);
    const operator=group('admin-operator',icon('shield'),group('',el('small',tr('مدير المنصة','Super admin')),el('bdi','@'+state().user.handle)));
    const rail=group('admin-rail',operator,tabs);
    const top=group('admin-heading',group('',el('small',tr('إدارة المنصة','Administration')),heading),alerts);
    container.append(group('admin-ui',rail,group('admin-main',top,root)));
    const monitor={root,request,tr,notify,active,onChange};
    watchMonitor(monitor);
    if(tab==='alerts')return renderMonitor(monitor);
    if(tab==='intelligence'){
      const {aiAdmin}=await import('./ai-admin.js');
      if(active())await aiAdmin({root,request,tr,notify,active});
      return;
    }
    if(tab==='android'){
      const config=await request('/api/admin/android');
      if(!active())return;
      const panel=group('panel',el('h2','Lord AI · Android'),el('small','new.ai.lordai.net'));
      const controls={};
      for(const [key,label] of [
        ['notifications',tr('إشعارات التطبيق','App notifications')],
        ['analytics',tr('إحصائيات استخدام التطبيق','App analytics')],
        ['screens',tr('قياس أقسام التطبيق بدون محتوى المحادثات','Measure screens without conversation contents')]
      ]){
        const field=document.createElement('input');field.type='checkbox';field.checked=config[key];
        controls[key]=field;
        const line=el('label',null,'admin-line');line.append(field,el('span',label));panel.append(line);
      }
      const sync=()=>{controls.screens.disabled=!controls.analytics.checked;if(controls.screens.disabled)controls.screens.checked=false};
      controls.analytics.onchange=sync;sync();
      const status=el('p');status.setAttribute('role','status');
      const save=button(tr('حفظ إعدادات التطبيق','Save app settings'),async()=>{
        const next={version:config.version};
        for(const [k,v] of Object.entries(controls))next[k]=v.checked;
        try{
          const saved=await request('/api/admin/android',next);
          config.version=saved.version;
          status.textContent=tr('تم حفظ الإصدار ','Saved version ')+number(saved.version);
        }catch(e){status.textContent=tr('تعذّر الحفظ. أعد تحميل الإعدادات.','Could not save. Reload settings.')}
      },'primary');
      panel.append(el('p',tr('تُطبَّق التغييرات عند فتح التطبيق أو تحديث الإعدادات. يختار كل مستخدم ما يسمح به على جهازه. أوقِف الحملات الجارية من Firebase.','Devices apply changes on open or refresh. Users choose what to allow on each device. Pause ongoing campaigns in Firebase.')),
        group('admin-line',save,button(tr('تحديث','Reload settings'),()=>go('android'))),status);
      const tools=group('panel',el('h2',tr('خدمات التطبيق','App services')));
      for(const [path,label] of [['notification',tr('إدارة حملات الإشعارات','Manage notification campaigns')],['analytics',tr('تحليلات Firebase','Firebase Analytics')]]){
        const a=el('a',label);a.href='https://console.firebase.google.com/project/lord-ai-c7113/'+path;
        a.target='_blank';a.rel='noopener noreferrer';tools.append(group('admin-line',a));
      }
      tools.append(button(tr('إدارة إعلانات حورس','Manage Horus ads'),()=>go('ads')));
      root.append(panel,tools);return;
    }
    if(tab==='operations')return operationsPanel(root,seq);
    if(tab==='ads'){
      try{
        const {renderAdManager}=await import('./ad-manager.js');
        if(!active())return;
        renderAdManager({root,request,tr,notify});
      }catch{
        if(!active())return;
        root.append(el('p',tr('تعذّر تحميل إدارة الإعلانات. راجع مانع الإعلانات وأعد تحميل الصفحة.',
          'Could not load the ads console. Check your content blocker and reload.'),'attention'));
      }
    }
    const query=new URLSearchParams(tab==='members'?{handle:search,after:cursors.at(-1)}:{});
    const loading=el('p',tr('جارٍ التحميل…','Loading…'),'muted');loading.setAttribute('role','status');root.append(loading);
    let data;
    try{data=await request('/api/admin?'+query)}
    catch{
      if(active())loading.replaceWith(group('admin-line',el('p',tr('تعذّر تحميل البيانات.','Could not load this section.'),'attention'),
        button(tr('إعادة المحاولة','Try again'),admin)));
      return;
    }
    if(!active())return;
    loading.remove();
    if(tab==='overview')return dashboard(root,data,go,find,active);
    let saving=false;
    async function save(path,body){
      if(!active()||saving)return;
      saving=true;root.setAttribute('aria-busy','true');
      try{
        await request('/api/admin/'+path,body);
        if(!active())return;
        notify(tr('تم الحفظ','Saved'));
        await reload();
      }finally{saving=false;root.removeAttribute('aria-busy')}
    }
    const saveBtn=fn=>button(tr('حفظ','Save'),fn,'primary');
    const checkedSave=(question,action,body)=>{if(confirm(question))return save(action,body)};
    const countInput=value=>{const field=input(value,'number');field.max='1000000';return field};
    const capInput=value=>{const n=input(value,'number');n.max='10000000000';return n};
    const tokenInput=value=>{const n=input(value,'number');n.min='128';n.max='32768';n.placeholder=tr('تلقائي','Automatic');return n};
    // In token mode, a positive legacy value only means the channel is
    // enabled. Preserve it on edits, including toggling off and back on.
    function accessFields(chat,agent,member=false){
      const row=group('fields');
      for(const [field,label] of [[chat,tr('إتاحة الشات','Chat access')],[agent,tr('إتاحة الإيجنت','Agent access')]]){
        const options=member?['inherit','yes','no']:['yes','no'];
        const control=select(options,'yes');
        control.setAttribute('aria-label',label);
        const names={inherit:tr('حسب الباقة','Use plan setting'),yes:tr('متاح','Allowed'),no:tr('موقوف','Blocked')};
        for(const option of control.options)option.textContent=names[option.value];
        let previous=Number(field.value)||1;
        const sync=()=>{
          if(Number(field.value)>0)previous=Number(field.value);
          control.value=member&&field.value===''?'inherit':Number(field.value)>0?'yes':'no';
        };
        control.addEventListener('change',()=>{field.value=control.value==='inherit'?'':control.value==='no'?0:previous});
        field.addEventListener('input',sync);
        sync();
        row.append(linkField(label,control));
      }
      return row;
    }
    const valid=(...fields)=>fields.every(field=>field.reportValidity());
    if(tab==='audit'){
      const actions={'password-signup':tr('التسجيل بكلمة مرور','Password registration'),'erasure-start':tr('بدء مراجعة طلب حذف','Deletion review started'),'flag-read':tr('عرض رد مُبلّغ عنه','Reported answer opened'),'flag-review':tr('مراجعة بلاغ رد','Answer reviewed'),android:tr('إعدادات أندرويد','Android settings'),ads:tr('إعدادات الإعلانات','Ad settings'),'alert-settings':tr('إعدادات التنبيهات','Alert settings'),'alert-ack':tr('مراجعة تنبيه','Acknowledge alert'),plan:tr('تعديل باقة','Edit plan'),member:tr('تفعيل باقة','Assign plan'),quota:tr('تعديل حصة','Adjust quota'),supplement:tr('رصيد مؤقت','Temporary tokens'),release:tr('إنهاء تفعيل','End assignment'),decline:tr('رفض طلب','Decline request'),dispatch:tr('جدولة المهام','Scheduling'),placement:tr('الإعلانات','Ads'),moderate:tr('مراجعة بلاغ','Moderation'),'creator-rules':tr('أرباح المنشئين','Creator rules')};
      const list=section(tr('آخر ١٠ تعديلات إدارية','Last 10 admin changes'));
      for(const a of data.audit){
        let target=a.target;
        if(a.action==='password-signup')target=a.target==='on'?tr('مفتوح','Enabled'):tr('مغلق','Disabled');
        if(a.action==='dispatch')try{const p=JSON.parse(a.target);target=(p.paused?tr('متوقف','Paused'):tr('مفعّل','Enabled'))+' · '+(p.parallel??tr('تلقائي','Automatic'))}catch{target='—'}
        if(a.action==='alert-settings')try{
          const policy=JSON.parse(a.target);
          target=[number(policy.memoryMiB)+' MiB',number(policy.waitSeconds)+tr(' ث',' s'),
            number(policy.errorLimit)+tr(' أخطاء في الدقيقة',' errors/min')].join(' · ');
        }catch{target='—'}
        if(a.action==='supplement')try{
          const log=JSON.parse(a.target);
          target='@'+log.handle+' · '+number(log.from)+' → '+number(log.to)+' · '+when(log.resetAt);
        }catch{target='—'}
        const memberAction=['member','release','quota','decline'].includes(a.action);
        const destination={android:'android',ads:'ads',plan:'plans',dispatch:'operations',placement:'ads','alert-settings':'alerts','alert-ack':'alerts',moderate:'reports'}[a.action];
        const detail=memberAction?button('@'+target,()=>find(target),'admin-action'):
          destination?button(target,()=>go(destination),'admin-action'):el('bdi',target);
        list.append(group('admin-line audit-event',el('strong',actions[a.action]||a.action),detail,el('small',when(a.created))));
      }
      if(!data.audit.length)list.append(el('p',tr('لا توجد تعديلات مسجلة.','No changes recorded.')));
      root.append(list);
    }
    if(tab==='members'){
      root.append(group('admin-metrics',...data.plans.map(p=>metric(freeTitle(p),data.planCounts[p.code])),metric(tr('طلبات معلقة','Pending requests'),shownCount(data.requests,100))));
      root.append(memberSearch(find));
      if(data.requests.length){
        const pending=el('details',null,'admin-pending');
        pending.open=!search;
        pending.append(el('summary',tr('طلبات الاشتراك','Plan requests')+' · '+shownCount(data.requests,100)));
        for(const r of data.requests){
          pending.append(group('admin-line',button('@'+r.handle+' → '+r.plan,()=>find(r.handle),'admin-action'),
            button(tr('رفض الطلب','Decline request'),()=>checkedSave(
              tr('رفض طلب الاشتراك من ','Decline the plan request from ')+'@'+r.handle+' · '+r.plan+'?',
              'decline',{handle:r.handle,plan:r.plan}),'admin-danger')));
        }
        root.append(pending);
      }
      if(!data.accounts.length)root.append(el('p',tr('لا توجد حسابات مطابقة.','No matching accounts.'),'empty'));
      for(const m of data.accounts){
        const row=el('details',null,'panel admin-member');row.open=search===m.handle;
        const title=el('summary');
        title.append(el('bdi',m.handle.slice(0,1).toUpperCase(),'admin-avatar'),el('bdi','@'+m.handle),
          el('span',m.code,'plan-tag'),el('small',m.enrolled?tr('مسجل للعزل','Enrolled'):tr('غير مسجل للعزل','Not enrolled'),m.enrolled?'is-enrolled':'attention'),
          icon('arrow'));
        row.append(title);
        if(m.requested)row.append(el('strong',tr('طلب معلّق · ','Pending request · ')+m.requested,'attention'));
        row.append(group('admin-line',el('small',m.assigned?tr('تفعيل يدوي','Manual assignment'):m.until?tr('اشتراك مدفوع','Paid subscription'):tr('الباقة الأساسية','Default plan')),
          el('small',m.tokens?.custom!=null||m.chatOverride!=null||m.agentOverride!=null||m.outputTokensOverride!=null?tr('حدود مخصّصة','Custom limits'):tr('حدود الباقة','Plan limits'))));
        const choice=select(data.plans.map(p=>p.code),m.requested||m.code);
        const days=input(30,'number'),chat=countInput(m.chatOverride),agent=countInput(m.agentOverride),tokens=tokenInput(m.outputTokensOverride);
        days.min='1';days.max='3660';days.required=true;
        const cap=capInput(m.tokens?.custom);
        const capField=linkField(tr('توكنات الحساب','Account tokens'),cap);
        const overrides=()=>({handle:m.handle,...(m.tokens?{tokenCap:optional(cap)}:{}),chat:optional(chat),agent:optional(agent),outputTokens:optional(tokens)});
        const explain=el('small'),chatField=linkField(chatLabel(m),chat),taskField=linkField(taskLabel(m),agent);
        const access=accessFields(chat,agent,true);
        function updateHints(){
          const p=data.plans.find(x=>x.code===choice.value);
          capField.hidden=!p.tokens;
          cap.value=p.code===m.code?m.tokens?.custom??'':'';
          cap.placeholder=p.tokens?.cap??'';
          if(p.tokens)capField.firstChild.textContent=sharedLabel(p);
          chatField.hidden=taskField.hidden=!!p.tokens?.enabled;
          access.hidden=!chatField.hidden;
          chatField.firstChild.textContent=chatLabel(p);
          taskField.firstChild.textContent=taskLabel(p);
          chat.placeholder=p.chat;agent.placeholder=p.agent;tokens.placeholder=p.outputTokens??tr('تلقائي','Automatic');
          explain.textContent=tr('القيم الفارغة تتبع الباقة المحددة. ','Blank fields inherit the selected plan. ')+(p.tokens?.enabled?sharedLabel(p):chatLabel(p)+' · '+taskLabel(p));
        }
        const quotaButton=button(tr('حفظ الكوتا فقط','Save quota only'),()=>{
          if(valid(chat,agent,tokens,cap))return save('quota',overrides());
        });
        choice.onchange=()=>{updateHints();quotaButton.disabled=choice.value!==m.code};
        choice.onchange();
        row.append(usage(m));
        if(m.until)row.append(el('small',tr('ينتهي التفعيل في ','Active until ')+when(m.until)));
        row.append(group('fields',linkField(tr('الباقة','Plan'),choice),linkField(tr('أيام التفعيل من اليوم','Activation days from today'),days)),
          group('fields',chatField,taskField,linkField(tokenLabel(),tokens),capField),access,explain);
        const assign=button(m.requested?tr('موافقة وتفعيل','Approve and activate'):tr('تفعيل الباقة','Activate plan'),()=>{
          if(valid(days,chat,agent,tokens,cap))return save('member',{...overrides(),plan:choice.value,days:Number(days.value),requested:m.requested||undefined});
        },'primary');
        if(m.requested)choice.disabled=true;
        const inherit=button(tr('رجوع لحدود الباقة','Inherit plan limits'),()=>checkedSave(
          tr('حذف الحدود المخصّصة لحساب ','Remove all custom limits for ')+'@'+m.handle+'?',
          'quota',{handle:m.handle,chat:null,agent:null,outputTokens:null,tokenCap:null}));
        row.append(group('filterbar',assign,quotaButton,inherit));
        if(m.tokens?.enabled&&m.tokens.cap>0&&Number.isInteger(m.tokens.supplementVersion)){
          const b=m.tokens,base=b.cap-b.supplement;
          const extra=capInput(b.supplement);
          extra.max=String(10000000000-base);extra.min='0';extra.required=true;
          const apply=button(tr('حفظ الرصيد المؤقت','Save temporary tokens'),()=>{
            if(!valid(extra))return;
            const amount=Number(extra.value);
            if(amount===b.supplement)return;
            return checkedSave(tr('تغيير إجمالي توكنات ','Set total tokens for ')+'@'+m.handle+' · '+number(b.cap)+' → '+number(base+amount)+' · '+
              tr('حتى التجديد فقط ','only until reset ')+when(b.resetAt)+'?', 'supplement',
              {handle:m.handle,plan:m.code,base,amount,version:b.supplementVersion,resetAt:b.resetAt});
          });
          row.append(group('fields',linkField(tr('توكنات إضافية حتى التجديد','Extra tokens until reset'),extra),apply),
            el('small',tr('ينتهي الرصيد المؤقت تلقائيًا عند التجديد. اكتب صفرًا لإلغائه.','Temporary tokens expire at reset. Enter zero to remove them.')));
        }
        if(m.assigned)row.append(button(tr('إنهاء التفعيل اليدوي','End manual assignment'),()=>checkedSave(
          tr('إنهاء التفعيل اليدوي لحساب ','End the manual assignment for ')+'@'+m.handle+'?',
          'release',{handle:m.handle}),'admin-danger'));
        root.append(row);
      }
      const nav=group('filterbar',el('small',tr('صفحة ','Page ')+number(cursors.length)+' · '+number(data.accounts.length)+tr(' حساب في الصفحة',data.accounts.length===1?' account on this page':' accounts on this page')));
      if(cursors.length>1)nav.append(button(tr('السابق','Previous'),()=>{cursors.pop();return admin()}));
      if(data.next)nav.append(button(tr('التالي','Next'),()=>{cursors.push(data.next);return admin()}));
      root.append(nav);
    }
    if(tab==='plans'&&data.subscriptions)root.append(salesPanel(data));
    if(tab==='plans')for(const p of data.plans){
      const free=p.code==='Starter',chat=countInput(p.chat),agent=countInput(p.agent),adfree=input('','checkbox');adfree.checked=Boolean(p.adfree);
      chat.required=agent.required=true;
      const price=input(p.monthly_cents==null?'':p.monthly_cents/100,'number');price.step='0.01';price.max='10000';price.disabled=free;if(!free)price.min='0.01';
      const tokens=tokenInput(p.outputTokens),daily=countInput(p.agentDaily);
      const cycle=value=>{const n=select(['day','month'],value);n.options[0].textContent=tr('يومي','Daily');n.options[1].textContent=tr('شهري','Monthly');return n};
      const chats=cycle(p.chatPeriod),tasks=cycle(p.agentPeriod);chats.disabled=free;
      const extra=linkField(tr('حد مهام يومي إضافي اختياري','Optional daily task limit'),daily);
      tasks.onchange=()=>{extra.hidden=tasks.value!=='month';daily.disabled=extra.hidden};tasks.onchange();
      const cap=capInput(p.tokens?.cap),enable=input('','checkbox'),reset=cycle(p.tokens?.period??'month');
      const capField=linkField(p.tokens?sharedLabel(p):'',cap);
      enable.checked=!!p.tokens?.enabled;cap.required=Boolean(p.tokens);
      const access=accessFields(chat,agent);
      const oldChat=group('fields',linkField(tr('رسائل الشات','Chat messages'),chat),linkField(tr('دورة الرسائل','Chat cycle'),chats));
      const oldAgent=group('fields',linkField(tr('مهام الإيجنت','Agent tasks'),agent),linkField(tr('دورة المهام','Task cycle'),tasks),extra);
      const preview=el('p',null,'admin-plan-preview');
      const updatePreview=()=>{
        const displayPrice=price.value===''?null:Math.round(Number(price.value)*100);
        oldChat.hidden=oldAgent.hidden=enable.checked;
        access.hidden=!enable.checked;
        if(enable.checked){
          capField.firstChild.textContent=sharedLabel({tokens:{period:reset.value}});
          preview.textContent=[priceLabel({...p,monthly_cents:displayPrice}),number(Number(cap.value)),capField.firstChild.textContent,
            tr('تجديد بتوقيت UTC','UTC reset'),...(+chat.value===0?['Chat ×']:[]),...(+agent.value===0?['Agent ×']:[])].join(' · ');
          return;
        }
        preview.textContent=[priceLabel({...p,monthly_cents:displayPrice}),
          number(Number(chat.value))+tr(' رسالة ',' chats ')+period(chats.value),
          number(Number(agent.value))+tr(' مهمة ',' tasks ')+period(tasks.value),
          adfree.checked?tr('بدون إعلانات','Ad-free'):tr('مع إعلانات','Ads enabled')].join(' · ');
      };
      const editor=section(freeTitle(p),preview,
        group('fields',linkField(tr('السعر الشهري بالدولار','Monthly price (USD)'),price),linkField(tokenLabel(),tokens),linkField(tr('بدون إعلانات','Ad-free'),adfree)),
        ...(p.tokens?[group('fields token-settings',linkField(tr('استخدم رصيد توكنات بدل عدّ الرسائل والمهام','Use shared tokens instead of message and task counts'),enable),capField,linkField(tr('دورة تجديد التوكنات','Token reset cycle'),reset)),
          el('small',tr('الصفر يمنع الاستخدام. القناة المتوقفة تظل مقفولة.','Zero blocks usage. Disabled channels stay disabled.'))]:[]),
        access,oldChat,oldAgent,
        el('small',tr('تُطبق التغييرات على الطلبات الجديدة. طول الرد يخضع أيضًا لحد النموذج.','Changes apply to new requests. Model limits can also shorten replies.')),
        saveBtn(()=>{
          if(!valid(chat,agent,tokens,price,daily,cap))return;
          return save('plan',{plan:p.code,...(p.tokens?{tokens:{cap:Number(cap.value),enabled:enable.checked,period:reset.value,version:p.tokens.version}}:{}),chat:Number(chat.value),agent:Number(agent.value),chatPeriod:chats.value,agentPeriod:tasks.value,
            agentDaily:daily.disabled?null:optional(daily),outputTokens:optional(tokens),adfree:adfree.checked,monthly_cents:free?0:price.value===''?null:Math.round(Number(price.value)*100)});
        }));
      editor.addEventListener('input',updatePreview);
      editor.addEventListener('change',updatePreview);
      updatePreview();
      const members=data.planCounts[p.code];
      editor.querySelector('h2').append(el('bdi',number(members)+tr(' حساب',members===1?' account':' accounts'),'admin-count'));
      root.append(editor);
    }
    if(tab==='ads')root.append(group('admin-direct-heading',el('h2',tr('الرعاية المباشرة وإطارات الإعلانات','Direct sponsorships and ad frames')),
      el('p',tr('إحصائيات آخر ٣٠ يومًا للرعاية المباشرة فقط. تظهر نتائج الشبكة في Google Ad Manager.','30-day counts cover direct sponsors only. View network delivery in Google Ad Manager.'),'muted')));
    if(tab==='ads')for(const [id,name] of [['web','Web'],['pwa','PWA'],['android','Android WebView'],['ios','iOS WebView']]){
      const p=data.placements.find(p=>p.surface===id);const title=input(p?.title),url=input(p?.url,'url'),active=input('','checkbox');active.checked=Boolean(p?.enabled);
      const network=input('','checkbox');network.checked=Boolean(p?.network);network.disabled=!data.networkReady;
      const metric=kind=>data.adStats.find(r=>r.surface===id&&r.kind===kind)?.total||0;
      title.maxLength=120;url.maxLength=1500;url.dir='ltr';url.placeholder='https://';
      const editor=section(name,
        el('p',tr('ظهور ','Views ')+number(metric('view'))+tr(' · نقرات ',' · Clicks ')+number(metric('click')),'muted'),
        group('fields',linkField(tr('عنوان الإعلان','Sponsor headline'),title),linkField(tr('رابط HTTPS','HTTPS destination'),url)),
        group('admin-switches',linkField(tr('صفحة شبكة الإعلانات','Ad network frame'),network),linkField(tr('نشط','Enabled'),active)),
        saveBtn(()=>{
          const enabled=active.checked;
          title.required=url.required=enabled||Boolean(title.value||url.value||network.checked);
          if(!valid(title,url))return;
          if(url.value&&!/^https:\/\//i.test(url.value)){notify(tr('أدخل رابط HTTPS صالحًا.','Enter a valid HTTPS URL.'));return}
          return save('placement',{surface:id,title:title.value,url:url.value,enabled,network:network.checked});
        }));
      editor.classList.add('admin-direct');
      root.append(editor);
    }
    if(tab==='reports'){
      const queue=await request('/api/admin/user-requests');
      if(!active())return;
      if(queue.requests.length){
        const panel=section(tr('طلبات حذف الحساب','Account deletion requests'),
          el('p',tr('تحقّق من هوية صاحب الحساب قبل تنفيذ الحذف. بدء المراجعة لا يحذف أي بيانات.',
            'Verify ownership before processing a deletion. Starting review does not erase any data.')));
        for(const item of queue.requests)panel.append(group('admin-line',el('bdi','@'+item.handle),el('small',when(item.created)),
          item.acknowledged?el('span',tr('قيد المراجعة','Under review')):
          button(tr('بدء المراجعة','Start review'),()=>save('user-requests',{action:'acknowledge',id:item.id}))));
        root.append(panel);
      }
      if(queue.reports.length){
        const panel=section(tr('ردود الذكاء الاصطناعي المُبلّغ عنها','Reported AI answers'));
        for(const item of queue.reports){
          const answer=el('pre','','report-review');answer.hidden=true;
          const inspect=button(tr('عرض الرد','View answer'),async()=>{
            if(!answer.hidden){answer.textContent='';answer.hidden=true;inspect.textContent=tr('عرض الرد','View answer');return}
            const response=await request('/api/admin/user-requests',{action:'read',id:item.id});
            if(!active())return;
            answer.textContent=response.result;answer.dir='auto';answer.hidden=false;
            inspect.textContent=tr('إخفاء الرد','Hide answer');
          });
          panel.append(group('admin-line',el('strong',item.mode==='agent'?tr('المساعد','Agent'):tr('الدردشة','Chat')),
            el('small',when(item.created)),inspect,button(tr('إنهاء المراجعة','Mark reviewed'),()=>
              checkedSave(tr('إغلاق البلاغ بعد مراجعته؟','Close this report after review?'),'user-requests',{action:'review',id:item.id}))),answer);
        }
        root.append(panel);
      }
      if(!queue.reports.length&&!queue.requests.length&&!data.reports.length)root.append(el('p',tr('لا توجد بلاغات مفتوحة.','No open reports.'),'empty'));
      for(const r of data.reports)root.append(section(tr('بلاغات','Reports')+' · '+r.n,el('p',r.body),group('filterbar',button(tr('إخفاء المنشور','Hide post'),()=>checkedSave(tr('إخفاء المنشور وإغلاق بلاغاته؟','Hide this post and close its reports?'),'moderate',{post:r.id,hide:true}),'admin-danger'),button(tr('إبقاء المنشور','Keep post'),()=>save('moderate',{post:r.id,hide:false})))));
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
  return {social,plans,admin,wallet,selectPost(id){threadPost=id;stream='all';author='';query='';},socialPostExtras,socialRequestId,resetSocialPost,reset(){clearAds();tab='overview';search='';cursors=[''];threadPost='';resetSocialPost();sequence++;author='';stream='all';query='';peer='';inbox.reset();},invalidate(){clearAds();inbox.stop();sequence++;}};
}
