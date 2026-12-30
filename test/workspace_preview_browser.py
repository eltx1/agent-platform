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
    page.evaluate("reply()")
    expect(take).to_be_enabled()
    expect(frame).to_be_visible()
    page.evaluate("job.review={id:'approval'};space.render()")
    assert frame.get_attribute("src") is None
    expect(take).to_be_disabled()
    button("Team").click()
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
