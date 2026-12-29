// Public fixtures only. These routes never query a member, a draft, a prompt,
// or a stored asset. They use the same serializers as private Studio exports.
import {renderSitePage,siteSourceZip} from './agent-site-artifact.mjs';
import {appHTML} from '../public/interactive-app.js';
import {byteRange} from './social-video.mjs';
import {exampleAudio} from './transform.mjs';

const ledger=JSON.stringify({app:'ledger',title:'دفتر المحل · بيانات تجريبية',theme:'mint',language:'ar',
  unit:'EGP',columns:['البيان','المبلغ'],rows:[['مبيعات','in',80000],['تكاليف ومصاريف','out',56000]]});
const shop=JSON.stringify({...JSON.parse(ledger),title:'إدارة المتجر · بيانات تجريبية',home:'الأرباح والمصاريف',pages:[
  {title:'المخزون',app:'register',columns:['الصنف','الكمية','السعر'],rows:[['دفتر','١٢','٤٠'],['قلم','٣٠','١٥']]},
  {title:'المهام',app:'tasks',columns:['المهمة'],rows:[['مراجعة الفواتير',true],['جرد المخزون',false]]},
  {title:'هامش الربح',app:'calculator',operation:'ratio',columns:['صافي الربح','الإيرادات'],unit:'%',rows:[]}
]});
const site=renderSitePage(JSON.stringify({language:'ar',theme:'citrus',brand:'وَرَق  /  مساحة قراءة · نموذج من Lord Studio',
  title:'ساعة للقراءة على ضفّة النيل',summary:'نقفل إشعارات الموبايل، ونفتح كتابًا. كل خميس بنقرأ سوا، وبعدها بنتكلم عن سطر اختاره كل واحد فينا.',
  button:'برنامج الأمسية',sections:[
    {title:'٦ مساءً · اختار كتابك',body:'هات كتابك معاك أو اختار قصة من رفّ التبادل. عندنا كراسي جنب الشباك وطاولة للمجموعات.'},
    {title:'٦ وربع · قراءة هادئة',body:'نص ساعة من غير مقاطعات. علّم على فقرة لفتت نظرك وخلّيها لبداية الحوار.'},
    {title:'٧ مساءً · حكاية السطر',body:'كل قارئ يشارك سطرًا ويحكي ليه اختاره. تقدر تكتفي بالاستماع أو ترشّح كتاب الأسبوع الجاي.'}
  ]}));
export async function studioExample(req,res,path){
  const slug=path.slice('/api/examples/'.length);
  if(!['profit','shop','shop.html','page','page.zip','voice-ar.wav'].includes(slug))return false;
  const headers={'X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer','Cache-Control':'no-store',
    'Content-Type':'text/html; charset=utf-8','Cross-Origin-Resource-Policy':'same-origin',
    'Content-Security-Policy':"sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'"};
  let bytes=Buffer.from(site);
  if(['profit','shop','shop.html'].includes(slug)){
    if(slug==='shop.html')headers['Content-Disposition']='attachment; filename="Lord-Studio-Shop.html"';
    const html=appHTML(slug==='profit'?ledger:shop);
    const nonce=html.match(/<script nonce="([a-f0-9]{32})"/)?.[1];
    if(!nonce)throw Error('invalid example');
    headers['Content-Security-Policy']="sandbox allow-scripts; default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'";
    bytes=Buffer.from(html);
  }else if(slug==='page.zip'){
    bytes=siteSourceZip(site);headers['Content-Type']='application/zip';
    headers['Content-Disposition']='attachment; filename="Lord-Studio-Page.zip"';
  }else if(slug==='voice-ar.wav'){
    bytes=await exampleAudio();
    if(!bytes){
      res.writeHead(503,{'Cache-Control':'no-store','Retry-After':'60'});res.end();return true;
    }
    headers['Content-Type']='audio/wav';
    headers['Content-Security-Policy']="default-src 'none'; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'";
    headers['Cache-Control']='public, max-age=3600';
    headers['Accept-Ranges']='bytes';
    if(req.headers?.range&&req.method==='GET'){
      const range=byteRange(req.headers.range,bytes.length);
      if(!range){
        res.writeHead(416,{'Content-Range':'bytes */'+bytes.length,'Cache-Control':'no-store'});
        res.end();return true;
      }
      const [start,end]=range;
      res.writeHead(206,{...headers,'Content-Length':end-start+1,'Content-Range':'bytes '+start+'-'+end+'/'+bytes.length});
      res.end(bytes.subarray(start,end+1));return true;
    }
  }
  res.writeHead(200,{...headers,'Content-Length':bytes.length});
  res.end(req.method==='HEAD'?undefined:bytes);
  return true;
}
