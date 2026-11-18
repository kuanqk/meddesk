"""Автокатегоризация income-транзакций кассовой книги по ключевым словам.

Обнаружено при сверке Excel vs MacDent (см. историю): часть строк
кассовой книги — это не выручка от пациентов, а займы/фин.помощь
учредителя, ошибочно попадающие в «Доход» на вкладках Обзор/Аналитика.
Такие строки помечаются категорией типа TransactionCategory.TYPE_LOAN и
исключаются из income-сумм (см. _income_qs в api/v1/finance/views.py).
"""

from django.db.models import Q, QuerySet

from apps.finance.models import DailyTransaction, TransactionCategory

LOAN_CATEGORY_NAME = "Займы"
LOAN_KEYWORDS = ["займ", "заим", "долг", "заня", "учредител"]

# Деньги, переложенные между своими же счетами клиники (Kaspi/Halyk/наличные)
# или возвраты по нерегулярным операциям (выставка) — задваивают доход, если
# не исключить. Не путать с LOAN_KEYWORDS: тут не "чужие" деньги, а свои же,
# просто перемещённые между счетами.
INTERNAL_CATEGORY_NAME = "Внутренние переводы"
INTERNAL_KEYWORDS = ["со счета", "выставк", "перевод с налич", "перевод с наличных", "перевод с халык", "перевод с kaspi"]


def _keyword_q(keywords: list[str]) -> Q:
    q = Q()
    for kw in keywords:
        q |= Q(comment__icontains=kw)
    return q


def get_or_create_loan_category() -> TransactionCategory:
    category, _ = TransactionCategory.objects.get_or_create(
        name=LOAN_CATEGORY_NAME,
        defaults={
            "type": "loan",
            "keywords": LOAN_KEYWORDS,
            "color": "#a855f7",
            "order": 100,
        },
    )
    return category


def get_or_create_internal_category() -> TransactionCategory:
    category, _ = TransactionCategory.objects.get_or_create(
        name=INTERNAL_CATEGORY_NAME,
        defaults={
            "type": "internal",
            "keywords": INTERNAL_KEYWORDS,
            "color": "#64748b",
            "order": 101,
        },
    )
    return category


def categorize_income_transactions(queryset: QuerySet[DailyTransaction] | None = None) -> int:
    """Проставляет категории «Займы»/«Внутренние переводы» некатегоризированным
    income-строкам по ключевым словам в комментарии. Идемпотентно — безопасно
    вызывать после каждого импорта/сохранения. Возвращает количество
    обновлённых строк.

    ВНИМАНИЕ: «со счета» иногда встречается и в комментарии к оплате пациента
    (например «...(со счета 673700тг)» — имеется в виду депозит пациента, а
    не перевод между счетами клиники) — такие редкие случаи из авто-разметки
    не исключены и требуют точечной ручной проверки при появлении.
    """
    loan = get_or_create_loan_category()
    internal = get_or_create_internal_category()
    qs = queryset if queryset is not None else DailyTransaction.objects.all()
    base = qs.filter(direction="income", category__isnull=True)
    n = base.filter(_keyword_q(LOAN_KEYWORDS)).update(category=loan)
    n += base.filter(_keyword_q(INTERNAL_KEYWORDS)).update(category=internal)
    return n


# ── one-off manual tags (NOT keyword-driven) ────────────────────────────────
# "ИП Тимур" / "от Тимура пришло" / "остаток от Тимур" — a recurring business
# counterparty (not a patient), found by inspecting large unexplained cash
# entries. "тимур" is deliberately NOT a keyword above: many patients are
# also named Тимур (e.g. "Тимур Имран леч.ч") and a blanket match would
# mis-tag their real revenue. New "ИП Тимур"-style entries need the same
# manual review this one got — see conversation history for the November
# 2023 – August 2026 Excel-vs-MacDent reconciliation that surfaced this.
