"""End-to-end chat with a deterministic speech device. No microphone or paid calls."""
from playwright.sync_api import expect

def check_creative(browser,origin):
 page=browser.new_page(viewport={'width':375,'height':812},locale='en-US')
 page.add_init_script("""window.recorded=[];window.listenCount=0;
   window.LordSpeech={postMessage(input){
     const msg=JSON.parse(input);
     if(msg.action==='stop')return;
     if(msg.action==='speak')window.recorded.push(msg.text);
     else if(++window.listenCount>1){document.body.dataset.relistening='yes';return;}
     setTimeout(()=>this.onmessage?.({data:JSON.stringify({id:msg.id,event:'done',text:msg.action==='listen'?'Hello voice fixture':''})}),50);
   }};""")
 page.goto(origin)
 page.locator('#handle').fill('voicefixture')
 page.locator('#password').fill('only-test-password')
 page.locator('#authGo').click()
 page.locator('#chatMode').click()
 page.locator('#prompt').fill('Keep this unsent draft')
 page.locator('#voiceOpen').click()
 expect(page.locator('#voiceDialog')).to_be_visible()
 assert page.evaluate('listenCount')==0
 with page.expect_request('**/api/chat') as sent:
  page.locator('#startVoice').click()
 assert sent.value.post_data_json['voice'] is True
 assert sent.value.post_data_json['expectedHandle']=='voicefixture'
 assert sent.value.post_data_json['title']=='Hello voice fixture'
 expect(page.locator('body')).to_have_attribute('data-relistening','yes',timeout=15000)
 assert page.evaluate('listenCount')==2
 expect(page.locator('#voiceStatus')).to_have_text('Listening…')
 assert 'Recovered after reload successfully' in page.evaluate("recorded.join(' ')")
 page.locator('#pauseVoice').click()
 page.locator('#endVoice').click()
 expect(page.locator('#prompt')).to_have_value('Keep this unsent draft')
 assert page.request.get(origin+'/api/state').json()['user']['membership']['chatUsed']==1
 page.locator('#videoOpen').click()
 expect(page.locator('#mediaInfo')).to_contain_text('unavailable')
 expect(page.locator('#generateMedia')).to_be_disabled()
 page.locator('#closeMedia').click()
 # A same-origin test asset verifies the saved copy without paid generation.
 import base64
 png=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAACAAAAAQCAIAAAD4YuoOAAAAIElEQVR4nGNU8m1goCVgoqnpoxaMWjBqwagFoxZQCQAADh4BD7IQ7PQAAAAASUVORK5CYII=')
 import subprocess,tempfile
 from pathlib import Path
 with tempfile.TemporaryDirectory() as directory:
  recording=Path(directory)/'sample.webm'
  subprocess.run(['ffmpeg','-loglevel','error','-f','lavfi','-i','testsrc2=s=160x96:r=12:d=2','-an','-c:v','libvpx','-threads','1',str(recording)],check=True)
  video=recording.read_bytes()
 page.route('**/api/creations/file?id=clip',lambda r:r.fulfill(body=video,content_type='video/webm'))
 page.route('**/api/creations',lambda r:r.fulfill(json={'available':{'image':False,'video':False},'remaining':{'image':0,'video':0},
   'items':[{'kind':'image','state':'ready','id':'local','created':1,'prompt':'Studio fixture'},{'kind':'video','state':'ready','id':'clip','created':1,'prompt':'Private clip'}]}))
 page.route('**/api/creations/file?id=local',lambda r:r.fulfill(body=png,content_type='image/png'))
 page.locator('#imageOpen').click()
 expect(page.locator('#mediaList')).to_contain_text('Original size 32 × 16 px')
 page.get_by_text('Edit image',exact=True).click()
 page.get_by_role('button',name='Rotate',exact=True).click()
 page.locator('#mediaList details[open]').get_by_label('Aspect ratio').select_option(label='1:1')
 page.get_by_role('button',name='Prepare PNG').click()
 with page.expect_download() as event:
  page.get_by_role('link',name='Download copy · PNG').click()
 assert event.value.path().read_bytes()[:8]==b'\x89PNG\r\n\x1a\n'
 assert page.evaluate("document.querySelector('#mediaDialog').scrollWidth<=document.querySelector('#mediaDialog').clientWidth")
 page.locator('#closeMedia').click()
 expect(page.locator('.media-edit')).to_have_count(0)
 print('PASS non-destructive Studio image preview and PNG download on mobile')
 page.locator('#prompt').fill('Studio table fixture')
 page.locator('#submit').click()
 page.locator('#messages .studio-inline summary').click(timeout=10000)
 expect(page.locator('#messages .studio-grid td').first).to_have_text('Tea')
 page.get_by_role('button',name='Edit or share',exact=True).last.click()
 studio=page.locator('dialog.suite-dialog')
 expect(studio.get_by_label('Format',exact=True)).to_have_value('xlsx')
 expect(studio.locator('.studio-grid td').first).to_have_text('Tea')
 studio.get_by_role('button',name='Edit my images & videos',exact=True).click()
 studio.get_by_label('My private media',exact=True).select_option('local')
 studio.get_by_role('button',name='Prepare PNG',exact=True).click()
 with page.expect_download() as copy:
  studio.get_by_role('link',name='Download copy · PNG',exact=True).click()
 assert copy.value.path().read_bytes()[:8]==b'\x89PNG\r\n\x1a\n'
 assert studio.evaluate('el=>el.scrollWidth<=el.clientWidth')
 studio.get_by_label('My private media',exact=True).select_option('clip')
 expect(studio.locator('.studio-media img')).to_have_count(0)
 active=studio.locator('.studio-media video')
 expect(active).to_be_visible()
 if active.evaluate("v=>typeof v.captureStream==='function'&&typeof MediaRecorder!=='undefined'&&MediaRecorder.isTypeSupported('video/webm')"):
  expect(studio.get_by_label('End (s)',exact=True)).to_have_value('2')
  studio.get_by_label('End (s)',exact=True).fill('1')
  studio.get_by_role('button',name='Extract clip',exact=True).click()
  with page.expect_download(timeout=10000) as clip:
   studio.get_by_role('link',name='Download copy · WEBM',exact=True).click(timeout=8000)
  streams=subprocess.check_output(['ffprobe','-v','error','-show_entries','stream=codec_type','-of','csv=p=0',str(clip.value.path())])
  assert b'video' in streams
  print('PASS mobile-size Studio video clip export and ffprobe validation')
 else:
  expect(studio.get_by_text('Clip recording is unsupported',exact=False)).to_be_visible()
 studio.get_by_role('button',name='Close',exact=True).click()
 expect(page.locator('.media-edit')).to_have_count(0)
 print('PASS inline table, spreadsheet handoff, direct private Studio gallery and PNG copy')
 page.locator('#lang').click()
 page.locator('#imageOpen').click()
 expect(page.locator('#mediaTitle')).to_have_text('إنشاء صورة')
 assert page.evaluate("document.querySelector('#mediaDialog').scrollWidth<=document.querySelector('#mediaDialog').clientWidth")
 page.close()
 print('PASS voice consent, one chat turn, speech playback, automatic listen, pause and private media UI')
 check_live_voice(browser,origin)
 check_voice_control(browser,origin)
 check_stale_review(browser,origin)
 check_task_interrupt(browser,origin)
 from voice_local_browser import check_local_voice
 check_local_voice(browser,origin)

def check_live_voice(browser,origin):
 # Serve a deterministic Talk API to the real mobile UI. The separate
 # rootless host trial covers the corresponding gateway and model calls.
 import json
 page=browser.new_page(viewport={'width':375,'height':812},locale='en-US')
 events=[]
 def state(route):
  response=route.fetch()
  route.fulfill(response=response,json={**response.json(),'talk':True})
 def control(route):
  msg=route.request.post_data_json
  events.append(msg)
  if msg['op']=='open':
   assert msg['deferred'] is True
   route.fulfill(json={'preparing':True})
  else: route.fulfill(json={'ready':True} if msg['op']=='status' else {'ok':True})
 def chat(route):
  data=route.request.post_data_json
  assert data.pop('talkId')==events[-1]['callId']
  assert data['voice'] and data['title']=='Hello Talk'
  route.continue_(post_data=json.dumps(data))
 page.route('**/api/state',state)
 page.route('**/api/talk',control)
 page.route('**/api/chat',chat)
 page.add_init_script("""window.listens=0;
   window.LordSpeech={postMessage(input){
     const msg=JSON.parse(input);
     if(msg.action!=='listen')return;
     if(++window.listens>1){document.body.dataset.resumed='yes';return;}
     setTimeout(()=>this.onmessage?.({data:JSON.stringify({id:msg.id,event:'done',text:'Hello Talk'})}),70);
   }};""")
 page.goto(origin)
 page.locator('#handle').fill('talkfixture')
 page.locator('#password').fill('only-test-password')
 page.locator('#authGo').click()
 page.locator('#chatMode').click()
 page.locator('#voiceOpen').click()
 page.locator('#checkVoice').click()
 expect(page.locator('#voiceStatus')).to_contain_text('Microphone off')
 assert page.evaluate('listens')==0
 page.wait_for_timeout(200)
 assert [e['op'] for e in events]==['open','status','audio','close']
 assert len(events[2]['audio'])==6400
 page.locator('#startVoice').click()
 expect(page.locator('#skipVoice')).to_be_visible(timeout=12000)
 page.locator('#skipVoice').click()
 expect(page.locator('body')).to_have_attribute('data-resumed','yes')
 page.wait_for_timeout(600)
 page.locator('#endVoice').click()
 page.wait_for_timeout(250)
 assert [e['op'] for e in events[4:]]==['open','status','interrupt','end','close'],[e['op'] for e in events]
 assert events[4]['callId']!=events[0]['callId']
 assert all(e['callId']==events[4]['callId'] for e in events[4:])
 page.close()
 print('PASS live check without mic, Talk binding, interruption, immediate listening and clean close')

def check_voice_control(browser,origin):
 # Deterministic device-level transcript events exercise the production UI.
 # These do not estimate an Arabic recognizer's accuracy.
 page=browser.new_page(viewport={'width':360,'height':740},locale='ar-EG',
  user_agent='Mobile AgentPlatformAndroid/1 LordVoice/2')
 page.add_init_script("""window.voicelog=[];window.voicemsg='';
   window.LordSpeech={postMessage(input){
     const msg=JSON.parse(input);
     voicelog.push(msg);
     const emit=(event,text,playbackLocale)=>this.onmessage?.({data:JSON.stringify({id:msg.id,event,text,playbackLocale})});
     if(msg.action==='stop')return;
     if(msg.action==='listen'){
       emit('interim','مسودة غير نهائية');
       if(!voicemsg)return;
       const words=voicemsg;voicemsg='';
       if(words==='fixture-silence')return setTimeout(()=>emit('silence',''),60);
       if(words==='fixture-denied')return setTimeout(()=>emit('denied',''),60);
       setTimeout(()=>emit('done',words),60)
     }else setTimeout(()=>emit('done','','ar-SA'),30);
   }};""")
 sent=[];feedback=[]
 page.on('request',lambda req:feedback.append(req.post_data_json) if req.url==origin+'/api/voice-feedback' else None)
 page.on('request',lambda req:sent.append(req.post_data_json) if req.url in [origin+'/api/chat',origin+'/api/talk'] else None)
 page.goto(origin)
 page.locator('#handle').fill('dialectfixture')
 page.locator('#password').fill('only-test-password')
 page.locator('#authGo').click()
 page.locator('#chatMode').click()
 page.locator('#voiceOpen').click()
 dialog=page.locator('#voiceDialog')
 expect(dialog).to_be_visible()
 expect(dialog.locator('#voiceLocale option')).to_have_count(6)
 dialog.locator('#voiceLocale').select_option('ar-EG')
 dialog.locator('#voiceTest summary').click()
 expect(dialog.locator('#testPhrase')).to_have_text('إيه آخر أخبار المهمة النهارده')
 assert not page.evaluate("voicelog.length")
 page.evaluate("voicemsg='ايه اخر أخبار الشغل النهارده؟'")
 dialog.locator('#sampleMic').click()
 expect(dialog.locator('#sampleResult')).to_contain_text('20%')
 with page.expect_download() as download:
  dialog.get_by_role('button',name='تنزيل قياسات الاختبار',exact=False).click()
 import json
 report=json.loads(download.value.path().read_text())
 assert report['locale']=='ar-EG' and report['wordErrorPercent']==20 and report['phrasesTested']==1
 assert 'الشغل' not in str(report)
 assert not feedback
 expect(dialog.locator('#voiceShare')).to_be_disabled()
 dialog.locator('#voiceOptIn').check()
 assert not feedback
 dialog.locator('#voiceShare').click()
 expect(dialog).to_contain_text('تم إرسال الملخص مرة واحدة')
 expect(dialog.locator('#voiceShare')).to_be_hidden()
 assert len(feedback)==1 and feedback[0]['route']=='android-bridge'
 assert feedback[0]['metrics']['errors']==1 and 'الشغل' not in str(feedback) and 'dialectfixture' not in str(feedback)
 assert dialog.evaluate("d=>d.scrollWidth<=d.clientWidth+1")
 dialog.get_by_role('button',name='جملة تانية',exact=False).click()
 expect(dialog.locator('#testPhrase')).to_contain_text('ملخص الشغل')
 dialog.locator('#voiceTestNext').click()
 expect(dialog.locator('#testPhrase')).to_have_text('إيه آخر أخبار المهمة النهارده')
 expect(dialog.locator('#sampleSpeaker')).to_be_focused()
 assert [p['action'] for p in page.evaluate('voicelog')]==['listen','stop']
 for _ in range(3):dialog.get_by_role('button',name='جملة تانية',exact=False).click()
 expect(dialog.locator('#testPhrase')).to_have_text('مريم حسن دفعت الفاتورة رقم ٤٢٧')
 page.evaluate("voicemsg='مريم حسين دفعت الفاتورة رقم ٤٧٢'")
 dialog.locator('#sampleMic').click()
 expect(dialog.locator('#sampleResult')).to_contain_text('الاسم مش مطابق')
 expect(dialog.locator('#sampleResult')).to_contain_text('راجع الرقم يدويًا')
 page.evaluate("voicemsg='مريم حسن دفعت الفاتورة رقم 427'")
 dialog.locator('#sampleMic').click()
 expect(dialog.locator('#sampleResult')).to_contain_text('الرقم مطابق')
 expect(dialog.locator('#sampleResult')).to_contain_text('الاسم مطابق')
 dialog.locator('#sampleSpeaker').click()
 expect(dialog.locator('#sampleResult')).to_contain_text('ar-SA')
 expect(dialog).to_contain_text('الجهاز أبلغ عن إعداد لغة مختلف')
 assert len(feedback)==1 and not sent
 dialog.locator('#voiceLocale').select_option('ar-JO')
 expect(dialog.get_by_role('button',name='تنزيل قياسات الاختبار',exact=False)).to_have_count(0)
 dialog.locator('#sampleSpeaker').click()
 expect(dialog.locator('#sampleSpeaker')).to_be_enabled()
 assert page.evaluate("voicelog.at(-2).lang")=='ar-JO'
 expect(dialog.locator('#voiceOptIn')).to_be_hidden()
 assert dialog.evaluate("d=>d.scrollWidth<=d.clientWidth+1")
 dialog.locator('#voiceLocale').select_option('ar-EG')
 expect(dialog.locator('#voiceReview')).to_be_checked()
 dialog.locator('#voiceLocale').select_option('en-US')
 expect(dialog.locator('#voiceReview')).not_to_be_checked()
 dialog.locator('#voiceReview').check()
 dialog.locator('#voiceReview').uncheck()
 dialog.locator('#voiceLocale').select_option('ar-EG')
 expect(dialog.locator('#voiceReview')).to_be_checked()
 dialog.locator('#voiceReview').uncheck()
 dialog.locator('#voiceLocale').select_option('ar-JO')
 expect(dialog.locator('#voiceReview')).not_to_be_checked()
 dialog.locator('#voiceLocale').select_option('ar-EG')
 dialog.locator('#voiceReview').check()
 page.evaluate("voicemsg='اكتبي مسودة'")
 dialog.locator('#startVoice').click()
 expect(dialog.locator('#voiceEdit')).to_have_value('اكتبي مسودة')
 assert not sent
 dialog.locator('#voiceEdit').fill('    ')
 expect(dialog.locator('#voiceSend')).to_be_disabled()
 page.evaluate("voicemsg='تعديل مهم'")
 dialog.locator('#voiceRetry').click()
 expect(dialog.locator('#voiceEdit')).to_have_value('تعديل مهم')
 assert not sent
 dialog.locator('#voiceEdit').fill('رسالة بعد التصحيح')
 page.evaluate("voicemsg='fixture-denied'")
 dialog.locator('#voiceRetry').click()
 expect(dialog.locator('#voiceStatus')).to_contain_text('اسمح بالميكروفون')
 expect(dialog.locator('#voiceEdit')).to_have_value('رسالة بعد التصحيح')
 assert not sent
 page.evaluate("voicemsg='fixture-silence'")
 dialog.locator('#voiceRetry').click()
 expect(dialog.locator('#voiceStatus')).to_contain_text('رجّعنا المسودة')
 expect(dialog.locator('#voiceEdit')).to_have_value('رسالة بعد التصحيح')
 assert not sent
 page.evaluate("voicemsg='وقّفي الصوت!'")
 with page.expect_request('**/api/chat') as event:
  dialog.locator('#voiceSend').click()
 assert event.value.post_data_json['title']=='رسالة بعد التصحيح'
 assert event.value.post_data_json['expectedHandle']=='dialectfixture'
 expect(dialog.locator('#startVoice')).to_be_visible(timeout=15000)
 assert len(sent)==1
 page.evaluate("voicemsg='لا ترسلي المسودة'")
 dialog.locator('#startVoice').click()
 expect(dialog.locator('#voiceEdit')).to_have_value('لا ترسلي المسودة')
 dialog.locator('#pauseVoice').click()
 expect(dialog.locator('#voiceEdit')).to_have_value('')
 page.evaluate("voicemsg='ت'.repeat(2001)")
 dialog.locator('#startVoice').click()
 expect(dialog.locator('#voiceSend')).to_be_visible()
 expect(dialog.locator('#voiceSend')).to_be_disabled()
 expect(dialog.locator('#voiceLimit')).not_to_be_empty()
 dialog.locator('#voiceEdit').fill('لا ترسلي المسودة')
 expect(dialog.locator('#voiceSend')).to_be_enabled()
 dialog.locator('#endVoice').click()
 expect(dialog).not_to_be_visible()
 expect(page.locator('#voiceEdit')).to_have_value('')
 assert len(sent)==1
 page.close()
 print('PASS prompted microphone score, speaker, Arabic edit, retry, verbal pause, cancellation and single opt-in send')

def check_stale_review(browser,origin):
 # Use the actual voice dialog with a mutable identity and no network route.
 page=browser.new_page(viewport={'width':320,'height':660},locale='ar-EG')
 page.goto(origin)
 page.evaluate("""async()=>{
   window.LordSpeech={postMessage(message){
     const {id,action}=JSON.parse(message);
     if(action==='listen')this.onmessage({data:JSON.stringify({id,event:'done',text:'سؤال خاص'})});
   }};
   window.currentOwner='user1';window.currentThread='first';window.posts=[];
   const {voiceChat}=await import('/voice.js');
   window.chatFixture=voiceChat({owner:()=>currentOwner,lang:()=>'ar',thread:()=>currentThread,
     turn:async words=>posts.push(words),liveTalk:()=>false,explain:()=>'',request:()=>{throw Error('unexpected call')}});
   chatFixture.open();
 }""")
 dialog=page.locator('#voiceDialog')
 for transition in ["window.currentThread='other'","window.currentOwner='user2'"]:
  dialog.locator('#startVoice').click()
  expect(dialog.locator('#voiceEdit')).to_have_value('سؤال خاص')
  assert dialog.evaluate("d=>d.scrollWidth<=d.clientWidth+1")
  page.evaluate(transition)
  dialog.locator('#voiceSend').click()
  expect(dialog.locator('#voiceEdit')).to_have_value('')
  expect(dialog.locator('#startVoice')).to_be_visible()
  assert page.evaluate('posts')==[]
 page.close()
 print('PASS unsent voice review cannot cross accounts or conversations')

def check_task_interrupt(browser,origin):
 # A simulated older playback callback must not close a newly started turn.
 page=browser.new_page(viewport={'width':360,'height':740},locale='en-US',
  user_agent='Mobile AgentPlatformAndroid/1 LordVoice/2')
 page.goto(origin)
 page.evaluate("""async()=>{
   window.LordSpeech={postMessage(message){
     const data=JSON.parse(message);
     window.logs.push(data);
     if(data.action==='speak'&&!window.late){
       const receiver=this.onmessage;
       window.late=()=>receiver({data:JSON.stringify({id:data.id,event:'done'})});
     }
   }};
   window.logs=[];
   const {taskSpace}=await import('/task-space.js');
   const job={id:'test',state:'running',control:{attempt:110},events:[],activity:[],tokenUsage:{tokens:317}};
   const workspace=taskSpace({get:()=>job,tr:(ar,en)=>en,lang:()=>'en',state:s=>s,
     voiceState:(s,lang)=>lang==='ar'?'شغال':s,capabilities:()=>({voice:true,user:{handle:'tester'}}),
     request:()=>{throw Error('unexpected call')}});
   workspace.show()
 }""")
 workspace=page.locator('dialog.task-space[open]')
 workspace.get_by_label('Voice language').select_option('ar-SA')
 workspace.get_by_role('button',name='Hear status').click()
 expect(workspace.locator(':scope > p')).to_have_text('شغال')
 workspace.get_by_role('button',name='Interrupt and ask').click()
 assert page.evaluate("logs.map(x=>x.action)")==['speak','stop','listen']
 assert page.evaluate("logs.every(x=>x.action==='stop'||x.lang==='ar-SA')")
 page.evaluate("""()=>{
   late();
   LordSpeech.onmessage({data: JSON.stringify({id:logs.at(-1).id,event:'done',text:'استهلكنا كم توكن؟'})})
 }""")
 expect(workspace.locator(':scope > p')).to_contain_text('الاستهلاك بالتوكنات')
 assert page.evaluate("logs.map(x=>x.action)")==['speak','stop','listen','stop','speak']
 workspace.get_by_role('button',name='Stop audio').click()
 expect(workspace.get_by_role('button',name='Interrupt and ask')).not_to_be_visible()
 assert page.evaluate("logs.at(-1).action")=='stop'
 page.close()
 print('PASS in-task speech locale, interrupt and ask, stale completion rejection and local usage answer')
