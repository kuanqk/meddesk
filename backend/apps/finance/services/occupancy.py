"""Загруженность кресел (кабинетов) — источник MacDent zapis/find.

Каждая запись пациента бронирует кабинет на интервал [start; end). Мы
сохраняем сырые записи в RoomAppointment, чтобы считать дневную/месячную
загруженность без повторных походов в API MacDent. "Кресло" в терминах
клиники — это кабинет (Room.number в apps/schedule), поле "cabinet" в
ответе MacDent содержит тот же номер строкой.

MacDent не документирует значения поля "status" записи, поэтому мы не
пытаемся угадывать, какие статусы означают "отменено"/"неявка" — считаем
все записи с непустым кабинетом. Изредка "cabinet" содержит не номер, а
мусорное значение (имя врача и т.п.) — такие записи не отбрасываются,
попадают в статистику под этим же "именем кабинета" как есть.
"""

import logging
from datetime import date, datetime, time

from apps.staff.models import StaffMember

from ..models import RoomAppointment
from .macdent import MacDentClient

logger = logging.getLogger(__name__)


def _parse_time(s: str) -> time | None:
    s = (s or "").strip().split(" ")[-1]  # "DD.MM.YYYY HH:MM:SS" → "HH:MM:SS"
    for fmt in ("%H:%M:%S", "%H:%M"):
        try:
            return datetime.strptime(s, fmt).time()
        except ValueError:
            continue
    return None


def sync_room_appointments(date_from: date, date_to: date, client: MacDentClient | None = None) -> int:
    """Тянет записи MacDent (zapis/find) за период и сохраняет/обновляет
    RoomAppointment. Если выгрузка полная, записи периода, которых больше нет
    в MacDent (удалены или потеряли кабинет/время), удаляются."""
    client = client or MacDentClient()
    appointments = list(client.get_appointments(date_from.isoformat(), date_to.isoformat()))
    complete = client.last_fetch_complete is True

    staff_by_macdent_id: dict[str, StaffMember] = {}
    for staff in StaffMember.objects.all():
        if staff.macdent_id:
            staff_by_macdent_id[str(staff.macdent_id)] = staff
        for alias in staff.macdent_id_aliases or []:
            staff_by_macdent_id[str(alias)] = staff

    saved = 0
    kept_ids: set[int] = set()
    for a in appointments:
        macdent_id = a.get("id")
        cabinet = (a.get("cabinet") or "").strip()
        if not macdent_id or not cabinet:
            continue

        raw_date = a.get("date", "")
        try:
            appt_date = datetime.strptime(raw_date, "%d.%m.%Y").date()
        except ValueError:
            logger.warning("RoomAppointment: cannot parse date %s", raw_date)
            continue

        start_t = _parse_time(a.get("start", ""))
        end_t = _parse_time(a.get("end", ""))
        if start_t is None or end_t is None:
            continue

        duration_minutes = int(
            (
                datetime.combine(appt_date, end_t) - datetime.combine(appt_date, start_t)
            ).total_seconds()
            // 60
        )
        if duration_minutes <= 0:
            continue

        doctor = staff_by_macdent_id.get(str(a.get("doctor")))

        RoomAppointment.objects.update_or_create(
            macdent_id=macdent_id,
            defaults={
                "cabinet": cabinet,
                "doctor": doctor,
                "date": appt_date,
                "start_time": start_t,
                "end_time": end_t,
                "duration_minutes": duration_minutes,
                "status": a.get("status") or 0,
            },
        )
        kept_ids.add(int(macdent_id))
        saved += 1

    if complete and appointments:
        deleted, _ = (
            RoomAppointment.objects
            .filter(date__range=[date_from, date_to])
            .exclude(macdent_id__in=kept_ids)
            .delete()
        )
        if deleted:
            logger.info("RoomAppointment sync %s–%s: %d gone from MacDent, removed", date_from, date_to, deleted)

    logger.info("RoomAppointment sync %s–%s: %d records saved", date_from, date_to, saved)
    return saved
