"""
Import historical DailyReport data from quarterly .xlsx cash-book files.

File layout (openpyxl values_only=True, 0-indexed rows/columns):
  rows[0]  — header text ("Остаток за …")
  rows[1]  — one of {opening-balance labels, opening-balance values}
  rows[2]  — the other one (which row holds which flips between file eras —
             detected per-sheet by counting strings in each row; see
             `_parse_opening_balances`)
  rows[3]  — empty
  rows[4]  — column headers (skip)
  rows[5]  — the 3 account-group labels, at the income-column position of
             each group (pos[1], pos[4], pos[7]) — read dynamically, see
             `_account_groups`, since the account at group 2 changed over
             time (below)
  rows[6…] — transaction rows (pos[0] is normally int, but a trailing
             unnumbered row with a real amount + text comment is also
             accepted — see `_is_totals_row`) + summary + doctor section +
             balance section

Transaction columns (group positions are fixed; the account each group
represents is read from rows[5], see `_account_groups`):
  pos[1]  group 1 income (>0) or expense (<0)
  pos[2]  group 1 expense (<0)
  pos[3]  group 1 comment
  pos[4]  group 2 income
  pos[5]  group 2 expense
  pos[6]  group 2 comment
  pos[7]  group 3 income
  pos[8]  group 3 expense
  pos[9]  group 3 comment

Account labels → DB account slug (`LABEL_TO_ACCOUNT`). The clinic's template
changed over time: 2024 through 29.06.2025 used a "Каспи GOLD" sub-account
(sometimes further split into "Каспи GOLD E"); a real "Halyk bank" account
only appears starting 30.06.2025. Per the clinic owner, Kaspi GOLD (and GOLD
E) functioned as a cash reserve, not a bank account — both map to `cash`,
not `halyk`. Rows with a "gold e" comment mark a transfer *between* the
merged sub-accounts, not new money, and are excluded so they aren't
double-counted (see `_is_internal_transfer`).

Closing balance section detected by pos[5] being a known label; pos[6] is
the end-balance for that label's account.
"""

import re
from datetime import datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction as db_transaction

try:
    import openpyxl
except ImportError:
    openpyxl = None

from apps.finance.models import DailyBalance, DailyReport, DailyTransaction

# ── column layout ──────────────────────────────────────────────────────────────
# Transaction rows (rows[6+]):  3 account-groups × {income, expense, comment} columns.
# Group *positions* are fixed; which account each group represents is read from
# rows[5] at the income-column position via `_account_groups`.
GROUP_COLS = [(1, 2, 3), (4, 5, 6), (7, 8, 9)]

# Legacy fixed-position opening-balance columns — kept for
# `fix_opening_balances.py`, which only ever ran against the (single-account-
# per-bucket, values-at-rows[1]) 2025+ layout. New code uses
# `_parse_opening_balances` instead, which is label-driven and merge-aware.
OPENING_ACCOUNT_COLS = [
    ("kaspi_pay", 1),
    ("halyk",     2),
    ("cash",      3),
    ("usd",       4),
]

# Excel account label (normalized) → canonical DB account slug.
LABEL_TO_ACCOUNT = {
    "каспи pay":    "kaspi_pay",
    "halyk bank":   "halyk",
    "каспи gold":   "cash",
    "каспи gold e": "cash",
    "наличные":     "cash",
}

# Labels that legitimately appear (opening/closing rows, or the totals row)
# but aren't tracked as a DB account — used only to recognize/skip them.
IGNORED_LABELS = {"usd", "итого", "-"}
BALANCE_SECTION_LABELS = set(LABEL_TO_ACCOUNT) | IGNORED_LABELS

# kept for backward compat with any external references to the old name
BALANCE_LABEL = LABEL_TO_ACCOUNT

# pos[1] string values that mark the start of the doctor-payroll section
DOCTOR_MARKERS = {"врачи", "оплатили", "рентген", "проценты", "оплата"}


# ── helpers ────────────────────────────────────────────────────────────────────

def to_dec(val) -> Decimal | None:
    """Return Decimal if val is a non-zero number, otherwise None."""
    if val is None:
        return None
    if isinstance(val, str):
        return None
    try:
        d = Decimal(str(val))
        return d if d != 0 else None
    except (InvalidOperation, TypeError):
        return None


def _date_part(title: str) -> str | None:
    clean = title.strip()
    if not clean.startswith("Расчеты "):
        return None
    return clean[len("Расчеты "):].strip()


# Same-month range:  "30-31.05.26" / "7-8.08.25"
_RE_SAME_MONTH = re.compile(r"^(\d{1,2})-(\d{1,2})\.(\d{1,2})\.(\d{2})$")
# Cross-month range: "28.04-01.05.26"
_RE_CROSS_MONTH = re.compile(r"^(\d{1,2})\.(\d{1,2})-(\d{1,2})\.(\d{1,2})\.(\d{2})$")


def parse_sheet_date(title: str):
    """
    Return the LAST date of the sheet (use last day if range).

    Examples:
      "Расчеты 02.06.26"        → 2026-06-02
      "Расчеты 30-31.05.26"     → 2026-05-31
      "Расчеты 7-8.08.25"       → 2025-08-08
      "Расчеты 28.04-01.05.26"  → 2026-05-01  (cross-month)

    Returns None if unparseable.
    """
    date_part = _date_part(title)
    if date_part is None:
        return None

    # Single-day "dd.mm.yy"
    try:
        return datetime.strptime(date_part, "%d.%m.%y").date()
    except ValueError:
        pass

    # Cross-month "d.m-d.m.yy" → last day = (g3, g4, g5)
    m = _RE_CROSS_MONTH.match(date_part)
    if m:
        try:
            return datetime.strptime(f"{m.group(3)}.{m.group(4)}.{m.group(5)}", "%d.%m.%y").date()
        except ValueError:
            pass

    # Same-month "d-d.m.yy" → last day = (g2, g3, g4)
    m = _RE_SAME_MONTH.match(date_part)
    if m:
        try:
            return datetime.strptime(f"{m.group(2)}.{m.group(3)}.{m.group(4)}", "%d.%m.%y").date()
        except ValueError:
            pass

    return None


def get_first_date_of_range(title: str):
    """
    For range sheets, return the FIRST date (used to delete legacy imports).
    Returns None if the sheet is not a range.
    """
    date_part = _date_part(title)
    if date_part is None:
        return None

    m = _RE_CROSS_MONTH.match(date_part)
    if m:
        try:
            return datetime.strptime(f"{m.group(1)}.{m.group(2)}.{m.group(5)}", "%d.%m.%y").date()
        except ValueError:
            pass

    m = _RE_SAME_MONTH.match(date_part)
    if m:
        try:
            return datetime.strptime(f"{m.group(1)}.{m.group(3)}.{m.group(4)}", "%d.%m.%y").date()
        except ValueError:
            pass

    return None


def is_range_sheet(title: str) -> bool:
    return get_first_date_of_range(title) is not None


def _normalize_label(v) -> str | None:
    return v.strip().lower() if isinstance(v, str) else None


def _parse_opening_balances(rows) -> dict:
    """
    rows[1] and rows[2] together hold the day's opening balances: one row is
    account-name labels, the other the matching numeric values. Which row is
    which flips between file eras, so detect it per-sheet (majority string
    count), rather than assuming a fixed position. Labels that map to the
    same account slug (e.g. "Каспи GOLD" + "Наличные" → cash) are summed.
    """
    opening: dict[str, Decimal] = {}
    if len(rows) < 3:
        return opening

    r1, r2 = rows[1], rows[2]
    str_in_r1 = sum(1 for c in r1[1:9] if isinstance(c, str))
    str_in_r2 = sum(1 for c in r2[1:9] if isinstance(c, str))
    label_row, value_row = (r1, r2) if str_in_r1 > str_in_r2 else (r2, r1)

    width = max(len(label_row), len(value_row))
    for col in range(1, width):
        label = _normalize_label(label_row[col] if col < len(label_row) else None)
        value = to_dec(value_row[col] if col < len(value_row) else None)
        if not label or value is None:
            continue
        account = LABEL_TO_ACCOUNT.get(label)
        if account is None:
            continue  # unrecognized or intentionally-ignored (e.g. USD)
        opening[account] = opening.get(account, Decimal("0")) + value
    return opening


def _account_groups(rows):
    """
    rows[5] holds the 3 account-group labels at each group's income-column
    position (pos[1], pos[4], pos[7]). Returns
    [(account_slug_or_None, income_col, expense_col, comment_col), ...] so
    that group 2 resolves to "cash" pre-30.06.2025 (Kaspi GOLD era) and to
    "halyk" from 30.06.2025 onward (real Halyk bank), without hardcoding
    either.
    """
    header = rows[5] if len(rows) > 5 else ()
    groups = []
    for inc_col, exp_col, cmt_col in GROUP_COLS:
        label = _normalize_label(header[inc_col] if len(header) > inc_col else None)
        account = LABEL_TO_ACCOUNT.get(label)
        groups.append((account, inc_col, exp_col, cmt_col))
    return groups


def _is_internal_transfer(comment: str) -> bool:
    """
    A "gold e" mention marks a transfer between Kaspi GOLD and Kaspi GOLD E —
    both merged into the same `cash` bucket, so it isn't new money and must
    not be counted as income/expense (it would double-count against the
    opening balance, which already includes both sub-accounts).
    """
    return "gold e" in comment.lower()


def parse_sheet(ws) -> dict:
    """
    Parse one worksheet.  Returns:
    {
        "date": date | None,
        "opening": {account: Decimal},
        "closing":  {account: Decimal},
        "transactions": [
            {account, direction, amount: Decimal, comment: str, row_order: int}
        ],
        "skipped_rows": int,
    }
    """
    rows = list(ws.iter_rows(values_only=True))
    result = {
        "date": parse_sheet_date(ws.title),
        "opening": _parse_opening_balances(rows),
        "closing": {},
        "transactions": [],
        "skipped_rows": 0,
    }

    groups = _account_groups(rows)

    # ── transaction rows (rows[6..]) ───────────────────────────────────────
    row_order = 0
    for row in rows[6:]:
        if not row or len(row) < 4:
            continue

        row0 = row[0]

        # ── detect doctor-payroll section → stop collecting transactions ──
        if row0 is None and isinstance(row[1], str):
            if row[1].strip().lower() in DOCTOR_MARKERS:
                break

        # ── detect closing-balance section ────────────────────────────────
        if len(row) > 6 and isinstance(row[5], str):
            key = _normalize_label(row[5])
            if key in BALANCE_SECTION_LABELS:
                account = LABEL_TO_ACCOUNT.get(key)
                if account is not None:
                    v = to_dec(row[6] if len(row) > 6 else None)
                    if v is not None:
                        result["closing"][account] = result["closing"].get(account, Decimal("0")) + v
                continue  # keep scanning for more balance rows

        is_numbered = isinstance(row0, (int, float))

        if not is_numbered:
            # Distinguish the machine daily-totals row (which carries a
            # computed net figure in >=2 of the 3 comment-position columns)
            # from a genuine extra transaction that was appended without a
            # serial number (a real amount + a text comment in exactly one
            # group).
            comment_slots = [row[j] if len(row) > j else None for j in (3, 6, 9)]
            numeric_in_comment_slot = sum(1 for c in comment_slots if isinstance(c, (int, float)))
            if numeric_in_comment_slot >= 2:
                continue  # daily-totals row, not a transaction
            has_string_comment = any(isinstance(c, str) and c.strip() for c in comment_slots)
            if not has_string_comment:
                continue  # blank filler row

        # ── parse transaction columns ─────────────────────────────────────
        for account, inc_col, exp_col, cmt_col in groups:
            if account is None:
                continue  # unrecognized account label for this group

            comment = ""
            if len(row) > cmt_col and isinstance(row[cmt_col], str):
                comment = row[cmt_col].strip()

            if _is_internal_transfer(comment):
                continue

            # income column
            inc = to_dec(row[inc_col] if len(row) > inc_col else None)
            if inc is not None:
                if inc > 0:
                    row_order += 1
                    result["transactions"].append({
                        "account":   account,
                        "direction": "income",
                        "amount":    inc,
                        "comment":   comment,
                        "row_order": row_order,
                    })
                else:
                    # negative value in income column → treat as expense
                    row_order += 1
                    result["transactions"].append({
                        "account":   account,
                        "direction": "expense",
                        "amount":    abs(inc),
                        "comment":   comment,
                        "row_order": row_order,
                    })

            # dedicated expense column
            exp = to_dec(row[exp_col] if len(row) > exp_col else None)
            if exp is not None:
                row_order += 1
                result["transactions"].append({
                    "account":   account,
                    "direction": "expense",
                    "amount":    abs(exp),
                    "comment":   comment,
                    "row_order": row_order,
                })

    return result


def save_sheet(parsed: dict, source_file: str, dry_run: bool) -> dict:
    """
    Persist one parsed sheet.  Returns stats dict.
    """
    d = parsed["date"]
    txns = parsed["transactions"]
    stats = {"date": d, "tx_saved": 0, "tx_skipped": 0, "skipped_reason": None}

    if d is None:
        stats["skipped_reason"] = "unparseable date"
        return stats

    if DailyReport.objects.filter(date=d).exists():
        stats["skipped_reason"] = "already imported"
        return stats

    if dry_run:
        stats["tx_saved"] = len(txns)
        return stats

    with db_transaction.atomic():
        report = DailyReport.objects.create(date=d, source_file=source_file)

        # transactions first (so we can compute totals)
        for t in txns:
            DailyTransaction.objects.create(
                report=report,
                account=t["account"],
                direction=t["direction"],
                amount=t["amount"],
                comment=t["comment"],
                row_order=t["row_order"],
                source="excel",
            )
            stats["tx_saved"] += 1

        # Compute per-account income / expense from saved transactions
        TRANS_ACCOUNTS = ("kaspi_pay", "halyk", "cash")
        totals = {a: {"income": Decimal("0"), "expense": Decimal("0")} for a in TRANS_ACCOUNTS}
        for t in txns:
            if t["account"] in totals:
                totals[t["account"]][t["direction"]] += t["amount"]

        # Write balances: balance_start (from Excel opening), balance_end = start + income - expense
        all_accounts = (
            set(parsed["opening"]) | set(parsed["closing"]) | set(TRANS_ACCOUNTS)
        )
        for account in all_accounts:
            start = parsed["opening"].get(account, Decimal("0"))
            if account in totals:
                end = start + totals[account]["income"] - totals[account]["expense"]
            else:
                # Account not in the transaction layout (e.g. USD) — use Excel closing if present
                end = parsed["closing"].get(account, start)

            DailyBalance.objects.update_or_create(
                report=report,
                account=account,
                defaults={"balance_start": start, "balance_end": end},
            )

    return stats


class Command(BaseCommand):
    help = "Импорт исторических данных кассовой книги из .xlsx файлов"

    def add_arguments(self, parser):
        group = parser.add_mutually_exclusive_group(required=True)
        group.add_argument(
            "--file",
            metavar="PATH",
            help="Путь к одному .xlsx файлу",
        )
        group.add_argument(
            "--dir",
            metavar="PATH",
            help="Путь к директории — импортируются все .xlsx файлы",
        )
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Только парсить, не сохранять. Печатает статистику.",
        )
        parser.add_argument(
            "--reparse-ranges",
            action="store_true",
            help="Обработать только листы с диапазоном дат (например 30-31.05.26). "
                 "Удаляет ранее импортированные записи по ПЕРВОЙ дате диапазона.",
        )

    def handle(self, *args, **options):
        if openpyxl is None:
            raise CommandError("openpyxl не установлен. Выполни: pip install openpyxl")

        dry_run = options["dry_run"]
        reparse_ranges = options["reparse_ranges"]

        # collect files
        if options["file"]:
            files = [Path(options["file"])]
        else:
            d = Path(options["dir"])
            if not d.is_dir():
                raise CommandError(f"Директория не найдена: {d}")
            files = sorted(d.glob("*.xlsx"))

        if not files:
            self.stdout.write(self.style.WARNING("Файлы .xlsx не найдены."))
            return

        total_reports = 0
        total_tx = 0
        total_skipped = 0
        total_unparseable = 0

        for fpath in files:
            if not fpath.exists():
                self.stdout.write(self.style.ERROR(f"  Файл не найден: {fpath}"))
                continue

            self.stdout.write(f"\n{'─'*60}")
            self.stdout.write(f"📂  {fpath.name}")

            try:
                wb = openpyxl.load_workbook(fpath, data_only=True, read_only=True)
            except Exception as e:
                self.stdout.write(self.style.ERROR(f"  Ошибка открытия: {e}"))
                continue

            for sheet_name in wb.sheetnames:
                ws = wb[sheet_name]

                # In --reparse-ranges mode, only process range sheets and clean up legacy.
                if reparse_ranges:
                    first_date = get_first_date_of_range(sheet_name)
                    if first_date is None:
                        continue  # skip non-range sheets

                    if not dry_run:
                        # Remove legacy report keyed by the FIRST date of the range
                        # (only if it was imported from Excel — preserves manual entries)
                        deleted, _ = (
                            DailyReport.objects
                            .filter(date=first_date)
                            .exclude(source_file="")
                            .delete()
                        )
                        if deleted:
                            self.stdout.write(
                                f"  🗑  Удалён старый отчёт за {first_date} (из диапазона)"
                            )

                parsed = parse_sheet(ws)
                stats = save_sheet(parsed, fpath.name, dry_run)

                d = stats["date"]
                reason = stats["skipped_reason"]

                if reason == "already imported":
                    self.stdout.write(
                        f"  ⏭  {sheet_name.strip():<30}  {d}  — уже импортирован"
                    )
                    total_skipped += 1
                elif reason == "unparseable date":
                    self.stdout.write(
                        self.style.WARNING(f"  ⚠️  {sheet_name.strip():<30}  — не удалось распознать дату")
                    )
                    total_unparseable += 1
                else:
                    flag = "[dry-run] " if dry_run else ""
                    self.stdout.write(
                        self.style.SUCCESS(
                            f"  ✅  {sheet_name.strip():<30}  {d}  "
                            f"{flag}→ {stats['tx_saved']} транзакций"
                        )
                    )
                    total_reports += 1
                    total_tx += stats["tx_saved"]

            wb.close()

        self.stdout.write(f"\n{'═'*60}")
        if dry_run:
            self.stdout.write(self.style.WARNING("  *** DRY RUN — данные НЕ сохранены ***"))
        self.stdout.write(
            f"  Импортировано дней:    {total_reports}\n"
            f"  Транзакций сохранено:  {total_tx}\n"
            f"  Пропущено (дубли):     {total_skipped}\n"
            f"  Не распознана дата:    {total_unparseable}"
        )
