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
 page.locator('#lang').click()
 page.locator('#imageOpen').click()
 expect(page.locator('#mediaTitle')).to_have_text('إنشاء صورة')
 assert page.evaluate("document.querySelector('#mediaDialog').scrollWidth<=document.querySelector('#mediaDialog').clientWidth")
 page.close()
 print('PASS voice consent, one chat turn, speech playback, automatic listen, pause and private media UI')
