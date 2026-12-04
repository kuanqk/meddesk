# CLAUDE.md — Стоматологическая клиника (Dental Clinic Platform)

## Обзор проекта

Веб-платформа для управления стоматологической клиникой.
Стартовая точка — планировщик расписания врачей и анестезиологов с P&L расчётами.
Цель — расширяемая система, которая будет включать CRM, финансы, аналитику, запись пациентов.

---

## Стек

| Слой | Технология | Версия |
|---|---|---|
| Backend | Python + Django | 5.x |
| API | Django REST Framework | 3.15+ |
| База данных | PostgreSQL | 16 (прод, с 18.11.2026) |
| Frontend | React + Vite | React 18, Vite 5 |
| Стили | Tailwind CSS | 3.x |
| Авторизация | Django allauth + DRF JWT | — |
| Деплой | systemd (gunicorn) + системный nginx, без Docker – `deploy/README.md`, `update.sh` | с 18.11.2026 |
| Фоновые задачи | systemd-таймер `meddesk-sync` раз в час → `manage.py sync_macdent --days 7` – скользящее окно 7 дней: догоняет пропущенные дни и правки задним числом, удаляет из окна то, что удалено в MacDent (только при полной выгрузке) (celery и Redis в проде не используются) | — |
| Контейнеры | Docker + docker-compose – только локальная разработка | — |
| Хостинг | VPS (существующий хостинг владельца) | — |

---

## Структура проекта

```
clinic/                          # корень репозитория
├── CLAUDE.md                    # этот файл
├── README.md
├── docker-compose.yml
├── .env.example
│
├── backend/                     # Django проект
│   ├── manage.py
│   ├── requirements.txt
│   ├── config/                  # настройки Django
│   │   ├── settings/
│   │   │   ├── base.py
│   │   │   ├── local.py
│   │   │   └── production.py
│   │   ├── urls.py
│   │   └── wsgi.py
│   │
│   ├── apps/
│   │   ├── accounts/            # пользователи, роли, клиники
│   │   ├── schedule/            # расписание врачей и кабинетов
│   │   ├── staff/               # врачи, анестезиологи, ставки
│   │   ├── finance/             # P&L, расходы, выручка
│   │   ├── patients/            # (будущее) CRM пациентов
│   │   └── analytics/           # (будущее) дашборд аналитики
│   │
│   └── api/
│       └── v1/                  # все REST endpoints под /api/v1/
│
└── frontend/                    # React + Vite
    ├── package.json
    ├── vite.config.ts
    ├── src/
    │   ├── main.tsx
    │   ├── App.tsx
    │   ├── components/
    │   │   ├── scheduler/       # планировщик расписания (из JSX)
    │   │   ├── finance/         # P&L компоненты
    │   │   └── ui/              # общие компоненты
    │   ├── hooks/
    │   ├── api/                 # axios клиент + endpoints
    │   └── types/
    └── public/
```

---

## Django приложения — детали

### `accounts`
- Модели: `User`, `Clinic`, `ClinicMembership`
- Роли: `owner`, `admin`, `doctor`, `anesthesiologist`, `receptionist`
- Мультиклиника: один пользователь может быть в нескольких клиниках
- JWT авторизация через djangorestframework-simplejwt

### `staff`
- Модели: `StaffMember`, `SalaryRule`
- `StaffMember`: имя, роль (doctor/anesthesiologist), цвет, ставка, порог, вычеты
- `SalaryRule`: базовая ставка, повышенная ставка, порог выручки, deduct_implant, deduct_lab
- Расчёт ФОТ вынесен в `staff/salary.py` (чистая функция, покрыта тестами)

### `schedule`
- Модели: `Room`, `WeekTemplate`, `DaySlot`, `HourSlot`
- `Room`: номер кабинета (2, 6, 7 и т.д.)
- `WeekTemplate`: шаблон недели для клиники (можно клонировать по месяцам)
- `DaySlot`: врач + день + кабинет
- `HourSlot`: конкретные часы в `DaySlot`
- Валидация: врачи не пересекаются по кабинету+час, анестезиологи — между собой, но могут пересекаться с врачами

### `finance`
- Модели: `MonthlyExpenses`, `RevenueRecord`
- `MonthlyExpenses`: аренда, маркетинг, материалы, прочее, % наркоза
- `RevenueRecord`: авто-расчёт из расписания (часы × ставка выручки)
- Сервис `finance/calculator.py`: P&L, breakeven, маржа

### `patients` (будущее)
- CRM: карточка пациента, история визитов, задолженности

### `analytics` (будущее)
- Загрузка кресел по периодам
- Выручка по врачам
- Сравнение периодов

---

## API endpoints (v1)

```
POST   /api/v1/auth/login/
POST   /api/v1/auth/refresh/

GET    /api/v1/staff/                    # список сотрудников
POST   /api/v1/staff/                    # добавить сотрудника
PATCH  /api/v1/staff/{id}/              # изменить
DELETE /api/v1/staff/{id}/              # удалить

GET    /api/v1/rooms/                    # кабинеты
POST   /api/v1/rooms/

GET    /api/v1/schedule/week/            # расписание недели
POST   /api/v1/schedule/slot/            # добавить слот
DELETE /api/v1/schedule/slot/{id}/

GET    /api/v1/finance/summary/          # P&L сводка
GET    /api/v1/finance/expenses/
PATCH  /api/v1/finance/expenses/{month}/ # обновить расходы месяца
```

---

## Переменные окружения (.env)

```bash
# Django
SECRET_KEY=your-secret-key-here
DEBUG=False
ALLOWED_HOSTS=yourdomain.com,www.yourdomain.com
DJANGO_SETTINGS_MODULE=config.settings.production

# База данных
DATABASE_URL=postgresql://user:password@db:5432/clinic_db

# CORS
CORS_ALLOWED_ORIGINS=https://yourdomain.com

# JWT
JWT_ACCESS_TOKEN_LIFETIME_MINUTES=60
JWT_REFRESH_TOKEN_LIFETIME_DAYS=7
```

---

## Docker (docker-compose.yml) – только локальная разработка

Прод с 18.11.2026 работает без Docker, см. «Деплой на хостинг» ниже.

```yaml
services:
  db:
    image: postgres:15
    volumes:
      - postgres_data:/var/lib/postgresql/data
    env_file: .env

  backend:
    build: ./backend
    command: gunicorn config.wsgi:application --bind 0.0.0.0:8000
    volumes:
      - static_files:/app/staticfiles
    depends_on:
      - db
    env_file: .env

  frontend:
    build: ./frontend
    # собирает dist/ который nginx отдаёт статикой

  nginx:
    image: nginx:alpine
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./nginx/nginx.conf:/etc/nginx/conf.d/default.conf
      - static_files:/staticfiles
      - ./frontend/dist:/usr/share/nginx/html
    depends_on:
      - backend
```

---

## Деплой на хостинг – порядок действий

Прод: hoster.kz (`ssh hoster`), `/opt/meddesk`, systemd-сервисы без Docker.
Устройство сервера, команды и откат – `deploy/README.md`.

```bash
# Выкатить: закоммитить и запушить в main, затем на сервере
/opt/meddesk/update.sh      # pull, зависимости, migrate, collectstatic, сборка фронта, рестарт

# manage.py на проде – только через обёртку (окружение и пользователь сервиса)
meddesk-manage createsuperuser
meddesk-manage sync_macdent --from 2026-11-01 --to 2026-11-07
```

- Код на сервере не правим руками: всё через git, иначе `update.sh` (`git pull --ff-only`) упадёт.
- Новая зависимость – добавить в `backend/requirements.txt` **и** обновить `backend/requirements.lock.txt` (точные версии прода).
- Новая модель – миграцию коммитить вместе с кодом: `update.sh` применит её сам.

---

## Правила разработки с Claude

### Что всегда указывать в запросах

```
Контекст: [какое приложение — schedule/staff/finance/etc]
Задача: [что нужно сделать]
Файлы: [какие файлы затрагиваются]
```

### Стиль кода

- Python: PEP8, docstrings на русском или английском (выбрать одно)
- Django: fat models, thin views — бизнес-логика в `services.py` или `selectors.py`
- DRF: serializers валидируют, views только HTTP-слой
- React: функциональные компоненты, хуки, TypeScript интерфейсы для всех API-ответов
- Тесты: `pytest-django`, минимум тесты для salary.py и finance/calculator.py

### Что НЕ делать

- Не писать бизнес-логику в views
- Не хранить расписание в localStorage (только API)
- Не смешивать личные финансы с кассой клиники (отдельные модели)
- Не деплоить с DEBUG=True

---

## Текущий статус

| Модуль | Статус |
|---|---|
| Планировщик расписания (React) | ✅ Готов (подключён к API) |
| Django проект | ✅ Готов |
| Модели staff + schedule | ✅ Готовы |
| REST API | ✅ Готов |
| Подключить React к API | ✅ Готов |
| Деплой без Docker (systemd + nginx, Postgres 16) | ✅ С 18.11.2026 |
| Деплой на хостинг (desk.danadent.kz) | ✅ Работает |
| Авторизация (JWT + роли) | ✅ Готов |
| Настройки доступа к вкладкам (RoleTabAccess) | ✅ Готов |
| Finance модуль (модели + API + Dashboard) | ✅ Готов |
| Импорт исторических данных из Excel | ✅ Готов (470 дней, ~10k транзакций) |
| Дневной ввод (DailyInputTab) + закрытие дня | ✅ Готов |
| MacDent API клиент | ⚠️ Готов на тестовом токене; ждём боевой |
| Автосинхронизация MacDent (systemd-таймер, раз в час) | ✅ С 18.11.2026 (celery + Redis убраны) |
| Расчёт ФОТ (PayrollCalculation UI) | 🔲 В работе |
| Пациенты / CRM | 📋 Бэклог |
| Аналитика по врачам / KPI прогресс | 📋 Бэклог |

---

## Реализовано

### Backend (Django 5 + DRF + JWT)

**`apps/accounts`** — `User`, `Clinic`, `ClinicMembership`, `RoleTabAccess`.
Роли: owner / admin / doctor / anesthesiologist / receptionist.
Матрица «роль → вкладки» хранится в БД (`RoleTabAccess`) с кэшем через
`functools.lru_cache` и инвалидацией по `post_save`. Команда
`init_permissions` сидит дефолты из хардкода.

**`apps/staff`** — `StaffMember` (с полями `macdent_id`, `kpi_threshold`,
`rate_below_kpi`, `rate_above_kpi`) + `SalaryRule`. Чистая функция расчёта
ФОТ в `staff/salary.py` с pytest.

**`apps/schedule`** — `Room`, `WeekTemplate`, `DaySlot`, `HourSlot`,
`SchedulerState` (JSON-снапшот). Используется планировщиком расписания.

**`apps/finance`** — все 7 моделей из архитектуры:
`MacDentSync`, `DoctorRevenue`, `PayrollCalculation`, `TransactionCategory`,
`DailyReport`, `DailyTransaction`, `DailyBalance`. У `DailyReport` есть
`source_file`, `is_closed`, `closed_by`, `closed_at`.

**MacDent клиент** в `apps/finance/services/macdent.py` —
HTTP POST к `api-developer.macdent.kz`, токен полной строкой (`1196:1:xxx`).
Endpoints: payments / rashodi / zapis / doctors / rasp / payment-detail.
Управляющие команды: `sync_macdent`, `macdent_debug`.

**Excel импорт** — `import_excel`: парсит листы вида «Расчеты 02.06.26 »
из квартальных xlsx-файлов. Поддерживает диапазоны (`30-31.05.26`,
`28.04-01.05.26`) → берёт ПОСЛЕДНЮЮ дату. Считает `balance_end` из
транзакций (start + income − expense). Флаг `--reparse-ranges` для
переразбора диапазонных листов.

**API** (`api/v1/`):
- `auth/login` `auth/refresh` `auth/me`
- `staff/` (CRUD), `scheduler/state/` (GET/PUT)
- `settings/tabs/`, `settings/permissions/` (GET/PUT owner-only)
- `finance/summary/?from=&to=` (помесячно)
- `finance/daily/?from=&to=`
- `finance/expenses/?from=&to=` (по категориям)
- `finance/balances/?from=&to=`
- `finance/daily-report/?date=` (GET/POST upsert)
- `finance/daily-report/close/` `reopen/` `closed-dates/?month=`

### Frontend (React 18 + Vite + TypeScript)

**Страницы:**
- `LoginPage` — JWT логин
- `ClinicScheduler` — планировщик (4 вкладки: расписание / по дням /
  кабинеты / P&L), подключён к API
- `FinancePage` — дашборд (KPI + бар-чарт + расходы + DailyInputTab)
- `SettingsPage` — матрица доступа ролей (owner-only)

**`DailyInputTab`** — production-grade форма дневного ввода:
- date navigator с 🔒 для закрытых дней
- 3 секции счетов (Kaspi pay / Halyk bank / Наличные), Income/Expense
  toggle, autocomplete по комментариям из localStorage
- closing balances считаются live
- закрытие/переоткрытие дня (owner-only)
- offline-очередь сохранения, optimistic UI, toast-уведомления

### Авторизация и роли

JWT через `simple-jwt` + `RoleTabAccess` → каждая роль видит только
разрешённые вкладки (`/api/v1/auth/me/` возвращает `tabs: string[]`).
`is_closed` день — read-only для всех, переоткрыть может только owner.

### Деплой

С 18.11.2026 – без Docker на hoster.kz: `meddesk-web` (gunicorn) + системный
nginx + Postgres 16 + таймер `meddesk-sync`. Подробно – `deploy/README.md`.
Конфиги Django: `backend/config/settings/{base,local,production}.py`.

---

## Следующий шаг

```
Приоритеты (по убыванию):

1. Получить боевой MACDENT_API_TOKEN от клиники → проверить sync_macdent
   на реальных данных, заполнить macdent_id для всех врачей.

2. Фоновые задачи – systemd-таймерами, не celery:
   - почасовая синхронизация MacDent – ✅ `meddesk-sync.timer`
   - ежемесячная calculate_monthly_payroll – добавить по образцу
     `deploy/systemd/meddesk-sync.*` (OnCalendar=monthly)

3. UI ФОТ:
   - PayrollTab в FinancePage
   - DoctorPayrollCard с KPI-прогрессом
   - confirm-кнопка для owner

4. Аналитика по врачам:
   - стек оборотов по врачам
   - выручка/час
   - сравнение периодов
```
