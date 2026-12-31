"""Drive the live workspace with deferred preview replies in an isolated local page."""
from playwright.sync_api import expect


def check_live_workspace(browser, origin):
    page = browser.new_page(service_workers="block", viewport={"width": 375, "height": 810})
    page.set_default_timeout(5000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    url = origin + "/workspace-fixture"
    page.route(url, lambda route: route.fulfill(content_type="text/html", body='<button id="openBrowser"></button>'))
    page.goto(url)
    page.evaluate("""async () => {
        const {taskSpace}=await import('/task-space.js');
        window.job={id:'fixture',state:'running',events:[],control:{attempt:17,parts:[
            {role:'coding',state:'done',used:6},{role:'research',state:'running',reserved:35}
        ]}};
        window.env={user:{handle:'member'},privateBrowserLive:true,browserBinding:'session'};
        window.requests=[];
        window.handoffs=[];
        document.getElementById('openBrowser').addEventListener('take-task',e=>handoffs.push(e.detail));
        window.space=taskSpace({
            get:()=>job,capabilities:()=>env,tr:(_,en)=>en,lang:()=>'en',
            state:s=>s,milestone:e=>e.kind,stream:()=>'',controls:()=>null,
            request:(path,data)=>new Promise(resolve=>requests.push({path,data,resolve}))
        });
        window.reply=(extra={})=>requests.at(-1).resolve({
            task:'fixture',attempt:17,
            frame:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
            ...extra
        });
        space.show('browser');
    }""")
    dialog = page.locator("dialog.task-space")
    button = lambda text: dialog.get_by_role("button", name=text, exact=True)
    take = button("Take control")
    frame = dialog.locator(".space-screen")
    expect(take).to_be_disabled()
    assert page.evaluate("requests[0].data") == {"action": "watch", "task": "fixture", "binding": "session", "attempt": 17}
    button("Hide preview").click()
    page.evaluate("reply()")
    assert frame.get_attribute("src") is None
    expect(take).to_be_disabled()
    button("Show preview").click()
    page.evaluate("reply({attempt:18})")
    expect(button("Reconnect")).to_be_visible()
    expect(take).to_be_disabled()
    button("Reconnect").click()
    page.evaluate("reply({preparing:true,frame:null})")
    expect(take).to_be_enabled()
    # A preparation reply must not indefinitely authorize taking control.
    # Leave the next poll in flight and let the last status expire.
    expect(take).to_be_disabled(timeout=7500)
    page.evaluate("reply()")
    expect(take).to_be_enabled()
    expect(frame).to_be_visible()
    page.evaluate("job.review={id:'approval'};space.render()")
    assert frame.get_attribute("src") is None
    expect(take).to_be_disabled()
    button("Team").click()
    expect(button("Review action")).to_be_visible()
    expect(dialog).to_contain_text("Approval needed")
    page.evaluate("job.control.stopping=true;space.render()")
    expect(button("Review action")).to_be_hidden()
    expect(dialog).to_contain_text("Stopping")
    page.evaluate("delete job.control.stopping;space.render()")
    expect(dialog).to_contain_text("1 / 2")
    expect(dialog).to_contain_text("6 tokens")
    expect(dialog).to_contain_text("35 tokens")
    page.evaluate("delete job.review")
    button("Browser").click()
    page.evaluate("reply()")
    expect(take).to_be_enabled()
    page.evaluate("env.browserBinding='other'")
    take.click()
    assert page.evaluate("handoffs") == []
    page.evaluate("space.render();reply()")
    expect(take).to_be_enabled()
    take.click()
    assert page.evaluate("handoffs") == [{"id": "fixture", "attempt": 17, "turn": 17}]
    page.evaluate("space.show('browser');env.user.handle='other';space.render();reply()")
    expect(dialog).to_be_hidden()
    assert not errors, errors
    page.close()
    print("PASS preview privacy, stale frames, review lock, owner checks, team usage and bound handoff")
    check_review_receipt(browser, origin)


def check_review_receipt(browser, origin):
    import json
    page = browser.new_page(service_workers="block", viewport={"width":375, "height":810})
    page.set_default_timeout(6000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    url = origin+"/receipt-fixture"
    page.route(url, lambda route: route.fulfill(content_type="text/html", body='<button id="runsButton"></button>'))
    page.goto(url)
    page.evaluate("""async () => {
        const {agentRuns}=await import('/agent-runs.js');
        const result='خاص للإختبار';
        const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(result));
        const hash=Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
        const now=Date.now();
        window.task={id:'test',title:'Fixture',format:'txt',result,created:now,state:'complete',
            events:[{created:now,state:'complete'}],activity:[],
            verification:{passed:true,checks:[true],evidence:{},resultSha256:hash,checkedAt:now,spans:[[0,3]]}};
        window.actions=[];
        window.runs=agentRuns({lang:()=>'en',owner:()=>'member',enabled:()=>true,
          report:e=>{throw e},capabilities:()=>({user:{handle:'member'}}),
          request:async(path,data)=>{
            if(path==='/api/agent/artifact?id=test&manifest=1'&&data===undefined)
              return {appendix:window.appendix,resultSha256:window.otherSource?'0'.repeat(64):hash,sha256:hash,format:'txt',bytes:new TextEncoder().encode(result).length};
            if(path.startsWith('/api/agent/run'))return structuredClone(task);
            if(path==='/api/agent/center')return {items:[],unread:0};
            actions.push({path,data});
          }});
        await runs.open(task.id);
    }""")
    dialog=page.locator("dialog.agent-runs")
    dialog.get_by_text("Review evidence", exact=True).click()
    expect(dialog.get_by_text("خاص", exact=True)).to_be_visible()
    with page.expect_download() as result:
        dialog.get_by_role("button", name="Download review receipt").click()
    data=json.loads(result.value.path().read_text())
    assert data["checkSpansUtf16"]==[[0,3]] and "خاص" not in str(data)
    private_file={"name":"private-name.txt","mimeType":"text/plain","buffer":"خاص للإختبار".encode()}
    picker=dialog.get_by_label("Compare a downloaded file",exact=True)
    picker.set_input_files(private_file)
    expect(dialog.get_by_text("File matches the current",exact=False)).to_be_visible()
    picker.set_input_files({**private_file,"buffer":"خاص للإختباج".encode()})
    expect(dialog.get_by_text("File differs",exact=False)).to_be_visible()
    page.evaluate("window.appendix='references'")
    picker.set_input_files(private_file)
    expect(dialog.get_by_text("File matches the current download with references",exact=False)).to_be_visible()
    page.evaluate("window.otherSource=true")
    picker.set_input_files(private_file)
    expect(dialog.get_by_text("Cannot bind",exact=False)).to_be_visible()
    page.evaluate("task.result='Changed';runs.open(task.id)")
    expect(dialog.get_by_text("Review evidence", exact=True)).to_have_count(0)
    page.evaluate("""async()=>{
        task.state='running';task.result='';delete task.verification;
        task.review={id:'expiry',detail:'Example action',expires:Date.now()+1000};
        await runs.open(task.id);
    }""")
    approve=dialog.get_by_role("button",name="Approve once")
    expect(approve).to_be_enabled()
    expect(approve).to_be_disabled()
    expect(dialog.get_by_text("Decision expired",exact=True)).to_be_visible()
    page.evaluate('''async()=>{task.control={attempt:123,stopping:true};task.review.expires=Date.now()+30000;
        task.estimate={low:100,high:200};task.effort="balanced";task.tokenUsage={tokens:420};await runs.open(task.id)}''')
    expect(approve).to_have_count(0)
    expect(dialog.get_by_text("Usage exceeded",exact=False)).to_be_visible()
    dialog.get_by_role("button",name="Live workspace",exact=True).click()
    expect(page.locator("dialog.task-space")).to_be_visible()
    page.evaluate("window.dispatchEvent(new Event('offline'))")
    expect(page.locator("dialog.task-space")).to_be_hidden()
    expect(dialog.locator(".run-status")).to_contain_text("Offline")
    page.evaluate("delete task.review;task.state='paused';window.dispatchEvent(new Event('online'))")
    expect(dialog.locator(".run-status")).to_have_text("")
    expect(approve).to_have_count(0)
    assert not page.evaluate("actions")
    assert not errors,errors
    page.close()
    print("PASS review receipt, result binding, approval expiry and read-only network recovery")
