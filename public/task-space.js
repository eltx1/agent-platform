import {recentTurns} from './conversation-tools.js';
import {canDictate,localDictation,localSpeechLabel,playbackHint,speechDevice,spokenCommand,stopTalking,voicePicker} from './voice.js';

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
// Intent matching is anchored to the complete utterance. Anything more
// complex is a draft or a read-only question, never an action.
const statusPhrases=[
  /^(?:task )?(?:status|progress)(?: update)?$/,
  /^what(?:'s| is) (?:the |my )?(?:task )?status$/,
  /^how(?:'s| is) (?:it|the task) going$/,
  /^(?:how far (?:did you get|have you got)|where are we)$/,
  /^(?:الحال[ةه]|الموقف|التقدم|فين|وين|خلصتي? ايه|احنا فين دلوقتي|المهم[هة] وصلت لفين)$/u,
  /^وصل(?:تي?|نا) (?:ل?[فو]ين|لايه)(?: (?:في المهم[هة]|دلوقتي|لحد دلوقتي|بالمهم[هة]))?$/u,
  /^ل?[فو]ين وصل(?:تي?|نا)(?: بالمهم[هة])?(?: لهلا)?$/u,
  /^(?:(?:احنا )?(?:عملنا|خلصنا|عملتي?|خلصتي?) ايه (?:دلوقتي|لحد دلوقتي|في المهم[هة])|ايه اللي خلص(?: من المهم[هة])?)$/u,
  /^(?:احنا|انتي?|المهم[هة]) (?:وصل(?:تي?|نا) )?ل?[فو]ين(?: دلوقت[ي]?| لحد دلوقت[ي]?| هلا| الحين)?$/u,
  /^(?:وصل(?:تي?|نا) (?:لاين|لفين|وين|لوين)|ل?[فو]ين وصل(?:تي?|نا))(?: (?:دلوقت|لحد دلوقت|الحين|الحينه|هسه|هلا|للحين|لين الحين|بالشغل|في الشغل))$/u,
  /^(?:ت?طمن(?:ين)?ي|حدثيني) (?:علي|عن) (?:المهم[هة]|الشغل)$/u,
  /^(?:(?:ايه|شو|وش|ايش) (?:الجديد|اخر التطورات|صار) (?:في|بخصوص) المهم[هة]|شو صار بالمهم[هة]|(?:الشغل|المهم[هة]) اخبار(?:ه|ها) ايه|وين وصل الشغل|ايه اخر اخبار الشغل)$/u,
  /^(?:ايه|وش|شو|ايش|اي) (?:اخر )?(?:الاخبار|الحال[ةه]|(?:حال[هة]|اخبار|وضع) المهم[هة])(?: النهارد[هة]| اليوم)?$/u
];
const usagePhrases=[
  /^(?:(?:token )?usage|tokens|how many tokens (?:did (?:we|you) use|have (?:we|you) used|used))$/,
  /^(?:الاستهلاك|التوكنات|استهلاك (?:التوكنات|المهم[هة]))$/u,
  /^(?:استهلاكنا كام|استهلاك المهم[هة] (?:كام|كم|قد ايه)|(?:قديش|شكد) (?:استهلك|استخدم|صرف)(?:تي?|نا)(?: توكن(?:ات|ز)?)?|(?:كام|كم) (?:توكن(?:ات|ز)?|توكين|توكينات) (?:اتصرفوا|استهلكت المهم[هة]|استهلكنا لحد دلوقتي)|المهم[هة] (?:اخدت|استهلكت|استخدمت) (?:كام|كم) توكن(?:ات|ز)?)$/u,
  /^(?:صرف|استهلك|استخدم)(?:تي?|نا) (?:كام|كم|قد ايه)(?: (?:توكن(?:ز|ات)?|توكين|توكينات|tokens?))?$/u,
  /^(?:كام|كم) (?:توكن(?:ز|ات)?|توكين|توكينات|tokens?)(?: (?:(?:استهلك|استخدم)(?:تي?|نا)|اتصرف))?$/u
];
export function spokenIntent(text){
  const s=spokenCommand(text);
  if(statusPhrases.some(pattern=>pattern.test(s)))return 'status';
  if(usagePhrases.some(pattern=>pattern.test(s)))return 'usage';
  return 'direction';
}
// Both native speech bridges reject messages longer than 500 UTF-16
// units. Short phrases also keep the web synthesizer responsive to Stop.
export function taskPhrases(text){
  const chunks=[];
  let rest=text.trim();
  while(rest){
    let end=Math.min(rest.length,320);
    if(end<rest.length){
      const gap=rest.lastIndexOf(' ',end);
      if(gap>=140)end=gap;
      else if(/[\uD800-\uDBFF]/.test(rest[end-1]))end--;
    }
    chunks.push(rest.slice(0,end));
    rest=rest.slice(end).trimStart();
  }
  return chunks;
}
export function codeBlocks(source){
  const blocks=[];
  if(typeof source!=='string'||source.length>64000)return blocks;
  const lines=source.split(/\r?\n/);
  for(let i=0;i<lines.length&&blocks.length<8;i++){
    const fence=/^```([a-z0-9_+.-]{0,24})[ \t]*$/i.exec(lines[i]);
    if(!fence)continue;
    const start=++i;
    while(i<lines.length&&!/^```[ \t]*$/.test(lines[i]))i++;
    const text=lines.slice(start,i).join('\n');
    if(text.trim())blocks.push({lang:fence[1],text});
  }
  return blocks;
}
// Older completed tasks can carry a verifier receipt without command events.
// Project only the final outcome. Never synthesize command lines or test counts.
export function savedPythonCheck(job){
  if(job.state!=='complete'||job.commands?.length)return null;
  const outcome=job.verification?.evidence?.python;
  if(outcome==='done')return job.verification?.passed===true?'passed':null;
  return ['error','timeout','limit','output_limit'].includes(outcome)?'incomplete':null;
}
// Consume measured part counters only. A technical ceiling is not a charge.
export function teamProgress(parts){
  const summary={total:parts.length,done:0,working:0,blocked:0,used:0,reserved:0,capped:0,measured:0};
  for(const part of parts){
    if(part.state==='done')summary.done++;
    if(['running','settled'].includes(part.state))summary.working++;
    if(['failed','quota','limit'].includes(part.state))summary.blocked++;
    if(part.replyLimitReached)summary.capped++;
    if(Number.isSafeInteger(part.used)&&part.used>=0){summary.used+=part.used;summary.measured++}
    if(Number.isSafeInteger(part.reserved)&&part.reserved>0)summary.reserved+=part.reserved;
  }
  return summary;
}

export function taskSpace({tr,lang,get,capabilities,request,milestone,state,voiceState=state,voiceEvent=milestone,stream,controls,artifactPreview,refreshUsage}){
  const dialog=el('dialog','','task-space'),head=el('div','','space-head'),bar=el('div','','space-nav');
  const title=el('h2'),dismiss=action('',()=>dialog.close()),body=el('section','','space-body');
  const label=el('small'),foot=el('div','','space-foot'),speech=el('p','','muted');
  title.id='taskSpaceHeading';dialog.setAttribute('aria-labelledby',title.id);
  label.setAttribute('role','status');speech.setAttribute('role','status');
  const review=action('',()=>{
    if(!valid()||get()?.control?.stopping||!get()?.review)return;
    close();document.querySelector('.run-approval')?.scrollIntoView({block:'center'});
  });
  review.className='space-review';review.hidden=true;
  head.append(title,label,dismiss);dialog.append(head,bar,review,body,foot,speech);document.body.append(dialog);
  let selected,id,attempt,watchTimer,clearWatch,generation=0,lastShape='',speaking=false,covered=false;
  const device=speechDevice();
  let locale,cutIn,local;
  let questionRequest,voiceEpoch=0,turns=[],queued=false,owner,question,submit,listen,repeat;
  const canAsk=job=>Number.isSafeInteger(attempt)&&['running','complete','uncertain','paused'].includes(job.state)&&!job.control?.stopping;
  const maySubmit=()=>!!question?.value.trim()&&question.value.length<=question.maxLength;
  function lockVoice(active){
    speaking=active;
    if(locale)locale.disabled=active;
    if(cutIn)cutIn.hidden=true;
    if(question)question.readOnly=active;
    if(submit)submit.disabled=active||!maySubmit();
    if(local)local.disabled=active;
    if(listen)listen.disabled=active;
    if(repeat)repeat.disabled=active;
  }
  const valid=()=>dialog.open&&get()?.id===id&&!document.hidden&&!document.getElementById('privateBrowser')?.open;
  function stopVoice(){
    voiceEpoch++;questionRequest?.abort();questionRequest=null;
    device.stop();lockVoice(false);speech.textContent='';
  }
  function stop(){
    generation++;clearTimeout(watchTimer);clearWatch?.();clearWatch=null;stopVoice();turns=[];body.replaceChildren();lastShape='';
    if(question)question.value='';
    if(submit)submit.disabled=true;
  }
  function close(){
    stop();if(dialog.open)dialog.close();
  }
  function snapshot(job,language,say){
    const step=(job.activity||[]).filter(e=>!attempt||e.created>=attempt).map(e=>voiceEvent(e,language)).filter(Boolean).at(-1);
    return [voiceState(job.state,language),job.review?say('موافقتك مطلوبة','Approval needed'):step].filter(Boolean).join(' · ');
  }
  function speak(ask,explain=false,written='',remaining=1,onDevice=false){
    if(!valid()||!capabilities().voice||speaking){stopVoice();return}
    if(explain&&(!canAsk(get())||owner!==capabilities().user?.handle))return;
    const languages=locale.value,language=languages.slice(0,2);
    const say=(ar,en)=>language==='ar'?ar:en;
    const review=explain&&!written&&remaining===1&&(onDevice||language==='ar');
    if(review&&question?.value.trim()){
      question.closest('details').open=true;question.focus();
      speech.textContent=tr('عندك سؤال مكتوب. ابعته أو امسحه قبل التسجيل.','Send or clear your draft before recording.');return;
    }
    const stamp=generation,session=++voiceEpoch,expectedHandle=capabilities().user?.handle;
    const current=()=>stamp===generation&&voiceEpoch===session&&valid()&&speaking&&capabilities().voice&&
      expectedHandle===capabilities().user?.handle&&attempt===get().control?.attempt;
    lockVoice(true);
    let playback=false;
    const readAloud=async words=>{
      playback=true;
      if(cutIn)cutIn.hidden=false;
      speech.textContent=words;
      try{
        for(const phrase of taskPhrases(words)){
          if(!current())return;
          await device.perform('speak',languages,phrase);
        }
      }finally{if(current()&&cutIn)cutIn.hidden=true}
    };
    (async()=>{
      try{
        // Hands-free is explicit, limited to three turns and only continues
        // after successful playback. Never collect a direction in this mode.
        for(let round=0;round<remaining&&current();round++){
          playback=false;
          let intent='status';
          if(ask){
            let heard=written;
            if(onDevice){
              speech.textContent='';
              const controller=questionRequest=new AbortController();
              try{
                heard=await localDictation({locale:languages,tr,signal:controller.signal,active:()=>current()&&canAsk(get())});
              }finally{if(questionRequest===controller)questionRequest=null}
              if(!heard)return;
            }else if(!written){
              speech.textContent=explain?tr('بسمع سؤالك عن خطوات المهمة…','Listening for a question about progress…'):tr('بسمعك… اسأل عن التقدم أو الاستهلاك، أو املي توجيه جديد.','Listening… Ask for status or usage, or dictate a direction.');
              heard=await device.perform('listen',languages,'',value=>{if(current())speech.textContent=value});
            }
            if(!current()||explain&&!canAsk(get()))return;
            if(!heard?.trim())throw Error('silence');
            intent=onDevice?'direction':spokenIntent(heard);
            if(!onDevice&&!written&&stopTalking(heard,remaining>1)){
              stopVoice();return;
            }
            if(intent==='direction'&&explain){
              if(!expectedHandle||!Number.isSafeInteger(attempt))throw Error('invalid');
              if(review&&question){
                question.value=heard.replace(/[\r\n]+/g,' ');question.closest('details').open=true;question.focus();
                speech.textContent=maySubmit()?tr('راجع سؤالك، وبعدها اضغط «اسأل واقرأ الرد».','Review your question before sending.'):
                  tr('اختصر السؤال إلى ٢٠٠٠ حرف أو أقل.','Shorten your question to 2,000 characters or less.');
                return;
              }
              if(heard.length>2000)throw Error('invalid');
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
              if(written&&question)question.value='';
              await readAloud(result.answer);
              continue;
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
          const words=intent==='status'?snapshot(job,language,say):used==null?say('لسه ما وصلش إيصال استهلاك','No metered usage yet'):
            say('الاستهلاك بالتوكنات ','Tokens used ')+used.toLocaleString(language);
          if(written&&question)question.value='';
          await readAloud(words);
        }
      }catch(error){
        if(!current()||error.message==='stopped')return;
        if(playback){
          speech.textContent+=' · '+(playbackHint(error.message,tr)||tr('تعذّر تشغيل الصوت.','Audio playback unavailable.'));
        }else{
          speech.textContent=explain?tr('تعذّر سماع السؤال. اكتبه هنا.','Could not hear the question. Type it here.'):
            tr('الصوت غير متاح. تقدر تكتب التوجيه في المهمة.','Voice is unavailable. Use the direction box instead.');
          if(explain&&question){question.closest('details').open=true}
        }
      }finally{if(stamp===generation&&session===voiceEpoch)lockVoice(false)}
    })();
  }
  function link(text,path){
    const a=el('a',text);a.href=path+'?id='+encodeURIComponent(id);a.rel='noopener noreferrer';a.target='_blank';return a;
  }
  function downloads(job){
    const group=el('div','','space-downloads');
    const add=(label,ext,converted=false)=>{
      const anchor=link(label,'/api/agent/artifact');
      if(converted)anchor.href+='&as='+ext;
      anchor.removeAttribute('target');
      anchor.download=job.format==='site'?'lord-ai-site.zip':'lord-ai-result.'+ext;
      group.append(anchor);
    };
    const ext=job.format==='site'?'zip':job.format;
    add(tr('تحميل النتيجة','Download result')+' · '+ext.toUpperCase(),ext);
    if(job.office&&job.format==='csv')add('Excel (.xlsx)','xlsx',true);
    if(job.office&&job.format==='txt')add('Word (.docx)','docx',true);
    body.append(group);
  }
  function browserLog(job){
    const recent=body.querySelector('.space-browser-log');
    if(!recent)return;
    const events=(job.activity||[]).filter(e=>/^(browser|page)-/.test(e.kind)&&milestone(e));
    const opened=events.filter(e=>e.kind==='browser-tab-open');
    const loaded=events.filter(e=>e.kind==='browser-tab-loaded');
    const reads=(job.activity||[]).filter(e=>e.kind==='page-read');
    const stamp=[events.length,events.at(-1)?.created,events.at(-1)?.kind,opened.length,loaded.length,reads.length].join('/');
    if(recent.dataset.stamp===stamp)return;
    recent.dataset.stamp=stamp;
    const latest=body.querySelector('.space-browser-progress');
    latest.textContent=events.length?milestone(events.at(-1)):tr('في انتظار أول خطوة تصفح','Waiting for browser activity');
    const count=n=>n.toLocaleString(lang());
    const title=el('summary',tr('التبويبات المفتوحة خلال المهمة ','Opens ')+count(opened.length)+
      tr(' · انتقالات مؤكدة ',' · Confirmed navigations ')+count(loaded.length)+
      tr(' · قراءات صفحات ',' · Page reads ')+count(reads.length));
    recent.replaceChildren(title,el('small',tr(
      'آخر ٦٤ عملية فتح مؤكدة. التبويب الفارغ لا يثبت تحميل الموقع. عناوين التبويبات والروابط مخفية.',
      'Up to 64 recent opens. Opening a blank tab does not prove a page loaded. Titles and URLs are hidden.')));
    for(const e of events.reverse()){
      const line=el('div','','space-row');
      line.append(el('strong',milestone(e)),el('small',new Date(e.created).toLocaleTimeString(lang())));
      recent.append(line);
    }
  }
  function viewer(job){
    const progress=el('strong','','space-browser-progress');
    progress.setAttribute('role','status');
    body.append(progress,el('details','','space-browser-log'));browserLog(job);
    const binding=capabilities().browserBinding;
    if(job.independent===true||!capabilities().privateBrowserLive||!binding||job.state!=='running'){
      body.append(el('p',tr('المشاهدة متاحة وقت تشغيل المتصفح فقط.','Preview requires a running task with browser access.')));return;
    }
    const info=el('p',tr('جاري الاتصال بالمتصفح…','Connecting to the browser…'));
    const viewport=el('div','','space-viewport'),tools=el('div','','space-tools');
    viewport.dir='ltr';
    const frame=el('img','','space-screen');
    frame.draggable=false;
    viewport.append(frame);
    const zoom=action('',()=>{
      if(frame.hidden)return;
      viewport.classList.toggle('space-zoomed');
      syncZoom();
    });
    function syncZoom(){
      const enlarged=viewport.classList.contains('space-zoomed');
      zoom.textContent=enlarged?tr('ملاءمة الشاشة','Fit screen'):tr('تكبير العرض','Enlarge');
      zoom.setAttribute('aria-pressed',String(enlarged));
    }
    syncZoom();zoom.disabled=true;
    frame.alt=tr('المتصفح وتبويباته للقراءة فقط','Read-only browser and tabs');
    frame.hidden=true;
    const stamp=generation;
    let turn=job.control?.attempt??job.phases?.attempt,expiry,requestNumber=0;
    const current=()=>stamp===generation&&valid()&&owner===capabilities().user?.handle&&
      binding===capabilities().browserBinding&&capabilities().privateBrowserLive&&
      get().state==='running'&&get().independent!==true&&get().control?.attempt===attempt;
    const locked=()=>!current()||covered||!!get().review||!!get().control?.stopping;
    const fresh=seq=>seq===requestNumber&&!locked();
    function clear(){
      clearTimeout(expiry);
      frame.hidden=true;frame.removeAttribute('src');zoom.disabled=true;
    }
    // Covering the panel removes the image immediately and invalidates
    // replies already in flight. Activity and approval updates continue.
    clearWatch=()=>{requestNumber++;clearTimeout(watchTimer);clear();take.disabled=true};
    const cover=action('',()=>{
      if(!current())return;
      covered=!covered;
      resetView();
    });
    function resetView(){
      clearWatch();
      retry.hidden=true;
      cover.textContent=covered?tr('عرض المعاينة','Show preview'):tr('إخفاء المعاينة','Hide preview');
      if(covered)info.textContent=tr('المعاينة مخفية. الإيجنت مستمر في العمل.','Preview hidden. The agent can continue working.');
      else if(get().review)info.textContent=tr('المعاينة متوقفة لحد مراجعة الخطوة.','Preview paused for review.');
      else if(get().control?.stopping)info.textContent=tr('في انتظار إيقاف الدور.','Waiting for the turn to stop.');
      else tick();
    }
    async function tick(){
      if(locked())return;
      const seq=++requestNumber;
      try{
        const shot=await request('/api/browser',{action:'watch',task:id,binding,...(Number.isSafeInteger(turn)?{attempt:turn}:{})});
        if(!fresh(seq))return;
        if(shot.task!==id||(!shot.preparing&&!shot.frame)||!Number.isSafeInteger(shot.attempt)||
          turn!=null&&shot.attempt!==turn)throw Error();
        turn=shot.attempt;
        take.disabled=!!shot.review||!!get().review||!!get().control?.stopping;
        if(shot.preparing||shot.review||get().review){
          clear();
          info.textContent=shot.review||get().review?tr('المعاينة متوقفة لحد مراجعة الخطوة.','Preview paused for review.'):
            shot.withheld?tr('الصورة متاحة أثناء قراءة صفحة عامة فقط. سجل الخطوات بيتحدّث تلقائيًا.','Frames appear during public reads only. Browser activity updates automatically.'):
              tr('في انتظار سطح المكتب','Waiting for desktop');
        }else{
          frame.src='data:image/png;base64,'+shot.frame;frame.hidden=false;zoom.disabled=false;
          info.textContent=tr('عرض فقط · التحديث الأخير ','Read only · Last frame ')+new Date().toLocaleTimeString(lang());
        }
        // A withheld or preparing reply can still bind a legitimate turn.
        // Expire its takeover permission just as quickly as an old frame.
        clearTimeout(expiry);
        expiry=setTimeout(()=>{
          if(!current())return;
          clear();take.disabled=true;
          info.textContent=tr('بانتظار تحديث من المتصفح…','Waiting for a fresh browser update…');
        },4200);
        watchTimer=setTimeout(tick,1650);
      }catch{
        if(!fresh(seq))return;
        clear();take.disabled=true;
        info.textContent=tr('المشاهدة متوقفة. راجع حالة المهمة.','Preview stopped. Check task status.');
        retry.hidden=false;
      }
    }
    const retry=action(tr('إعادة الاتصال','Reconnect'),()=>{
      if(current()&&!retry.hidden){retry.hidden=true;tick()}
    });
    retry.hidden=true;
    const take=action(tr('استلم التحكم','Take control'),()=>{
      const browser=document.getElementById('openBrowser');
      if(locked()||take.disabled||!Number.isSafeInteger(turn)||!browser||browser.hidden)return;
      const item=get();
      close();
      browser.dispatchEvent(new CustomEvent('take-task',{detail:{id:item.id,attempt:item.control?.attempt,turn}}));
    });
    take.disabled=true;
    tools.append(take,zoom,cover,retry);
    body.append(viewport,info,tools,el('small',job.review?tr('راجع الخطوة المعلقة أولًا.','Review the pending step first.'):
      job.control?.attempt?tr('هنطلب إيقاف الدور ونفتح نفس الملف الشخصي في شاشة خاصة بعد تأكيد العزل. قد تحتاج تفتح الرابط من جديد.','Stops the current turn and opens your profile on a private desktop once isolated. You may need to reopen the page.'):
      tr('هنستنى انتهاء القراءة وبعدين نفتح متصفحك الخاص. قراءات الصفحات العامة بتستخدم جلسة مستقلة.','Your private browser opens once the current read ends. Public reads use an isolated session.')));
    resetView();
  }
  function render(){
    if(!valid())return close();
    const job=get();
    if(owner!==capabilities().user?.handle)return close();
    // The first claim binds a previously queued job to its attempt and
    // may make it text-only. Rebuild all controls, never reuse a watcher.
    if(queued&&job.state!=='queued'){
      const tab=job.independent&&selected==='browser'?'activity':selected;
      stop();configure(tab);return;
    }
    if(job.control?.attempt!==attempt){close();return}
    if(capabilities().voice&&Boolean(question)!==canAsk(job)){
      stop();configure(selected);return;
    }
    review.hidden=!job.review||!!job.control?.stopping;
    review.textContent=tr('راجع الخطوة','Review action');
    label.textContent=job.control?.stopping?tr('جاري الإيقاف','Stopping'):
      job.review?tr('موافقتك مطلوبة','Approval needed'):state(job.state);
    if(!capabilities().voice&&foot.childElementCount){stopVoice();turns=[];question=submit=repeat=listen=locale=cutIn=local=null;foot.replaceChildren()}
    const shape=JSON.stringify([selected,job.state,job.review?.id,job.control?.stopping,job.independent,selected==='browser'?[capabilities().browserBinding,capabilities().privateBrowserLive,job.phases?.attempt]:
      [job.activity,job.commands,savedPythonCheck(job),job.office,job.stagedFiles,job.control?.parts,job.tokenUsage,job.control?.checkpoint,
        job.phases?.returned,job.verification?.checkedAt,job.github?.state]]);
    if(shape===lastShape){if(selected==='browser')browserLog(job);return}
    const scroll=body.scrollTop;
    if(selected==='browser'){generation++;clearWatch?.();clearWatch=null;clearTimeout(watchTimer);stopVoice()}
    body.replaceChildren();lastShape=shape;
    const note=value=>body.append(el('p',value,'muted'));
    const row=(text,value)=>{
      const item=el('div','','space-row');
      item.append(el('strong',text),el('small',value));body.append(item);
    };
    if(selected==='browser')viewer(job);
    if(selected==='activity'){
      const last=job.control?.checkpoint;
      const stage={draft:tr('حفظنا المسودة','Draft saved'),requirements:tr('حفظنا المتطلبات','Requirements saved'),
        checked:tr('حفظنا نتيجة الفحص','Output checks saved'),repair:tr('حفظنا التصحيح','Correction saved')}[last?.stage];
      const steps=[...job.events.map(e=>[e.created,state(e.state)]),...(job.activity||[]).map(e=>[e.created,milestone(e)])]
        .filter(x=>x[1]).sort((a,b)=>b[0]-a[0]);
      if(stage)row(stage,new Date(last.saved).toLocaleTimeString(lang()));
      if(job.state==='running'&&job.phases?.returned&&!job.review)
        note(tr('وصل الرد. بنراجع النتيجة قبل تسليمها.','Response received. Reviewing the result before delivery.'));
      if(job.state==='complete'&&job.verification?.passed&&job.verification.checkedAt)
        row(tr('اجتازت المراجعة','Passed review'),new Date(job.verification.checkedAt).toLocaleTimeString(lang()));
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
        const location=c.sourceErrorLine?tr(' · سطر الكود ',' · source line ')+c.sourceErrorLine:
          c.testErrorLine?tr(' · سطر الاختبار ',' · test line ')+c.testErrorLine:'';
        const size=c.sourceLines?tr(' · سطور الكود ',' · source lines ')+c.sourceLines:'';
        lines.push(time+'  '+c.language+size+checks,
          '$ /usr/bin/python3 -I -B -S -u -X utf8 -c [isolated runner] < [redacted input]',
          '  '+status[c.state]+(c.ended?' · '+Math.max(0,c.ended-c.started)+' ms':'')+(c.diagnostic?' · '+c.diagnostic:'')+location,'');
      }
      const receipt=savedPythonCheck(job);
      if(lines.length){
        output.textContent=lines.join('\n');body.append(output);
        note(tr('العدد لسطور التحقق المُرسلة، والتنفيذ ممكن يقف بدري. مكان الخطأ تقديري. نخفي الكود والمخرجات الأصلية.','Counts refer to submitted assertion lines. Execution may stop early. Line numbers are diagnostic hints. Code and raw output are omitted.'));
      }else if(receipt){
        row(tr('تقرير التحقق المحفوظ','Saved verification'),receipt==='passed'?
          tr('نجحت اختبارات Python','Python tests passed'):tr('لم ينجح فحص Python','Python check did not pass'));
        note(tr('لا يتوفر سجل تفصيلي للأوامر أو مدة التنفيذ لهذه المهمة.','Detailed command logs and timing are unavailable for this task.'));
      }else note(tr('لا توجد أوامر Python مسجّلة لهذه المهمة.','No Python commands recorded for this task.'));
    }
    if(selected==='files'){
      if(job.context?.attachment)row(job.context.attachment,tr('مرفق','Attachment'));
      for(const f of job.stagedFiles||[]){
        const count=n=>n.toLocaleString(lang());
        row(f.path,(f.created?tr('ملف جديد','New file'):tr('تعديل محلي','Local edit'))+
          tr(' · عدد السطور من '+count(f.originalLines)+' إلى '+count(f.stagedLines),
            ' · Lines '+count(f.originalLines)+' → '+count(f.stagedLines)));
      }
      for(const f of job.github?.changes||[])row(f.path,job.github.state==='published'?tr('منشور في طلب دمج','Published to a pull request'):tr('تعديل محلي','Local edit'));
      for(const e of (job.activity||[]).filter(e=>e.kind.startsWith('repository-')&&milestone(e)))row(milestone(e),new Date(e.created).toLocaleTimeString(lang()));
      if(job.state==='complete')downloads(job);
      if(!body.childElementCount)body.append(el('p',tr('هتظهر هنا المرفقات والملفات المتاحة للمهمة.','No attachments or generated files yet.'),'space-no-files'));
      if(job.format==='txt'&&['running','complete'].includes(job.state)){
        body.append(el('section','','space-code'));draft();
      }
    }
    if(selected==='preview'){
      if(job.state==='complete'&&job.format==='site')body.append(link(tr('فتح الموقع المعزول','Open sandboxed site'),'/api/agent/site-preview'));
      if(job.state==='complete'&&job.result&&artifactPreview){
        const section=artifactPreview(job);
        body.append(section);
      }else{
        const preview=el('pre','','space-draft');preview.dir='auto';
        body.append(preview);draft();
      }
    }
    if(selected==='team'){
      const roles={coding:tr('البرمجة','Programming'),research:tr('البحث','Research'),data:tr('البيانات','Data'),marketing:tr('التسويق','Marketing')};
      const parts=job.control?.parts||[];
      const members=parts.length?parts:(job.control?.team||[]).map(role=>({role}));
      if(parts.length){
        const totals=teamProgress(parts),num=n=>n.toLocaleString(lang());
        const causes=[];
        if(totals.blocked)causes.push(num(totals.blocked)+tr(' تحتاج مراجعة',' need review'));
        if(totals.capped)causes.push(num(totals.capped)+tr(' بلغت حد الرد',' at reply limit'));
        if(['paused','uncertain','cancelled','failed'].includes(job.state)&&totals.working)
          causes.push(tr('تحقق من الأجزاء غير المكتملة قبل الاستئناف.','Check incomplete work before resuming.'));
        row(tr('الأجزاء المكتملة','Completed parts'),num(totals.done)+' / '+num(totals.total));
        if(totals.measured)row(tr('الاستهلاك المسجّل للأجزاء','Recorded part usage'),num(totals.used)+tr(' توكن',' tokens'));
        if(totals.reserved)row(tr('محجوز أو غير مؤكّد','Reserved or unconfirmed'),num(totals.reserved)+tr(' توكن',' tokens'));
        if(causes.length)note(causes.join(' · '));
      }
      for(const part of members){
        const name=roles[part.role]||tr('القائد','Lead');
        const stages={done:tr('اكتمل','Done'),waiting:tr('انتظار','Waiting'),running:tr('قيد العمل','Running'),settled:tr('مراجعة','Reviewing'),failed:tr('تعذّر','Failed'),cancelled:tr('أُلغي','Cancelled'),quota:tr('رصيد غير كافٍ','Quota'),limit:tr('حد الدور','Role limit')};
        const stalled=['paused','uncertain','cancelled','failed'].includes(job.state)&&['running','waiting','settled'].includes(part.state);
        row(name,[stalled?tr('غير مكتمل','Incomplete'):stages[part.state],
          part.used!=null?part.used.toLocaleString(lang())+tr(' توكن',' tokens'):'',
          Number.isSafeInteger(part.elapsedMs)?(part.elapsedMs/1000).toFixed(1)+tr(' ث',' s'):''].filter(Boolean).join(' · '));
        if(part.focus)note(part.focus);
      }
      if(!members.length)note(tr('لا توجد مهام فرعية مسجّلة.','No subagent work recorded.'));
    }
    body.scrollTop=scroll;
  }
  function draft(){
    if(!valid())return;
    const job=get();
    if(selected==='files'){
      const code=body.querySelector('.space-code');
      if(!code)return;
      // Read only the same public answer stream shown in the task. No
      // execution, raw tool buffers, external resources or inferred paths.
      const source=job.state==='complete'?job.result:stream();
      const blocks=codeBlocks(source),empty=body.querySelector('.space-no-files');
      if(empty)empty.hidden=!!blocks.length;
      code.replaceChildren();
      if(blocks.length){
        code.append(el('h3',job.state==='complete'?tr('كود الإجابة','Code in answer'):tr('مسودة الكود أثناء الكتابة','Code in progress')));
        for(const {lang,text} of blocks){
          const pre=el('pre',text);pre.dir='ltr';
          code.append(el('small',lang),pre);
        }
      }
      return;
    }
    if(selected!=='preview')return;
    const panel=body.querySelector('.space-draft');
    if(!panel)return;
    if(job.state==='complete')panel.textContent=job.result||tr('النتيجة في الملف.','Result available in Files.');
    else panel.textContent=stream()?tr('مسودة غير نهائية\n','Unverified draft\n')+stream():
      tr('المعاينة هتظهر عند وصول محتوى قابل للعرض.','Waiting for previewable output.');
  }
  function show(tab='activity'){
    if(!get()||dialog.open)return;
    id=get().id;owner=capabilities().user?.handle;covered=false;
    configure(tab);
  }
  function configure(tab){
    queued=get().state==='queued';
    attempt=get().control?.attempt;
    question=submit=repeat=listen=locale=cutIn=local=null;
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
      const questions=canAsk(get());
      locale=el('select');voicePicker(locale,tr);
      foot.append(locale);
      foot.append(el('small',tr('خدمة الصوت ممكن تعالج كلامك عبر الإنترنت. التوجيهات بتتحفظ كمسودة.','Speech may be processed online. Directions stay as drafts.')),action(tr('تحدّث','Talk'),()=>speak(true)),action(tr('اسمع الحالة','Hear status'),()=>speak(false)),
        action(tr('أوقف الصوت','Stop audio'),stopVoice));
      if(questions){
        cutIn=action(tr('قاطع واسأل','Interrupt and ask'),()=>{
          if(cutIn.hidden||!speaking||!valid()||!canAsk(get()))return;
          stopVoice();speak(true,true);
        });
        cutIn.hidden=true;
        listen=action(tr('اسأل الإيجنت','Ask agent'),()=>speak(true,true));
        listen.className='task-question';
        const more=el('details','','space-conversation');
        more.append(el('summary',tr('اكتب سؤال أو ابدأ محادثة صوتية','Type a question or start a voice conversation')));
        question=el('input');question.type='text';question.maxLength=2000;question.autocomplete='off';question.dir='auto';
        question.placeholder=tr('اسأل عن آخر خطوات المهمة','Ask about recent steps');
        question.setAttribute('aria-label',question.placeholder);
        submit=action(tr('اسأل واقرأ الرد','Ask and read aloud'),()=>{
          const text=question.value.trim();
          if(text&&!speaking)speak(true,true,text);
        });
        submit.disabled=true;
        question.oninput=()=>{submit.disabled=speaking||!maySubmit()};
        question.onkeydown=e=>{
          if(e.key==='Enter'&&!e.isComposing){e.preventDefault();submit.click()}
        };
        repeat=action(tr('محادثة صوتية · ٣ أسئلة','Voice conversation · 3 questions'),()=>speak(true,true,'',3));
        const line=el('div');line.append(question,submit);
        if(canDictate()){
          local=action(localSpeechLabel(tr),()=>speak(true,true,'',1,true));
          line.append(local);
        }
        more.append(line,repeat,el('small',tr(
          'الوضع ده بيبعت الأسئلة تلقائيًا من غير مراجعة. بعد كل رد الميكروفون هيفتح تاني. قل «توقف» أو اضغط أوقف الصوت في أي وقت.',
          'Questions are sent automatically. The mic reopens after each reply. Say “stop” or press Stop audio at any time.')));
        foot.append(listen,cutIn,el('small',tr('الأسئلة بتستهلك توكنات وبتشارك الحالة وآخر ٣ جولات فقط. من غير تنفيذ أو موافقات.',
          'Questions use tokens. Only status and up to 3 recent turns are shared. No actions or approvals.')),more);
      }
    }
    if(!dialog.open)dialog.showModal();
    choose(tab);
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)close()});
  window.addEventListener('pagehide',close);
  dialog.addEventListener('close',()=>{if(!dialog.open)stop()});
  return {show,render,draft,close};
}
