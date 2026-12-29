"""Synthetic recorder and offline engine. No microphone, model download or paid call."""
from playwright.sync_api import expect


def check_local_voice(browser, origin):
    page = browser.new_page(viewport={"width": 340, "height": 710}, locale="en-US")
    page.set_default_timeout(6000)
    errors, posts = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.add_init_script("""(()=>{
      window.qa={memory:8,starts:0,stops:0,transcribed:[],posted:[],revoked:0,active:'tester',thread:'original'};
      Object.defineProperty(navigator,'deviceMemory',{get:()=>qa.memory});
      Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async input=>{
        if(!input.audio||input.video)throw Error('unexpected device');
        qa.starts++;
        if(qa.wait)await new Promise(resolve=>{qa.allow=resolve});
        const track={stop(){qa.stops++}};
        return {getTracks:()=>[track]};
      }}});
      window.MediaRecorder=class{
        state='inactive';
        start(){this.state='recording'}
        stop(){
          this.state='inactive';
          this.ondataavailable?.({data:new Blob([qa.large?'x'.repeat(2*1024*1024+1):'fixture'])});
          this.onstop?.();
        }
      };
      const revoke=URL.revokeObjectURL;
      URL.revokeObjectURL=url=>{qa.revoked++;revoke(url)};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices:()=>[{lang:'en-US'}],speak:line=>queueMicrotask(()=>line.onend?.()),cancel(){}
      }});
    })()""")
    page.route("**/offline-speech.js*", lambda route: route.fulfill(content_type="text/javascript", body="""
       export const speechSupported=()=>true,speechDownloadMB=65,speechEnhancedMB=195;
       export async function recognizeSpeech(blob,locale,signal,progress,options){
         if(await blob.text()!=='fixture')throw Error('audio');
         qa.transcribed.push([locale,options.quality||'base']);
         progress({phase:'loading',percent:18});
         if(qa.fail)throw Error('download');
         if(qa.hold){
           await new Promise(resolve=>signal.addEventListener('abort',()=>{qa.aborted=true;resolve()}));
         }
         return {text:'Draft to review',gaps:qa.partial?[{start:1.5,end:3}]:[]};
       }
    """))
    page.goto(origin)
    page.on("request", lambda req: posts.append(req.url) if req.method == "POST" else None)
    page.evaluate("""async()=>{
      const {voiceChat}=await import('/voice.js');
      qa.chat=voiceChat({owner:()=>qa.active,lang:()=>'en',liveTalk:()=>true,thread:()=>qa.thread,
        turn:async (text,delta,id)=>{qa.posted.push([text,id]);delta('Done.')},
        request:()=>{throw Error('Unexpected call')},explain:()=>''});
      qa.chat.open();
    }""")
    modal = page.locator("dialog.voice-local[open]")
    choose = page.locator("#voiceLocal")
    start = modal.get_by_role("button", name="Start recording")
    stop = modal.get_by_role("button", name="Stop recording")
    convert = modal.get_by_role("button", name="Transcribe on device")
    cancel = modal.get_by_role("button", name="Cancel")
    quality = modal.get_by_role("checkbox")
    choose.click()
    expect(start).to_be_visible()
    expect(modal).to_contain_text("65 MB")
    expect(quality).not_to_be_checked()
    assert modal.evaluate("d=>d.scrollWidth<=d.clientWidth+1")
    assert page.evaluate("qa.starts")==0
    start.click()
    expect(quality).to_be_disabled()
    stop.click()
    expect(convert).to_be_visible()
    assert page.evaluate("[qa.stops,qa.transcribed,qa.posted]")==[1,[],[]]
    quality.check()
    convert.click()
    edit=page.locator("#voiceEdit")
    expect(edit).to_have_value("Draft to review")
    assert page.evaluate("[qa.transcribed,qa.posted,qa.revoked]")==[[["en-US","small"]],[],1]
    edit.fill('Do not lose my changes')
    page.locator('#voiceRetry').click()
    cancel.click()
    expect(edit).to_have_value("Do not lose my changes")
    edit.fill("Corrected message")
    page.locator("#voiceSend").click()
    expect(choose).to_be_visible()
    assert page.evaluate("[qa.starts,qa.posted]")==[1,[["Corrected message",None]]]
    # A permission callback can outlive the modal. Its late track must close.
    page.evaluate("qa.wait=true")
    choose.click()
    start.click()
    assert page.evaluate("qa.starts") == 2
    cancel.click()
    page.evaluate("qa.allow();qa.wait=false")
    assert page.evaluate("qa.stops") == 2
    # Reject an oversized result without exposing it to the recognizer.
    page.evaluate("qa.large=true")
    choose.click()
    start.click()
    stop.click()
    expect(modal).to_contain_text("too long or large")
    expect(convert).not_to_be_visible()
    cancel.click()
    # A changed owner must stop the download and discard any delayed transcript.
    page.evaluate("qa.large=false;qa.hold=true")
    choose.click()
    start.click()
    stop.click()
    convert.click()
    expect(modal).to_contain_text("18%")
    expect(quality).to_be_disabled()
    page.evaluate("qa.active='other'")
    expect(modal).to_have_count(0)
    assert page.evaluate("qa.aborted")
    expect(edit).to_have_value("")
    assert page.evaluate("[qa.starts,qa.stops,qa.posted.length,qa.revoked]")==[4,4,1,2]
    page.evaluate("""async()=>{
      qa.chat.clear();qa.hold=false;qa.memory=4;qa.fail=true;
      const {taskSpace}=await import('/task-space.js');
      const job={id:'test',state:'running',control:{attempt:103},events:[],activity:[],tokenUsage:{tokens:7}};
      const workspace=taskSpace({get:()=>job,tr:(ar,en)=>en,lang:()=>'en',state:s=>s,
        capabilities:()=>({voice:true,user:{handle:'tester'}}),
        request:()=>{throw Error('unexpected task submission')}});
      workspace.show();
    }""")
    task=page.locator("dialog.task-space[open]")
    task.locator(".space-conversation summary").click()
    task.get_by_role("button",name="On-device dictation").click()
    start.click()
    stop.click()
    expect(quality).not_to_be_visible()
    convert.click()
    expect(modal).to_contain_text("Check your connection")
    expect(convert).to_be_enabled()
    assert page.evaluate("qa.starts")==5
    # A failed download allows another attempt using the same clip.
    page.evaluate("qa.fail=false;qa.partial=true")
    convert.click()
    expect(modal.get_by_role("status")).to_contain_text("1.5–3.0s")
    expect(modal.locator("audio")).to_be_visible()
    expect(task.locator(".space-conversation input")).to_have_value("")
    modal.get_by_role("button", name="Review partial draft").click()
    expect(task.locator(".space-conversation input")).to_have_value("Draft to review")
    assert page.evaluate("qa.transcribed.at(-1)")==["en-US","base"]
    task.get_by_role("button",name="On-device dictation").click()
    expect(modal).to_have_count(0)
    expect(task.locator(".space-conversation input")).to_have_value("Draft to review")
    assert page.evaluate("[qa.starts,qa.stops]")==[5,5]
    # Retry a partial result without starting another recording. A failed
    # model download must keep the previous transcript and its time ranges.
    task.locator(".space-conversation input").fill("")
    page.evaluate("qa.memory=8")
    task.get_by_role("button",name="On-device dictation").click()
    start.click()
    stop.click()
    convert.click()
    expect(modal.get_by_role("status")).to_contain_text("1.5–3.0s")
    quality.check()
    page.evaluate("qa.fail=true")
    convert.click()
    expect(modal.get_by_role("status")).to_contain_text("Check your connection")
    expect(modal.get_by_role("status")).to_contain_text("1.5–3.0s")
    modal.get_by_role("button", name="Review partial draft").click()
    expect(task.locator(".space-conversation input")).to_have_value("Draft to review")
    assert page.evaluate("qa.transcribed.slice(-2)")==[["en-US","base"],["en-US","small"]]
    assert page.evaluate("[qa.starts,qa.stops]")==[6,6]
    assert not errors, errors
    assert not posts, posts
    page.close()
    print("PASS local dictation review, recorder cleanup, delayed permissions, size limit, account switch and task draft")
