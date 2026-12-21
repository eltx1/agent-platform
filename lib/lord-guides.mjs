import {createHash} from 'node:crypto';
// Release-reviewed, first-party guides. They enter the existing OpenClaw
// text-skill path on demand only. A content change creates a new identity.
export const sha=value=>createHash('sha256').update(value).digest('hex');
const definitions=[
 ['campaign','marketing','خطة حملة إعلانية','Campaign planner','Map objective, audience, offer and conversion event. Split the stated budget and verify totals. Deliver a channel table, two creative tests, success metrics and a stop rule. Label every assumption.'],
 ['ad-yield','data','تحليل عائد الإعلانات','Ad yield audit','Reconcile requests, matched requests, impressions, revenue by placement. Compute match, fill and eCPM with explicit denominators. Separate changes in traffic mix from price. Flag missing inputs, never infer invalid traffic from low yield alone.'],
 ['publisher','data','مراجعة مستحقات الناشرين','Publisher reconciliation','Build a ledger by publisher and date. Start from gross, subtract documented adjustments once, apply the stated split, separate platform and publisher shares, reconcile cents and highlight discrepancies. No payment actions.'],
 ['reels','marketing','سيناريو فيديو قصير','Short video script','Write a timed hook, scene beats, two cuts, concise subtitles, a payoff and a single call to action. Include a second opening and explain how to compare retention. Use only original material.'],
 ['positioning','marketing','تحليل المنافسين','Competitor matrix','Extract comparable audience, price, promise and proof for each option. Present gaps as unknown, separate observation from inference, and propose three positioning tests with measurable outcomes.'],
 ['launch','marketing','خطة إطلاق منتج','Product launch','Turn product, market and constraints into a prelaunch checklist, launch-day dependencies and a week-one review. Assign suggested roles, channels, instrumentation and go/no-go criteria.'],
 ['ux','research','مراجعة تجربة الاستخدام','UX review','Trace the primary journey. Rank friction by impact, identify accessibility risks, write revised interface copy and give reproducible checks for mobile and desktop. Distinguish observed behavior from hypotheses.'],
 ['brief','research','ملخص تنفيذي','Executive brief','Lead with the decision requested. Extract verifiable facts and quote short supporting passages. Then list options, trade-offs, risks, unresolved questions and a recommended next action.'],
 ['meeting','research','قرارات الاجتماع','Meeting decisions','Extract decisions, open items and commitments from the supplied notes. Produce a table of owner, deadline, deliverable and supporting phrase. Never invent an owner or date. Flag contradictions.'],
 ['claims','research','تدقيق الادعاءات والمصادر','Evidence review','Break the supplied argument into atomic claims. For each, cite its passage, identify evidence quality, conflicting information, uncertainty and the narrowest conclusion supported. Do not invent URLs.'],
 ['translate','marketing','تعريب وتوطين النصوص','Arabic localization','Preserve meaning, numerals, placeholders and named entities. Return a localized version in the requested register, then a small glossary and checks for ambiguous terminology and directionality.'],
 ['metrics','data','تشخيص مؤشرات الأداء','KPI diagnosis','Define each metric, compare equivalent periods, normalize units and calculate relative versus absolute change. Decompose by segment, flag sample bias and provide a reproducible follow-up analysis.'],
 ['quality','data','تدقيق البيانات','Data quality','Infer a schema only from supplied data. Check missing and duplicate rows, invalid ranges and mixed units. Show examples, validation rules and a repair plan that preserves source values.'],
 ['break-even','data','نقطة التعادل','Break-even analysis','Separate fixed from variable costs. Derive contribution per unit and break-even volume with units. If contribution is nonpositive say so. Compare conservative, base, and optimistic scenarios using explicit assumptions.'],
 ['code-review','coding','مراجعة التغييرات','Code review','Review the supplied change against its contract. Sort concrete correctness, concurrency and reliability issues by severity, cite the relevant function, give a minimal patch and regression tests. Do not claim execution.'],
 ['test-plan','coding','تصميم اختبارات القبول','Acceptance tests','Map requirements to Given/When/Then cases. Include boundaries, offline behavior, permissions, retries and simultaneous requests. Separate expected behavior, fixture data, and observable pass criteria.'],
 ['api-spec','coding','تصميم واجهة API','API design','Describe the resource model and versioning. Draft request and response schemas with examples, authorization per operation, idempotency, paging, error semantics, migration steps and contract tests.'],
 ['incident','coding','تحليل عطل','Incident review','Build a timeline from supplied evidence, separate symptoms from causes, list unknowns, suggest reversible mitigations and provide regression checks with ownership. Redact identifiers and credentials.']
];
export const guides=definitions.map(([slug,role,ar,en,guide])=>{
  const body='---\nname: '+slug+'\ndescription: '+en+'\n---\n'+guide+'\nWork from supplied material. Match the requested language. No tools, external operations or secrets.';
  const sum=sha(body),id=sum.slice(0,8)+'-'+sum.slice(8,12)+'-5'+sum.slice(13,16)+'-a'+sum.slice(17,20)+'-'+sum.slice(20,32);
  return {id,slug,role,ar,en,body,sha:sum,publisher:'Lord AI',version:'1.0.0'};
});
export function guideById(db,owner,id){
  const local=guides.find(x=>x.id===id);
  if(local)return local;
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='shared_guides'").get()){
    const global=db.prepare("SELECT * FROM shared_guides WHERE id=? AND active=1").get(id);
    if(global)return global;
  }
  return db.prepare("SELECT id,slug,sha,body FROM member_skills WHERE id=? AND owner=? AND state='installed'").get(id,owner);
}
