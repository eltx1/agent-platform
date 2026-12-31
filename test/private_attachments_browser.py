"""Exercise the production attachment controls against an isolated web process.
All requests outside loopback are blocked. No inference or broker can run.
"""
import os, socket, subprocess, tempfile, time, urllib.request
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


def check_private_files(browser, origin):
    page=browser.new_page(service_workers='block',locale='en-US',viewport={'width':375,'height':810})
    page.set_default_timeout(9000)
    sent,other,errors=[],[],[]
    state={'inference':True}
    page.on('pageerror',lambda error:errors.append(str(error)))
    def wire(route):
        req=route.request
        if not req.url.startswith(origin+'/'):
            route.abort()
            return
        path=req.url[len(origin):].split('?')[0]
        if path=='/api/state':
            response=route.fetch()
            data=response.json()
            if data.get('user'):
                data.update(inference=state['inference'],agentReady=True,agentExtended=True,voice=True,talk=False)
            route.fulfill(response=response,json=data)
        elif req.method=='POST' and path in ('/api/work','/api/chat','/api/agent/reconcile'):
            sent.append((path,req.post_data_json))
            if state.get('forward'):
                route.continue_()
            else:
                route.fulfill(status=409,json={'error':'request_conflict'})
        else:
            if req.method=='POST' and req.post_data_buffer:
                other.append(req.post_data_buffer)
            route.continue_()
    page.route('**/*',wire)
    page.on('dialog',lambda d:d.accept())
    page.goto(origin+'/#signup')
    page.locator('#handle').fill('testattachment')
    page.locator('#password').fill('local-fixture-password')
    page.locator('#authGo').click()
    expect(page.locator('#desk')).to_be_visible()
    def file(name,text):
        return {'name':name,'mimeType':'text/plain','buffer':text.encode()}
    data=file('PRIVATE-NAME.txt','Name: MONA\nContact: private@example.com\nAmount 100')
    image={'name':'PRIVATE-IMAGE.png','mimeType':'image/png','buffer':b'DO-NOT-UPLOAD'}
    agent=page.locator('#agentFile')
    prompt=page.locator('#prompt')
    submit=page.locator('#submit')
    dialog=page.locator('dialog.attachment-review')
    fields=dialog.locator('textarea')
    agree=dialog.get_by_role('checkbox')
    approve=dialog.locator('button.primary')
    def opened():
        expect(dialog).to_be_visible()
        expect(approve).to_be_disabled()
        expect(agree).not_to_be_checked()
        assert dialog.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
    def send(path):
        with page.expect_request(lambda req:req.method=='POST' and req.url==origin+path):
            approve.click()
        expect(dialog).to_have_count(0)
        expect(submit).to_be_enabled()
        return sent[-1][1]
    page.locator('#agentPrivate').click()
    expect(page.locator('#agentPrivate')).to_have_attribute('aria-pressed','true')
    prompt.fill('Inspect PRIVATE-NAME.txt for MONA')
    agent.set_input_files(data)
    expect(page.locator('#agentFiles')).to_contain_text('private.txt')
    submit.click()
    opened()
    assert not sent
    assert 'private@example' not in fields.last.input_value()
    fields.first.fill('MONA')
    agree.click()
    expect(approve).to_be_disabled()
    expect(agree).not_to_be_checked()
    assert 'MONA' not in fields.last.input_value()
    agree.click()
    fields.last.fill('Edited 01001234567')
    expect(approve).to_be_disabled()
    agree.click()
    expect(agree).not_to_be_checked()
    agree.click()
    payload=send('/api/work')
    assert payload['file']=={'name':'private.txt','content':'Edited ████'} and payload['run']
    assert payload['title']=='Inspect ████ for ████'
    # Cancel a pending save, then replace the source during a new approval.
    page.locator('#saveTask').click()
    opened()
    page.keyboard.press('Escape')
    expect(dialog).to_have_count(0)
    page.locator('#saveTask').click()
    opened()
    agent.set_input_files(file('PRIVATE-OTHER.txt','new@example.com'))
    expect(dialog).to_have_count(0)
    assert len(sent)==1
    # Mask terms and approvals are never carried into an unrelated submission.
    prompt.fill('Check replacement')
    page.locator('#saveTask').click()
    opened()
    agree.click()
    payload=send('/api/work')
    assert not payload['run'] and payload['file']=={'name':'private.txt','content':'████'}
    # Image-only files are never passed to the remote image-review dialog.
    agent.set_input_files(image)
    expect(page.locator('#agentFiles')).to_contain_text('private.txt')
    prompt.fill('Read image')
    submit.click()
    opened()
    expect(dialog).to_contain_text('Local OCR is unavailable')
    assert not fields.last.input_value()
    page.keyboard.press('Escape')
    expect(dialog).to_have_count(0)
    assert len(sent)==2
    # A privacy downgrade clears a private selection before any submission.
    page.locator('#agentPrivate').click()
    expect(page.locator('#agentFiles')).to_be_hidden()
    page.locator('#chatMode').click()
    page.locator('#attachmentLabel').click()
    page.locator('#chatPrivate').click()
    chat=page.locator('#chatFile')
    prompt.fill('Read this for MONA')
    chat.set_input_files(data)
    submit.click()
    opened()
    fields.first.fill('MONA')
    dialog.get_by_role('button',name='Mask again').click()
    agree.click()
    payload=send('/api/chat')
    assert payload['file']['name']=='private.txt' and 'Amount 100' in payload['file']['content']
    assert 'MONA' not in str(payload)
    chat.set_input_files(image)
    prompt.fill('Image')
    submit.click()
    opened()
    assert not fields.last.input_value()
    fields.last.fill('Local text info@example.com')
    dialog.get_by_role('button',name='Mask again').click()
    agree.click()
    payload=send('/api/chat')
    assert payload['file']=={'name':'private.txt','content':'Local text ████'}
    # Exercise the bundled PDF.js worker on a generated two-page document.
    paper=browser.new_page(service_workers='block')
    paper.set_content('<div style="break-after:page">SECRET page</div><div>Second private@example.com</div>')
    pdf=paper.pdf()
    paper.set_content('<div style="height:60px;width:90px;background:blue"></div>')
    scan=paper.pdf(print_background=True)
    paper.close()
    chat.set_input_files({'name':'PRIVATE-SOURCE.pdf','mimeType':'application/pdf','buffer':pdf})
    page.locator('#pdfPages').fill('2')
    prompt.fill('Read PRIVATE-SOURCE.pdf')
    submit.click()
    opened()
    assert 'Second' in fields.last.input_value() and 'SECRET' not in fields.last.input_value()
    agree.click()
    payload=send('/api/chat')
    assert 'Second' in payload['file']['content'] and payload['title']=='Read ████'
    chat.set_input_files({'name':'PRIVATE-SCAN.pdf','mimeType':'application/pdf','buffer':scan})
    submit.click()
    opened()
    expect(dialog).to_contain_text('Local OCR is unavailable')
    page.keyboard.press('Escape')
    expect(dialog).to_have_count(0)
    # Inspect the ordinary desktop browser route. Do not simulate a phone,
    # invoke speech, request microphone permission or fabricate a test report.
    page.locator('#voiceOpen').click()
    page.locator('#voiceLocale').select_option('ar-EG')
    page.locator('#voiceTest summary').click()
    expect(page.locator('#voiceRoute')).to_contain_text('Browser')
    expect(page.locator('#testPhrase')).to_contain_text('المهمة')
    expect(page.locator('#speakerFeedback')).to_be_hidden()
    expect(page.locator('#voiceReportText')).to_be_hidden()
    page.locator('#voiceTest').get_by_role('button',name='Next phrase',exact=False).click()
    expect(page.locator('#testPhrase')).to_contain_text('ملخص')
    page.locator('#endVoice').click()
    assert not errors,errors
    page.locator('#chatPrivate').click()
    assert chat.evaluate('el=>el.files.length')==0
    page.locator('#agentMode').click()
    page.locator('#agentPrivate').click()
    prompt.fill('Compare statements')
    agent.set_input_files([file('PRIVATE-L.csv','id,amount,other\nMONA,20,SECRET'),file('PRIVATE-R.csv','id,amount\nMONA,80')])
    expect(page.locator('#columnFields')).to_be_visible()
    submit.click()
    opened()
    agree.click()
    payload=send('/api/agent/reconcile')
    assert payload['key']=='private_id' and all('"R1"' in payload[k]['content'] for k in ('left','right'))
    state['inference']=False
    page.reload()
    expect(page.locator('#desk')).to_be_visible()
    page.locator('#chatMode').click()
    page.locator('#attachmentLabel').click()
    page.locator('#chatPrivate').click()
    prompt.fill('Save this copy')
    chat.set_input_files(file('PRIVATE-DRAFT.txt','Contact private@example.com'))
    submit.click()
    opened()
    expect(dialog).to_contain_text('Save this copy to my account')
    agree.click()
    payload=send('/api/work')
    assert payload['mode']=='chat' and payload['file']=={'name':'private.txt','content':'Contact ████'}
    for blocked in ['MONA','PRIVATE-','SECRET','DO-NOT-UPLOAD','@example.com','01001234567','images']:
        assert blocked not in str(sent),blocked
        assert not any(blocked.encode() in msg for msg in other),blocked
    # A second tab may replace the shared cookie while the first still
    # displays the approving owner's identity. Exercise the real API, not
    # the page's intercepted submit handler. No inference is configured.
    assert all(body.get('expectedHandle')=='testattachment' for _,body in sent)
    api=page.context.request
    headers={'Origin':origin}
    assert api.post(origin+'/api/logout',headers=headers,data={}).ok
    assert api.post(origin+'/api/register',headers=headers,
        data={'handle':'attachmentpeer','password':'different-local-fixture'}).ok
    assert api.get(origin+'/api/state').json()['user']['handle']=='attachmentpeer'
    for path,body in sent:
        res=api.post(origin+path,headers=headers,data=body)
        assert res.status==401 and res.json()['error']=='login',(path,res.status)
    assert api.get(origin+'/api/state').json()['user']['handle']=='attachmentpeer'
    # The original tab is stale. A denied approval must discard the old
    # attachment and refresh the account without resubmitting anything.
    state['forward']=True
    size=len(sent)
    submit.click()
    opened()
    agree.click()
    approve.click()
    expect(page.locator('#account')).to_have_text('@attachmentpeer')
    expect(page.locator('#chatPrivate')).to_have_attribute('aria-pressed','false')
    expect(prompt).to_have_value('')
    assert chat.evaluate('el=>el.files.length')==0 and len(sent)==size+1
    assert not errors,errors
    page.close()
    print('PASS private Agent, drafts, chat, PDF, manual image transcription, pair aliases, stale approval and speaker test controls')


if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='lord-private-check-') as directory:
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0))
            port=sock.getsockname()[1]
        origin='http://127.0.0.1:'+str(port)
        server=subprocess.Popen(['node','server.mjs'],env={'HOME':directory,'PATH':os.environ['PATH'],
            'DB_PATH':str(Path(directory)/'app.sqlite'),'APP_ORIGIN':origin,'PORT':str(port),'AGENT_EXTENDED_PROTOCOL':'1'})
        try:
            for _ in range(150):
                if server.poll() is not None: raise RuntimeError('Local process stopped')
                try:
                    urllib.request.urlopen(origin+'/health',timeout=1).close()
                    break
                except OSError: time.sleep(.1)
            with sync_playwright() as p:
                browser=p.chromium.launch(executable_path=os.getenv('CHROME_BIN'),args=['--no-sandbox'])
                check_private_files(browser,origin)
                browser.close()
        finally:
            server.terminate()
            server.wait(10)
