// Query-time, tenant-local semantic retrieval. No search history, shared
// index, or embedding API. A small concept dictionary covers cold starts and
// bilingual aliases. Distributional similarity comes from the actual corpus:
// terms used with the same context have similar sparse vectors, including
// terms absent from the dictionary. Never build the vectors before filtering
// for the owner, archive state, role grants and current project bindings.
const normalize=s=>s.normalize('NFKD').toLowerCase().replace(/[\p{M}ـ]/gu,'')
  .replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه')
  .replace(/[٠-٩]/g,n=>String(n.charCodeAt(0)-1632)).replace(/[۰-۹]/g,n=>String(n.charCodeAt(0)-1776));
const words=s=>normalize(s).match(/[\p{L}\p{N}]+/gu)||[];
const stop=new Set(words('a an and it at in on or by from to with we this our i for how what which is do you my the was of where about please في من ده انا اين عن الي هو ما لي علي و او هي كان مع دي علي من فضلك ده عند ابحث بحث عايز عاوز فين'));
const dictionary=new Map();
for(const group of [
  'budget budgets موازنة ميزانية ميزانيه ميزانيات','cost costs price prices pricing expense expenses spending spend تكلفة تكاليف ثمن سعر تسعير أسعار مصاريف نفقات انفاق',
  'invoice invoices billing bill bills فاتورة فواتير فوترة','pay paid payment payments payout payouts دفع سداد مدفوعات دفعات مستحقات',
  'income revenue revenues earnings proceeds إيراد إيرادات عائد عوائد دخل','profit profits gains أرباح ربح مكاسب',
  'money cash funds نقود فلوس أموال','client clients customer customers عميل زبون عملاء زبائن','campaign campaigns حملة حملات',
  'advert ads advertises advertizing advertising advertisement advertisements اعلان اعلانات دعاية','marketing تسويق',
  'sales sale selling sell مبيعات بيع','subscription subscriptions اشتراك اشتراكات','discount discounts offer offers عرض عروض تخفيض خصم خصومات',
  'launch launching release rollout إطلاق تدشين اصدار طرح','delivery deliver handoff تسليم توصيل','deadline deadlines due موعد مواعيد مهلة استحقاق',
  'meeting meetings meetup اجتماع لقاء اجتماعات مقابلة','appointment appointments حجز حجوزات ميعاد مواعيد','plan plans planning خطة خطط تخطيط',
  'task tasks job jobs assignment assignments مهمة مهام تكليف تكليفات','decision decisions decided قرار قرارات قررنا','report reports تقرير تقارير',
  'agreement agreements contract contracts deal deals عقد عقود اتفاق اتفاقية صفقات صفقة','team teams group فريق فرق مجموعة',
  'project projects مشروع مشاريع مشروعات','contact contacts اتصالات تواصل','phone telephone mobile هاتف جوال موبايل تليفون',
  'mail email emails inbox ايميل ايميلات بريد','messages message رساله رسائل','name names اسم أسماء','address addresses عنوان عناوين',
  'account accounts حساب حسابات','user users مستخدم مستخدمين','chat chats conversation conversations دردشة محادثات محادثة شات',
  'memory memories recall remember ذاكرة ذكريات تذكر','language languages لغة لغات','design designs تصميم تصميمات تصاميم',
  'photo photos image pictures images picture صور صورة','video videos فيديو فيديوهات','audio sound voice صوت صوتي',
  'app apps application applications تطبيق تطبيقات','site website websites مواقع موقع','software code coding programming برمجة كود أكواد',
  'bug bugs fault faults error errors problem problems خلل اعطال عطل مشكلة مشاكل خطأ اخطاء','repair fix fixes اصلاح علاج تصليح',
  'speed fast faster performance سرعة أداء سريع اسرع','delay latency wait تأخير بطء انتظار','data dataset بيانات معلومات',
  'analysis analyze analyse تحليل حلل','research study studies بحث أبحاث دراسة دراسات','source sources reference references مصدر مصادر مراجع مرجع',
  'file files document documents مستند مستندات ملف ملفات','spreadsheet table tables sheet sheets جدول جداول',
  'travel trip journey سفر رحلة رحلات','car cars vehicle vehicles سيارة سيارات عربية عربيات مركبة مركبات',
  'food meal meals طعام اكل وجبة وجبات','office workplace مكتب عمل','house home منزل بيت','city town مدينة بلد'
]){
  const list=words(group);
  for(const word of list)if(!dictionary.has(word))dictionary.set(word,list[0]);
}
function concept(term){
  const base=term.replace(/^(?:وال|بال|ال)(?=\p{Script=Arabic}{3})/u,'');
  return dictionary.get(base)||base;
}
export function memoryQuery(text){
  if(typeof text!=='string'||text.length>200||!text.isWellFormed()||/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(text))return false;
  return words(text).length>0;
}
function windowTerms(text){
  const tokens=[...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)];
  const result=[];
  for(let i=0;i<tokens.length;i+=32){
    const batch=tokens.slice(i,i+40),unique=new Map();
    for(const m of batch){
      const word=normalize(m[0]).slice(0,128);
      if(word&&!unique.has(word))unique.set(word,m.index);
    }
    const concepts=new Map();
    for(const [word,pos] of unique)if(!stop.has(word))concepts.set(concept(word),pos);
    result.push({unique,concepts});
    if(i+40>=tokens.length)break;
  }
  return result;
}
// Build query term context vectors and score second-order neighbors by
// cosine. Two distinct shared context features are required. Exact matches
// always outrank semantic evidence; no recursively inferred matches.
function neighbors(pieces,targets){
  const df=new Map();
  for(const {concepts} of pieces)for(const word of concepts.keys())df.set(word,(df.get(word)||0)+1);
  const counts=new Map();
  for(const {concepts} of pieces){
    if(![...targets].some(t=>concepts.has(t)))continue;
    for(const term of concepts.keys())if(!targets.has(term))counts.set(term,(counts.get(term)||0)+1);
  }
  const context=new Map();let norm=0;
  for(const [term,n] of counts)if(term.length>=3&&df.get(term)>n){
    const idf=1+Math.log((1+pieces.length)/(1+df.get(term)));
    const weight=(1+Math.log(n))*idf;
    context.set(term,{idf,weight});norm+=weight*weight;
  }
  if(context.size<2)return new Map();
  const related=new Map();
  for(const {concepts} of pieces){
    let dot=0,len=0,shared=0;
    for(const term of concepts.keys()){
      const x=context.get(term);
      if(x){dot+=x.weight*x.idf;shared++}
      len+=(1+Math.log((1+pieces.length)/(1+df.get(term))))**2;
    }
    if(shared>=2){
      const score=dot/Math.sqrt(len*norm);
      if(score>=0.28)related.set(concepts,score);
    }
  }
  return related;
}
function excerpt(s,pos){
  const from=Math.max(0,Math.min(pos-95,s.length-320)),to=from+320;
  return (from?'…':'')+s.slice(from,to).toWellFormed().trim()+(to<s.length?'…':'');
}
export function rankSources(query,mode,documents){
  const terms=[...new Set(words(query))],filtered=terms.filter(x=>!stop.has(x));
  const keys=filtered.length?filtered:terms,targets=new Set(filtered.map(concept));
  const parts=documents.flatMap(doc=>doc.parts.map(([field,text])=>({doc,field,text,pieces:windowTerms(text)})));
  const relative=mode==='hybrid'?neighbors(parts.flatMap(p=>p.pieces),targets):new Map();
  const best=new Map();
  for(const {doc,field,text,pieces} of parts){
    for(const {unique,concepts} of pieces){
      const direct=keys.filter(w=>unique.has(w));
      const senses=mode==='hybrid'?[...targets].filter(w=>concepts.has(w)):[];
      const learned=relative.get(concepts)||0;
      let rank=0,match,pos;
      if(direct.length){
        pos=unique.get(direct[0]);rank=4+direct.length/keys.length+senses.length/(targets.size||1)/4;match='literal';
      }else if(senses.length){
        pos=concepts.get(senses[0]);rank=2+senses.length/targets.size;match='concept';
      }else if(mode==='hybrid'&&doc.related){
        pos=0;rank=1.5;match='index';
      }else if(learned){
        pos=concepts.values().next().value;rank=learned;match='context';
      }else continue;
      if(!best.has(doc)||best.get(doc).rank<rank)
        best.set(doc,{rank,...doc.source,field,match,excerpt:excerpt(text,pos)});
    }
  }
  return [...best.values()].sort((a,b)=>b.rank-a.rank||b.at-a.at).map(({rank,...hit})=>hit);
}
