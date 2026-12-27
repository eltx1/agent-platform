import {readCsv} from './agent-csv.js';

// CSV never leaves this tab. Only fixed metric keys and numeric aggregates
// can enter the editable brief. No column name, filename or cell is copied.
const dataset={
  'ad-yield':['requests','matched','impressions','revenue'],
  campaign:['impressions','clicks','conversions','spend','revenue'],
  publisher:['revenue','adjustments','publisher'],
  metrics:['visits','leads','orders'],
  quality:[]
};
const aliases={
  requests:['ad requests','total ad requests','total ad exchange requests','طلبات الإعلانات'],
  matched:['matched requests','total matched requests','الطلبات المطابقة'],
  impressions:['total impressions','مرات الظهور'],
  revenue:['gross','gross revenue','total revenue','الإيرادات','الإيراد'],
  spend:['cost','الإنفاق'],clicks:['النقرات'],conversions:['التحويلات'],
  adjustments:['deductions','الخصومات'],publisher:['publisher share','publisher amount','حصة الناشر'],
  visits:['sessions','الزيارات'],leads:['العملاء المحتملون'],orders:['الطلبات']
};
const unit=1000000n;
const invalid=()=>{throw Error('Invalid CSV metrics')};
function amount(text,isMoney){
  const v=text.trim().replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)&15)).replace('٫','.');
  if(!/^\d{1,16}(?:\.\d{1,6})?$/.test(v)||!isMoney&&v.includes('.'))invalid();
  const [integer,fraction='']=v.split('.');
  return BigInt(integer)*unit+BigInt(fraction.padEnd(6,'0'));
}
function decimal(x,places=6){
  const scale=10n**BigInt(places);
  return String(x/scale)+'.'+String(x%scale).padStart(places,'0');
}
function ratio(n,d,multiplier=1n){
  return d===0n?null:decimal((n*multiplier*10000n+d/2n)/d,4);
}
const normalize=x=>x.toLowerCase().trim().replace(/[ _-]+/g,' ');
// For a saved monthly comparison, reduce each report to the approved
// columns on the device. Preserve the decimal strings for exact server
// arithmetic and keep unrelated cells and original filenames off the wire.
export function comparisonFiles(inputs,{key,amount}){
  if(inputs.length!==2||!key||!amount||key===amount)invalid();
  const currencies=new Set(),encoder=new TextEncoder();
  const quote=value=>/[",\r\n]/u.test(value)?'"'+value.replaceAll('"','""')+'"':value;
  const files=inputs.map((input,index)=>{
    if(typeof input!=='string'||input.length>524288||input.includes('\0'))invalid();
    const rows=readCsv(input),headers=rows[0].map(v=>v.trim());
    if(rows.length>10001||headers.length>100||new Set(headers.map(v=>v.toLowerCase())).size!==headers.length)invalid();
    const a=headers.indexOf(key),b=headers.indexOf(amount);
    if(a<0||b<0)invalid();
    const labels=headers.map((v,i)=>['currency','currency code','العملة'].includes(normalize(v))?i:-1).filter(i=>i>=0);
    if(labels.length>1)invalid();
    if(labels.length){
      for(let i=1;i<rows.length;i++){
        const unit=normalize(rows[i][labels[0]]);
        if(!unit)invalid();
        currencies.add(unit);
      }
    }
    const content=rows.map(row=>quote(row[a])+','+quote(row[b])).join('\n');
    if(encoder.encode(content).length>24000)throw Error('document_long');
    return {name:index?'new.csv':'baseline.csv',content};
  });
  if(currencies.size>1)throw Error('mixed_currencies');
  return files;
}

export function skillData(csv,slug){
  if(!Object.hasOwn(dataset,slug)||typeof csv!=='string'||csv.length>524288||csv.includes('\0'))invalid();
  const table=readCsv(csv),keys=table.shift().map(normalize);
  if(table.length>10000||keys.length>100||new Set(keys).size!==keys.length)invalid();
  const summary={rows:table.length};
  if(slug==='quality'){
    const unique=new Set();
    let blanks=0,incomplete=0;
    for(const row of table){
      unique.add(JSON.stringify(row));
      const count=row.filter(v=>!v.trim()).length;
      if(count)incomplete++;
      blanks+=count;
    }
    return {...summary,columns:keys.length,blankCells:blanks,rowsWithBlanks:incomplete,exactRepeatRows:table.length-unique.size};
  }
  const currency=keys.map((k,i)=>['currency','currency code','العملة'].includes(k)?i:-1).filter(i=>i>=0);
  if(currency.length>1||currency.length===1&&(!table[0][currency[0]].trim()||new Set(table.map(r=>normalize(r[currency[0]]))).size!==1))invalid();
  const positions=dataset[slug].map(k=>{
    const indices=keys.map((v,i)=>v===k||aliases[k].includes(v)?i:-1).filter(i=>i>=0);
    if(indices.length!==1)invalid();
    return indices[0];
  });
  const totals=positions.map(()=>0n);
  for(const row of table){
    const values=positions.map((i,j)=>amount(row[i],['spend','revenue','adjustments','publisher'].includes(dataset[slug][j])));
    if(slug==='publisher'&&values[1]+values[2]>values[0])invalid();
    values.forEach((v,i)=>totals[i]+=v);
  }
  const measure=n=>decimal(n).replace(/0+$/,'').replace(/\.$/,'');
  totals.forEach((v,i)=>{summary[dataset[slug][i]]=measure(v)});
  const [a,b,c,d,e]=totals;
  if(slug==='ad-yield')return {...summary,matchPercent:ratio(b,a,100n),impressionsPerRequestPercent:ratio(c,a,100n),eCPM:ratio(d,c,1000n)};
  if(slug==='campaign')return {...summary,clickThroughPercent:ratio(b,a,100n),costPerClick:ratio(d,b),costPerConversion:ratio(d,c),returnOnAdSpend:ratio(e,d)};
  if(slug==='publisher')return {...summary,net:measure(a-b),company:measure(a-b-c),publisherPercentOfNet:ratio(c,a-b,100n)};
  return {...summary,visitToLeadPercent:ratio(b,a,100n),leadToOrderPercent:ratio(c,b,100n),visitToOrderPercent:ratio(c,a,100n)};
}

const metrics={
  rows:['الصفوف','Rows'],columns:['الأعمدة','Columns'],blankCells:['خلايا فارغة','Empty cells'],
  rowsWithBlanks:['صفوف بقيم ناقصة','Incomplete rows'],exactRepeatRows:['صفوف مكررة','Duplicate rows'],
  requests:['طلبات الإعلانات','Ad requests'],matched:['الطلبات المطابقة','Matched requests'],impressions:['مرات الظهور','Impressions'],
  revenue:['الإيراد','Revenue'],matchPercent:['نسبة المطابقة','Match rate'],impressionsPerRequestPercent:['الظهور ÷ الطلبات','Impressions / requests'],
  eCPM:['العائد لكل ألف ظهور','eCPM'],clicks:['النقرات','Clicks'],conversions:['التحويلات','Conversions'],spend:['الإنفاق','Spend'],
  clickThroughPercent:['نسبة النقر','Click-through rate'],costPerClick:['تكلفة النقرة','Cost per click'],
  costPerConversion:['تكلفة التحويل','Cost per conversion'],returnOnAdSpend:['عائد الإنفاق الإعلاني','Return on ad spend'],
  adjustments:['الخصومات','Deductions'],publisher:['حصة الناشر','Publisher amount'],net:['الصافي','Net'],company:['حصة الشركة','Company amount'],
  publisherPercentOfNet:['نسبة الناشر من الصافي','Publisher share of net'],visits:['الزيارات','Visits'],leads:['العملاء المحتملون','Leads'],
  orders:['الطلبات','Orders'],visitToLeadPercent:['عملاء محتملون ÷ زيارات','Leads / visits'],
  leadToOrderPercent:['طلبات ÷ عملاء محتملين','Orders / leads'],visitToOrderPercent:['طلبات ÷ زيارات','Orders / visits']
};
function metricTable(summary,add,t){
  const table=add('table');
  for(const [key,value] of Object.entries(summary)){
    const line=add('tr'),title=add('th',t(...metrics[key]));
    title.scope='row';
    const cell=add('td',value==null?t('غير معرّف','Undefined'):value+(key.includes('Percent')?'%':key==='returnOnAdSpend'?'×':''));
    cell.dir='auto';line.append(title,cell);table.append(line);
  }
  return table;
}

export function csvTools({panel,items,add,field,button,row,tr:t,current,run,access}){
  const entries=items.filter(x=>x.publisher==='Lord AI'&&x.en&&Object.hasOwn(dataset,x.slug));
  if(!entries.length)return;
  const area=add('details','','work-source'),box=add('div','','suite-panel');
  area.append(add('summary',t('تحليل CSV على جهازك','Analyze CSV on this device')),box);panel.append(area);
  box.append(add('small',t('يظل الملف على جهازك. راجع الإجماليات قبل إرسالها وحدها إلى لورد. استخدم عملة واحدة وأرقامًا موجبة أو صفرًا، بلا فواصل آلاف. الحد ٥١٢ كيلوبايت و١٠ آلاف صف.','Your file stays on this device. Review totals before sending only these figures to Lord. Use one currency, nonnegative numbers and no thousands separators. Limit 512 KiB and 10,000 rows.')));
  const choice=field(box,t('نوع التحليل','Analysis'),entries[0].id,entries.map(x=>[x.id,t(x.ar,x.en)]));
  const columns=add('small');box.append(columns);
  const file=field(box,t('اختر ملف CSV بترميز UTF-8','Choose a UTF-8 CSV'),'','file');
  file.accept='.csv,text/csv';
  const output=add('div','','lord-preview csv-summary'),controls=row();
  output.setAttribute('role','status');box.append(output,controls);
  let rev=0;
  async function refresh(){
    const pass=++rev,item=entries.find(x=>x.id===choice.value),input=file.files?.[0];
    if(!item)return;
    const fields=dataset[item.slug];
    columns.textContent=fields.length?t('الأعمدة المطلوبة','Required columns')+' · '+fields.join(', ')+
      (item.slug==='publisher'?t(' · حصة الناشر مبلغ بعد الخصومات',' · Publisher is the amount after deductions'):''):
      t('أي جدول بعناوين فريدة وعمودين على الأقل.','Any table with distinct headers and at least two columns.');
    controls.replaceChildren();output.textContent='';
    if(!input)return;
    try{
      if(input.size>524288)invalid();
      const csv=new TextDecoder('utf-8',{fatal:true}).decode(await input.arrayBuffer());
      if(!current()||pass!==rev)return;
      const summary=skillData(csv,item.slug);
      output.replaceChildren(metricTable(summary,add,t));
      if(access.executeSkills)controls.append(button(t('اشرح الإجماليات مع لورد','Explain totals with Lord'),async()=>{
        if(!current()||pass!==rev)return;
        const title=t('فسّر هذه الإجماليات فقط. القيم الفارغة نسب غير معرّفة. لا تفترض العملة أو التواريخ أو تفاصيل الصفوف.',
          'Interpret only these totals. Null means an undefined ratio. Never infer currency, dates or row details.')+'\n'+JSON.stringify(summary);
        await run(item,title);
      },'primary'));
    }catch{
      if(current()&&pass===rev)output.textContent=t('راجع ترميز الملف وعناوين الأعمدة والأرقام والعملة وحدود الحجم.','Check encoding, headers, numbers, currency and file size.');
    }
  }
  choice.onchange=file.onchange=refresh;refresh();
}

// Substitution is deliberately non-recursive. Values are plain text and
// never evaluated. Repeated labels share one input without saving its value.
const parameter=/\{\{([\p{L}\p{N}][\p{L}\p{N} _-]{0,39})\}\}/gu;
export const templateFields=body=>[...new Set([...body.matchAll(parameter)].map(x=>x[1]))];
export function renderTemplate(body,values){
  if(templateFields(body).length>10)throw Error('fields');
  const result=body.replace(parameter,(_,label)=>{
    const value=values.get(label);
    if(typeof value!=='string'||!value.trim())throw Error('missing');
    return value.trim();
  }).trim();
  if(!result||result.length>1500)throw Error('length');
  return result;
}

export function templateInputs({editor,body,hint,add,field,tr:t,guide}){
  hint.textContent=t('استخدم {{المشروع}} أو {{المدة}} لإضافة ما يصل إلى ١٠ حقول. تُحفظ التعليمات فقط دون قيم الحقول أو مرفقات المهمة السابقة.','Use {{project}} or {{period}} for up to ten fields. Saved instructions exclude filled values and original attachments.');
  const variables=add('div','','suite-panel'),check=add('pre','','lord-preview');
  editor.append(variables,check);
  if(guide)editor.append(add('small',guide.unavailable?
    t('المهارة الأصلية لم تعد متاحة. لا يمكن إعادة تشغيل القالب.','Original skill unavailable. This template cannot run.'):
    t('المهارة الأصلية','Original skill')+' · '+guide.slug));
  let inputs=new Map();
  function values(){return new Map([...inputs].map(([k,v])=>[k,v.value]))}
  function update(){
    check.hidden=!inputs.size;
    try{
      const title=renderTemplate(body.value,values());
      check.textContent=title;
      return title;
    }catch{
      check.textContent=t('أكمل الحقول. الحد ١٠ حقول و١٥٠٠ حرف للطلب النهائي.','Fill each field. Maximum 10 fields and 1,500 characters after substitution.');
    }
  }
  function fields(){
    const saved=values();variables.replaceChildren();inputs=new Map();
    for(const label of templateFields(body.value).slice(0,10)){
      const input=field(variables,label,saved.get(label)||'','text',1500);
      input.oninput=e=>{e.stopPropagation();update()};
      inputs.set(label,input);
    }
    update();
  }
  body.oninput=fields;fields();
  const resolve=()=>{
    const title=update();
    if(!title)(Array.from(inputs.values()).find(i=>!i.value.trim())||body).focus();
    return title;
  };
  resolve.argumentsForRun=()=>[...values().values()];
  return resolve;
}

// File extraction uses the same local readers as Studio. The filename is
// never part of the model request. An upload is not a send instruction.
export function skillSource({panel,add,field,button,tr:t,current,documentFile,changed}){
  const group=add('details','','studio-import'),notice=add('small'),review=add('div','','suite-panel');
  group.append(add('summary',t('إضافة نص ملف للمهارة','Use a document with a skill')),
    add('small',t('استخرج حتى ٢٤ ألف بايت من PDF نصي أو Word أو Excel أو CSV أو نص عادي. راجع المقتطف وفعّل الإرسال أدناه. سيُحفظ النص المرسل مع المهمة.','Extract up to 24,000 bytes of text from a text PDF, Word, Excel, CSV or plain text. Review and opt in below. Sent text is saved with the task.')));
  const input=field(group,t('ملف للمهارة','Skill document'),'','file');
  input.accept='.pdf,.docx,.xlsx,.csv,.md,.txt';
  const state=add('small');state.setAttribute('role','status');
  const excerpt=field(review,t('راجع وعدّل النص قبل الإرسال','Review and edit the extract'),'','area',24000);
  excerpt.dir='auto';
  const label=add('label','','work-choice'),consent=add('input');
  consent.type='checkbox';label.append(consent,add('span',t('ضمّ النص الحالي عند تشغيل البطاقة','Include this text when running a card')));
  let rev=0;
  function update(){
    state.textContent=consent.checked?t('سيُرسل المقتطف مع طلب البطاقة.','The extract will be sent with the card request.'):'';
    changed();
  }
  function clear(){
    ++rev;notice.textContent='';excerpt.value='';consent.checked=false;input.value='';review.hidden=true;update();
  }
  review.append(label,button(t('إزالة النص','Clear extract'),clear));
  review.hidden=true;
  group.append(notice,review);panel.append(group,state);
  input.onchange=async()=>{
    const file=input.files?.[0];clear();
    const pass=rev;
    if(!file)return;
    notice.textContent=t('جارٍ الاستخراج…','Reading…');
    try{
      const {content}=await documentFile(file);
      if(!current()||pass!==rev)return;
      excerpt.value=content;review.hidden=false;notice.textContent='';
    }catch{
      if(current()&&pass===rev)notice.textContent=t('تعذرت قراءة الملف. راجع النوع والحجم.','Cannot read this file. Check format and size.');
    }
  };
  excerpt.oninput=()=>{consent.checked=false;update()};
  consent.onchange=()=>{
    if(consent.checked&&(!excerpt.value.trim()||new TextEncoder().encode(excerpt.value).length>24000)){
      consent.checked=false;notice.textContent=t('أدخل نصًا بين ١ و٢٤ ألف بايت.','Enter between 1 and 24,000 bytes of text.');
    }else notice.textContent='';
    update();
  };
  return ()=>consent.checked?excerpt.value:'';
}
