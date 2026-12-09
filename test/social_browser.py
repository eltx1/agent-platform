from secrets import token_hex

from playwright.sync_api import expect


def social_flows(page):
    """Exercise thread publication, quoting a continuation, and feed navigation."""
    suffix = token_hex(4)
    opening = f"افتتاح السلسلة {suffix}"
    continuation = f"تكملة السلسلة {suffix}"
    commentary = f"تعليقي على التكملة {suffix}"

    page.locator("#socialNav").click()
    page.locator("#post").fill(opening)
    page.get_by_role("button", name="＋ أضف منشورًا للسلسلة").click()
    page.get_by_label("المنشور 2", exact=True).fill(continuation)
    page.locator("#publish").click()

    feed = page.locator("#feed")
    root = feed.get_by_text(opening, exact=True).locator("..")
    root.get_by_role("button", name="سلسلة · 1 / 2").click()
    cards = feed.locator("article.post")
    expect(cards).to_have_count(2)
    expect(cards.nth(0).locator(":scope > p")).to_have_text(opening)
    expect(cards.nth(1).locator(":scope > p")).to_have_text(continuation)

    cards.nth(1).locator("summary").click()
    cards.nth(1).get_by_role("button", name="اقتباس المنشور").click()
    expect(page.locator("#threadComposer .result p")).to_have_text(continuation)
    page.locator("#post").fill(commentary)
    page.locator("#publish").click()

    quote = feed.get_by_text(commentary, exact=True).locator("..")
    expect(quote.locator("blockquote p")).to_have_text(continuation)
    quote.locator("blockquote").get_by_role("button").click()
    expect(cards).to_have_count(2)
    expect(cards.nth(1).locator(":scope > p")).to_have_text(continuation)
    feed.get_by_role("button", name="الرجوع إلى الفيد").click()
    expect(quote).to_be_visible()
    expect(feed.locator("article.post > p").filter(has_text=continuation)).to_have_count(0)
    expect(page.locator("#postForm")).to_be_visible()
