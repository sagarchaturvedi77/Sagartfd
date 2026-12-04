import os
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "x")
from datetime import date, timedelta
import research_autopay as ra
from research_pricing import instalment_amounts


def test_trading_days():
    assert ra.is_trading_day(date(2026, 12, 4))        # Friday
    assert not ra.is_trading_day(date(2026, 12, 5))    # Saturday
    assert not ra.is_trading_day(date(2026, 12, 25))   # holiday
    assert ra.next_trading_day(date(2026, 12, 4)) == date(2026, 12, 7)   # Fri -> Mon
    assert ra.next_trading_day(date(2026, 12, 24)) == date(2026, 12, 28)  # skips holiday + weekend


def test_instalments_sum():
    for t in (7080, 11799, 17699, 1234):
        assert sum(instalment_amounts(t)) == t
    sch = ra.instalment_schedule(11799, 6, date(2026, 12, 4))
    assert len(sch) == 2 and sch[0]["date"] == "2026-12-04" and sch[1]["date"] == "2027-03-04" and sum(i["amount"] for i in sch) == 11799
    one = ra.instalment_schedule(7079, 1, date(2026, 12, 4))
    assert [i["date"] for i in one] == ["2026-12-04", "2026-12-19"] and sum(i["amount"] for i in one) == 7079


def test_daily_charge_due_and_idempotent():
    sub = {"kind": "daily", "amount": 470, "charges": [], "expires_at": "2027-12-31T00:00:00+05:30"}
    due = ra.charges_due(sub, date(2026, 12, 4))
    assert due == [{"date": "2026-12-07", "amount": 470}]
    sub["charges"].append({"date": "2026-12-07"})
    assert ra.charges_due(sub, date(2026, 12, 4)) == []


def test_instalment_charge_window():
    sub = {"kind": "inst", "charges": [], "schedule": [{"date": "2026-12-04", "amount": 5}, {"date": "2026-12-19", "amount": 5}]}
    assert ra.charges_due(sub, date(2026, 12, 4)) == []                                     # 1st taken at set-up; 2nd beyond 14d
    assert [c["date"] for c in ra.charges_due(sub, date(2026, 12, 6))] == ["2026-12-19"]    # inside window now
    assert ra.charges_due(sub, date(2026, 12, 19)) == []                                    # due today: too late (needs >=1 day)
