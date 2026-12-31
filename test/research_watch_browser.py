"""Check owner review, project provenance and the plan meter on an isolated server.
Seed the local SQLite read model. No broker, model, or external requests.
"""
import json, os, socket, sqlite3, subprocess, tempfile, time, urllib.request
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


def check_knowledge(browser, origin, path):
    page=browser.new_page(service_workers='block',locale='en-US',viewport={'width':375,'height':810})
    page.set_default_timeout(7500)
    errors=[]
    page.on('pageerror',lambda error:errors.append(str(error)))
    page.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
    page.goto(origin+'/#signup')
    page.locator('#handle').fill('knowledge_test')
    page.locator('#password').fill('test-knowledge-password')
    page.locator('#authGo').click()
    expect(page.locator('#desk')).to_be_visible()
    if page.locator('html').get_attribute('lang')=='ar':
        page.locator('#lang').click()
    at=int(time.time()*1000)
    with sqlite3.connect(path) as db:
        owner=db.execute("SELECT id FROM users WHERE handle='knowledge_test'").fetchone()[0]
        db.execute("UPDATE runtime_policy SET settings=json_set(settings,'$.contextBytes',1024)")
        db.execute("INSERT INTO projects VALUES('recap',?,'Launch','',?)",(owner,at))
        db.execute("INSERT INTO project_brains VALUES('recap',?)",(json.dumps({'recall':True}),))
        for job,state,result in [('done','complete','العربية '*160),('open','uncertain','private content')]:
            db.execute("INSERT INTO work VALUES(?,?,'agent',?,?,?)",(job,owner,'Review '+job,result,at))
            db.execute("INSERT INTO agent_jobs VALUES(?,?,?,?,?)",(job,owner,state,at,at))
            db.execute("INSERT INTO project_tasks VALUES(?,'recap','data',NULL)",(job,))
        db.execute("INSERT INTO routines VALUES('counts',?,NULL,'data','Daily counts',3600000,?,0,'open','review')",(owner,at+3600000))
        db.execute("UPDATE project_tasks SET routine='counts' WHERE id IN ('open','done')")
        baseline=['price 7 usd.']
        new=['price '+str(n)+' usd.' for n in range(8,13)]
        change={'added':new[:3],'removed':baseline,'addedCount':5,'removedCount':1,'shortened':True,'at':at,'since':at-3600000}
        db.execute("""INSERT INTO source_watch(id,owner,url,topic,period,due,checked,snapshot,change,version,status,mode,baseline)
            VALUES('test',?,'https://example.org/data','price',3600000,?,?,?,?,1,'checked','numbers',?)""",
            (owner,at+3600000,at,json.dumps(new),json.dumps(change),json.dumps(baseline)))
    page.locator('#openStudio').click()
    panel=page.locator('dialog.suite-dialog')
    def pick(name):
        panel.get_by_role('button',name=name,exact=True).click()
    pick('Research Watch (1)')
    panel.get_by_label('Notify me about',exact=True).select_option('numbers')
    expect(panel.locator('ins')).to_have_count(3)
    pick('Show all changes')
    expect(panel.locator('ins')).to_have_count(5)
    expect(panel.locator('del')).to_have_text('price 7 usd.')
    pick('Mark read')
    expect(panel.locator('ins')).to_have_count(0)
    expect(panel.get_by_role('button',name='Research Watch',exact=True)).to_be_visible()
    with sqlite3.connect(path) as db:
        assert db.execute('SELECT change,baseline FROM source_watch').fetchone()==(None,None)
    pick('Projects')
    panel.get_by_label('Select project',exact=True).select_option('recap')
    recap=panel.locator('.project-resume')
    expect(recap).to_contain_text('This result is shortened')
    expect(recap).to_contain_text('Open original task')
    expect(recap).not_to_contain_text('private content')
    expect(panel.locator('.project-meter')).to_contain_text('1,024')
    panel.get_by_label('Goals',exact=True).fill('ق'*600)
    expect(panel.locator('.project-meter')).to_contain_text('Shorten notes')
    pick('Schedule')
    expect(panel).to_contain_text('Schedule on hold · Uncertain outcome')
    pick('Run history')
    expect(panel).to_contain_text('Latest 15 runs')
    expect(panel.get_by_role('button',name='Uncertain outcome')).to_be_visible()
    expect(panel.get_by_role('button',name='· Complete')).to_be_visible()
    assert not errors,errors
    page.close()
    print('PASS Research Watch, all differences, owner receipt, plan meter, project recap and scheduled history')


if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='lord-watch-check-') as directory:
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
                check_knowledge(browser,origin,Path(directory)/'app.sqlite')
                browser.close()
        finally:
            server.terminate()
            server.wait(10)
