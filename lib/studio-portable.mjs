import {crc32,deflateSync} from 'node:zlib';

// Small, maskable indexed PNGs for the app manifest, no native canvas.
const icons=new Map();
export function appIcon(size){
  if(![192,512].includes(size))throw Error('icon size');
  if(icons.has(size))return icons.get(size);
  const stride=1+size/8,pixels=new Uint8Array(size*stride);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const u=((x+.5)/size-.5)*100,v=((y+.5)/size-.5)*100;
    const dx=Math.abs(Math.abs(u)-15),dy=Math.abs(Math.abs(v)-15);
    const lit=u>0&&v<0?dx+dy<14:Math.max(0,dx-7)**2+Math.max(0,dy-7)**2<=16;
    if(lit)pixels[y*stride+1+(x>>3)]|=128>>(x&7);
  }
  const u32=n=>[n>>>24,n>>>16&255,n>>>8&255,n&255];
  function chunk(kind,data){
    const body=new Uint8Array([...new TextEncoder().encode(kind),...data]);
    return [...u32(data.length),...body,...u32(crc32(body))];
  }
  const png=Buffer.from([137,80,78,71,13,10,26,10,
    ...chunk('IHDR',[...u32(size),...u32(size),1,3,0,0,0]),
    ...chunk('PLTE',[5,103,81,255,255,255]),
    ...chunk('IDAT',deflateSync(pixels)),
    ...chunk('IEND',[])]);
  icons.set(size,png);
  return png;
}

const types={'index.html':'text/html; charset=utf-8','manifest.webmanifest':'application/manifest+json',
  'icon-192.png':'image/png','icon-512.png':'image/png','sw.js':'text/javascript'};

function offlineWorker(version){
  return `const scope=self.registration.scope;
const prefix='studio|'+scope+'|';
const name=prefix+'${version}';
const files=${JSON.stringify(Object.keys(types).filter(file=>file!=='sw.js'))}.map(file=>new URL(file,scope).href);
self.addEventListener('install',event=>{
  event.waitUntil(caches.open(name).then(cache=>cache.addAll(files)));
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    for(const key of await caches.keys())if(key.startsWith(prefix)&&key!==name)await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',event=>{
  const {url,method}=event.request;
  const target=url===scope?files[0]:url;
  if(method==='GET'&&files.includes(target)){
    event.respondWith(caches.open(name).then(cache=>cache.match(target)).then(hit=>hit||fetch(event.request)));
  }
});
`;
}

function localServer(port){
  return `import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const files=${JSON.stringify(types)};
const port=Number(process.env.PORT||${port});
const host=()=>'127.0.0.1:'+server.address().port;
const server=createServer(async(req,res)=>{
  const file=req.url==='/'?'index.html':req.url.slice(1);
  if(req.headers.host!==host()||req.headers['sec-fetch-site']==='cross-site'||
     !['GET','HEAD'].includes(req.method)||!Object.hasOwn(files,file)){
    res.writeHead(404).end();return;
  }
  try{
    const data=await readFile(new URL(file,import.meta.url));
    res.writeHead(200,{'Content-Type':files[file],'Cache-Control':'no-cache',
      'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','X-Frame-Options':'DENY'});
    res.end(data);
  }catch{res.writeHead(404).end()}
}).listen(port,'127.0.0.1',()=>console.log('http://'+host()+'/'));
`;
}

function checkProject(id,html){
  if(typeof id!=='string'||!/^app[a-f0-9]{8,64}$/.test(id)||typeof html!=='string'||!html)throw Error('app');
}

export function webProject(spec,id,html){
  checkProject(id,html);
  const ar=spec.language==='ar',color={mint:'#056751',sunset:'#a33511',night:'#4648a1'}[spec.theme];
  const manifest={
    id:'./'+id,name:spec.title,short_name:Array.from(spec.title.trim()).slice(0,12).join(''),
    lang:spec.language,dir:ar?'rtl':'ltr',scope:'./',start_url:'./index.html',display:'standalone',
    theme_color:color,background_color:{mint:'#f4f8f6',sunset:'#fff6eb',night:'#12172a'}[spec.theme],
    icons:[192,512].map(n=>({src:'./icon-'+n+'.png',sizes:n+'x'+n,type:'image/png',purpose:'any maskable'}))
  };
  // The packaged page alone gets access to the same-origin worker, icons and
  // manifest. The sandboxed Studio preview never loads these capabilities.
  const index=html.replace("default-src 'none';","default-src 'none'; manifest-src 'self'; worker-src 'self'; img-src 'self';")
    .replace('</head>',`<meta name="theme-color" content="${color}"><link rel="manifest" href="./manifest.webmanifest"><link rel="apple-touch-icon" href="./icon-192.png"><link rel="icon" href="./icon-192.png"></head>`)
    .replace('</script></body>',`
if(location.protocol!=='file:'&&'serviceWorker' in navigator){
  navigator.serviceWorker.register('./sw.js').catch(()=>console.warn('Offline cache unavailable'));
}
</script></body>`);
  const port=20000+crc32(id)%20000;
  return {'index.html':index,'manifest.webmanifest':JSON.stringify(manifest,null,2),
    'icon-192.png':appIcon(192),'icon-512.png':appIcon(512),
    'sw.js':offlineWorker(crc32(index)),'start.mjs':localServer(port),
    'README.txt':ar?
`فك الضغط وافتح index.html لتجربة التطبيق فورًا.
للتثبيت على الكمبيوتر، شغّل node start.mjs من المجلد باستخدام Node.js 24 وافتح الرابط المطبوع في Chrome أو Edge. اختر تثبيت التطبيق من القائمة حيثما يتوفر.
للهاتف، ضع ملفات التطبيق باستثناء start.mjs وهذا الدليل في مجلد خاص به على استضافة HTTPS موثوقة. افتح الرابط واختر الإضافة إلى الشاشة الرئيسية. انتظر اكتمال التحميل الأول قبل قطع الاتصال.
يبدأ المشروع دون سجلات خاصة. راجع العناوين وأسماء الحقول قبل النشر. تحفظ التعديلات في المتصفح وقد تضيع عند مسح بياناته أو تغيير عنوان التطبيق.`:
`Unzip and open index.html to try the app immediately.
To install on this computer, run node start.mjs in this folder with Node.js 24. Open the printed link in Chrome or Edge and choose Install from the menu where available.
For phones, put the files except start.mjs and this guide in a dedicated folder on a trusted HTTPS host. Open the link and choose Add to Home Screen. Let the first load finish before going offline.
The project starts without your saved rows. Review titles and field names before publishing. Changes are local and can be lost when browser data is cleared or the app address changes.`};
}

const desktopMain=`const {app,BrowserWindow,protocol,session}=require('electron');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const home='studio://local/index.html';
protocol.registerSchemesAsPrivileged([{scheme:'studio',privileges:{standard:true,secure:true}}]);
let window;
function open(){
  window=new BrowserWindow({width:1050,height:760,autoHideMenuBar:true,
    webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,webviewTag:false,devTools:false}});
  window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  window.webContents.on('will-navigate',event=>event.preventDefault());
  window.on('closed',()=>{window=null});
  window.loadURL(home);
}
app.whenReady().then(()=>{
  const profile=session.defaultSession;
  profile.setPermissionCheckHandler(()=>false);
  profile.setPermissionRequestHandler((_contents,_permission,done)=>done(false));
  profile.webRequest.onBeforeRequest((details,done)=>done({cancel:details.url!==home}));
  const page=readFileSync(join(__dirname,'index.html'));
  protocol.handle('studio',request=>request.url===home&&request.method==='GET'?
    new Response(page,{headers:{'Content-Type':'text/html; charset=utf-8'}}):new Response(null,{status:404}));
  open();
  app.on('activate',()=>{if(!window)open()});
});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit()});
`;

export function desktopProject(spec,id,html){
  checkProject(id,html);
  // Use only the generated id for package names, scripts and OS profile paths.
  const pkg={name:'studio-'+id,version:'1.0.0',private:true,main:'main.cjs',
    scripts:{start:'electron .',package:'electron-packager . --out=dist --asar'},
    devDependencies:{electron:'45.8.2','@electron/packager':'20.3.0'}};
  return {'package.json':JSON.stringify(pkg,null,2),'main.cjs':desktopMain,'index.html':html,
    'README.txt':spec.language==='ar'?
`فك الضغط وافتح index.html للتجربة السريعة في المتصفح.
لإنشاء تطبيق سطح المكتب على Windows أو macOS أو Linux، ثبّت Node.js 24 وافتح الطرفية في مجلد المشروع وشغّل الأوامر التالية بالترتيب.
npm install
npm start
بعد إغلاق التطبيق، شغّل npm run package للحصول على مجلد تطبيق لنظامك داخل dist. احتفظ بكل محتويات المجلد معًا. الحزمة محلية بلا توقيع توزيع.
يحتاج تنزيل الأدوات لاتصال بالإنترنت. يعمل التطبيق محليًا بعد الإعداد ويحفظ تعديلاته منفصلة عن المتصفح. يبدأ المشروع دون سجلات خاصة. راجع العناوين وأسماء الحقول قبل المشاركة.`:
`Unzip and open index.html for a quick browser preview.
For a desktop app on Windows, macOS or Linux, install Node.js 24 and run these commands in the project folder.
npm install
npm start
Close the app, then run npm run package to build an app folder for this operating system in dist. Keep its contents together. The bundle has no distribution signature.
Downloading the tools requires internet. The app runs locally after setup and saves edits separately from the browser. Saved rows are excluded. Check titles and field names before sharing.`};
}
