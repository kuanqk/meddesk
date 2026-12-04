"""Аналитика по пациентам: новые/повторные, консультация → севоран.

Источник данных — платежи MacDent (payment/find), у каждого есть
patient/doctor/date/summ/dolg/uslugi. Мы сохраняем их построчно в
PatientVisit, чтобы считать помесячную аналитику без повторных походов
в API MacDent.
"""

import logging
from datetime import date, datetime, timedelta
from decimal import Decimal

from apps.staff.models import StaffMember

from ..models import PatientVisit
from .macdent import MacDentClient

logger = logging.getLogger(__name__)

# Пациент "остался на севоран" в течение этого числа дней после консультации
# считается конверсией того же случая обращения (а не отдельного визита
# спустя месяцы).
SEVORAN_WINDOW_DAYS = 60


def classify_uslugi(uslugi: list) -> tuple[bool, bool]:
    """По списку услуг платежа определяет: была ли консультация, был ли
    севоран/наркоз (а не просто анализ на севоран или предоплата)."""
    is_consultation = False
    is_sevoran = False
    for u in uslugi or []:
        name = (u.get("name") or "").lower()
        if "консультац" in name:
            is_consultation = True
        if ("севоран" in name or "наркоз" in name) and "анализ" not in name and "предоплат" not in name:
            is_sevoran = True
    return is_consultation, is_sevoran


def sync_patient_visits(
    date_from: date,
    date_to: date,
    payments: list | None = None,
    complete: bool = False,
) -> int:
    """Тянет платежи MacDent за период и сохраняет/обновляет PatientVisit.

    payments/complete – уже полученный список платежей за этот период и флаг
    его полноты (чтобы sync_period не ходил в API второй раз). Если список
    полный, визиты периода, которых больше нет в MacDent (платёж удалён),
    удаляются.
    """
    if payments is None:
        client = MacDentClient()
        payments = client.get_payments(date_from.isoformat(), date_to.isoformat())
        complete = client.last_fetch_complete is True

    staff_by_macdent_id: dict[str, StaffMember] = {}
    for staff in StaffMember.objects.all():
        if staff.macdent_id:
            staff_by_macdent_id[str(staff.macdent_id)] = staff
        for alias in staff.macdent_id_aliases or []:
            staff_by_macdent_id[str(alias)] = staff

    saved = 0
    for p in payments:
        patient_id = p.get("patient")
        payment_id = p.get("id")
        if not patient_id or not payment_id:
            continue

        raw_date = p.get("date", "")
        try:
            pay_date = datetime.strptime(raw_date, "%d.%m.%Y").date()
        except ValueError:
            logger.warning("PatientVisit: cannot parse date %s", raw_date)
            continue

        doctor = staff_by_macdent_id.get(str(p.get("doctor")))
        uslugi = p.get("uslugi", [])
        is_consultation, is_sevoran = classify_uslugi(uslugi)

        PatientVisit.objects.update_or_create(
            macdent_payment_id=payment_id,
            defaults={
                "macdent_patient_id": patient_id,
                "doctor": doctor,
                "date": pay_date,
                "amount": Decimal(str(p.get("summ", 0))),
                "debt": Decimal(str(p.get("dolg", 0))),
                "services": uslugi,
                "is_consultation": is_consultation,
                "is_sevoran": is_sevoran,
            },
        )
        saved += 1

    # Пустой список при "полной" выгрузке тоже не повод чистить период:
    # надёжнее оставить строки, чем стереть дни из-за странного ответа API.
    if complete and payments:
        seen = {int(p["id"]) for p in payments if p.get("id")}
        deleted, _ = (
            PatientVisit.objects
            .filter(date__range=[date_from, date_to])
            .exclude(macdent_payment_id__in=seen)
            .delete()
        )
        if deleted:
            logger.info("PatientVisit sync %s–%s: %d deleted in MacDent, removed", date_from, date_to, deleted)

    logger.info("PatientVisit sync %s–%s: %d records saved", date_from, date_to, saved)
    return saved


def _month_key(d: date) -> str:
    return f"{d.year:04d}-{d.month:02d}"


def monthly_patient_stats(date_from: date | None, date_to: date | None) -> list[dict]:
    """Помесячная статистика по пациентам за [date_from; date_to].

    "Новый" пациент определяется по дате его самого первого визита во ВСЕЙ
    истории PatientVisit (не только внутри выбранного периода) — иначе при
    сужении периода пациенты ошибочно считались бы новыми повторно.
    "Остались на севоран" — среди пациентов с консультацией в месяце,
    у скольких есть визит с севораном/наркозом не позже
    SEVORAN_WINDOW_DAYS дней после консультации.
    """
    all_visits = list(
        PatientVisit.objects
        .order_by("date")
        .values("macdent_patient_id", "date", "amount", "is_consultation", "is_sevoran")
    )

    first_visit_date: dict[int, date] = {}
    visits_by_patient: dict[int, list[dict]] = {}
    for v in all_visits:
        pid = v["macdent_patient_id"]
        visits_by_patient.setdefault(pid, []).append(v)
        if pid not in first_visit_date or v["date"] < first_visit_date[pid]:
            first_visit_date[pid] = v["date"]

    in_range = [
        v for v in all_visits
        if (date_from is None or v["date"] >= date_from)
        and (date_to is None or v["date"] <= date_to)
    ]
    if not in_range:
        return []

    months = sorted({_month_key(v["date"]) for v in in_range})

    by_month: dict[str, list[dict]] = {m: [] for m in months}
    for v in in_range:
        by_month[_month_key(v["date"])].append(v)

    results = []
    for month in months:
        visits = by_month[month]
        patients_this_month = {v["macdent_patient_id"] for v in visits}

        new_patients = {
            pid for pid in patients_this_month
            if _month_key(first_visit_date[pid]) == month
        }
        repeat_patients = patients_this_month - new_patients

        consultation_dates: dict[int, date] = {}
        for v in visits:
            if v["is_consultation"]:
                pid = v["macdent_patient_id"]
                if pid not in consultation_dates or v["date"] < consultation_dates[pid]:
                    consultation_dates[pid] = v["date"]

        converted_to_sevoran = 0
        for pid, c_date in consultation_dates.items():
            window_end = c_date + timedelta(days=SEVORAN_WINDOW_DAYS)
            has_sevoran = any(
                pv["is_sevoran"] and c_date <= pv["date"] <= window_end
                for pv in visits_by_patient[pid]
            )
            if has_sevoran:
                converted_to_sevoran += 1

        repeat_paid_patients = set()
        repeat_paid_amount = Decimal("0")
        for v in visits:
            pid = v["macdent_patient_id"]
            if pid in repeat_patients and v["amount"] and v["amount"] > 0:
                repeat_paid_patients.add(pid)
                repeat_paid_amount += v["amount"]

        results.append({
            "month": month,
            "total_patients": len(patients_this_month),
            "new_patients": len(new_patients),
            "repeat_patients": len(repeat_patients),
            "consultations": len(consultation_dates),
            "consultation_to_sevoran": converted_to_sevoran,
            "repeat_paid_patients": len(repeat_paid_patients),
            "repeat_paid_amount": f"{repeat_paid_amount:.2f}",
        })

    return results
