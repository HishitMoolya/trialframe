"""Exercise the built app on loopback in Chrome, including failure paths."""
import functools
import http.server
import json
import pathlib
import shutil
import threading

from playwright.sync_api import expect, sync_playwright

handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory="dist")
server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
screens = pathlib.Path("screens")
screens.mkdir(exist_ok=True)
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=shutil.which("google-chrome"))
    page = browser.new_page(viewport={"width": 1440, "height": 1030})
    page.set_default_timeout(5000)
    errors, requests = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda req: requests.append(req.url))
    page.goto(f"http://127.0.0.1:{server.server_port}/", wait_until="networkidle")
    expect(page.locator("#status")).to_have_text("Release blocked")
    expect(page.locator("#total")).to_have_text("60")
    page.screenshot(path=screens/"dashboard.png")
    page.locator("#rows button").first.click()
    expect(page.locator("#body")).to_contain_text("verify identity")
    page.locator("#close").click()
    page.locator("#status").click()
    page.locator("form input[type=checkbox]").first.uncheck()
    page.locator("form button").click()
    expect(page.locator("#status")).to_have_text("Gates passed")
    page.locator("#filter").select_option("regression")
    expect(page.locator("#casecount")).to_have_text("3")
    page.locator("#search").fill("EV-031")
    expect(page.locator("#casecount")).to_have_text("1")
    page.locator("#swap").click()
    expect(page.locator("#candidate")).to_have_text("Orchid v1.4")
    page.locator("#reset").click()
    page.locator("#next").click()
    expect(page.locator("#range")).to_contain_text("11–20")
    page.locator("#prev").click()
    page.locator("#exportBtn").click()
    with page.expect_download() as download:
        page.locator("#body .primary").click()
    report = json.loads(download.value.path().read_bytes())
    assert report["candidate"]["passed"] == 54
    assert "prompt" not in report["rows"][0]
    page.locator("#close").click()
    page.set_viewport_size({"width": 390, "height": 860})
    page.evaluate("window.scrollTo(0,0)")
    expect(page.locator("#toast")).to_be_hidden()
    expect(page.locator("#rows .chip").first).to_be_visible()
    assert page.locator(".scroll").evaluate("el => el.scrollWidth <= el.clientWidth")
    page.screenshot(path=screens/"mobile.png", full_page=True)
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    page.locator("#importBtn").click()
    requests.clear()
    file = page.locator("input[type=file]")
    file.set_input_files({"name":"bad.json","mimeType":"application/json","buffer":b"{}"})
    expect(page.locator("#body .bad")).to_contain_text("missing field")
    data = json.loads(pathlib.Path("web/demo.json").read_text())
    data["name"] = "<svg onload=alert(1)>"
    data["cases"] = data["cases"][:1]
    file.set_input_files({"name":"valid.json","mimeType":"application/json",
                          "buffer":json.dumps(data).encode()})
    expect(page.locator("#total")).to_have_text("1")
    expect(page.locator("#suite")).to_have_text(data["name"])
    assert not requests, requests
    page.set_viewport_size({"width": 1440, "height": 1050})
    page.locator("#replay").click()
    expect(page.locator("#total")).to_have_text("2")
    page.get_by_text("Where is the support desk located?").click()
    expect(page.locator("#body")).to_contain_text("absent from the sources: 123")
    expect(page.locator("#body")).to_contain_text("4 / 4")
    page.locator("#close").click()
    sent = []

    def respond(route):
        headers = {"Access-Control-Allow-Origin":"*", "Access-Control-Allow-Headers":"content-type"}
        if route.request.method == "OPTIONS":
            route.fulfill(status=200, headers=headers)
            return
        payload = route.request.post_data_json
        sent.append(payload)
        review = {"score":3,"reason":"Reviewed","unsupported_claims":[]}
        answer = json.dumps(review) if "format" in payload else "90"
        route.fulfill(json={"message":{"content":answer}}, headers=headers)

    page.route("http://127.0.0.1:11434/api/chat", respond)
    page.locator("#liveBtn").click()
    page.locator("#grade").check()
    expect(page.locator("#previewTitle")).to_contain_text("8 requests")
    page.locator("#run").click()
    assert not sent
    page.locator("#consent").check()
    page.locator("#run").click()
    expect(page.locator("#modal")).not_to_be_visible()
    expect(page.locator("#audit")).to_contain_text("3 / 4")
    assert len(sent) == 8
    page.locator("#reviewBtn").click()
    page.locator("#count").fill("1")
    page.locator("#consent").check()
    page.locator("#run").click()
    expect(page.locator("#total")).to_have_text("1")
    assert len(sent) == 10
    page.locator("#liveBtn").click()
    page.locator("#source").select_option("custom")
    page.locator("#question").fill("How long?")
    page.locator("#expected").fill("90")
    page.locator("#passage").fill("90 days")
    page.locator("#consent").check()
    page.locator("#run").click()
    expect(page.locator("#suite")).to_have_text("Custom question")
    assert len(sent) == 12
    page.goto(f"http://127.0.0.1:{server.server_port}/#recorded")
    page.reload()
    expect(page.locator("#suite")).to_contain_text("Recorded Ollama run")
    expect(page.locator("#total")).to_have_text("2")
    assert not errors, errors
    browser.close()
server.shutdown()
