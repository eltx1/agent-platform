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
 page.route('**/api/creations',lambda r:r.fulfill(json={'available':{'image':False,'video':False},'remaining':{'image':0,'video':0},
   'items':[{'kind':'image','state':'ready','id':'local','created':1,'prompt':'Studio fixture'}]}))
 page.route('**/api/creations/file?id=local',lambda r:r.fulfill(body=png,content_type='image/png'))
 page.locator('#imageOpen').click()
 page.get_by_text('Edit image',exact=True).click()
 page.get_by_role('button',name='Rotate',exact=True).click()
 page.get_by_label('Aspect ratio').select_option(label='1:1')
 page.get_by_role('button',name='Prepare PNG').click()
 with page.expect_download() as event:
  page.get_by_role('link',name='Download copy · PNG').click()
 assert event.value.path().read_bytes()[:8]==b'\x89PNG\r\n\x1a\n'
 assert page.evaluate("document.querySelector('#mediaDialog').scrollWidth<=document.querySelector('#mediaDialog').clientWidth")
 page.locator('#closeMedia').click()
 expect(page.locator('.media-edit')).to_have_count(0)
 print('PASS non-destructive Studio image preview and PNG download on mobile')
 page.locator('#lang').click()
 page.locator('#imageOpen').click()
 expect(page.locator('#mediaTitle')).to_have_text('إنشاء صورة')
 assert page.evaluate("document.querySelector('#mediaDialog').scrollWidth<=document.querySelector('#mediaDialog').clientWidth")
 page.close()
 print('PASS voice consent, one chat turn, speech playback, automatic listen, pause and private media UI')
 check_live_voice(browser,origin)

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
