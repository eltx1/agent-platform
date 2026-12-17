"""Synthetic sources and local-only ICE on two isolated browser contexts."""
import os, secrets
from playwright.sync_api import sync_playwright, expect
origin='http://127.0.0.1:4173'
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROME_BIN'),args=['--no-sandbox','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required'])
    def join():
        ctx=browser.new_context(locale='en-US',permissions=['camera','microphone'])
        page=ctx.new_page()
        page.on('dialog',lambda d:d.accept())
        page.add_init_script("window.RTCPeerConnection=class extends RTCPeerConnection{constructor(){super({iceServers:[]})}}")
        response=ctx.request.post(origin+'/api/register',headers={'Origin':origin},data={'handle':'live_'+secrets.token_hex(5),'password':secrets.token_urlsafe(18)})
        assert response.ok, response.status
        page.goto(origin+'/#social')
        return page.locator('#livePanel')
    host=join()
    viewer=join()
    host.get_by_text('Live video & voice spaces').click()
    host.get_by_label('Room title').fill('Test broadcast')
    host.get_by_text('Start video').click()
    expect(host.locator('video')).to_be_visible(timeout=10000)
    viewer.get_by_text('Live video & voice spaces').click()
    viewer.get_by_role('button',name='Video · Test broadcast',exact=False).click()
    expect(viewer.locator('video')).to_be_visible(timeout=18000)
    viewer.page.wait_for_function("document.querySelector('#livePanel video')?.videoWidth > 0",timeout=16000)
    host.get_by_text('End room').click()
    expect(viewer.get_by_text('Session ended.')).to_be_visible(timeout=8000)
    browser.close()
