import {recentTurns} from './conversation-tools.js';
import {speechDevice} from './voice.js';

function el(tag,text='',cls=''){
  const n=document.createElement(tag);
  n.textContent=text;n.className=cls;return n;
}
function action(label,run){
  const b=el('button',label);b.type='button';b.onclick=run;return b;
}
const tabs=[
  ['activity','النشاط','Activity'],['browser','المتصفح','Browser'],['terminal','الأوامر','Terminal'],
  ['files','الملفات','Files'],['preview','المعاينة','Preview'],['team','الفريق','Team']
];
export function spokenIntent(text){
  const s=text.toLowerCase().replace(/[؟?!.,،]/g,'').trim();
  return /^(?:status|what(?:'s| is) (?:the )?status|progress|how is it going|الحالة|الموقف|التقدم|فين|وصلت[يى]? (?:لفين|فين)|ايه (?:الاخبار|الأخبار|الحالة))$/u.test(s)?'status':
    /^(?:tokens|usage|الاستهلاك|التوكنات|استهلكت كام)$/u.test(s)?'usage':'direction';
}
export function taskSpace({tr,lang,get,capabilities,request,milestone,state,stream,controls,refreshUsage}){
  const dialog=el('dialog','','task-space'),head=el('div','','space-head'),bar=el('div','','space-nav');
  const title=el('h2'),dismiss=action('',()=>dialog.close()),body=el('section','','space-body');
  const label=el('small'),foot=el('div','','space-foot'),speech=el('p','','muted');
  title.id='taskSpaceHeading';dialog.setAttribute('aria-labelledby',title.id);
  label.setAttribute('role','status');speech.setAttribute('role','status');
  head.append(title,label,dismiss);dialog.append(head,bar,body,foot,speech);document.body.append(dialog);
  let selected,id,attempt,watchTimer,generation=0,lastShape='',speaking=false;
  const device=speechDevice();
  let questionRequest,voiceEpoch=0,turns=[];
  const valid=()=>dialog.open&&get()?.id===id&&!document.hidden&&!document.getElementById('privateBrowser')?.open;
  function stopVoice(){
    voiceEpoch++;questionRequest?.abort();questionRequest=null;
    device.stop();speaking=false;speech.textContent='';
  }
  function stop(){
    generation++;clearTimeout(watchTimer);stopVoice();turns=[];body.replaceChildren();lastShape='';
  }
  function close(){
    stop();if(dialog.open)dialog.close();
  }
  function snapshot(job){
    const step=(job.activity||[]).map(milestone).filter(Boolean).at(-1);
    return [state(job.state),job.review?tr('موافقتك مطلوبة','Approval needed'):step].filter(Boolean).join(' · ');
  }
  function speak(ask,explain=false){
    if(!valid()||!capabilities().voice||speaking){stopVoice();return}
    const languages=lang()==='ar'?'ar-EG':'en-US';
    const stamp=generation,session=++voiceEpoch,expectedHandle=capabilities().user?.handle;
    const current=()=>stamp===generation&&voiceEpoch===session&&valid()&&speaking&&capabilities().voice&&
      expectedHandle===capabilities().user?.handle&&attempt===get().control?.attempt;
    speaking=true;
    (async()=>{
      try{
        let intent='status';
        if(ask){
          speech.textContent=explain?tr('بسمع سؤالك عن خطوات المهمة…','Listening for a question about progress…'):tr('بسمعك… اسأل عن التقدم أو الاستهلاك، أو املي توجيه جديد.','Listening… Ask for status or usage, or dictate a direction.');
          const heard=await device.perform('listen',languages,'',value=>{if(current())speech.textContent=value});
          if(!current())return;
          intent=spokenIntent(heard);
          if(intent==='direction'&&explain){
            if(!expectedHandle||!Number.isSafeInteger(attempt)||heard.length>2000)throw Error('invalid');
            speech.textContent=tr('براجع حالة المهمة…','Checking task progress…');
            const controller=questionRequest=new AbortController();
            let result;
            try{
              result=await request('/api/private-chat',{taskQuestion:{id,attempt},title:heard,expectedHandle,
                turns,requestId:crypto.randomUUID()},controller.signal);
            }catch(err){
              if(current())speech.textContent=err.message==='token_cap'?tr('الرصيد لا يكفي للسؤال.','Not enough tokens for this question.'):
                tr('تعذّر تأكيد الرد. تقدر تسمع الحالة فورًا.','Could not confirm the reply. Hear status is still available.');
              return;
            }finally{
              if(questionRequest===controller)questionRequest=null;
              refreshUsage?.();
            }
            if(!current()||!result.answer)return;
            turns=recentTurns([...turns,[heard,result.answer]]).slice(-3);
            speech.textContent=result.answer;
            try{await device.perform('speak',languages,result.answer.slice(0,900))}catch{} // keep the text if playback fails
            return;
          }
          if(intent==='direction'){
            const input=controls();
            if(!input||input.disabled||input.readOnly||!input.isConnected||input.value.length+heard.length+1>input.maxLength){
              speech.textContent=tr('تعذّر إضافة التوجيه. لم نرسله.','Could not add a direction. Nothing sent.');return;
            }
            input.value=[input.value,heard].filter(Boolean).join('\n');
            input.dispatchEvent(new Event('input',{bubbles:true}));
            close();input.focus();input.scrollIntoView({block:'center'});return;
          }
        }
        const job=get(),used=job.tokenUsage?.tokens;
        const words=intent==='status'?snapshot(job):used==null?tr('لسه ما وصلش إيصال استهلاك','No metered usage yet'):
          tr('الاستهلاك بالتوكنات ','Tokens used ')+used.toLocaleString(lang());
        speech.textContent=words;
        await device.perform('speak',languages,words);
      }catch(error){
        if(current()&&error.message!=='stopped')speech.textContent=tr('الصوت غير متاح. تقدر تكتب التوجيه في المهمة.','Voice is unavailable. Use the direction box instead.');
      }finally{if(stamp===generation&&session===voiceEpoch)speaking=false}
    })();
  }
  function link(text,path){
    const a=el('a',text);a.href=path+'?id='+encodeURIComponent(id);a.rel='noopener noreferrer';a.target='_blank';return a;
  }
  function browserLog(job){
    const recent=body.querySelector('.space-browser-log');
    if(!recent)return;
    const opened=(job.activity||[]).filter(e=>e.kind==='browser-tab-open');
    const reads=(job.activity||[]).filter(e=>e.kind==='page-read');
    const stamp=[opened.length,opened.at(-1)?.created,reads.length,reads.at(-1)?.created].join('/');
    if(recent.dataset.stamp===stamp)return;
    recent.dataset.stamp=stamp;
    const title=el('summary',tr('فتح تبويبات مؤكّد · ','Verified tab opens · ')+opened.length.toLocaleString(lang())+
      tr('   |   قراءات صفحات · ','   |   Page reads · ')+reads.length.toLocaleString(lang()));
    recent.replaceChildren(title,el('small',tr(
      'آخر ٦٤ عملية فتح مؤكدة. التبويب الفارغ لا يثبت تحميل الموقع. عناوين التبويبات والروابط مخفية.',
      'Up to 64 recent opens. Opening a blank tab does not prove a page loaded. Titles and URLs are hidden.')));
    for(const e of [...opened,...reads].sort((a,b)=>b.created-a.created)){
      const line=el('div','','space-row');
      line.append(el('strong',milestone(e)),el('small',new Date(e.created).toLocaleTimeString(lang())));
      recent.append(line);
    }
  }
  function viewer(job){
    body.append(el('details','','space-browser-log'));browserLog(job);
    const binding=capabilities().browserBinding;
    if(job.independent===true||!capabilities().privateBrowserLive||!binding||job.state!=='running'){
      body.append(el('p',tr('المشاهدة متاحة وقت تشغيل المتصفح فقط.','Preview requires a running task with browser access.')));return;
    }
    const info=el('p',tr('جاري الاتصال بالمتصفح…','Connecting to the browser…'));
    const frame=el('img','','space-screen');
    frame.alt=tr('المتصفح وتبويباته للقراءة فقط','Read-only browser and tabs');
    frame.hidden=true;
    const stamp=generation;
    const current=()=>stamp===generation&&valid()&&binding===capabilities().browserBinding&&get().state==='running'&&get().independent!==true;
    async function tick(){
      if(!current())return;
      try{
        const shot=await request('/api/browser',{action:'watch',task:id,binding});
        if(!current())return;
        if(shot.task!==id||(!shot.preparing&&!shot.frame))throw Error();
        if(shot.preparing){
          frame.hidden=true;frame.removeAttribute('src');info.textContent=tr('في انتظار سطح المكتب','Waiting for desktop');
        }else{
          frame.src='data:image/png;base64,'+shot.frame;frame.hidden=false;
          info.textContent=tr('عرض فقط · التحديث الأخير ','Read only · Last frame ')+new Date().toLocaleTimeString(lang());
        }
        watchTimer=setTimeout(tick,2000);
      }catch{
        if(!current())return;
        frame.removeAttribute('src');frame.hidden=true;
        info.textContent=tr('المشاهدة متوقفة. راجع حالة المهمة.','Preview stopped. Check task status.');
      }
    }
    const take=action(tr('استلم التحكم','Take control'),()=>{
      if(!current())return;
      const item=get();
      close();
      document.getElementById('openBrowser')?.dispatchEvent(new CustomEvent('take-task',{detail:{id:item.id,attempt:item.control?.attempt}}));
    });
    take.disabled=!!job.review||!!job.control?.stopping;
    body.append(frame,info,take,el('small',job.review?tr('راجع الخطوة المعلقة أولًا.','Review the pending step first.'):
      tr('هنطلب إيقاف الدور ونفتح نفس الملف الشخصي في شاشة خاصة بعد تأكيد العزل. قد تحتاج تفتح الرابط من جديد.','Stops the current turn and opens your profile on a private desktop once isolated. You may need to reopen the page.')));
    tick();
  }
  function render(){
    if(!valid())return close();
    const job=get();
    if(job.control?.attempt!==attempt){close();return}
    label.textContent=state(job.state);
    if(!capabilities().voice&&foot.childElementCount){stopVoice();foot.replaceChildren()}
    const shape=JSON.stringify([selected,job.state,job.review?.id,job.control?.stopping,selected==='browser'?null:
      [job.activity,job.commands,job.control?.parts,job.tokenUsage,job.control?.checkpoint,job.github?.state]]);
    if(shape===lastShape){if(selected==='browser')browserLog(job);return}
    const scroll=body.scrollTop;
    if(selected==='browser'){generation++;clearTimeout(watchTimer);stopVoice()}
    body.replaceChildren();lastShape=shape;
    const note=value=>body.append(el('p',value,'muted'));
    const row=(text,value)=>{
      const item=el('div','','space-row');
      item.append(el('strong',text),el('small',value));body.append(item);
    };
    if(selected==='browser')viewer(job);
    if(selected==='activity'){
      const steps=[...job.events.map(e=>[e.created,state(e.state)]),...(job.activity||[]).map(e=>[e.created,milestone(e)])]
        .filter(x=>x[1]).sort((a,b)=>b[0]-a[0]);
      if(job.review)body.append(action(tr('راجع الخطوة','Review action'),()=>{close();document.querySelector('.run-approval')?.scrollIntoView({block:'center'})}));
      if(job.tokenUsage)row(tr('الاستهلاك','Tokens'),job.tokenUsage.tokens.toLocaleString(lang()));
      for(const [stamp,value] of steps)row(value,new Date(stamp).toLocaleTimeString(lang()));
    }
    if(selected==='terminal'){
      const output=el('pre','','space-terminal');output.dir='ltr';
      const lines=[];
      for(const c of job.commands||[]){
        const time=new Date(c.started).toLocaleTimeString(lang());
        const checks=c.assertions==null?'':tr(' · سطور تحقق مُرسلة ',' · assertion lines submitted ')+c.assertions;
        const status={done:'done',error:'error',limit:'resource limit',timeout:'timeout',output_limit:'output limit',running:'running',unconfirmed:'unconfirmed'};
        lines.push(time+'  '+c.language+checks,
          '$ /usr/bin/python3 -I -B -S -u -X utf8 -c [isolated runner] < [redacted input]',
          '  '+status[c.state]+(c.ended?' · '+Math.max(0,c.ended-c.started)+' ms':'')+(c.diagnostic?' · '+c.diagnostic:''),'');
      }
      if(lines.length){output.textContent=lines.join('\n');body.append(output)}
      else note(tr('لا توجد أوامر Python مسجّلة لهذه المهمة.','No Python commands recorded for this task.'));
      note(tr('العدد لسطور التحقق المُرسلة، والتنفيذ ممكن يقف بدري. نعرض نوع الخطأ فقط ونخفي الكود والمخرجات الأصلية.','Counts refer to submitted assertion lines. Execution may stop early. Only known error categories are shown. Code and raw output are omitted.'));
    }
    if(selected==='files'){
      if(job.context?.attachment)row(job.context.attachment,tr('مرفق','Attachment'));
      for(const f of job.github?.changes||[])row(f.path,tr('تعديل بانتظار المراجعة','Staged change'));
      for(const e of (job.activity||[]).filter(e=>e.kind.startsWith('repository-')&&milestone(e)))row(milestone(e),new Date(e.created).toLocaleTimeString(lang()));
      if(job.state==='complete')body.append(link(tr('تحميل النتيجة','Download result')+' · '+job.format.toUpperCase(),'/api/agent/artifact'));
      if(!body.childElementCount)note(tr('هتظهر هنا المرفقات والملفات المتاحة للمهمة.','No attachments or generated files yet.'));
    }
    if(selected==='preview'){
      if(job.state==='complete'&&job.format==='site')body.append(link(tr('فتح الموقع المعزول','Open sandboxed site'),'/api/agent/site-preview'));
      const preview=el('pre','','space-draft');preview.dir='auto';
      body.append(preview);draft();
    }
    if(selected==='team'){
      const roles={coding:tr('البرمجة','Programming'),research:tr('البحث','Research'),data:tr('البيانات','Data'),marketing:tr('التسويق','Marketing')};
      const parts=job.control?.parts||[];
      const members=parts.length?parts:(job.control?.team||[]).map(role=>({role}));
      for(const part of members){
        const name=roles[part.role]||tr('القائد','Lead');
        const stages={done:tr('اكتمل','Done'),waiting:tr('انتظار','Waiting'),running:tr('قيد العمل','Running'),settled:tr('مراجعة','Reviewing'),failed:tr('تعذّر','Failed'),cancelled:tr('أُلغي','Cancelled'),quota:tr('رصيد غير كافٍ','Quota'),limit:tr('حد الدور','Role limit')};
        row(name,[stages[part.state],part.used!=null?part.used.toLocaleString(lang())+tr(' توكن',' tokens'):''].filter(Boolean).join(' · '));
        if(part.focus)note(part.focus);
      }
      if(!members.length)note(tr('لا توجد مهام فرعية مسجّلة.','No subagent work recorded.'));
    }
    body.scrollTop=scroll;
  }
  function draft(){
    if(!valid()||selected!=='preview')return;
    const panel=body.querySelector('pre');
    if(!panel)return;
    const job=get();
    if(job.state==='complete')panel.textContent=job.result||tr('النتيجة في الملف.','Result available in Files.');
    else panel.textContent=stream()?tr('مسودة غير نهائية\n','Unverified draft\n')+stream():
      tr('المعاينة هتظهر عند وصول محتوى قابل للعرض.','Waiting for previewable output.');
  }
  function show(tab='activity'){
    if(!get()||dialog.open)return;
    id=get().id;attempt=get().control?.attempt;
    title.textContent=tr('مساحة العمل المباشرة','Live workspace');
    dismiss.textContent=tr('إغلاق','Close');foot.replaceChildren();speech.textContent='';
    bar.replaceChildren();
    function choose(key){
      stop();selected=key;
      for(const btn of bar.children)btn.setAttribute('aria-pressed',String(key===btn.dataset.key));
      render();
    }
    for(const [key,ar,en] of tabs){
      if(key==='browser'&&get().independent===true)continue;
      const b=action(tr(ar,en),()=>choose(key));b.dataset.key=key;bar.append(b);
    }
    if(capabilities().voice){
      const questions=Number.isSafeInteger(attempt)&&get().state!=='draft';
      foot.append(el('small',tr('خدمة الصوت ممكن تعالج كلامك عبر الإنترنت. التوجيهات بتتحفظ كمسودة.','Speech may be processed online. Directions stay as drafts.')),action(tr('تحدّث','Talk'),()=>speak(true)),action(tr('اسمع الحالة','Hear status'),()=>speak(false)),
        action(tr('أوقف الصوت','Stop audio'),stopVoice));
      if(questions){
        const ask=action(tr('اسأل الإيجنت','Ask agent'),()=>speak(true,true));
        ask.className='task-question';
        foot.append(ask,el('small',tr('اسأل الإيجنت عن الخطوات بصوتك. السؤال يستهلك توكنات ويشمل آخر ٣ جولات وحالة المهمة فقط. مفيش تنفيذ أو موافقات.',
          'Ask agent uses tokens for a spoken explanation of recent steps. Only status and up to 3 recent turns are shared. No actions or approvals.')));
      }
    }
    dialog.showModal();choose(tab);
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)close()});
  window.addEventListener('pagehide',close);
  dialog.addEventListener('close',()=>{if(!dialog.open)stop()});
  return {show,render,draft,close};
}
