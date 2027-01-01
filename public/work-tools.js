import {googleSession,sessionOption} from './google-session.js';
import {transformButton} from './transform.js';
import {connectionAccess,connectionDirectory} from './app-connections.js';
import {possibleDisagreements,evidence,diverseSelection,evidenceProfile,passageSelection} from './research-evidence.js';
import {estimateBox} from './lord.js';
export function workPanel({prepareTask,root,d,field,button,add,row,request,launch,open,current,tr:t,roles,status}){
  const rights=d.engine?.access||{},ready=d.engine?.work;
  const contextBytes=d.runtime?.contextBytes??24000,contextLimit=contextBytes.toLocaleString();
  const api=async data=>{
    if(!current())throw Error('stale');
    const r=await request('/api/work-tools',data);
    if(!current())throw Error('stale');
    return r;
  };
  const panel=()=>add('div','','suite-panel');
  function choice(parent,name,checked=false){
    const wrap=add('label','','work-choice'),box=add('input');
    box.type='checkbox';box.checked=checked;wrap.append(box,add('span',name));parent.append(wrap);
    return box;
  }
  function runButton(target,options,label,expired,choices=[],busy=()=>{}){
    let stamp,id;
    const submit=button(label||t('تشغيل المهمة','Run task'),async()=>{
      const data=await options();
      if(!data)return;
      const next=JSON.stringify(data);
      if(next!==stamp){stamp=next;id=crypto.randomUUID()}
      let r;
      busy(true);for(const b of choices)b.disabled=true;
      try{r=await api({action:'run',request:id,...data})}
      catch(error){
        if(error.message==='stale'&&expired&&current()){expired();return}
        throw error;
      }finally{busy(false);for(const b of choices)b.disabled=false}
      if(r.review)await open('reviews');else await launch(r.id);
    },'primary');
    target.append(submit);
    return submit;
  }
  const sourcesText=items=>items.map(x=>['## '+x.title,x.date,x.text,x.url].filter(Boolean).join('\n')).join('\n\n');
  function lookupTools(){
    const box=add('details','','work-source'),body=panel();
    box.append(add('summary',t('بحث الويب · قراءة صفحة · البحث في X','Web search · Read a page · Search X')),body);
    root.append(box);
    const mode=field(body,t('أداة البحث','Search tool'),'web',[
      ['web',t('بحث الويب','Web search')],['fetch',t('قراءة صفحة','Read a page')],['x',t('البحث في X','Search X')]]);
    const controls=panel(),result=panel();
    body.append(controls,result);
    result.setAttribute('aria-live','polite');
    function link(url,title){
      const a=add('a',title||new URL(url).hostname);
      a.href=url;a.rel='noopener noreferrer';a.target='_blank';return a;
    }
    let serial=0;
    function render(prefill=''){
      const key=mode.value,x=key==='x',page=key==='fetch';
      ++serial;controls.replaceChildren();result.replaceChildren();
      controls.append(add('small',page
        ?t('ضع رابط HTTPS عامًا مباشرًا بلا بيانات دخول أو روابط خاصة. نقرأ النص دون تسجيل دخول أو تحويلات.','Use a public direct HTTPS URL without private links or credentials. No sign-in or redirects.')
        :x?t('يحتاج إلى إعداد خاص بحسابك. حد المحاولات ٥ يوميًا بتوقيت UTC.','Requires setup for your account. Up to 5 attempts per UTC day.')
        :t('هنرسل عبارة البحث فقط إلى Parallel عبر الوكيل، أو مباشرةً من المنصة إذا لم يُرجع الوكيل نتائج.','Only the query goes to Parallel, via the agent or directly from the platform if the agent returns no results.')));
      const query=field(controls,page?t('رابط الصفحة العامة','Public page URL'):x?t('عبارة البحث في X','X search query'):t('عبارة بحث الويب','Web search query'),
        prefill,page?'url':'text',page?700:250);
      query.autocomplete='off';
      if(page){query.placeholder='https://…';query.dir='ltr'}
      const consent=x&&choice(controls,t('أوافق على إرسال هذا البحث إلى خدمة X وقد تترتب عليه تكلفة لدى المزوّد.','I agree to send this query to the X search provider. Provider charges may apply.'));
      query.oninput=()=>{serial++;result.replaceChildren();if(x)consent.checked=false};
      const unavailable=t('البحث في X محتاج تفعيل الخدمة لحسابك من المسؤول.','An administrator needs to set up X search for your account.');
      async function run(check=false){
        if(!check&&!query.value.trim())return query.focus();
        if(x&&!check&&!consent.checked){result.textContent=t('وافق على هذا البحث أولًا.','Confirm this search first.');return consent.focus()}
        const revision=++serial;
        if(x)consent.checked=false;
        result.replaceChildren(add('small',t('جارٍ الاتصال…','Connecting…')));
        let r;
        try{
          r=await api(check?{action:'lookup',mode:'xcheck',query:'status'}:
            {action:'lookup',mode:key,query:query.value.trim(),...(x?{consent:true,request:crypto.randomUUID()}:{})});
        }catch(e){
          if(revision!==serial||!current())return;
          result.textContent=e.message==='invalid'?t('راجع المدخلات. استخدم رابطًا عامًا مباشرًا للقراءة.','Check your input. Page reading needs a public direct link.'):
            e.message==='workspace_busy'?t('مساحتك مشغولة الآن، جرّب بعد انتهاء المهمة.','Your workspace is busy. Try again after the current task.'):
            e.message==='x_duplicate'?t('استلمنا الطلب ده قبل كده. ما بعتناش بحث تاني.','This request was already received. No second search was sent.'):
            e.message==='x_limit'?t('وصلت لحد محاولات X اليوم.','Daily X search attempt limit reached.'):
            page?t('تعذّر قراءة الصفحة. تأكد من الرابط النهائي، قد تتطلب الصفحة متصفحًا أو تسجيل دخول.','Could not read this page. Check the final URL. The site may require a browser or sign-in.'):
            t('خدمة البحث غير متاحة الآن.','Search service unavailable right now.');
          return;
        }
        if(revision!==serial||!current())return;
        result.replaceChildren();
        if(r.configured===false){result.textContent=unavailable;return}
        if(check){result.textContent=t('تم الإعداد. لم يُجرَ بحث.','Configured. No search performed.');return}
        if(key==='web')result.append(add('small',r.via==='gateway'?t('بحث مباشر عبر الوكيل','Search via agent'):t('لم تتوفر نتائج الوكيل. بحث مباشر عبر المنصة.','No agent results. Searched directly from the platform.')));
        if(key==='web'&&!r.items.length){result.append(add('small',t('لم نعثر على نتائج. جرّب عبارة أخرى.','No results. Try another query.')));return}
        result.append(add('small',t('محتوى خارجي. تحقّق من المصدر قبل الاعتماد عليه.','External content. Verify the original source before relying on it.')));
        if(key==='web'){
          for(const item of r.items){
            const card=add('div','','work-source');
            card.append(link(item.url,item.title),add('small',new URL(item.url).hostname+' '+item.date),add('p',item.text),
              button(t('قراءة النص','Read text'),()=>{mode.value='fetch';render(item.url);mode.focus()}));
            result.append(card);
          }
        }else{
          if(page)result.append(link(r.url,r.title));
          const text=add('pre',r.text,'work-preview');text.dir='auto';result.append(text);
          if(r.truncated)result.append(add('small',t('النص المعروض مختصر.','Showing a partial extract.')));
          if(x){
            if(!r.urls.length)result.append(add('small',t('لم يرجع المزوّد روابط مباشرة للمنشورات.','No direct post links returned.')));
            for(const url of r.urls)result.append(link(url,url));
          }
        }
        const value=key==='web'?sourcesText(r.items):[r.title,r.text,r.url,...(r.urls??[])].filter(Boolean).join('\n');
        if(value)result.append(transformButton({value,ar:t(true,false),request,current:()=>revision===serial&&current()}));
      }
      if(x)controls.append(button(t('تحقق من إعداد X','Check X setup'),()=>run(true)));
      controls.append(button(page?t('اقرأ الصفحة','Fetch page'):x?t('ابحث في X','Search on X'):t('ابحث على الويب','Search the web'),()=>run(),'primary'));
    }
    mode.onchange=()=>render();render();
  }
  function explore(seed){
    if(!ready)root.append(add('p',t('تشغيل البحث والتعاون في انتظار تحديث محرك مساحة العمل.','Search and collaboration require the workspace service update.')));
    if(ready&&rights.webSearch&&rights.research){
      lookupTools();
      const box=panel(),result=panel();root.append(box);
      box.append(add('h3','Lord Deep Research'),add('strong',t('بحث متعدد المصادر','Multi-source research')),
        add('small',t('هنبعت السؤال ومحاور البحث والنطاقات فقط لمحركات البحث. راجع المصادر قبل التحليل.','Only the question, search angles and domain filters go to search providers. Review evidence before analysis.')));
      const q=field(box,t('موضوع البحث','Research question'),'','text',250);
      const domains=field(box,t('نطاقات اختيارية، حتى ٥','Optional domains, up to 5'),'','text',500);
      domains.placeholder='who.int, un.org';
      const deep=choice(box,t('توسيع البحث وإعداد خطة','Deep search & editable plan'));
      const plan=panel();plan.hidden=true;box.append(plan);
      const topic=field(plan,t('المحور الأول','First search angle'),'','text',140);
      const counter=field(plan,t('المحور التاني','Second search angle'),'','text',140);
      const period=field(plan,t('ترتيب المراجع','Source priority'),'all',[['all',t('تنويع المصادر','Balanced')],['recent',t('الأحدث','Newest first')],['archive',t('الأقدم','Oldest first')]]);
      const report=field(plan,t('خطة التقرير','Report outline'),t('حدّد السؤال والنطاق، وقارن النتائج الحديثة بالسابقة. لكل خلاف اعرض الادعاءين مع إحالات وتواريخ، ووحّد الوحدات والفترة. رجّح الأصل الأحدث إن اتحد النطاق، وصرّح بما لم يُحسم. اختم بخلاصة عملية.','Define the scope, compare current and historical evidence, cite and date both sides of disagreements, align units and periods, prioritize primary sources of the same scope, flag unresolved gaps and give an actionable conclusion.'),'area',980);
      const draftPlan=()=>{
        const subject=q.value.trim().slice(0,95);
        if(!subject)return q.focus();
        topic.value=subject+t(' دراسات حديثة وبيانات أصلية',' primary data recent studies');
        counter.value=subject+t(' تاريخ الأدلة ومراجعات نقدية',' history systematic review limitations');
        topic.oninput();
      };
      plan.append(button(t('توليد محاور من السؤال','Draft search angles from question'),draftPlan));
      const pdf=field(plan,t('ملف PDF اختياري للتحليل فقط','Optional PDF for analysis only'),'','file');pdf.accept='.pdf';
      const pages=field(plan,t('صفحات محددة، حتى ٨','Page range, up to 8'),'','text',24);
      pages.placeholder='1-3';
      plan.append(add('small',t('تُستخرج الصفحات على جهازك. الحد الإجمالي للأدلة بالبايت ','Pages are extracted locally. Combined evidence limit in bytes ')+contextLimit));
      const parallel=choice(box,t('استخدم Parallel أيضًا. في البحث السريع يُستخدم عند قلة النتائج.','Include Parallel. Quick searches use it when results are sparse.'));
      let serial=0;
      const reset=()=>{serial++;result.replaceChildren()};
      parallel.onchange=q.oninput=domains.oninput=topic.oninput=counter.oninput=period.onchange=reset;
      deep.onchange=()=>{reset();plan.hidden=!deep.checked;if(deep.checked&&!topic.value)draftPlan()};
      if(seed?.question){
        q.value=seed.question;domains.value=seed.domains;period.value=seed.period;
        deep.checked=true;deep.onchange();q.dataset.researchSeed='1';
      }
      box.append(button(t('ابحث عن مصادر','Find sources'),async()=>{
        if(!q.value.trim())return q.focus();
        const rev=++serial;
        result.replaceChildren(add('p',t('بجمع المصادر…','Finding sources…')));
        let r;
        try{r=await api({action:'research',query:q.value,domains:domains.value,parallel:parallel.checked,...(deep.checked?{deep:true,angles:[topic.value.trim(),counter.value.trim()].filter(Boolean),period:period.value}:{})})}
        catch(error){
          if(rev!==serial||!current())return;
          result.textContent=error.message==='invalid'
            ?t('اكتب حتى ٥ نطاقات بدون https أو مسار الصفحة.','Enter up to 5 domain names without a protocol or page path.')
            :error.message==='no_sources'?t('لم نجد مصادر مطابقة. غيّر عبارة البحث أو وسّع النطاقات.','No matches. Change the question or broaden the domain filters.')
            :t('تعذّر الاتصال بخدمة البحث. جرّب مرة أخرى.','Search could not finish. Please try again.');
          return;
        }
        if(rev!==serial)return;
        result.replaceChildren(add('small',t('تاريخ البحث','Retrieved')+' · '+r.checked));
        result.append(add('small',t('المعاينة متاحة لعشر دقائق وتنتهي عند فتح معاينة جديدة أو إعادة تشغيل الخدمة.','This preview expires in 10 minutes, when you open another preview or when the service restarts.')));
        if(r.limited)result.append(add('small',t('البحث العام غير متاح. النتائج المتاحة من الموسوعات والفهارس البحثية.','General web search unavailable. Showing encyclopedia and publication indexes.')));
        else result.append(add('small',r.parallelUsed?t('النتائج تشمل بحث الويب عبر Parallel.','Includes web results from Parallel.'):t('النتائج تشمل بحث الويب.','Includes web search results.')));
        result.append(add('small',t('يعتمد التحليل على المقتطفات المعروضة. افتح المصدر لقراءة النص الكامل.','Analysis uses the excerpts below. Open a source to read the full text.')));
        let fetching=false,submitting=false;
        const fetchers=[],readers=[];
        let batch=false;
        const initial=diverseSelection(r.items,period.value==='all');
        const origins={native:t('بحث OpenClaw','OpenClaw search'),brave:'Brave',parallel:'Parallel',wiki:'Wikipedia',crossref:'Crossref',datacite:'DataCite',pmc:'Europe PMC'};
        if(r.failed?.length){
          const reason={busy:t('بيئة العمل مشغولة أو متوقفة مؤقتًا','workspace busy or paused'),
            timeout:t('انتهت مهلة الرد','timed out'),outage:t('الخدمة غير متاحة مؤقتًا','temporarily offline'),
            rate:t('انتظر قبل المحاولة مجددًا','retry later'),network:t('تعذّر الاتصال','connection failed'),
            size:t('الرد أكبر من الحد المسموح','response too large'),denied:t('رُفض الوصول','access denied'),
            response:t('صيغة الرد غير متوقعة','unexpected response'),rejected:t('رُفض الطلب','request rejected')};
          const issues=r.failed.filter(id=>Object.hasOwn(origins,id)).map(id=>{
            const code=r.issues?.[id];
            return origins[id]+(Object.hasOwn(reason,code)?' ('+reason[code]+')':'');
          });
          result.append(add('small',t('تعذّر إكمال بعض الاستعلامات لدى ','Some queries could not finish at ')+issues.join(' · ')));
        }
        if(deep.checked)result.append(add('small',t('اختيار مبدئي ينوّع النطاقات. في الترتيب المتوازن يُراعى أقدم وأحدث تاريخ معروف.','Initial selection favors distinct domains. Balanced mode includes the earliest and latest known years.')));
        const boxes=r.items.map((item,index)=>{
          const card=add('div','','work-source'),link=add('a',new URL(item.url).hostname);
          link.href=item.url;link.target='_blank';link.rel='noopener noreferrer';
          const b=choice(card,item.title,initial.has(index)||!deep.checked);
          const via=origins[r.via?.[index]];
          const kind=item.kind==='abstract'?t('ملخص بحثي','Abstract'):item.kind==='metadata'?t('بيانات الفهرس','Index metadata'):'';
          const type=add('small',kind);
          const passage=add('small',item.text),actions=row(link,add('small',[item.date,via].filter(Boolean).join(' · ')),type);
          card.append(passage,actions);
          if(deep.checked){
            const state=add('small');
            state.setAttribute('role','status');
            let part=0;
            const choose=async (offset,group=false)=>{
              if(fetching||submitting||batch&&!group||rev!==serial||!current())return;
              fetching=true;update();
              state.textContent=offset?t('جارٍ اختيار المقتطف…','Selecting passage…'):t('جاري قراءة الصفحة في مساحة العمل…','Reading the page in your workspace…');
              try{
                const updated=await api({ticket:r.ticket,index,...(offset?{action:'passage',part:part+offset}:{action:'enrich'})});
                if(rev!==serial)return;
                passage.textContent=updated.text;item.text=updated.text;item.fetched=true;b.checked=true;
                delete item.kind;
                r.revision=updated.revision;
                part=updated.part||0;
                previous.hidden=part===0;next.hidden=!(part+1<updated.total);fetcher.hidden=true;
                type.textContent=t('مقطع من الصفحة','Page passage');
                state.textContent=t('المقتطف المختار للتحليل ','Selected for analysis ')+(part+1)+' / '+(updated.total||1)+
                  (updated.truncated?t(' · النص المتاح مختصر',' · Partial extract'):'');
              }catch(error){
                state.textContent=error.message==='stale'?t('انتهت صلاحية البحث. ابحث مجددًا.','Search expired. Find sources again.'):
                  t('تعذّرت قراءة الصفحة. المقتطف السابق لم يتغير.','Could not fetch the page. The previous excerpt is unchanged.');
              }finally{fetching=false;if(rev===serial)update()}
            };
            readers[index]=()=>choose(0,true);
            const fetcher=button(t('قراءة الصفحة','Fetch page'),()=>choose(0));
            const previous=button(t('المقتطف السابق','Previous passage'),()=>choose(-1));
            const next=button(t('المقتطف التالي','Next passage'),()=>choose(1));
            previous.hidden=next.hidden=true;
            fetchers.push(fetcher,previous,next);actions.append(fetcher,previous,next,state);
          }
          result.append(card);return b;
        });
        const controls=add('div','','work-selection'),count=add('small');
        count.setAttribute('role','status');
        controls.append(count);result.append(controls);
        const selected=()=>boxes.flatMap((b,i)=>b.checked?[i]:[]);
        const hosts=indices=>new Set(indices.map(i=>new URL(r.items[i].url).hostname.replace(/^www\.(?=[^.]+\.)/,''))).size;
        if(deep.checked){
          const setPicks=picks=>{
            if(batch||fetching||submitting||rev!==serial)return;
            boxes.forEach((b,i)=>{b.checked=picks.has(i)});update();
          };
          const progress=add('small');
          progress.setAttribute('role','status');
          const read=button(t('اقرأ الصفحات المحددة (حتى ٤)','Read selected pages (up to 4)'),async()=>{
            if(batch||fetching||submitting||rev!==serial)return;
            const targets=selected().filter(i=>!r.items[i].fetched).slice(0,4);
            if(!targets.length){progress.textContent=t('لا توجد صفحات محددة جديدة.','No new selected pages.');return}
            batch=true;update();
            let done=0,failed=0;
            try{
              // Each response advances one server-owned preview revision.
              for(const i of targets){
                if(rev!==serial||!current())return;
                progress.textContent=t('قراءة المصدر ','Reading source ')+(done+1)+' / '+targets.length;
                await readers[i]();
                done++;
                if(!r.items[i].fetched)failed++;
              }
              progress.textContent=t('صفحات مقروءة ','Pages read ')+(done-failed)+
                (failed?t(' · أبقينا المقتطف السابق لعدد ',' · Previous excerpt retained for ')+failed:'');
            }finally{batch=false;if(rev===serial&&current())update()}
          });
          fetchers.push(read);
          controls.append(read,progress,row(
            button(t('نوّع التواريخ والنطاقات','Balance dates and domains'),()=>setPicks(diverseSelection(r.items,true))),
            button(t('فضّل النصوص المقروءة دون تكرار','Prioritize distinct passages'),()=>setPicks(passageSelection(r.items,contextBytes))),
            button(t('إلغاء اختيارات المصادر','Clear source selection'),()=>setPicks(new Set()))));
          controls.append(add('small',t('نفضّل النصوص المقروءة ثم الملخصات مع تنويع النطاقات وتجاهل النص المطابق. راجع المصادر للتحقق من استقلالها.',
            'Favor fetched passages, then abstracts across domains. Exact duplicate text is excluded. Check publisher independence separately.')));
        }
        const disagreements=add('div');result.append(disagreements);
        const budget=add('div');result.append(budget);
        let revision=0;
        const brief=()=>[q.value,deep.checked?report.value.trim():''].filter(Boolean).join('\n');
        const readPaper=async()=>{
          const file=deep.checked&&pdf.files[0],range=pages.value.trim();
          if(!file)return;
          const {documentFile}=await import('./documents.js');
          return documentFile(file,false,range);
        };
        estimateBox({root:budget,add,button,field,tr:t,request,current:()=>current()&&rev===serial,
          read:()=>({text:brief(),revision,channel:'agent'}),
          prepareEstimate:async()=>{
            const rows=selected().map(i=>r.items[i]);
            const pack=evidence(rows,await readPaper());
            if(pack.bytes>contextBytes)throw Error('too_large');
            return pack.bytes+new TextEncoder().encode(brief()).length;
          }});
        const clearPrice=()=>{revision++;budget.querySelector('p').textContent=''};
        report.oninput=pages.oninput=pdf.onchange=clearPrice;
        const compare=runButton(controls,async()=>{
          const picks=selected();
          if(rev!==serial||hosts(picks)<2||fetching||batch||submitting)return;
          const title=brief(),stamp=revision;
          let paper;
          if(deep.checked&&pdf.files[0]){
            try{paper=await readPaper()}
            catch(e){
              count.textContent=e.message==='vision_unavailable'?t('اختر صفحات تحتوي نصًا قابلاً للاستخراج.','Choose PDF pages with selectable text.'):
                t('راجع ملف PDF وحدد نطاقًا قصيرًا، مثل ٢-٣.','Check the PDF and use a short page range such as 2-3.');
              return;
            }
          }
          if(rev!==serial||stamp!==revision||!current()||fetching||selected().join()!==picks.join())return;
          try{
            const size=evidence(picks.map(i=>r.items[i]),paper).bytes;
            if(size>contextBytes){count.textContent=smaller(size);return}
          }catch{
            count.textContent=t('اختر حتى ٨ صفحات نصية متتالية.','Select up to 8 consecutive text pages.');return;
          }
          return {role:'research',title,ticket:r.ticket,selected:picks,...(r.revision!==undefined?{revision:r.revision}:{}),...(paper?{paper}:{})};
        },t('قارن المصادر مع الإحالات','Compare with citations'),()=>{
          if(rev===serial)result.textContent=t('انتهت صلاحية الاختيار. ابحث عن المصادر مجددًا لتحديث المقتطفات.','This selection expired. Find sources again to refresh the excerpts.');
        },[...boxes,...fetchers],v=>{submitting=v});
        const smaller=size=>t('الأدلة '+size+' بايت. قلّل المصادر أو عدد الصفحات للوصول إلى '+contextLimit+' بايت.','Evidence uses '+size+' bytes. Reduce the selection or page range to fit '+contextLimit+' bytes.');
        const update=()=>{
          clearPrice();
          const picks=selected(),n=hosts(picks);
          const bytes=evidence(picks.map(i=>r.items[i])).bytes;
          disagreements.replaceChildren();
          const flags=possibleDisagreements(picks.map(i=>r.items[i]));
          if(flags.length){
            disagreements.append(add('strong',t('أرقام مختلفة تستحق المراجعة. قارن الفترة والنطاق والتعريف قبل الحكم.','Different values to review. Check periods, scope and definitions first.')));
            for(const pair of flags)for(const value of pair){
              const link=add('a',value.domain+' · '+value.date);
              link.href=r.items[picks[value.index]].url;link.target='_blank';link.rel='noreferrer noopener';
              disagreements.append(row(link,add('q',value.quote)));
            }
          }
          transform.disabled=batch||fetching||submitting||!picks.length;
          compare.disabled=batch||fetching||submitting||n<2||picks.length>12||bytes>contextBytes;
          for(const b of fetchers)b.disabled=batch||fetching||submitting;
          for(const b of boxes)b.disabled=batch||fetching||submitting;
          count.textContent=t('المصادر المختارة '+picks.length+' · النطاقات '+n,'Selected sources '+picks.length+' · Domains '+n);
          if(deep.checked&&picks.length){
            const profile=evidenceProfile(picks.map(i=>r.items[i]));
            const parts=[t('نصوص مقروءة ','Passages ')+profile.passages];
            if(profile.abstracts)parts.push(t('ملخصات ','Abstracts ')+profile.abstracts);
            if(profile.metadata)parts.push(t('بيانات فهرس فقط ','Metadata only ')+profile.metadata);
            if(profile.duplicates)parts.push(t('نصوص متكررة ','Duplicate excerpts ')+profile.duplicates);
            parts.push(t('محتوى الويب بالبايت ','Web bytes ')+bytes.toLocaleString()+' / '+contextLimit);
            count.textContent+=' · '+parts.join(' · ');
          }
          if(fetching)count.textContent+=t(' · جاري قراءة الصفحة…',' · Reading page…');
          if(bytes>contextBytes)count.textContent+=' · '+smaller(bytes);
          if(picks.length>12)count.textContent+=t(' · أقصى عدد ١٢',' · Maximum 12');
          if(n<2)count.textContent+=' · '+t('اختر مصدرين من نطاقين مختلفين على الأقل.','Choose at least two distinct domains.');
        };
        const transform=transformButton({value:()=>sourcesText(selected().map(i=>r.items[i])),ar:t(true,false),request,current:()=>rev===serial&&current()});
        result.append(transform,add('small',t('التحويل يشمل مقتطفات المصادر المحددة وروابطها.','Transforms selected excerpts with their source URLs.')));
        for(const b of boxes)b.onchange=update;
        update();
        // Allow time for immediate page fetches. Never submit the query,
        // selections or PDF to the warmup endpoint. A real fetch cancels
        // incompatible preparation through the normal broker path.
        if(prepareTask&&deep.checked&&r.ticket)setTimeout(()=>{
          if(rev===serial&&current()&&result.isConnected&&!document.hidden&&
             !compare.disabled&&!submitting&&!fetching&&!batch&&!r.items.some(x=>x.fetched))
            prepareTask({currentTarget:result},r.ticket);
        },1500);
      }),result);
    }
    const maxTeam=Math.min(roles?.length??0,d.runtime?.maxTeam??roles?.length??0);
    if(ready&&rights.team&&maxTeam>1){
      const box=panel();root.append(box);
      box.append(add('h3','Lord AI Teams'),add('strong',t('فريق لمهمة واحدة','One task, multiple specialists')),
        add('small',t('كل متخصص يراجع الجزء الخاص بيه. في التشغيل المتوازي القائد ينفّذ تخصصه ويدمج النتائج في رد واحد. كل استدعاء بيستهلك من رصيد الباقة.','Each specialist reviews their part. In parallel mode the lead handles their own specialty and combines the findings in one reply. Each call uses your allowance.')));
      const lead=field(box,t('قائد المهمة','Lead specialist'),roles[0][0],roles),others=panel();
      box.append(others);
      const boxes=roles.map(([key,label])=>[key,choice(others,label)]);
      const title=field(box,t('طلب الفريق','Team brief'),'','area');
      // Picking a lead or a role already indicates intent. The preparation
      // is deduplicated per workspace and never includes the brief.
      if(prepareTask)box.addEventListener('focusin',prepareTask);
      const together=d.engine.parallelTeam&&d.runtime?.partLimits?.length?choice(box,t('تشغيل أجزاء مستقلة بالتوازي','Run independent parts in parallel'),true):null;
      const overview=add('small');
      overview.setAttribute('aria-live','polite');
      box.append(overview);
      const settings=panel(),details=new Map();
      if(together){
        box.append(add('small',t('يعمل كل متخصص في جلسة مستقلة. يظهر نوع التنفيذ ووقته لكل دور مع النتيجة. هدف التوكنات استرشادي، وحد طول الرد منفصل.','Each specialist works in an isolated session. Results show the execution method and elapsed time for each role. Token targets are advisory. Reply limits apply separately.')));
        for(const [key,label] of roles){
          const group=add('section','','work-source');
          group.append(add('strong',label));
          const focus=field(group,t('جزء '+label+' الاختياري','Optional focus for '+label),'','text',350);
          const fields=add('div','','suite-row');
          group.append(fields);
          const select=(name,value,limits)=>field(fields,name+' · '+label,String(value),limits.map(n=>[String(n),n.toLocaleString()]));
          const target=select(t('ميزانية التوكنات التقديرية','Estimated token budget'),d.runtime.specialist,d.runtime.partLimits);
          const advice=add('small');group.append(advice);
          let revision=0;
          const reset=()=>{++revision;advice.textContent=''};
          focus.oninput=reset;
          title.addEventListener('input',reset);
          target.onchange=async()=>{
            fieldsForRole.customTarget=true;
            const rev=++revision;
            advice.textContent=t('هدف استرشادي فقط · ','Advisory target only · ')+target.value;
            try{
              const stats=await request('/api/lord',{action:'estimate',channel:'agent',bytes:new TextEncoder().encode(title.value+' '+focus.value).length});
              if(current()&&rev===revision)advice.textContent=t('تقدير تقريبي · ','Estimate · ')+(stats.input+stats.output)+' / '+target.value+t(' توكن، استرشادي فقط',' tokens, advisory only');
            }catch{}
          };
          const output=select(t('أقصى توكنات للرد','Reply token limit'),1024,[256,512,1024,2048,4096]);
          const fieldsForRole={group,focus,target,output,customReply:false,customTarget:false};
          output.onchange=()=>{fieldsForRole.customReply=true};
          details.set(key,fieldsForRole);
        }
        box.append(settings);
      }
      const selected=()=>boxes.filter(([key,b])=>key!==lead.value&&b.checked).map(([k])=>k);
      const parallel=()=>Boolean(together?.checked&&selected().length>1);
      const update=()=>{
        for(const [key,b] of boxes)b.parentNode.hidden=key===lead.value;
        const team=selected(),names=new Map(roles);
        for(const [key,b] of boxes)b.disabled=key!==lead.value&&!b.checked&&team.length>=maxTeam-1;
        overview.textContent=team.length?[
          t('عدد الاستدعاءات المتوقع ','Expected calls ')+(team.length+1),
          team.map(k=>names.get(k)).join(parallel()?' + ':t(' ثم ',' then ')),
          t('الدمج بواسطة ','Synthesis by ')+names.get(lead.value)
        ].join(' · '):t('اختر مشاركًا واحدًا على الأقل بجانب القائد.','Choose at least one specialist alongside the lead.');
        if(!together)return;
        settings.replaceChildren();
        if(!together.checked)return;
        for(const role of [...selected(),lead.value]){
          const {group,focus,output,customReply,target,customTarget}=details.get(role);
          if(!customTarget)target.value=String(role===lead.value?d.runtime.lead:d.runtime.specialist);
          // The lead performs its own specialty and synthesis in one turn.
          if(!customReply)output.value=role===lead.value?'2048':'1024';
          focus.parentNode.hidden=role===lead.value;
          if(role===lead.value)settings.append(add('strong',t('إعدادات القائد','Synthesis settings')));
          settings.append(group);
        }
      };
      if(together)box.append(button(maxTeam===roles.length?t('تجهيز كل التخصصات','Use all specialists'):
        t('استخدم الحد المتاح للفريق','Use available team slots'),()=>{
        together.checked=true;
        let left=maxTeam-1;
        for(const [key,b] of boxes)b.checked=key!==lead.value&&left-- > 0;
        update();title.focus();
      }));
      estimateBox({root:box,add,button,field,tr:t,request,current,read:()=>({
        text:title.value+(together?.checked?' '+selected().map(key=>details.get(key)?.focus.value||'').join(' '):''),
        calls:1+selected().length,channel:'agent',parallel:parallel(),roles:[...selected(),lead.value]})});
      lead.onchange=update;
      for(const [,b] of boxes)b.onchange=update;
      if(together)together.onchange=update;
      update();
      runButton(box,()=>{
        if(!title.value.trim())return title.focus();
        const team=selected();
        if(!team.length){status.textContent=t('اختار متخصص إضافي.','Select another specialist.');return}
        if(team.length+1>maxTeam){status.textContent=t('قلّل عدد المشاركين حسب حد باقتك.','Reduce the number of specialists to fit your plan.');return}
        const parts=together?.checked?[...team,lead.value].map(role=>{
          const spec=details.get(role);
          return {role,focus:role===lead.value?'':spec.focus.value.trim(),limit:d.runtime.partCeiling,output:Number(spec.output.value)};
        }):undefined;
        return {team,parts,role:lead.value,title:title.value};
      },t('شغّل الفريق','Run team'));
    }
    if(rights.memory){
      const box=panel(),results=panel();root.append(box);
      box.append(add('h3',t('بحث الذاكرة','Search memory')),
        button(t('كل المصادر والبحث بالمعنى','All sources and semantic search'),()=>open('memory')));
      const options=[...d.projects.map(p=>['p:'+p.id,t('مشروع','Project')+' · '+p.name]),
        ...(ready?[['platform',t('الوكيل العام','General agent')],...roles]:[])];
      if(!options.length){box.append(button(t('إنشاء مشروع','Create a project'),()=>open('projects')));return}
      const scope=field(box,t('ابحث داخل','Search in'),options[0][0],options);
      const q=field(box,t('كلمات البحث','Search terms'),'','text',200);
      let revision=0;
      scope.onchange=q.oninput=()=>{revision++;results.replaceChildren()};
      box.append(button(t('ابحث في الذاكرة','Search notes'),async()=>{
        if(!q.value.trim())return q.focus();
        const rev=++revision;
        const r=await api({action:'memory',query:q.value,...(scope.value.startsWith('p:')?{project:scope.value.slice(2)}:{role:scope.value})});
        if(revision===rev)results.replaceChildren(...(r.matches.length?r.matches.map(m=>add('p',m,'work-source')):[add('small',t('مفيش نتائج مطابقة','No matches'))]));
      }),results);
    }
  }
  function skill(target,role,id){
    if(!ready||!rights.executeSkills||!['creative-project','diagram-maker','summarize','visualize','spike','skill-creator','python-debugpy','node-inspect-debugger','create-blobster','meme-maker'].includes(id))return;
    const info=add('details'),box=panel();target.append(info);
    info.append(add('summary',t('تشغيل المهارة','Run approved skill')),box);
    box.append(add('small',t('الرد نصّي فقط. لو طلبت الإيقاف أثناء التجهيز، استنى تأكيد التوقف قبل الاستئناف.','Text response only. If you request a stop during preparation, wait for confirmation before resuming.')));
    const title=field(box,t('طلبك للمهارة','Skill instructions'),'','area');
    if(prepareTask)title.addEventListener('focus',prepareTask);
    if(['python-debugpy','node-inspect-debugger'].includes(id))box.append(add('small',t('الصق رسالة الخطأ أو مقتطفًا منزوع الأسرار. تحصل على تشخيص واختبار مقترح دون الاتصال بالعملية.','Paste a redacted error or snippet for diagnosis and a test case. No process attachment.')));
    if(['create-blobster','meme-maker'].includes(id))box.append(add('small',t('اكتب الفكرة والجمهور. تحصل على وصف وتوزيع للنصوص أو الألوان، دون إنشاء صورة أو رفعها.','Describe the idea and audience. Get a written design or captions without creating or uploading an image.')));
    if(id==='skill-creator')box.append(add('small',t('صف المهارة أو ألصق نصًا قصيرًا لمراجعته. تحصل على مسودة فقط دون تثبيت أو تشغيل برامج.','Describe a skill or paste a short guide to review. Draft only. No installation or scripts.')));
    runButton(box,()=>title.value.trim()?{title:title.value,role,skill:id}:title.focus());
    return true;
  }
  function googleCreate(box,call,mail){
    const editor=add('details','','work-source'),form=panel(),review=panel();
    editor.append(add('summary',mail?t('مسودة Gmail جديدة','New Gmail draft'):t('ملف نصي جديد في Drive','New Drive text file')),form,review);
    box.append(editor);
    const name=field(form,mail?t('موضوع المسودة','Draft subject'):t('اسم الملف الجديد','New file name'),'','text',150);
    const body=field(form,t('النص أو نتيجة المهمة','Text or task result'),'','area',12000);
    let version=0;
    name.oninput=body.oninput=()=>{version++;review.replaceChildren()};
    const picker=panel();
    async function tasks(cursor){
      const rev=++version;
      review.replaceChildren();
      const page=await request('/api/agent/runs'+(cursor?'?before='+encodeURIComponent(cursor):''));
      if(!current()||version!==rev)return;
      picker.replaceChildren();
      for(const item of page.items.filter(x=>x.state==='complete')){
        picker.append(button(item.title.slice(0,100),async()=>{
          if(body.value&&!confirm(t('استبدال النص بنتيجة المهمة؟','Replace the text with this result?')))return;
          const stamp=++version;
          review.replaceChildren();
          const job=await request('/api/agent/run?id='+encodeURIComponent(item.id));
          if(!current()||version!==stamp)return;
          if(job.id!==item.id||job.state!=='complete'||typeof job.result!=='string'||!job.result.trim())throw Error('stale');
          body.value=job.result;
          picker.replaceChildren();
          body.focus();
        }));
      }
      if(!picker.childElementCount)picker.append(add('small',t('مفيش مهام مكتملة في الصفحة دي.','No completed tasks on this page.')));
      if(page.next)picker.append(button(t('مهام أقدم','Older tasks'),()=>tasks(page.next)));
    }
    form.append(button(t('اختيار نتيجة مهمة مكتملة','Use a completed task result'),()=>tasks()),picker);
    form.append(button(t('معاينة قبل الحفظ','Preview before saving'),async()=>{
      if(!name.value.trim())return name.focus();
      if(!body.value.trim())return body.focus();
      if(body.value.length>12000||new TextEncoder().encode(body.value).length>24000){
        review.replaceChildren(add('small',t('النص طويل. اختصره قبل الحفظ، بحد ١٢ ألف حرف و٢٤ ألف بايت.','Shorten the text before saving. Limit 12,000 characters and 24,000 bytes.')));
        return;
      }
      const serial=++version;
      review.replaceChildren();
      const r=await call({action:'previewCreate',title:name.value,body:body.value});
      if(serial!==version)return;
      const confirm=button(mail?t('حفظ مسودة دون إرسال','Save unsent draft'):t('إنشاء ملف خاص','Create private file'),async()=>{
        if(serial!==version)return;
        version++;
        form.hidden=true;
        review.replaceChildren(add('small',t('جارٍ الحفظ…','Saving…')));
        try{
          const saved=await call({action:'confirmCreate',approved:true,ticket:r.ticket});
          name.value='';body.value='';
          review.replaceChildren(add('strong',saved?.existing?t('تم التحقق من وجود العنصر السابق في Google دون إنشاء نسخة جديدة.','Verified the existing item in Google. No duplicate created.'):mail?t('حُفظت المسودة في Gmail ولم تُرسل.','Saved to Gmail drafts. No email sent.'):
            t('تم إنشاء الملف في Drive.','File created in Drive.')));
        }catch{
          review.replaceChildren(add('small',t('تعذر تأكيد الحفظ. راجع حسابك في Google قبل المحاولة مجددًا.','Save unconfirmed. Check Google before trying again.')));
        }finally{form.hidden=false}
      },'primary');
      review.replaceChildren(add('strong',r.email),add('strong',r.title),add('pre',r.body,'work-preview'),
        add('small',mail?t('مسودة بدون مستلمين. المعاينة صالحة لخمس دقائق.','No recipients. Preview expires in five minutes.'):
          t('ملف نصي جديد في ملفاتي. المعاينة صالحة لخمس دقائق.','New text file in My Drive. Preview expires in five minutes.')),
        row(confirm,button(t('إلغاء','Cancel'),()=>{version++;review.replaceChildren()})));
    }));
  }
  function connections(compose){
    const directory=connectionDirectory({root,d,field,button,add,row,request,open,current,t,compose,api,runButton});
    const previewsByService=new Map();
    for(const [provider,name,kind] of [['gmail','Gmail'],['drive','Google Drive'],['github','GitHub'],['drive','Google Sheets','sheets'],['drive','Google Docs','docs']]){
      const account=d.accounts?.[provider];
      if(!account)continue;
      const card=add('details','','work-source'),box=panel(),results=panel(),preview=panel();
      const temporary=rights[provider]&&!account.configured&&!account.linked&&sessionOption(d,kind||provider);
      card.append(add('summary',name+' · '+(account.linked?t('متصل','Connected'):account.configured?t('ربط الحساب','Connect'):temporary?t('قراءة مؤقتة','Temporary read'):provider==='github'?t('المستودعات العامة','Public repositories'):t('يحتاج إعداد','Setup required'))),box);
      directory.register(kind||provider,card);
      connectionAccess(box,account,add,t);
      if(kind)box.append(add('small',kind==='sheets'?t('من حساب Drive نفسه. المعاينة بصيغة CSV للورقة الأولى فقط.','Shared Drive connection. Preview the first sheet as CSV.'):t('من حساب Drive نفسه. المعاينة نصية بدون التنسيق.','Shared Drive connection. Plain text preview without formatting.')));
      const call=async data=>{
        try{return await api({...data,provider,...(kind?{kind}:{})})}
        catch(e){
          if(current()&&(data.action==='verify'||['reconnect','identity','access_denied'].includes(e.message)))
            for(const reset of previewsByService.get(provider)??[])reset();
          throw e;
        }
      };
      if(account.linked)box.append(button(t('فصل الحساب محليًا','Disconnect locally'),async()=>{
        if(provider==='drive'&&!confirm(t('فصل Drive وSheets وDocs معًا؟','Disconnect Drive, Sheets and Docs together?')))return;
        await call({action:'disconnect'});await open('links');
      }));
      if(!rights[provider]){box.append(add('small',t('الربط غير متاح في الباقة الحالية.','This connection is disabled for your plan.')));continue}
      if(temporary){
        googleSession({d,id:kind||provider,box,card,current,compose,field,button,add,t});
        continue;
      }
      if(account.linked&&account.configured){
        const indicator=add('small');indicator.setAttribute('role','status');
        const verify=button(t('اختبر الاتصال','Check connection'),async()=>{
          indicator.textContent=t('جاري التحقق…','Checking…');
          try{
            const result=await call({action:'verify'});
            if(!current())return;
            indicator.textContent=provider==='github'?(result.installations?
              t('الاتصال شغال. عدد التثبيتات المتاحة ','Connected. Available installations ')+result.installations:
              t('الحساب متصل. اختار مستودعات للتطبيق عشان تبدأ.','Account connected. Install the app on selected repositories to get started.')):
              (result.create?t('تم التحقق من الحساب. صلاحية الإنشاء مسجلة.','Account verified. Creation permission recorded.'):
              t('اتصال القراءة شغال.','Read access verified.'));
          }catch(e){
            if(current())indicator.textContent=e.message==='reconnect'?t('أعد ربط الحساب لتجديد الصلاحيات.','Reconnect to renew access.'):
              t('تعذر التحقق. راجع التفويض وتفعيل الخدمة.','Could not verify access. Check the grant and service configuration.');
          }
        });
        box.append(row(verify,indicator));
      }
      if(provider==='github'&&account.install){
        const install=add('a',t('اختيار مستودعات GitHub وصلاحياتها','Choose GitHub repositories and permissions'));
        install.href=account.install;install.target='_blank';install.rel='noopener noreferrer';
        box.append(install);
      }
      const upgrade=!kind&&provider!=='github'&&account.linked&&!account.create,mail=provider==='gmail';
      if(account.configured&&(!account.linked||upgrade)){
        const connect=panel();
        const guidance=mail?t('اختياري. اختار نفس الحساب. تفويض Google يشمل إدارة المسودات والإرسال. لورد يحفظ مسودة فقط بعد موافقتك.','Optional. Choose the same account. Google allows managing drafts and sending email. Lord AI only saves a draft after confirmation.'):
          t('اختياري. اختار نفس الحساب للسماح بإنشاء ملفات وإدارة الملفات المرتبطة بالتطبيق.','Optional. Choose the same account to create files and manage files shared with the app.');
        box.append(add('small',upgrade?guidance:provider==='github'?t('راجع صلاحيات GitHub، وبعد الموافقة اكتب كود الربط هنا. نشر التعديلات يحتاج موافقتك لكل مهمة.','Review GitHub permissions and enter the link code here. Publishing changes requires your approval for each task.'):t('للقراءة فقط. بعد الموافقة في المتصفح ارجع هنا واكتب كود الربط.','Read only. Approve in the browser and enter the code here.')),
          button(upgrade?mail?t('تفعيل حفظ المسودات','Enable draft creation'):t('تفعيل إنشاء الملفات','Enable file creation'):t('بدء الربط','Start linking'),async()=>{
            const {url}=await call({action:'connect',...(upgrade?{create:true}:{})});
            const a=add('a',t('افتح صفحة التفويض','Open authorization page'));
            a.href=url;a.target='_blank';a.rel='noopener noreferrer';
            connect.replaceChildren(a);
            const code=field(connect,t('كود الربط','Link code'),'','text',12);
            code.autocomplete='off';code.dataset.linkCode='';
            connect.append(button(t('تأكيد الربط','Confirm link'),async()=>{await call({action:'confirm',receipt:code.value});await open('links')}));
          }),connect);
      }else if(!account.configured)box.append(add('small',t('ربط الحساب يحتاج إعداد التفويض على الخادم.','Account linking needs server configuration.')));
      if(!kind&&account.linked&&account.configured&&account.create&&provider!=='github')googleCreate(box,call,mail);
      if(!account.linked&&provider!=='github')continue;
      const gh=provider==='github';
      const query=field(box,gh?t('المستودع','Repository'):provider==='drive'?t('اسم الملف','File name'):t('بحث البريد','Search mail'),'','text',180);
      if(gh)query.placeholder='owner/repository';
      if(gh&&account.linked&&rights.coding&&ready&&d.engine.repository){
        const task=panel();
        task.append(add('strong',t('العمل على مستودع','Work on a repository')),
          add('small',t('اختار مستودع عندك صلاحية تعديله. هيقدر مساعد البرمجة يقرأ ملفات المشروع ويجهّز تغييرات تراجعها قبل فتح طلب دمج.','Choose a writable repository. The coding assistant can inspect files and stage edits for your review before a pull request.')));
        const instruction=field(task,t('المطلوب في المشروع','Repository task'),'','area');
        runButton(task,()=>{
          if(!query.value.trim()){query.focus();return}
          if(!instruction.value.trim()){instruction.focus();return}
          return {role:'coding',repository:query.value.trim(),title:instruction.value};
        },t('تشغيل على المستودع','Start repository task'));
        box.append(task);
      }
      let seq=0;
      const clearPreview=()=>{seq++;results.replaceChildren();preview.replaceChildren()};
      if(!previewsByService.has(provider))previewsByService.set(provider,[]);
      previewsByService.get(provider).push(clearPreview);
      query.oninput=clearPreview;
      card.addEventListener('toggle',()=>{if(!card.open)clearPreview()});
      async function load(action,id,installation,page=1){
        const rev=++seq;
        const r=await call({action,id,query:query.value,repo:query.value.trim(),...(action==='list'&&gh?{installation,page}:{})});
        if(rev!==seq||!current()||!card.open)return;
        preview.replaceChildren();
        if(r.items){
          results.replaceChildren();
          if(gh&&action==='browse'&&id)results.append(button(t('رجوع للمجلد السابق','Parent directory'),()=>load('browse',id.split('/').slice(0,-1).join('/'))));
          if(r.installations)results.append(add('small',r.items.length?t('اختر حساب التثبيت','Select the installation account'):t('لم نجد تثبيتًا نشطًا هنا. راجع اختيار المستودعات.','No active installation here. Check your repository selection.')));
          else if(!r.items.length)results.append(add('small',t('مفيش نتائج','No results')));
          for(const item of r.items)results.append(button((item.directory?'▸ ':'')+item.name,()=>{
            if(gh&&r.installations)return load('list',undefined,item.installation);
            if(gh&&action==='list'){query.value=item.id;preview.replaceChildren();return load('browse')}
            return load(item.directory?'browse':'read',item.id);
          }));
          if(gh&&action==='list'){
            if(installation)results.append(button(t('رجوع للحسابات','Back to accounts'),()=>load('list')));
            if(page>1)results.append(button(t('السابق','Previous'),()=>load('list',undefined,installation,page-1)));
            if(r.more)results.append(button(t('التالي','Next'),()=>load('list',undefined,installation,page+1)));
          }
          return;
        }
        preview.append(add('strong',r.name),add('pre',r.content,'work-preview'));
        if(r.partial)preview.append(add('small',t('المتاح مقتطف فقط.','Only an excerpt is available.')));
        if(!ready||gh&&!rights.coding)return;
        preview.append(add('small',t('هتُحفظ النسخة المعروضة مع المهمة ويتحلل محتواها. فصل الحساب لا يحذف النسخة.','The visible copy will be saved with the task for analysis and kept after disconnecting.')));
        const title=field(preview,t('المطلوب','Instructions'),gh?t('راجع الملف واقترح تعديلات بصيغة unified diff واختبارات.','Review this file and propose a unified diff and tests.'):t('لخص المحتوى وحدد أهم نقاط المتابعة.','Summarize the content and identify follow-ups.'),'area');
        runButton(preview,()=>({ticket:r.ticket,role:gh?'coding':'platform',title:title.value}),t('إرفاق وتشغيل','Attach and run'));
      }
      if(account.linked)box.append(button(gh?t('اختيار مستودع','Select repository'):t('بحث','Search'),()=>load('list')));
      if(gh)box.append(button(t('تصفح الكود','Browse code'),()=>load('browse')));
      box.append(results,preview);
    }
    directory.finish();
  }
  return {explore,connections,skill};
}
