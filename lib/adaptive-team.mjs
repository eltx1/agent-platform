import {runtimeFields} from './runtime-policy.mjs';
import {sensitive} from './studio.mjs';
import {taskKind} from './task-routing.mjs';
import {needsReview} from './agent-verification.mjs';
import {validatePlan} from './task-controls.mjs';

const scopes={
  research:[/\b(?:research|compare|benchmark|market analysis|competitor analysis)\b|ابحث|قارن|مقارن|دراسة السوق|المنافسين/iu,'Compare alternatives using supplied facts. Mark unknowns.'],
  data:[/\b(?:calculate|forecast|statistics|metrics|budget|data analysis|break-even|unit economics|financial model)\b|احسب|ميزاني|تكاليف|تحليل البيانات|توقعات|المؤشرات|نقطة التعادل/iu,'Check assumptions and compute metrics with units.'],
  marketing:[/\b(?:marketing|campaign|ad copy|launch plan|positioning|go-to-market)\b|تسويق|حملة|اعلان|خطة اطلاق/iu,'Develop the requested positioning, audience and measurable campaign.'],
  coding:[/\b(?:implementation|architecture|software design|algorithm|technical design|python|sql|code)\b|كود|برمج|معمارية|تصميم تقني|خوارزمي/iu,'Address technical feasibility, implementation and tests.']
};
const single=/\b(?:solo|single agent|no (?:team|agents|tools)|without (?:a )?(?:team|tools)|only one agent|do not delegate|then|after that|based on (?:that|the results)|translate|summari[sz]e|rewrite|open|browse|latest|today|github|gmail|drive|json)\b|(?:بدون|من غير) (?:فريق|ادوات|ايجنتات)|لوحدك|ايجنت واحد|لا تفوض|ثم |بعدها|بناء عل|ترجم|لخص|اعد صياغ|تصفح|افتح|النهارده|احدث|https?:|\x60{3}|\[\[lord-|^act as a /iu;

// No inference to choose a level. Only distinct deliverables in separate
// clauses qualify. A long single-domain brief does not imply parallel work.
export function adaptivePlan(title,{ready=false,access={},remaining=0,pressure=false,policy={}}={}){
  const s=title.normalize('NFKC').replace(/[\p{M}\u0640\p{Cf}]/gu,'').replace(/[أإآ]/g,'ا').trim();
  const kind=taskKind(s);
  const review=needsReview(title,'txt',null,'')||['coding','reasoning','document','json'].includes(kind)||/راجع|تقييم|تحقق|\b(?:audit|evaluate|review)\b/iu.test(s);
  const alone={level:review?'advanced':'simple'};
  if(s.length<64||title.length>1500||single.test(s)||sensitive(title)||sensitive(s)||kind==='browser')return alone;
  const roles=[];
  for(const part of s.split(/(?:[،؛;\n,]|[.!?]\s|\s+and\s+|\s+و(?=اكتب|احسب|ضع|ابحث|قارن|صمم|اعمل|حلل|اقترح|جهز))/iu)){
    if(part.trim().length<9)continue;
    const hits=Object.entries(scopes).filter(([,v])=>v[0].test(part));
    if(hits.length===1&&!roles.includes(hits[0][0]))roles.push(hits[0][0]);
  }
  if(roles.length<2)return alone;
  const fallback={level:'advanced'};
  const setting=name=>policy[name]??runtimeFields[name][2];
  if(roles.length>setting('maxTeam')||!ready||pressure||!access.team||!roles.every(r=>access[r]===true)||!Number.isSafeInteger(remaining))return fallback;
  const [lead,...team]=roles;
  const parts=[...team,lead].map(role=>role===lead?{role,focus:'',limit:setting('lead'),output:setting('autoLeadOutput')}:
    {role,focus:scopes[role][1],limit:setting('specialist'),output:setting('autoSpecialistOutput')});
  // Leave headroom for the existing verification calls. Actual charges still
  // require the owner-specific relay holds at every step, including retries.
  if(parts.some(p=>p.limit>setting('partCeiling'))||remaining<parts.reduce((n,p)=>n+p.limit,setting('reserve')))return fallback;
  const plan={team,parts};
  validatePlan(plan,lead,k=>access[k]===true);
  return {level:team.length===1?'complex':'extended',lead,plan};
}
