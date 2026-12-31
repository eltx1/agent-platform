import {runtimePanel} from './runtime-policy.js';
// All rates, including optional long tiers, come from supplied evidence.
// Cache reads and writes are disjoint portions of total input.
export function compareRequest(reference,{input,cached,write30=0,write12=0,output}){
 const ordinary=input-cached-write30-write12;
 if(ordinary<0||![input,cached,write30,write12,output].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=10000000))return null;
 return reference.rates.map(rate=>{
   const long=rate.threshold!=null&&input>rate.threshold,prices=long?rate.long:rate;
   let usd=0;
   for(const [k,n] of Object.entries({input:ordinary,cached,write30,write12,output})){
     if(!n)continue;
     if(!Number.isFinite(prices?.[k])||prices[k]<0)return {route:rate.route,usd:null,long};
     usd+=prices[k]*n;
   }
   return {route:rate.route,usd:usd/1e6,long};
 });
}

import {financePanel} from './finance-center.js';
import {benchmarkLab} from './benchmark-lab.js';
import {qualityPanel} from './quality-center.js';
export async function aiAdmin({root,request,tr,notify,active,openTariffs},month=''){
 const q='/api/admin/ai',d=await request(q+'?month='+encodeURIComponent(month));
 if(!active())return;
 function el(tag,text,cls){
   const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;
 }
 const box=el('div',null,'ai-box'),stats=el('div',null,'ai-stats');
 root.replaceChildren(box);
 const reload=(m=d.month,openTariffs=false)=>aiAdmin({root,request,tr,notify,active,openTariffs},m);
 const date=el('input');date.type='month';date.value=d.month;date.setAttribute('aria-label',tr('الشهر','Month'));
 date.onchange=()=>reload(date.value).catch(()=>notify(tr('تعذر تحميل التقرير','Report unavailable')));
 box.append(date,stats);
 const money=n=>new Intl.NumberFormat('en',{style:'currency',currency:'USD',maximumFractionDigits:10}).format(n);
 const displayCost=(cost,calls,unknown)=>{
   if(calls>0&&unknown===calls)return tr('التكلفة غير معروفة','Cost unknown');
   const value=money((cost??0)/1e6);
   return unknown>0?value+tr(' محسوبة فقط',' priced portion only'):value;
 };
 const t=d.totals;
 const totalCalls=d.usage.reduce((sum,line)=>sum+line.calls,0);
 const f=d.financials||{},invoice=f.basis==='invoice',pending=tr('غير مكتمل','Pending');
 const marginLabel=invoice?tr('هامش الفاتورة','Invoice margin'):f.complete?tr('هامش تقديري','Estimated margin'):tr('الهامش الجزئي','Partial margin');
 const margin=value=>f.complete&&!f.missingFees&&!invoice&&value!=null?money(value/1e6):'—';
 const tiles=[
   [tr('صافي الإيراد المسجل','Net recorded revenue'),money(t.income/100)],
   [tr('مصروفات إضافية','Other expenses'),money(t.expense/100)],
   [invoice?tr('فواتير النماذج','Model invoices'):tr('تكلفة الاستخدام المحسوبة','Metered cost'),invoice?money(f.cost/1e6):displayCost(t.costs,totalCalls,t.unpriced)],
   [marginLabel,f.margin==null?pending:money(f.margin/1e6)]
 ];
 for(const [label,value] of tiles){
   const tile=el('div',label);tile.append(el('strong',value));stats.append(tile);
 }
 box.append(el('p',tr('الشهر بتوقيت UTC. طلبات مسعّرة ','UTC month. Priced calls ')+(totalCalls-t.unpriced)+' / '+totalCalls+
   tr(' · تكاليف مطابقة من OmniRoute ',' · Matched OmniRoute costs ')+d.usage.reduce((n,x)=>n+(x.omni||0),0)+
   tr(' · مهام بدون قياس ',' · Unmetered tasks ')+t.tasks+tr(' · إيصالات بلا قيد ',' · Unmatched receipts ')+(f.missing??0)+
   tr(' · قياسات قديمة مقربة ',' · Legacy rounded calls ')+(f.legacy??0),'muted'));
 if(f.missingFees)box.append(el('p',tr('الهامش في انتظار رسوم الدفع. راجع مطابقة كشف الشهر. عدد الدفعات الناقصة ','Margin awaits payment fees. Open monthly statement reconciliation. Missing payments ')+f.missingFees,'attention'));
 else if(f.margin==null)box.append(el('p',tr('الهامش محجوب لحين اكتمال التسعير والقياس أو تسجيل إجمالي الفواتير بعد نهاية الشهر.','Margin is pending complete pricing and usage or a closed-month invoice total.'),'attention'));
 if(invoice)box.append(el('p',tr('إجمالي الفواتير يحل محل تكلفة التوكنات لهذا الشهر. لا يوزّع على الأيام والباقات.','Invoices replace the monthly token cost. No allocation to individual days or plans.')));
 function section(title,open=false){
   const detail=el('details');detail.open=open;detail.append(el('summary',title));box.append(detail);return detail;
 }
 const forecast=d.forecast;
 if(forecast&&t.unpriced>0&&!invoice){
   const estimate=section(tr('توقعات تكلفة الموديلات','Model cost forecast'),true);
   estimate.append(el('p',tr('تقديرات الراوتر ','Router quotes ')+forecast.quoted+
     tr(' · تقديرات من تعريفة الاتصال ',' · Connection tariff estimates ')+(forecast.repriced||0)+
     tr(' · بدون سعر أو تقدير ',' · No rate or estimate ')+forecast.unknown));
   if(forecast.routerCost!=null)estimate.append(el('p',tr('مجموع تقديرات الراوتر ','Router quote subtotal ')+money(forecast.routerCost/1e6)));
   if(forecast.tariffCost!=null)estimate.append(el('p',tr('مجموع تقديرات التعريفة ','Connection estimate subtotal ')+money(forecast.tariffCost/1e6)));
   if(forecast.cost!=null){
     estimate.append(el('strong',tr('إجمالي التكلفة المتوقع ','Projected model cost ')+money(forecast.cost/1e6)+
       tr(' · الهامش المتوقع ',' · Projected margin ')+(forecast.margin==null?pending:money(forecast.margin/1e6))));
   }
   estimate.append(el('p',tr('نستخدم التقدير مرة واحدة للطلب اللي ملوش سعر مسجّل. الإجمالي المتوقع يحتاج كل الإيصالات والتكاليف. التقدير لا يغيّر الرصيد أو الفواتير.',
    'Each estimate fills one missing rate. Projections require complete receipts and cost coverage. Estimates never change balances or invoices.'),'muted'));
 }
 financePanel({box,request,tr,notify,active,month:d.month,models:d.models,reload});
 qualityPanel({section,el,tr,request,active,report:d,reload,openTariffs});
 runtimePanel({section,el,tr,request,active});
 benchmarkLab({section,el,tr,request,active,lab:d.catalogAudit?.lab});
 const timing=section(tr('سرعة أول نص في الشات','Time to first chat text'),true);
 const timings=el('div',null,'ai-stats'),seconds=x=>x==null?'—':(x/1000).toFixed(2)+(tr(' ث',' s'));
 for(const row of d.performance||[]){
   const name=row.prepared===null?tr('كل الردود','All replies'):row.prepared?tr('جاهز قبل الإرسال','Prepared before send'):tr('بدون تأكيد الجاهزية','Unconfirmed preparation');
   const tile=el('div',name);
   tile.append(el('strong',seconds(row.median)),el('small','P95 · '+seconds(row.p95)+' · '+row.count+tr(' رد',' replies')));
   if(row.paired)tile.append(el('small',tr('قبل حجز التوكنات ','Before reservation ')+seconds(row.beforeRelay)+
     tr(' · بعد الحجز حتى أول نص ',' · Reservation to first text ')+seconds(row.afterRelay)+' · n='+row.paired));
   if(row.ingressCount)tile.append(el('small',tr('أول نص وصل من المحرك ','First text from execution engine ')+seconds(row.firstGatewayText)+
     tr(' · حتى خرج النص من الخادم ',' · Then to server output ')+seconds(row.gatewayToServerOutput)+' · n='+row.ingressCount));
   timings.append(tile);
 }
 timing.append(timings,el('small',tr('الوسيط والـ P95 لزمن أول نص من الخادم للردود المكتملة. لا يشمل زمن الشبكة لجهاز المستخدم.','Median and P95 for completed replies, measured to the first text on the server. Client network time is excluded.')));
 const daily=section(tr('الاستهلاك والتكلفة اليومية','Daily usage and cost'),true);
 daily.append(el('p',tr('استدعاءات تقديرية بدون خصم ','Estimated calls excluded from billing ')+(d.estimates??0)+tr(' · حجوزات مفتوحة ',' · Open holds ')+(d.held??0)+tr(' · بدون إيصال نهائي ',' · Missing receipts ')+(d.unconfirmed??0),'muted'));
 const table=el('table'),scroll=el('div',null,'cost-scroll');
 const add=(cells,kind='td')=>{const row=el('tr');for(const value of cells)row.append(el(kind,value));table.append(row)};
 add([tr('التاريخ','Date'),tr('استدعاءات','Calls'),tr('توكنات مقاسة','Measured tokens'),tr('غير مسعّرة','Unpriced'),tr('التكلفة','Cost'),tr('الهامش الجزئي','Partial margin')],'th');
 for(const x of d.days||[])add([x.day,x.calls,x.tokens.toLocaleString(),x.unknown,displayCost(x.cost,x.calls,x.unknown),margin(x.margin)]);
 if(d.days?.length){scroll.append(table);daily.append(scroll)}else daily.append(el('p',tr('لا توجد عمليات مسجّلة في الشهر ده.','No activity recorded for this month.')));
 const links=section(tr('إعداد الربط الخارجي','Integration setup'),true);
 for(const [id,name] of [['gmail','Gmail'],['drive','Drive'],['github','GitHub']]){
   const row=el('div',null,'source-health');
   row.append(el('strong',name),el('span',d.connections?.[id]?tr('بيانات الربط موجودة','Credentials configured'):tr('الإعداد ناقص','Missing configuration')));
   links.append(row);
 }
 for(const [path,label] of [['google',tr('إعداد Gmail وDrive للمنصة','Set up Gmail and Drive for Lord AI')],['github',tr('إعداد ربط GitHub للمنصة','Set up GitHub for Lord AI')]]){
   const row=el('div',null,'source-health'),link=el('a',label);
   link.href='/api/admin/'+path+'-setup';row.append(link);links.append(row);
 }
 links.append(el('small',tr('تفعيل الحساب واختبار الأذونات يتمان من أدوات العمل لكل مستخدم.','Link and verify each account from Work tools.')));
 const creative=section(tr('المحادثة الصوتية وتوليد الصور والفيديو','Voice chat, images and video'));
 creative.addEventListener('toggle',async()=>{
   if(!creative.open||creative.dataset.loaded)return;
   creative.dataset.loaded='1';
   try{
     const {creativeAdmin}=await import('./creative.js');
     if(active()&&creative.isConnected)await creativeAdmin({root:creative,tr,request,notify,active});
   }catch{delete creative.dataset.loaded;notify(tr('تعذر تحميل إعدادات الوسائط','Media settings unavailable'))}
 });
 const engine=section(tr('محرك OpenClaw وصلاحيات الإيجنت','OpenClaw and agent permissions'));
 engine.addEventListener('toggle',async()=>{
   if(!engine.open||engine.dataset.started)return;
   engine.dataset.started='1';
   try{
     const {engineAdmin}=await import('./engine-panel.js');
     if(active()&&engine.isConnected)await engineAdmin({root:engine,request,tr,active});
   }catch{delete engine.dataset.started;notify(tr('تعذر تحميل إعدادات المحرك','Engine settings unavailable'))}
 });
 function edit(parent,action,fields,extra={}){
   const form=el('form'),values={};
   for(const [key,label,value,type='text',fixed=false] of fields){
     const wrap=el('label',label);
     const node=el(Array.isArray(type)?'select':'input');
     node.setAttribute('aria-label',label);
     if(action==='model'&&key==='route'&&!fixed){node.setAttribute('list','gateway-route-choices');node.autocomplete='off'}
     if(Array.isArray(type)){for(const v of type)node.add(new Option(v,v))}
     else node.type=type;
     if(type==='checkbox')node.checked=!!value;
     else {node.value=value??'';node.required=type!=='number';node.readOnly=fixed}
     if(type==='number'){node.min=0;node.step=action==='model'?'0.0001':'0.01'}
     values[key]=()=>type==='checkbox'?node.checked:type==='number'?node.value===''?null:action==='model'?Math.round(Number(node.value)*10000)/100:Math.round(Number(node.value)*100):node.value.trim();
     wrap.append(node);form.append(wrap);
   }
   const save=el('button',tr('حفظ','Save'));save.type='submit';form.append(save);parent.append(form);
   form.onsubmit=async event=>{
     event.preventDefault();if(save.disabled||!active())return;
     const payload={action,version:d.version,...extra};
     for(const [k,read] of Object.entries(values))payload[k]=read();
     if(action==='invoice'&&payload.cents==null&&!f.invoice?.note)return;
     const warning=action==='invoice'?(payload.cents==null?tr('إلغاء تسوية الفواتير لشهر ','Clear the invoice total for '):
        tr('استبدال تكلفة النماذج للشهر بإجمالي ','Use total model invoices of ')+money(payload.cents/100)+' · ')+d.month+'?':tr('تأكيد حفظ التغيير؟','Save this change?');
     if(!confirm(warning))return;
     save.disabled=true;
     try{await request(q,payload);await reload();notify(tr('تم الحفظ','Saved'))}
     catch{notify(tr('راجع القيم وحدّث الصفحة قبل إعادة المحاولة','Check the values and refresh before retrying'))}
     finally{save.disabled=false}
   };
 }
 const settlement=section(tr('تسوية فواتير النماذج','Reconcile model invoices'));
 settlement.append(el('p',tr('سجّل مجموع فواتير كل مزوّدي النماذج لشهر مغلق مرة واحدة. لا تسجّل المبالغ نفسها ضمن المصروفات. اترك المبلغ فارغًا لإلغاء تسوية سابقة.','For a closed month enter the combined model bill from all providers. Do not duplicate it in expenses. Clear the amount to reverse a reconciliation.')));
 if(f.invoice)settlement.append(el('p',[d.month,f.invoice.cents==null?tr('ملغاة','Reversed'):money(f.invoice.cents/100),f.invoice.note].join(' · ')));
 if(f.closed)edit(settlement,'invoice',[
   ['cents',tr('إجمالي الفواتير بالدولار','Total invoices in USD'),invoice?f.invoice.cents/100:null,'number'],
   ['note',tr('مرجع التسوية','Reconciliation reference'),'']
 ],{month:d.month,confirm:true});
 else settlement.append(el('small',tr('متاح بعد إغلاق الشهر بتوقيت UTC.','Available once the UTC month ends.')));
 const finance=section(tr('الهامش حسب الباقة','Margin by plan'));
 const planName=code=>code||tr('عام أو غير موزع','General or unallocated');
 finance.append(el('p',tr('لا توزّع المصروفات العامة على الباقات تلقائيًا.','Shared expenses remain in the general row.')));
 for(const p of d.plans){
   const card=el('article',null,'ai-plan-line');
   card.append(el('strong',planName(p.plan)));
   const planCalls=d.usage.reduce((sum,line)=>sum+(line.plan===p.plan?line.calls:0),0);
   for(const [name,amount] of [[tr('المتحصلات','Receipts'),p.income/100],[tr('المرتجعات','Refunds'),p.refund/100],[tr('المصروفات','Expenses'),p.expense/100],[tr('تكلفة الاستخدام','Usage cost'),null], [tr('الهامش الجزئي','Partial margin'),margin(p.margin)]]){
     card.append(el('span',name+' '+(amount===null?displayCost(p.costs,planCalls,p.unknown):typeof amount==='string'?amount:money(amount))));
   }
   if(p.unknown)card.append(el('small',p.unknown+tr(' طلب غير مسعر',' unpriced calls')));
   finance.append(card);
 }
 function metricTable(caption,metrics,titles){
   const wrap=el('div',null,'cost-scroll'),table=el('table');
   table.append(el('caption',caption));
   function line(values,tag='td'){
     const row=el('tr');
     for(const value of values)row.append(el(tag,value));
     table.append(row);
   }
   line([tr('القياس','Metric'),tr('العينات','Samples'),'P50','P95'],'th');
   for(const [key,label] of Object.entries(titles)){
     const sample=metrics[key];
     const unit=key==='toolBytes'?tr(' بايت',' B'):tr(' مللي ثانية',' ms');
     const format=value=>value==null?'—':value.toLocaleString()+unit;
     line([tr(...label),sample.count,format(sample.median),format(sample.p95)]);
   }
   wrap.append(table);
   return wrap;
 }
 if(d.modelPerformance){
   const price=new Intl.NumberFormat('en',{style:'currency',currency:'USD',maximumFractionDigits:9});
   const panel=section(tr('أداء الموديلات · آخر ١٤ يوم','Model performance · last 14 days'),true);
   panel.append(el('small',tr('من الاستخدام الفعلي. التقييم مرتبط بالنوع والقناة. الشرطة تعني غياب القياس. ≈ مطابقة عدادات مبدئية، لا تؤثر في التوجيه.','Live receipts by task and channel. A dash means missing evidence. ≈ marks provisional counter matches, excluded from routing adjustments.')));
   const wrap=el('div',null,'cost-scroll'),table=el('table');
   const line=(values,tag='td')=>{
     const row=el('tr');
     for(const value of values)row.append(el(tag,value));
     table.append(row);
   };
   line([tr('المودل','Model'),tr('القناة','Channel'),tr('المهمة','Task'),tr('الطلبات','Calls'),tr('أول رد','First token'),
     tr('توكن/ث','Tokens/s'),tr('الأدوات','Tools'),tr('صفحات مثبتة','Verified pages'),tr('الإتمام','Completed'),tr('قبل الإصلاح','First pass'),
     tr('توكن','Tokens'),tr('تكلفة الاستدعاءات المغطاة','Covered call USD'),tr('مسعّر / راوتر / تعريفة','Priced / router / tariff'),tr('تكلفة النجاح','USD / success'),tr('الفشل','Failures'),tr('تحويلات واردة','Fallback hops'),
     tr('تقليص السياق','Context saved'),tr('خصم بالنقاط','Penalty')],'th');
   const fraction=(x,n)=>n?x+'/'+n+' ('+Math.round(100*x/n)+'%)':'—';
   for(const r of d.modelPerformance){
     line([r.model,r.channel,r.kind,r.calls+(r.provisional?' (≈'+r.provisional+')':''),r.firstMs==null?'—':r.firstMs+' ms',r.tps?.toFixed(1)??'—',
       fraction(r.ok,r.ok+r.bad),r.pages||'—',fraction(r.completed,r.tasks),fraction(r.accurate,r.checked),
       r.metered?r.tokens.toLocaleString():'—',r.callUSD==null?'—':money(r.callUSD),[r.pricedCalls,r.quotedCalls,r.tariffCalls].join(' / '),
       r.cost==null?'—':price.format(r.cost)+' · n='+r.priced,
       r.failures,r.fallbacks,r.saved.toLocaleString()+' B',r.penalty?'−'+r.penalty:'—']);
   }
   if(d.modelCoverage){
     const x=d.modelCoverage,f=d.catalogAudit?.facts;
     panel.append(el('p',tr('استدعاءات معروفة المودل ','Attributed calls ')+x.attributed+'/'+x.total+
       tr(' · من سجلات الراوتر ',' · Reconciled ')+x.reconciled+
       (f?tr(' · سجلات الراوتر المؤهلة آخر ٣٠ دقيقة ',' · Router records in 30 min ')+f.identified+'/'+f.logged+
          tr(' · ربط بالجلسة ',' · Session records ')+f.history+tr(' · عدادات ',' · Usage ')+f.usage:'')));
   }
   if(d.modelPerformance.length){wrap.append(table);panel.append(wrap)}
   else panel.append(el('p',tr('بانتظار أول إيصال موثوق.','Awaiting the first attributed receipt.')));
   panel.append(el('small',tr('تكلفة الاستدعاءات تخص الموديل المنفّذ وتشمل التقديرات المتاحة. متوسط تكلفة النجاح يشمل كل خطوات المهمة المغطاة والمراجعة. نتيجة الفريق للقائد. التحويلات قبل وصول الطلب للمودل.','Call totals cover the serving model and include available estimates. Mean cost per success includes all steps and reviews with full coverage. Team outcomes belong to the lead. Hops precede the serving model.')));
 }
 if(d.catalogAudit?.benchmarks?.length){
   const panel=section(tr('اختبارات الموديلات الدورية','Scheduled model benchmarks'));
   const wrap=el('div',null,'cost-scroll'),table=el('table');
   const kinds=['simple','reasoning','coding','browser','document','json','review','summary','light'];
   const line=(values,tag='td')=>{const r=el('tr');for(const v of values)r.append(el(tag,v));table.append(r)};
   line([tr('المودل','Model'),tr('المجموعة','Pool'),...(tr('عربي','en')==='en'?kinds:['بسيط','استدلال','برمجة','تصفح','مستند','JSON','مراجعة','تلخيص','خفيف'])],'th');
   for(const m of d.catalogAudit.benchmarks){
     line([m.model,[m.chat?'Chat':'',m.agent?'Agent':''].filter(Boolean).join(' + '),...kinds.map(k=>{
       const [score,n,retry]=m.grades[k]??[];
       return (n?score+'% ×'+n:'—')+(retry?' ↻ '+(m.retries?.[k]??''):'');
     })]);
   }
   wrap.append(table);
   panel.append(el('small',tr('متوسط اختبارات قصيرة خلال ١٥ يومًا × عدد العينات. ↻ إعادة محاولة. غياب القياس لا يعني رسوبًا.','Short probes over 15 days × sample count. ↻ Retry pending. Missing evidence is not a failing grade.')),wrap);
 }
 if(d.catalogAudit){
   const a=d.catalogAudit, box=section(tr('فحص الكومبوهات','Catalog audit'));
   box.append(el('p',new Date(a.at).toISOString()+' · Chat '+a.chat+' · Agent '+a.agent),
     el('p','Antigravity · '+tr('المحذوف','Removed')+' · Chat '+a.removedChat+' · Agent '+a.removedAgent+' · '+tr('حسابات','Accounts')+' '+a.removedAccounts),
     el('p',tr('المتبقي في المجموعات','Remaining across pools')+' '+a.remaining+' · '+tr('حسابات متصلة','Connected accounts')+' '+a.connected));
 }
 if(d.router){
   const router=section(tr('أداء OmniRoute حسب القناة','OmniRoute performance by channel'));
   const labels={
     queueMs:['انتظار بوابة الطلبات','Relay queue'],policyMs:['التحقق وتجهيز الطلب','Policy and request setup'],
     headerMs:['وصول الترويسات','Response headers'],firstMs:['أول نص أو أول جزء من طلب أداة','First output or tool fragment'],
     completeMs:['اكتمال رد الموجّه','Router completion'],toolBytes:['حجم تعريفات الأدوات المُرسلة','Tool definitions sent']
   };
   router.append(el('p',tr('القياسات مرتبطة بإيصالات الشهر المختار. يبدأ حساب أزمنة الرد الثلاثة من الإرسال إلى OmniRoute. في الرد غير المتدفق يُقاس أول خرج بعد قراءة الرد كاملًا.','Samples follow receipts in the selected month. All three response times start at dispatch to OmniRoute. For non-streaming calls, first output is measured after reading the full response.')));
   if(!d.router.length)router.append(el('p',tr('لا توجد قياسات للموجّه في هذا الشهر.','No router samples this month.')));
   const price=new Intl.NumberFormat('en',{style:'currency',currency:'USD',maximumFractionDigits:9});
   for(const item of d.router){
     const channel=item.channel==='chat'?tr('الشات','Chat'):item.channel==='vision'?tr('قراءة الصور','Vision'):tr('الإيجنت','Agent');
     const versions=item.versions.map(x=>x.version+' × '+x.count).join(' · ')||'—';
     router.append(metricTable(channel+' · n='+item.count,item.metrics,labels));
     router.append(el('p',[tr('إشارة كومبو في الرد ','Combo signal ')+item.combo+'/'+item.count,
       tr('إصدارات الموجّه ','Router builds ')+versions].join(' · ')));
     router.append(el('p',[tr('تقدير OmniRoute ','OmniRoute estimate ')+(item.nanoUSD==null?'—':price.format(item.nanoUSD/1e9)),
       tr('طلبات لها تقدير ','Calls with estimates ')+item.estimatedCalls+'/'+item.count].join(' · ')));
   }
   router.append(el('small',tr('قد يغيب مؤشر الكومبو حتى مع استخدامه. تقديرات الموجّه منفصلة عن الفواتير والهامش.','Combo signals may be missing. Router estimates are excluded from billing and margin.')));
 }
 if('boots' in d){
   const boot=section(tr('تشغيل البيئة بعد الخمول','Workspace cold starts'));
   const b=d.boots;
   boot.append(el('p',tr('آخر ٦٤ محاولة بحد أقصى منذ إعادة تشغيل خدمة البيئات، بغض النظر عن الشهر. الأزمنة تخص المحاولات الجاهزة فقط.','Up to 64 latest attempts since the broker restarted, independent of the selected month. Durations cover ready workspaces only.')));
   if(!b)boot.append(el('p',tr('لا توجد قياسات بدء متاحة حاليًا.','No startup measurements available.')));
   else{
     const caption=[tr('جاهز ','Ready ')+b.ready,tr('تعذّر التشغيل ','Failed ')+b.failed].join(' · ');
     boot.append(metricTable(caption,b.metrics,{
       retire_ms:['إيقاف البيئة السابقة','Prior workspace shutdown'],
       scope_change_ms:['منها عند تغيير الصلاحيات','Of which, changed permissions'],
       admission_ms:['انتظار السعة','Capacity wait'],launch_ms:['من الفحص حتى الجاهزية','Preflight through readiness'],
       preflight_ms:['الفحص الأولي','Preflight'],volumes_ms:['تجهيز التخزين','Storage'],network_ms:['تجهيز الشبكة','Network'],
       container_ms:['تشغيل الحاوية','Container'],verify_ms:['التحقق','Verification'],gateway_ms:['انتظار جاهزية OpenClaw','OpenClaw readiness'],
       total_ms:['وقت التشغيل الكامل','Total startup']
     }));
   }
 }
 if(d.stages){
   const view=section(tr('مراحل التنفيذ','Execution stages'),true);
   const titles={'agent.dispatch':['تجهيز الطلب','Claim to dispatch'],'agent.execution':['من الطابور لأول طلب للنموذج (تراكمي)','Queue to model admission (cumulative)'],
     'agent.beforeModel':['من الإرسال لقبول أول طلب للنموذج','Dispatch to first model admission'],
     'agent.inference':['من أول طلب للنتيجة','Admission to result'],'agent.checks':['فحص المخرجات','Result checks'],'agent.queue':['انتظار العامل','Queue wait'],'agent.start':['تشغيل الإيجنت حتى أول طلب','Start to first admission'],'agent.attempt':['المحاولة حتى تغيير الحالة','Attempt to next state'],
     'relay.chat':['طلب الشات حتى الإيصال','Chat reservation to receipt'],'relay.agent':['طلب الإيجنت حتى الإيصال','Agent reservation to receipt'],
     'relay.vision':['طلب قراءة الصور حتى الإيصال','Vision reservation to receipt'],
     'prepare.agent':['تجهيز المهمة','Prepare agent'],'prepare.chat':['تجهيز الشات','Prepare chat'],'prepare.voice':['تجهيز الصوت','Prepare voice'],
     'research.native':['بحث OpenClaw','OpenClaw search'],'research.brave':['بحث Brave','Brave search'],
     'research.parallel':['بحث Parallel','Parallel search'],'research.wiki':['بحث الموسوعة','Wikipedia search'],
     'research.crossref':['فهرس Crossref','Crossref'],'research.datacite':['فهرس DataCite','DataCite'],'research.pmc':['فهرس Europe PMC','Europe PMC'],
     'voice.open':['فتح الاتصال الصوتي','Open voice connection'],python:['تشغيل بايثون','Python'],research:['جمع المصادر','Research'],lookup:['بحث أو قراءة','Lookup'],enrich:['استخراج الصفحة','Fetch page'],recall:['استدعاء الذاكرة','Memory recall']};
   view.append(el('small',tr('قياسات التشغيل ٣٠ يومًا حسب الشهر المختار. قياسات الإيصالات والأحداث من السجل، وبعض المراحل متداخلة.','Operation samples retained for 30 days. Ledger and event timings follow the selected month. Stages can overlap.')));
   for(const r of d.stages)view.append(el('p',[titles[r.stage]?tr(...titles[r.stage]):r.stage,'n='+r.count,'p50 '+seconds(r.median),'p95 '+seconds(r.p95),tr('فشل أو تخطٍّ ','Failed or skipped ')+r.failed].join(' · ')));
   const audit=section(tr('مقارنة مسارات الشات والإيجنت','Chat and agent routing audit'),true);
   const status=ok=>ok==null?tr('بيانات غير كافية','Insufficient data'):ok?tr('منفصلة','Distinct'):tr('تداخل','Overlap');
   for(const x of d.routingAudit){
     const item=el('article');
     item.append(el('strong',[x.plan,'Chat '+(x.chat||'—'),'Agent '+(x.agent||'—'),tr('الإعداد ','Configured ')+status(x.configured),tr('إيصالات الشهر ','Month receipts ')+status(x.observed)].join(' · ')));
     for(const [label,stats] of [[tr('آخر ساعة','Last hour'),x.hour],[tr('آخر ٢٤ ساعة','Last 24 hours'),x.day]]){
       if(!stats)continue;
       item.append(el('p',[label,status(stats.distinct),'Chat × '+stats.chat,'Agent × '+stats.agent,
         tr('مختلفة عن إعداد الباقة ','Off current plan route ')+(stats.different??'—')].join(' · ')));
     }
     audit.append(item);
   }
   audit.append(el('small',tr('آخر ساعة وآخر ٢٤ ساعة من الوقت الحالي، حتى عند اختيار شهر سابق. اختلاف المسار قد يكون استثناءً مسموحًا به.','Live windows run back from now regardless of the selected month. An account override can intentionally differ from its plan.')));
   audit.append(el('small',tr('تشمل الإيصالات الاستثناءات وتغييرات الشهر. لا تكشف الأسماء المستعارة المزوّد النهائي.','Receipts include overrides and changes during the month. Aliases do not identify the final upstream model.')));
 }
 const unpriced=section(tr('مسارات بتكلفة غير معروفة','Routes with unknown cost'),t.unpriced>0);
 const grouped=new Map();
 for(const x of d.usage){
   if(!x.unpriced)continue;
   const key=JSON.stringify([x.provider,x.route]);
   const row=grouped.get(key)||{provider:x.provider,route:x.route,count:0,quoted:0,nanoUSD:0,repriced:0,tariffCost:0};
   row.count+=x.unpriced;row.quoted+=x.quoted||0;row.nanoUSD+=x.quoteNanoUSD||0;
   row.repriced+=x.repriced||0;row.tariffCost+=x.tariffCost||0;grouped.set(key,row);
 }
 if(grouped.size){
   unpriced.append(el('p',tr(
     'راجع سعر الإدخال والإخراج الفعلي للمسار، وتقسيم التوكنات في الإيصال. المسار المجمّع مش لازم يكون له سعر واحد. حفظ سعر جديد مش هيغيّر التكلفة المسجّلة للطلبات القديمة.',
     'Check the actual input and output rates and the usage split. A routed alias may not have a single price. Saving a new rate does not reprice past calls.')));
   for(const row of [...grouped.values()].sort((a,b)=>b.count-a.count)){
     const config=d.models.find(m=>m.route===row.route&&m.provider===row.provider);
     const pricing=!config?tr('المسار غير موجود في الإعداد الحالي','Route not listed in current settings'):
       config.input==null||config.output==null?tr('سعر الإدخال أو الإخراج ناقص حاليًا','Current input or output rate is missing'):
       tr('السعر الحالي موجود؛ راجع الإيصال والتسعير وقت التنفيذ','Current rates present; check the original receipt and rates');
     const line=[row.provider,row.route,row.count+tr(' غير مسعّر',' unpriced'),pricing];
     if(row.quoted&&Number.isSafeInteger(row.nanoUSD))line.push(tr('تقدير ','Estimate ')+money(row.nanoUSD/1e9)+
       tr(' لعدد ',' for ')+row.quoted+' / '+row.count);
     if(row.repriced)line.push(tr('تعريفة الاتصال ','Connection estimate ')+money(row.tariffCost/1e6)+' · '+row.repriced+' / '+row.count);
     unpriced.append(el('p',line.join(' · ')));
   }
 }else unpriced.append(el('p',tr('مفيش طلبات غير مسعّرة في الشهر ده.','No unpriced calls this month.')));
 const use=section(tr('تفاصيل الاستخدام','Usage breakdown'));
 for(const x of d.usage)use.append(el('p',[x.plan,x.channel,x.provider,x.route,x.calls+tr(' طلب',' calls'),(x.input??'?')+' / '+(x.output??'?')+' tokens',x.cachedTokens+tr(' كاش',' cached'),displayCost(x.cost,x.calls,x.unpriced),x.unpriced+tr(' غير مسعّر',' unpriced')].join(' · ')));
 const members=section(tr('الاستهلاك حسب الحساب','Usage by account'));
 for(const m of d.accounts)members.append(el('p',['@'+m.handle,m.calls+tr(' طلب',' calls'),(m.input??'?')+' / '+(m.output??'?')+' tokens',displayCost(m.cost,m.calls,m.unknown),m.unknown+tr(' غير مسعّر',' unpriced')].join(' · ')));
 const ledger=section(tr('سجّل دفعة أو مصروف','Record a payment or expense'));
 ledger.append(el('p',tr('القيود تُسجّل في الشهر الحالي فقط. لا يتم تحصيل دفعة هنا.','Entries post in the current month. This does not collect a payment.')));
 edit(ledger,'cash',[['kind',tr('النوع','Type'),'income',['income','expense','refund']],['plan',tr('الباقة أو عام','Plan or general'),'general',['general',...d.plans.filter(p=>p.plan).map(p=>p.plan)]],['cents','USD',null,'number'],['note',tr('مرجع القيد','Reference'),'']]);
 for(const r of d.receipts)ledger.append(el('p',[new Date(r.created).toLocaleDateString(),planName(r.plan),r.kind,money(r.cents/100),r.note].join(' · ')));
 const providers=section(tr('المزودون','Providers'));
 providers.append(el('p',tr('استخدم المسارات المفعلة على البوابة الخاصة. لا تكتب مفاتيح الوصول هنا.','Use routes already connected to the private gateway. Never enter keys here.')));
 const on=x=>['enabled',tr('مفعّل','Enabled'),x,'checkbox'];
 for(const p of [...d.providers,{}])edit(providers,'provider',[['name',p.name?tr('الاسم','Name'):tr('مزود جديد','New provider'),p.name,'text',!!p.name],on(p.enabled)]);
 if(d.reference?.rates?.length){
   const panel=section(tr('قارن تكلفة طلب نصي واحد','Compare a single text request'));
   panel.append(el('p',tr('تعريفات الاتصالات السارية بالدولار لكل مليون توكن في ','Active connection tariffs in USD per million tokens as of ')+d.reference.date+
     tr('. المقارنة لا تغيّر تسعير المسارات أو الفواتير أو الرصيد.','. This comparison leaves route prices, invoices and balances unchanged.')));
   const labels={input:tr('إجمالي الإدخال','Total input'),cached:tr('قراءة الكاش','Cache reads'),output:tr('الإخراج','Output')};
   const scroll=el('div',null,'cost-scroll'),table=el('table');
   const row=(cells,tag='td')=>{const line=el('tr');for(const cell of cells)line.append(el(tag,cell));table.append(line)};
   row([tr('الموديل والاتصال','Model and connection'),tr('المصدر','Source'),tr('إدخال عادي','Regular input'),...Object.values(labels).slice(1)],'th');
   for(const rate of d.reference.rates)row([rate.route,rate.source,...Object.keys(labels).map(key=>money(rate[key]))]);
   scroll.append(table);
   panel.append(scroll,el('p',tr('قراءة الكاش جزء من الإدخال. المقارنة للتعريفات الثابتة لطلبات النص من غير كتابة كاش.',
     'Cache reads are part of total input. This comparison covers flat text tariffs without cache writes.')));
   const fields={},grid=el('div',null,'ai-stats'),results=el('div',null,'ai-stats');
   results.setAttribute('role','status');
   for(const [key,label] of Object.entries(labels)){
     const wrap=el('label',label),field=el('input');
     field.type='number';field.min='0';field.step='1';field.max='10000000';field.value='0';
     field.setAttribute('aria-label',label);fields[key]=field;wrap.append(field);grid.append(wrap);
   }
   function recalc(){
     const totals=compareRequest(d.reference,Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.valueAsNumber])));
     results.replaceChildren();
     if(!totals){results.append(el('p',tr('اكتب أعدادًا صحيحة موجبة أو صفرًا. إجمالي الكاش لا يتجاوز الإدخال.',
       'Enter whole nonnegative counts. Cache totals must fit within input.')));return}
     for(const quote of totals){
       const line=el('div',quote.route);
       line.append(el('strong',quote.usd==null?'—':money(quote.usd)));
       results.append(line);
     }
   }
   grid.addEventListener('input',recalc);
   panel.append(grid,results);recalc();
 }
 const models=section(tr('الموديلات وأسعار المليون توكن بالدولار','Models and USD per million tokens'));
 const routeList=el('datalist');routeList.id='gateway-route-choices';
 const read=el('button',tr('تحميل المسارات المتاحة','Load available routes'));read.type='button';
 const message=el('small');message.setAttribute('role','status');
 read.onclick=async()=>{
   read.disabled=true;
   try{
     const {routes}=await request(q+'/routes');
     if(!active()||!box.isConnected)return;
     routeList.replaceChildren(...routes.map(x=>new Option(x,x)));
     message.textContent=routes.length?tr('اختر من حقل المسار الجديد. عدد المسارات ','Choose in New route. Available routes ')+routes.length:tr('لم ترجع البوابة أي مسارات.','No routes returned.');
   }catch{message.textContent=tr('تعذّر تحميل القائمة. يمكنك إدخال مسار متصل يدويًا.','Catalog unavailable. You can enter a connected route manually.')}
   finally{read.disabled=false}
 };
 models.append(el('p',tr('أدخل حتى ٤ منازل عشرية لكل مليون توكن. اترك سعر الكاش فارغًا إذا كان بنفس سعر الإدخال. للمسارات متغيرة التكلفة استخدم الفاتورة الشهرية.','Enter up to four decimals per million tokens. Leave cached input blank for the regular rate. Reconcile variable-price routes from invoices.')),read,message,routeList);
 for(const m of [...d.models,{}])edit(models,'model',[
   ['route',m.route?tr('المسار','Route'):tr('مسار جديد','New route'),m.route,'text',!!m.route],
   ['provider',tr('المزود','Provider'),m.provider||d.providers[0].name,d.providers.map(x=>x.name)],
   ['input',tr('إدخال','Input'),m.input==null?null:(m.input/100).toFixed(4),'number'],['cached',tr('إدخال من الكاش','Cached input'),m.cached==null?null:(m.cached/100).toFixed(4),'number'],['output',tr('إخراج','Output'),m.output==null?null:(m.output/100).toFixed(4),'number'],
   ['vision',tr('يقرأ الصور','Vision'),m.vision,'checkbox'],on(m.enabled)]);
 const exceptions=section(tr('تخصيص صلاحيات حساب','Account permissions'));
 exceptions.append(el('p',tr('اختر deny لإيقاف الخدمة أو route لتخصيص مسار أو inherit للعودة لإعداد الباقة. الإيقاف على مستوى الباقة يظل ساريًا.','Use deny to disable access, route to pin a model or inherit to restore plan settings. A disabled plan channel remains closed.')));
 const rules=(o={})=>edit(exceptions,'override',[
   ['handle',tr('اسم المستخدم','Username'),o.handle,'text',!!o.handle],
   ['channel',tr('الخدمة','Service'),o.channel||'chat',o.handle?[o.channel]:['chat','vision','agent']],
   ['mode',tr('الصلاحية','Permission'),o.handle?(o.enabled?'route':'deny'):'inherit',['inherit','route','deny']],
   ['route',tr('المسار','Route'),o.route||d.models[0]?.route,d.models.map(m=>m.route)]
 ]);
 if(d.models.length){rules();for(const o of d.overrides)rules(o)}
 const routing=section(tr('التوجيه الذكي حسب المهمة','Intelligent routing'),true);
 routing.append(el('p',tr('اختر كومبو لكل مهمة. اختيار المسار الأساسي يلغي التخصيص. تظل استثناءات الحساب والصور كما هي. المجموعات التلقائية تتبع تغييرات Chat وAgent في OmniRoute. يتوفر مراجع مستقل عند وجود مرشح منفصل.','Select a combo by task. Choose the base route to reset. Account pins and image routes take precedence. Automatic groups follow the live Chat and Agent pools in OmniRoute. Independent review depends on distinct candidates.')));
 const labels={simple:tr('محادثة سريعة','Fast chat'),reasoning:tr('تحليل عميق','Reasoning'),coding:tr('برمجة','Coding'),browser:tr('تصفح وأدوات','Browser and tools'),document:tr('مستندات','Documents'),json:'JSON',summary:tr('تلخيص','Summary'),review:tr('مراجعة مستقلة','Verification')};
 const activeRoutes=d.models.filter(m=>m.enabled&&d.providers.some(p=>p.name===m.provider&&p.enabled)).map(m=>m.route);
 for(const base of new Set(d.rules.filter(r=>r.channel!=='vision').map(r=>r.route))){
   for(const kind of d.routingKinds||[]){
     if(kind==='review'&&!d.rules.some(r=>r.route===base&&r.channel==='chat'))continue;
     const route=d.routingRules.find(x=>x.base===base&&x.kind===kind)?.route??base;
     edit(routing,'routing',[['route',base+' · '+labels[kind],route,[...new Set([base,...activeRoutes,route])]]],{base,kind});
   }
 }
 const access=section(tr('الصلاحيات حسب الباقة','Plan permissions'),true);
 access.append(el('p',tr('تحتاج مسارات الإيجنت المخصصة إلى تفعيل الربط على مضيف العزل.','Custom agent routing requires the isolated host integration.')));
 for(const r of d.rules)edit(access,'access',[['route',r.plan+' · '+r.channel,r.route,d.models.map(x=>x.route)],on(r.enabled)],{plan:r.plan,channel:r.channel});
}
