from datetime import date, datetime

from django.core.management.base import BaseCommand, CommandError

from apps.finance.services.patients import sync_patient_visits

# MacDent отдаёт платежи начиная примерно с этой даты (проверено эмпирически
# постраничным обходом payment/find) — используем как дефолт для полного
# бэкафилла PatientVisit.
HISTORY_START = "2023-01-01"


class Command(BaseCommand):
    help = "Бэкафилл/синхронизация PatientVisit из MacDent (payment/find) за период"

    def add_arguments(self, parser):
        today = date.today().isoformat()
        parser.add_argument(
            "--from", dest="date_from", default=HISTORY_START,
            metavar="YYYY-MM-DD", help=f"Начало периода (по умолчанию: {HISTORY_START})",
        )
        parser.add_argument(
            "--to", dest="date_to", default=today,
            metavar="YYYY-MM-DD", help="Конец периода (по умолчанию: сегодня)",
        )

    def handle(self, *args, **options):
        try:
            date_from = datetime.strptime(options["date_from"], "%Y-%m-%d").date()
            date_to = datetime.strptime(options["date_to"], "%Y-%m-%d").date()
        except ValueError as e:
            raise CommandError(f"Неверный формат даты: {e}")

        if date_from > date_to:
            raise CommandError("--from не может быть позже --to")

        self.stdout.write(f"Синхронизация визитов пациентов: {date_from} — {date_to}")
        saved = sync_patient_visits(date_from, date_to)
        self.stdout.write(self.style.SUCCESS(f"Готово. Сохранено/обновлено визитов: {saved}"))
