"""Exercises the real member view, using local data without sending work."""
from playwright.sync_api import expect


def check_apps(page, origin):
    page.set_default_timeout(7000)
    app = page.locator("dialog.lord-apps")
    launch = page.locator("#launchApps")
    launch.click()
    expect(app.locator("[data-app]")).to_have_count(12)
    assert app.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    page.screenshot(path="artifacts/apps-mobile.png", animations="disabled")
    search = app.get_by_role("searchbox")
    search.fill("ترجم")
    expect(app.locator("[data-app]")).to_have_count(1)
    search.fill("تطبيق Android")
    expect(app.locator('[data-app="Developer"]')).to_be_visible()
    search.fill("")
    for key in ["Research", "Developer", "Excel", "Writer", "Slides", "PDF", "Video", "Browser", "Translator", "Designer", "Marketing", "Business"]:
        app.locator('[data-app="' + key + '"]').click()
        expect(app.locator("h2")).to_have_text("Lord " + key)
        assert app.evaluate("e=>e.scrollWidth<=e.clientWidth+1"), key
        fields = app.locator(".apps-form input")
        buttons = app.locator(".apps-actions button")
        if key == "Excel":
            fields.first.set_input_files([{"name": n+".csv", "mimeType": "text/csv", "buffer": b} for n,b in
                                         [("one", b"code,value\nA,2"), ("two", b"value,code\n4,B")]])
            buttons.nth(1).click()
            expect(app.locator("pre")).to_contain_text('"B","4"')
        if key == "Video":
            # Built-in fixture contains real VP8 frames and an Opus speech track.
            # No camera, microphone or submitted model call is required.
            calls = []
            def reject_submission(route):
                calls.append(route.request.url)
                route.abort()
            page.route("**/api/chat", reject_submission)
            try:
                buttons.nth(2).click()
                video = app.locator(".lord-video")
                expect(video.locator(".video-levels")).to_contain_text("dBFS", timeout=15000)
                expect(video.locator("canvas")).to_have_count(10)
                assert video.locator("video").evaluate("v=>v.paused")
                video.locator(".video-seek").nth(4).click()
                assert video.locator("video").evaluate("v=>v.paused && Math.abs(v.currentTime - 1.8)<.08")
                choices = video.locator('figure input[type=checkbox]')
                expect(video.locator("figure input:checked")).to_have_count(3)
                assert choices.nth(1).is_disabled()
                choices.first.uncheck()
                assert choices.nth(1).is_enabled()
                # Low-memory browsers keep the default model only. Opening the
                # panel loads the real helper but must never start a worker.
                page.evaluate("""() => {
                  Object.defineProperty(navigator,'deviceMemory',{value:2, configurable:true});
                  window.videoWorkers=0;
                  window.Worker=class extends Worker {constructor(...args){super(...args);window.videoWorkers++}};
                }""")
                model = video.locator(".video-local-model")
                model.locator("summary").click()
                expect(model).to_contain_text("65")
                expect(model.locator("input[type=checkbox]")).to_have_count(0)
                assert page.evaluate("window.videoWorkers") == 0
                page.evaluate("() => { delete navigator.deviceMemory; window.Worker=Object.getPrototypeOf(window.Worker); }")
                assert app.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
                assert not calls
            finally:
                page.unroute("**/api/chat", reject_submission)
        if key == "Designer":
            fields.first.fill("Lord light")
            buttons.first.click()
            expect(app.locator("canvas")).to_have_attribute("width", "1080")
            with page.expect_download() as dl:
                app.locator(".apps-preview button").click()
            assert dl.value.path().read_bytes()[:4] == b"\x89PNG"
        if key in ("Marketing", "Business"):
            values = [100, 250, 5000, 200] if key == "Marketing" else [500, 300, 50]
            for i, value in enumerate(values):
                app.locator('input[type=number]').nth(i).fill(str(value))
            buttons.nth(1).click()
            expect(app.locator("pre")).to_contain_text("2.50" if key == "Marketing" else "30.00%")
        if key == "Business":
            app.get_by_role("button", name="قارن سيناريوهات المبيعات").click()
            expect(app.locator("pre")).to_contain_text("170.00")
            with page.expect_download() as dl:
                app.get_by_role("button", name="تنزيل CSV").click()
            assert b"130.00" in dl.value.path().read_bytes()
        if key == "Writer":
            app.locator(".apps-form select").first.select_option("video script")
            app.locator("textarea").fill("First line\nالسطر التالي")
            app.get_by_role("button", name="توقيت النص على الجهاز").click()
            with page.expect_download() as dl:
                app.get_by_role("button", name="تنزيل SRT").click()
            assert b"00:00:30,000" in dl.value.path().read_bytes()
        assert app.evaluate("e=>e.scrollWidth<=e.clientWidth+1"), key
        app.locator(".apps-bar button").first.click()
    page.keyboard.press("Escape")
    page.set_default_timeout(30000)
    expect(app).not_to_be_visible()
    launch.click()
    app.locator('[data-app="Designer"]').click()
    app.locator('.apps-form input').first.fill("Private headline")
    app.locator('textarea').fill("Only the garden")
    app.locator('.apps-actions button').last.click()
    expect(page.locator('#mediaPrompt')).to_have_value('Only the garden')
    page.locator('#closeMedia').click()
    check_video_turn(page, origin)


def check_briefs(page):
    app = page.locator("dialog.lord-apps")
    page.locator("#launchApps").click()
    app.locator('[data-app="Developer"]').click()
    brief = "اعمل تطبيق Android لمتابعة قائمة المهام"
    app.locator("textarea").fill(brief)
    app.locator(".apps-actions button").first.click()
    expect(page.locator("#prompt")).to_have_value(brief)
    expect(page.locator("#appChoiceSelect")).to_have_value("auto")
    expect(page.locator("#appChoiceSelect option:checked")).to_contain_text("Android")
    page.locator("#prompt").fill("")
    for key, fmt in [("Developer", "site"), ("Writer", "txt"), ("Slides", "txt"), ("Translator", "txt"), ("Browser", "txt")]:
        page.locator("#launchApps").click()
        app.locator('[data-app="' + key + '"]').click()
        app.locator("textarea").fill("Test brief")
        if key == "Translator":
            app.locator("input[type=text]").first.fill("Arabic")
        if key == "Browser":
            for url in ("https://admin.local/", "https://127.1/", "https://example.org/%6cogin", "https://example.org/?"):
                app.locator("input[type=url]").fill(url)
                app.locator(".apps-actions button").first.click()
                expect(app.get_by_role("status")).to_contain_text("HTTPS")
                expect(page.locator("#prompt")).to_have_value("")
            app.locator("input[type=url]").fill("https://example.org/")
        app.locator(".apps-actions button").first.click()
        expect(app).not_to_be_visible(timeout=4000)
        assert "Test brief" in page.locator("#prompt").input_value()
        expect(page.locator("#agentFormat")).to_have_value(fmt)
        if key == "Slides":
            assert "slides" in page.locator("#prompt").input_value()
        page.locator("#prompt").fill("")
    page.locator("#agentFormat").select_option("auto")


def check_video_turn(page, origin):
    """Check the consent boundary and draft payload with a local member fixture."""
    import base64
    import json

    turns = []

    def vision_state(route):
        response = route.fetch()
        route.fulfill(response=response, json={**response.json(), "inference": True})

    def vision_turn(route):
        turns.append(route.request.post_data_json)
        route.fulfill(status=200, content_type="application/x-ndjson",
                      body='{"type":"delta","delta":"Scene estimate"}\n{"type":"done","truncated":false}\n')

    def optional_model(route):
        # Stub only the local recognizer. Its sole media argument must already
        # be the chosen slice of the decoded clip, never the original file.
        route.fulfill(content_type="text/javascript", body="""
          export const speechDownloadMB=65,speechEnhancedMB=195;
          export const speechSupported=()=>true;
          window.videoPasses=0;window.qualitySelections=[];
          export async function recognizeSpeech(input,locale,signal,progress,options){
            window.qualitySelections.push(options);
            if(!(input instanceof AudioBuffer)||Math.abs(input.duration-1.6)>.001||
              locale!=='en-US'||!input.getChannelData(0).some(s=>Math.abs(s)>.02))throw Error('audio');
            progress({phase:'recognizing',percent:40});
            if(++window.videoPasses===1)await new Promise((_,reject)=>{
              signal.addEventListener('abort',()=>reject(new DOMException('stopped','AbortError')),{once:true});
            });
            return {text:'Private model words',gaps:[{start:.1,end:.5}],segments:[{start:.7,end:1.02,text:'Private model words'}]};
          }
        """)

    def reject_work(route):
        route.fulfill(status=400, json={'error': 'invalid_file'})

    try:
        page.set_default_timeout(10000)
        page.route("**/api/state", vision_state)
        page.route("**/api/chat", vision_turn)
        page.route("**/offline-speech.js*", optional_model)
        # Intercept the draft before it can persist or affect another test.
        page.route("**/api/work", reject_work)
        page.goto(origin + "/#agent")
        page.reload()
        # Exercise the real clip track, stub only the platform speech decoder.
        page.evaluate("""() => {
          Object.defineProperty(navigator,'deviceMemory',{value:8,configurable:true});
          window.SpeechRecognition = class {
            get processLocally(){return this.local}
            set processLocally(on){this.local=on}
            static async available(){return 'available'}
            abort(){}
            start(track){
              if(!this.local || track.kind!=='audio' || !this.interimResults) throw Error('unexpected input');
              this.onstart();
              this.onresult({results:[{isFinal:false,0:{transcript:'Provisional dialogue'}}]});
              this.onerror({error:'no-speech'});
            }
          }
        }""")
        page.locator("#launchApps").click()
        app = page.locator("dialog.lord-apps")
        app.locator('[data-app="Video"]').click()
        app.locator(".apps-form textarea").fill("Private edit goal")
        buttons = app.locator(".apps-actions button")
        buttons.nth(2).click()
        video = app.locator(".lord-video")
        expect(video.locator(".video-levels")).to_contain_text("dBFS")
        captions = video.locator('input[type=file]')
        dialogue = video.locator('textarea').last
        video.get_by_role("button", name="تفريغ صوت الفيديو على الجهاز").click()
        review = video.get_by_role("button", name="استخدام المسودة بعد المراجعة")
        expect(review).to_be_visible()
        expect(dialogue).to_have_value("")
        assert not turns
        review.click()
        expect(dialogue).to_have_value("Provisional dialogue")
        expect(captions).to_be_disabled()
        dialogue.fill("")
        expect(captions).to_be_enabled()
        model = video.locator(".video-local-model")
        model.locator("summary").click()
        assert video.locator("select option").all_text_contents()[:4] == ["ar-EG", "ar-SA", "ar-AE", "ar-JO"]
        expect(model).to_contain_text("65")
        expect(model).to_contain_text("195")
        tip = model.get_by_text("للعامية المصرية",exact=False)
        expect(tip).not_to_be_visible()
        video.locator("select").select_option("ar-EG")
        expect(tip).to_be_visible()
        video.locator("select").select_option("en-US")
        expect(tip).not_to_be_visible()
        quality = model.get_by_role("checkbox")
        expect(quality).not_to_be_checked()
        assert page.evaluate("window.videoPasses") == 0 and not turns
        model.locator("input[type=number]").first.fill("1.2")
        model.locator("input[type=number]").last.fill("2.8")
        run = model.get_by_role("button", name="تنزيل النموذج عند الحاجة والتفريغ محليًا")
        run.click()
        expect(model.get_by_role("status")).to_contain_text("40%")
        expect(quality).to_be_disabled()
        assert page.evaluate("window.qualitySelections") == [{}]
        model.get_by_role("button", name="إلغاء التفريغ المحلي").click()
        expect(model.get_by_role("status")).to_contain_text("أُلغي")
        expect(dialogue).to_have_value("")
        quality.check()
        run.click()
        draft_box = model.locator("textarea")
        expect(draft_box).to_have_value("[1.9–2.22s] Private model words")
        expect(dialogue).to_have_value("")
        expect(model.get_by_role("status")).to_contain_text("1.3–1.7s")
        assert page.evaluate("window.videoPasses") == 2 and not turns
        assert page.evaluate("window.qualitySelections") == [{}, {"quality": "small"}]
        draft_box.fill("[1.9–2.22s] Checked words")
        model.get_by_role("button", name="إضافة النص المراجع للحوار").click()
        expect(dialogue).to_have_value("[1.9–2.22s] Checked words")
        video.get_by_text("راجع الحوار مع الفيديو", exact=True).click()
        video.get_by_role("button", name="1.9s · Checked words").click()
        expect(video.locator("video + p")).to_have_text("Checked words")
        dialogue.fill("[١٫٩–٢٫٢٢ث] Revised words")
        expect(video.locator("video + p")).to_have_text("Revised words")
        assert app.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        dialogue.fill("")
        expect(video.locator("video + p")).to_have_text("")
        # Unapproved model output must still be absent from the task.
        expect(model.locator("input[type=number]").first).to_have_value("2.8")
        model.locator("input[type=number]").first.fill("1.2")
        model.locator("input[type=number]").last.fill("2.8")
        run.click()
        expect(draft_box).to_have_value("[1.9–2.22s] Private model words")
        expect(dialogue).to_have_value("")
        assert not turns
        captions.set_input_files(dict(name="dialogue.vtt", mimeType="text/vtt",
                                      buffer=b"WEBVTT\n\n00:00.500 --> 00:01.800\nPrivate dialogue"))
        expect(dialogue).to_have_value("[0.5–1.8s] Private dialogue")
        expect(captions).to_be_disabled()
        # Check native support independently. Some decoders return a PTS
        # but omit duration, in which case a full frame of uncertainty is real.
        has_duration = video.locator("video").evaluate('''async v => {
          if (v.readyState < 2) await new Promise(resolve=>v.addEventListener("loadeddata", resolve, {once:true}));
          const frame = new VideoFrame(v);
          try { return frame.duration > 0 } finally { frame.close() }
        }''')
        choices = video.locator('figure input[type=checkbox]')
        choices.first.uncheck()
        video.locator('figure input:checked').first.uncheck()
        video.locator("video").evaluate('''v => new Promise(resolve=>{
          v.addEventListener("seeked",resolve,{once:true}); v.currentTime=.71;
        })''')
        video.locator("div > button").first.click()
        expect(choices).to_have_count(11)
        expect(video.locator("figure input:checked")).to_have_count(2)
        assert not turns
        video.locator(":scope > button").first.click()
        descriptions = video.locator("textarea").first
        expect(descriptions).to_have_value("Scene estimate")
        assert len(turns) == 1
        sent = turns[0]
        assert sent["expectedHandle"] and "thread" not in sent and "Private" not in json.dumps(sent)
        assert "Provisional dialogue" not in json.dumps(sent)
        images = sent['file']['images']
        assert len(images) == 2 and sent['file']['content'].count("Image ") == 2
        for url in images:
            prefix, data = url.split(",", 1)
            assert prefix == "data:image/jpeg;base64"
            raw = base64.b64decode(data, validate=True)
            assert raw.startswith(b"\xff\xd8\xff") and raw.endswith(b"\xff\xd9")
        descriptions.fill("Reviewed scene")
        dialogue.fill("[0.5–1.8s] Reviewed dialogue")
        expect(video.locator("figure").last.locator("small")).to_contain_text("Reviewed dialogue")
        buttons.nth(1).click()
        expect(page.locator("#agentFiles")).to_contain_text("timeline.txt")
        with page.expect_request("**/api/work") as request:
            page.locator("#saveTask").click()
        draft = request.value.post_data_json
        assert "Private edit goal" in draft["title"] and draft["run"] is False
        assert "data:image" not in json.dumps(draft) and "Private dialogue" not in json.dumps(draft)
        assert "Private model words" not in json.dumps(draft)
        evidence = json.loads(draft["file"]["content"])
        assert evidence["visualNotes"] == "Reviewed scene" and len(evidence["visualFrameSeconds"]) == 2
        assert evidence["visualFrameSeconds"][0] == .71
        assert evidence["frameDialogue"][0]["sampleSecond"] == .71
        assert evidence["frameDialogue"][0]["cueRangesSeconds"] == [[.5,1.8]]
        assert evidence["frameDialogue"][1]["cueRangesSeconds"] == []
        assert evidence["captions"] == "[0.5–1.8s] Reviewed dialogue"
        # The independent WebM fixture switches at 1.50 and 3.00 seconds.
        # Keep the ten thumbnail positions while narrowing candidate windows.
        ranges = evidence["candidateCutWindows"]
        print("Lord Video estimated transitions", ranges, "frame duration available", has_duration, flush=True)
        assert [w["sampleSecond"] for w in ranges] == [1.8, 3.16], ranges
        for w, at in zip(ranges, (1.5, 3.0)):
            if has_duration:
                assert 0 < w["to"] - w["from"] <= .05, (at, ranges)
            else:
                assert abs(w["from"] - (at - 1 / 6)) < .01, (at, ranges)
                assert abs(w["to"] - at) < .01, (at, ranges)
            assert w["from"] - .02 <= at <= w["to"] + .02, (at, ranges)
        assert evidence["audio"]["state"] == "measured" and len(evidence["samples"]) == 10
        assert len(turns) == 1
    finally:
        page.unroute("**/api/work", reject_work)
        page.unroute("**/api/chat", vision_turn)
        page.unroute("**/offline-speech.js*", optional_model)
        page.unroute("**/api/state", vision_state)
        page.set_default_timeout(30000)
        page.reload()
        expect(page.locator("#desk")).to_be_visible()
