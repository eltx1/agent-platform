from secrets import token_hex
from urllib.parse import urlsplit

from playwright.sync_api import expect


def messages_flow(page):
    origin = urlsplit(page.url)
    base = f"{origin.scheme}://{origin.netloc}"
    second_handle = f"dm_{token_hex(4)}"
    sender = page.locator("#account").inner_text().lstrip("@")
    other = page.context.browser.new_context(locale="ar-EG")
    try:
        response = other.request.post(
            f"{base}/api/register",
            headers={"Origin": base},
            data={"handle": second_handle, "password": "testing-only-password"},
        )
        assert response.ok, response.text()
        recipient = other.new_page()
        recipient.goto(base)

        page.bring_to_front()
        page.locator("#socialNav").click()
        page.get_by_role("button", name="الرسائل", exact=True).click()
        page.get_by_label("اسم المستلم", exact=True).fill(second_handle)
        page.get_by_role("button", name="فتح", exact=True).click()
        page.get_by_label("رسالة خاصة", exact=True).fill("رسالة من حساب منفصل")
        page.get_by_role("button", name="إرسال خاص", exact=True).click()
        sent = page.locator("#feed .bubble").filter(has_text="رسالة من حساب منفصل")
        expect(sent.get_by_text("تم الإرسال", exact=True)).to_be_visible()

        recipient.bring_to_front()
        recipient.locator("#socialNav").click()
        recipient.get_by_role("button", name="الرسائل", exact=True).click()
        contact = recipient.locator("#feed button").filter(has_text=f"@{sender}")
        expect(contact.get_by_text("1 غير مقروءة", exact=True)).to_be_visible()
        with recipient.expect_response(lambda r: r.url.endswith("/api/inbox/read") and r.ok):
            contact.click()
        expect(recipient.locator("#feed .bubble p")).to_have_text("رسالة من حساب منفصل")
        page.bring_to_front()
        expect(sent.get_by_text("مقروءة", exact=True)).to_be_visible(timeout=20000)
        recipient.bring_to_front()
        recipient.get_by_role("button", name="كل المحادثات").click()
        expect(contact).to_be_visible()
        expect(contact.get_by_text("1 غير مقروءة", exact=True)).to_have_count(0)
    finally:
        other.close()
