"""Exercise the live tariff editor and alias replay on the disposable finance fixture."""
from datetime import datetime, timedelta, timezone
import json
import sqlite3

from playwright.sync_api import expect


def exercise_prices(page, section, db_path):
    when = datetime.now(timezone.utc)
    now = int(when.timestamp() * 1000)
    target = {"model": "sample/direct", "fingerprint": "a" * 64, "routes": ["agent"]}
    with sqlite3.connect(db_path) as db:
        db.execute("INSERT OR IGNORE INTO ai_models VALUES('agent','Gateway',1,0,NULL,NULL)")
        db.execute("INSERT OR REPLACE INTO ai_access VALUES('Starter','agent','agent',1)")
        db.execute("INSERT INTO model_observations(work,model,at,channel,kind) VALUES('job/2',?,?,'agent','simple')",
                   (target['model'], now))
        db.execute("INSERT INTO model_sources VALUES('job/2',NULL,'ledger',NULL)")
        db.execute("INSERT INTO ai_usage_split VALUES('job/2',0,0)")
        db.execute("INSERT INTO ai_call_identity VALUES('job/2',?,?,?)", (target['model'], target['fingerprint'], now))
        db.execute("INSERT OR REPLACE INTO evaluation_status VALUES(1,?,?)", (now, json.dumps({"targets": [target]})))
    ops = section.locator(".ops-center")
    ops.locator("summary").click()
    ops.get_by_role("button", name="Model tariffs").click()
    ops.get_by_label("Input rate", exact=True).fill("1")
    ops.get_by_label("Output rate", exact=True).fill("2")
    ops.get_by_label("Cache read rate", exact=True).fill("0.25")
    ops.get_by_label("From UTC").fill((when - timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M"))
    ops.get_by_label("Until UTC (exclusive)").fill((when + timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M"))
    ops.get_by_label("Tariff reference without secrets").fill("Sample tariff 01")
    with page.expect_response(lambda r: r.url.endswith("/api/admin/quality") and r.request.method == "POST") as saved:
        ops.get_by_role("button", name="Add tariff").click()
    assert saved.value.ok
    expect(ops.locator("tbody")).to_contain_text("Sample tariff 01")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    ops.get_by_role("button", name="Routing simulator").click()
    ops.get_by_label("Simulated plan").select_option("Starter")
    ops.get_by_label("Channel to simulate").select_option("agent")
    ops.get_by_label("Workload").select_option("simple")
    ops.get_by_label("Candidate route").select_option("agent")
    ops.get_by_role("button", name="Simulate only").click()
    expect(ops.locator("tbody").last).to_contain_text("$0.000034")
    expect(ops.locator("tbody").last).to_contain_text("Sample tariff 01")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    ops.get_by_role("button", name="Model tariffs").click()
    ops.get_by_role("button", name="Revoke", exact=True).click()
    expect(ops.locator("tbody")).to_contain_text("Revoked")
    with sqlite3.connect(db_path) as db:
        assert db.execute("SELECT cost FROM ai_ledger WHERE work='job/2'").fetchone() == (None,)
    print("OK — connection tariff, alias replay, mobile layout and revocation")
