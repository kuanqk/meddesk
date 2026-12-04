"""
Rolling-window sync and pruning of rows deleted in MacDent (04.12.2026).

The hourly sync used to read only "today": a day the timer missed stayed
empty forever, and payments/appointments deleted in MacDent stayed in
meddesk. Now the timer reads the last N days, and rows of the synced window
that MacDent no longer returns are removed – but only when the fetch reached
the end of the window (a failed page must never wipe real data).
"""

from datetime import date, time, timedelta
from decimal import Decimal
from io import StringIO
from unittest.mock import MagicMock, patch

import pytest
from django.core.management import call_command

from apps.accounts.models import Clinic
from apps.finance.models import DoctorRevenue, PatientVisit, RoomAppointment
from apps.finance.services.macdent import MacDentClient
from apps.finance.services.occupancy import sync_room_appointments
from apps.finance.services.patients import sync_patient_visits
from apps.finance.services.sync import FinanceSyncService
from apps.staff.models import StaffMember

D1, D2, D3 = date(2026, 9, 1), date(2026, 9, 2), date(2026, 9, 3)


@pytest.fixture
def doctor(db):
    clinic = Clinic.objects.create(name="Test Clinic", slug="test-clinic")
    return StaffMember.objects.create(clinic=clinic, name="Dr. House", role="doctor", macdent_id="777")


def pay(pid, d, summ=1000, patient=500):
    return {"id": pid, "patient": patient, "doctor": "777", "date": d.strftime("%d.%m.%Y"), "summ": summ, "dolg": 0, "uslugi": []}


def visit(pid, d):
    return PatientVisit.objects.create(macdent_payment_id=pid, macdent_patient_id=500, date=d)


def appt(aid, d):
    return {"id": aid, "cabinet": "1", "doctor": "777", "date": d.strftime("%d.%m.%Y"), "start": "10:00", "end": "11:00", "status": 4}


# ── MacDentClient: completeness flag ────────────────────────────────────────

def _client_with_pages(pages):
    client = MacDentClient.__new__(MacDentClient)
    client.token = "t"
    client.last_fetch_complete = False
    client._post = MagicMock(side_effect=pages)
    return client


def test_fetch_is_complete_when_it_reaches_older_dates():
    client = _client_with_pages([
        {"response": 1, "maxPage": 5, "pays": [pay(2, D2)]},
        {"response": 1, "maxPage": 5, "pays": [pay(1, D1), pay(0, D1 - timedelta(days=1))]},
    ])
    result = client.get_payments(D1.isoformat(), D2.isoformat())
    assert [p["id"] for p in result] == [2, 1]
    assert client.last_fetch_complete is True


def test_fetch_is_incomplete_when_a_page_fails():
    # _post returns {} on any request error – the list is cut short.
    client = _client_with_pages([
        {"response": 1, "maxPage": 5, "pays": [pay(2, D2)]},
        {},
    ])
    client.get_payments(D1.isoformat(), D2.isoformat())
    assert client.last_fetch_complete is False


# ── PatientVisit pruning ────────────────────────────────────────────────────

@pytest.mark.django_db
def test_visits_deleted_in_macdent_are_removed_inside_window(doctor):
    visit(1, D1)
    visit(2, D2)            # deleted in MacDent
    outside = visit(9, D3)  # outside the synced window – must stay

    sync_patient_visits(D1, D2, payments=[pay(1, D1)], complete=True)

    assert set(PatientVisit.objects.values_list("macdent_payment_id", flat=True)) == {1, outside.macdent_payment_id}


@pytest.mark.django_db
def test_incomplete_fetch_never_deletes_visits(doctor):
    visit(1, D1)
    visit(2, D2)

    sync_patient_visits(D1, D2, payments=[pay(1, D1)], complete=False)

    assert PatientVisit.objects.count() == 2


@pytest.mark.django_db
def test_empty_payment_list_never_deletes_visits(doctor):
    visit(1, D1)

    sync_patient_visits(D1, D2, payments=[], complete=True)

    assert PatientVisit.objects.count() == 1


# ── RoomAppointment pruning ─────────────────────────────────────────────────

def _room(aid, d):
    return RoomAppointment.objects.create(
        macdent_id=aid, cabinet="1", date=d, start_time=time(10), end_time=time(11), duration_minutes=60,
    )


@pytest.mark.django_db
def test_appointments_gone_from_macdent_are_removed(doctor):
    _room(1, D1)
    _room(2, D1)   # deleted in MacDent
    _room(3, D3)   # outside window
    client = MagicMock()
    client.get_appointments.return_value = [appt(1, D1)]
    client.last_fetch_complete = True

    sync_room_appointments(D1, D2, client=client)

    assert set(RoomAppointment.objects.values_list("macdent_id", flat=True)) == {1, 3}


@pytest.mark.django_db
def test_appointments_kept_when_fetch_incomplete(doctor):
    _room(1, D1)
    _room(2, D1)
    client = MagicMock()
    client.get_appointments.return_value = [appt(1, D1)]
    client.last_fetch_complete = False

    sync_room_appointments(D1, D2, client=client)

    assert RoomAppointment.objects.count() == 2


# ── DoctorRevenue: day with no payments left ────────────────────────────────

def _run_sync(payments, complete, dfrom, dto):
    with patch("apps.finance.services.sync.MacDentClient") as MockClient:
        MockClient.return_value.get_payments.return_value = payments
        MockClient.return_value.get_appointments.return_value = []
        MockClient.return_value.last_fetch_complete = complete
        return FinanceSyncService().sync_period(dfrom, dto)


@pytest.mark.django_db
def test_revenue_day_without_payments_is_zeroed_but_hours_kept(doctor):
    DoctorRevenue.objects.create(doctor=doctor, date=D2, revenue=Decimal("5000"), patients_count=1,
                                 hours_worked=Decimal("8"), source="macdent")

    _run_sync([pay(1, D1)], True, D1, D2)

    row = DoctorRevenue.objects.get(doctor=doctor, date=D2)
    assert row.revenue == 0 and row.patients_count == 0
    assert row.hours_worked == Decimal("8")
    assert DoctorRevenue.objects.get(doctor=doctor, date=D1).revenue == Decimal("1000")


@pytest.mark.django_db
def test_revenue_not_zeroed_when_fetch_incomplete(doctor):
    DoctorRevenue.objects.create(doctor=doctor, date=D2, revenue=Decimal("5000"), patients_count=1, source="macdent")

    _run_sync([pay(1, D1)], False, D1, D2)

    assert DoctorRevenue.objects.get(doctor=doctor, date=D2).revenue == Decimal("5000")


@pytest.mark.django_db
def test_manual_revenue_is_never_zeroed(doctor):
    DoctorRevenue.objects.create(doctor=doctor, date=D2, revenue=Decimal("5000"), patients_count=1, source="manual")

    _run_sync([pay(1, D1)], True, D1, D2)

    assert DoctorRevenue.objects.get(doctor=doctor, date=D2).revenue == Decimal("5000")


# ── sync_macdent --days ─────────────────────────────────────────────────────

@pytest.mark.django_db
def test_days_option_syncs_rolling_window():
    with patch("apps.finance.services.sync.FinanceSyncService.sync_period", return_value=0) as sp, \
         patch("apps.finance.services.sync.MacDentClient"):
        call_command("sync_macdent", "--days", "7", stdout=StringIO())
    today = date.today()
    sp.assert_called_once_with(today - timedelta(days=6), today)
