import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchDoctorsRevenueMonthly, fetchExpensesMonthly } from "../../api/finance";
import type { DoctorRevenueMonthlyRow, ExpenseMonthlyRow } from "../../types/finance";

// ── design tokens (same as FinancePage / DoctorsTab) ────────────────────────
const C = {
  bg: "#f5f5f0",
  surface: "#ffffff",
  border: "#e5e3dd",
  border2: "#d1cec6",
  text: "#1a1814",
  textSub: "#6b6760",
  textMuted: "#9e9b93",
  accent: "#2563eb",
  accentBg: "#eff6ff",
  green: "#16a34a",
  greenBg: "#f0fdf4",
  red: "#dc2626",
  redBg: "#fef2f2",
  amber: "#b45309",
  amberBg: "#fffbeb",
  teal: "#0891b2",
  tealBg: "#ecfeff",
  shadow: "0 1px 3px rgba(0,0,0,0.07), 0 1px 2px rgba(0,0,0,0.04)",
};
const card = {
  background: C.surface,
  border: `1px solid ${C.border}`,
  borderRadius: 12,
  boxShadow: C.shadow,
};

// Fixed categorical order for the top doctors; anything past this folds into "Прочие".
const PALETTE = ["#2563eb", "#ea580c", "#0d9488", "#d97706", "#db2777", "#7c3aed"];
const OTHER_COLOR = "#b3afa6";

// Same priority order as EXPENSE_CATEGORIES in api/v1/finance/views.py — "Прочее" last.
const EXPENSE_CATEGORY_ORDER = [
  "Зарплаты", "Аренда", "Комиссии", "Займы/возврат", "Налоги",
  "Маркетинг", "Наркоз", "Материалы", "Внутренние переводы", "Прочее",
];
const EXPENSE_CATEGORY_COLORS: Record<string, string> = {
  "Зарплаты": "#2563eb",
  "Аренда": "#0d9488",
  "Комиссии": "#7c3aed",
  "Займы/возврат": "#b45309",
  "Налоги": "#dc2626",
  "Маркетинг": "#db2777",
  "Наркоз": "#ea580c",
  "Материалы": "#0891b2",
  "Внутренние переводы": "#6b7280",
  "Прочее": "#9e9b93",
};

// ── helpers ───────────────────────────────────────────────────────────────────
function n(v: string | null | undefined): number {
  if (v == null) return 0;
  return parseFloat(v) || 0;
}

function fmtFull(v: number): string {
  return new Intl.NumberFormat("ru-KZ").format(Math.round(v));
}

function fmtCompact(v: number): string {
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toFixed(1)} млн`;
  if (Math.abs(v) >= 1_000) return `${(v / 1_000).toFixed(0)} тыс`;
  return String(Math.round(v));
}

function monthLabel(ym: string): string {
  const [y, m] = ym.split("-");
  const names = ["Янв","Фев","Мар","Апр","Май","Июн","Июл","Авг","Сен","Окт","Ноя","Дек"];
  return `${names[parseInt(m) - 1]} ${y.slice(2)}`;
}

function firstDayOfMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

function lastDayOfMonth(): string {
  const d = new Date();
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  return `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, "0")}-${String(last.getDate()).padStart(2, "0")}`;
}

// ── sub-components ────────────────────────────────────────────────────────────

function KpiCard({ label, value, sub, color, bg, border }: {
  label: string; value: string; sub?: string; color: string; bg: string; border: string;
}) {
  return (
    <div style={{ ...card, background: bg, border: `1px solid ${border}`, padding: "16px 20px", flex: 1, minWidth: 0 }}>
      <div style={{ fontSize: 10, color: C.textMuted, textTransform: "uppercase", letterSpacing: 1.2, fontWeight: 600, marginBottom: 6 }}>
        {label}
      </div>
      <div style={{ fontSize: 22, fontWeight: 800, color, letterSpacing: -0.5 }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: C.textMuted, marginTop: 3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{sub}</div>}
    </div>
  );
}

/** Small per-doctor monthly sparkline used in the summary table. */
function Sparkline({ values, color }: { values: number[]; color: string }) {
  const max = Math.max(...values, 1);
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap: 1, height: 22, width: 110 }}>
      {values.map((v, i) => (
        <div
          key={i}
          title={fmtFull(v)}
          style={{
            flex: 1,
            height: Math.max(v > 0 ? 2 : 0, Math.round((v / max) * 22)),
            background: color,
            borderRadius: 1,
          }}
        />
      ))}
    </div>
  );
}

// ── main component ────────────────────────────────────────────────────────────
export default function AnalyticsTab() {
  const [from, setFrom] = useState(firstDayOfMonth());
  const [to, setTo] = useState(lastDayOfMonth());
  const [rows, setRows] = useState<DoctorRevenueMonthlyRow[]>([]);
  const [expenseRows, setExpenseRows] = useState<ExpenseMonthlyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const isAll = from === "" && to === "";

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    Promise.all([
      fetchDoctorsRevenueMonthly(from, to),
      fetchExpensesMonthly(from ? from.slice(0, 7) : "", to ? to.slice(0, 7) : ""),
    ])
      .then(([revenue, expenses]) => { setRows(revenue); setExpenseRows(expenses); })
      .catch(() => setError("Ошибка загрузки аналитики"))
      .finally(() => setLoading(false));
  }, [from, to]);

  useEffect(() => { load(); }, [load]);

  // ── pivot: months, doctor totals/ranking, month × doctor map ──────────────
  const months = useMemo(
    () => [...new Set(rows.map(r => r.month))].sort(),
    [rows],
  );

  const totalsByDoctor = useMemo(() => {
    const m = new Map<number, { name: string; role: string; total: number; patients: number; days: number }>();
    for (const r of rows) {
      const cur = m.get(r.doctor_id) ?? { name: r.doctor_name, role: r.role, total: 0, patients: 0, days: 0 };
      cur.total += n(r.revenue);
      cur.patients += r.patients;
      cur.days += r.days_worked;
      m.set(r.doctor_id, cur);
    }
    return m;
  }, [rows]);

  const rankedDoctorIds = useMemo(
    () => [...totalsByDoctor.keys()].sort((a, b) => totalsByDoctor.get(b)!.total - totalsByDoctor.get(a)!.total),
    [totalsByDoctor],
  );
  const topIds = rankedDoctorIds.slice(0, PALETTE.length);
  const topSet = useMemo(() => new Set(topIds), [topIds]);
  const colorOf = (id: number) => topSet.has(id) ? PALETTE[topIds.indexOf(id)] : OTHER_COLOR;

  const monthMap = useMemo(() => {
    const m = new Map<string, { byDoctor: Map<number, number>; total: number; patients: number }>();
    for (const mo of months) m.set(mo, { byDoctor: new Map(), total: 0, patients: 0 });
    for (const r of rows) {
      const rec = m.get(r.month)!;
      rec.byDoctor.set(r.doctor_id, (rec.byDoctor.get(r.doctor_id) ?? 0) + n(r.revenue));
      rec.total += n(r.revenue);
      rec.patients += r.patients;
    }
    return m;
  }, [rows, months]);

  const grandTotal = useMemo(() => rows.reduce((s, r) => s + n(r.revenue), 0), [rows]);
  const grandPatients = useMemo(() => rows.reduce((s, r) => s + r.patients, 0), [rows]);
  const avgCheck = grandPatients > 0 ? grandTotal / grandPatients : 0;
  const leaderId = rankedDoctorIds[0];
  const leaderShare = leaderId != null && grandTotal > 0 ? (totalsByDoctor.get(leaderId)!.total / grandTotal * 100) : 0;

  // ── expenses pivot: month × category ───────────────────────────────────────
  const expenseMonths = useMemo(
    () => [...new Set(expenseRows.map(r => r.month))].sort(),
    [expenseRows],
  );
  const expenseByMonth = useMemo(() => {
    const m = new Map<string, Map<string, number>>();
    for (const mo of expenseMonths) m.set(mo, new Map());
    for (const r of expenseRows) {
      m.get(r.month)!.set(r.category, n(r.amount));
    }
    return m;
  }, [expenseRows, expenseMonths]);
  const expenseTotalsByCategory = useMemo(() => {
    const totals = new Map<string, number>();
    for (const r of expenseRows) totals.set(r.category, (totals.get(r.category) ?? 0) + n(r.amount));
    return totals;
  }, [expenseRows]);
  const grandExpenseTotal = useMemo(
    () => expenseRows.reduce((s, r) => s + n(r.amount), 0),
    [expenseRows],
  );
  const otherSharePercent = grandExpenseTotal > 0
    ? (expenseTotalsByCategory.get("Прочее") ?? 0) / grandExpenseTotal * 100
    : 0;

  const inputStyle: React.CSSProperties = {
    background: C.surface, border: `1px solid ${C.border2}`, borderRadius: 8,
    padding: "6px 12px", fontSize: 13, fontFamily: "inherit", color: C.text, cursor: "pointer",
  };

  const maxMonthTotal = Math.max(...months.map(m => monthMap.get(m)!.total), 1);
  const barH = 170;

  return (
    <div>
      {/* ── DATE RANGE ── */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 20, flexWrap: "wrap" }}>
        <span style={{ fontSize: 11, color: C.textMuted, fontWeight: 600, letterSpacing: 1, textTransform: "uppercase" }}>
          Период:
        </span>
        <input type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} style={inputStyle} />
        <span style={{ color: C.textMuted }}>—</span>
        <input type="date" value={to} min={from || undefined} onChange={e => setTo(e.target.value)} style={inputStyle} />
        <button
          onClick={() => { setFrom(""); setTo(""); }}
          title="Показать аналитику за всю историю"
          style={{
            ...inputStyle, fontWeight: 600,
            background: isAll ? C.accent : C.surface,
            color: isAll ? "#fff" : C.textSub,
            border: `1px solid ${isAll ? C.accent : C.border2}`,
          }}
        >
          Всё
        </button>
        {isAll && <span style={{ fontSize: 12, color: C.textMuted }}>весь период</span>}
      </div>

      {error && (
        <div style={{ background: C.redBg, border: `1px solid #fecaca`, borderRadius: 10, padding: "12px 16px", marginBottom: 20, color: C.red, fontSize: 13 }}>
          ⚠️ {error}
        </div>
      )}

      {loading ? (
        <div style={{ padding: 40, textAlign: "center", color: C.textSub }}>Загрузка аналитики…</div>
      ) : rows.length === 0 ? (
        <div style={{ ...card, padding: 30, textAlign: "center", color: C.textMuted, fontSize: 13 }}>
          Нет данных за выбранный период.
        </div>
      ) : (
        <>
          {/* ── KPI CARDS ── */}
          <div style={{ display: "flex", gap: 16, marginBottom: 20 }}>
            <KpiCard label="Выручка за период" value={`${fmtCompact(grandTotal)} тг`} sub={`${fmtFull(grandTotal)} тг`} color={C.green} bg={C.greenBg} border="#bbf7d0" />
            <KpiCard label="Приёмов" value={fmtFull(grandPatients)} sub={`${months.length} мес. в выборке`} color={C.accent} bg={C.accentBg} border="#bfdbfe" />
            <KpiCard label="Средний чек" value={`${fmtCompact(avgCheck)} тг`} sub={`${fmtFull(avgCheck)} тг`} color={C.teal} bg={C.tealBg} border="#a5f3fc" />
            <KpiCard
              label="Лидер по выручке"
              value={leaderId != null ? `${leaderShare.toFixed(0)}%` : "—"}
              sub={leaderId != null ? totalsByDoctor.get(leaderId)!.name : undefined}
              color={C.amber} bg={C.amberBg} border="#fde68a"
            />
          </div>

          {/* ── STACKED MONTHLY CHART ── */}
          <div style={{ ...card, padding: 20, marginBottom: 20 }}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4 }}>Выручка по месяцам, с разбивкой по врачам</div>
            <div style={{ fontSize: 11, color: C.textMuted, marginBottom: 16 }}>
              Наведите курсор на сегмент столбца, чтобы увидеть врача и сумму за месяц.
            </div>

            <div style={{ overflowX: "auto" }}>
              <div style={{ display: "flex", alignItems: "flex-end", gap: 4, minWidth: months.length * 34, paddingBottom: 4 }}>
                {months.map((mo, i) => {
                  const rec = monthMap.get(mo)!;
                  const isEdge = i === 0 || i === months.length - 1;
                  const segments = [...topIds, -1]
                    .map(id => id === -1
                      ? { id, v: [...rec.byDoctor.entries()].filter(([did]) => !topSet.has(did)).reduce((s, [, v]) => s + v, 0) }
                      : { id, v: rec.byDoctor.get(id) ?? 0 })
                    .filter(s => s.v > 0);
                  return (
                    <div key={mo} style={{ display: "flex", flexDirection: "column", alignItems: "center", flex: 1, minWidth: 26 }}>
                      <div
                        style={{
                          display: "flex", flexDirection: "column-reverse", width: 16, height: barH,
                          opacity: isEdge ? 0.55 : 1, borderRadius: "3px 3px 0 0", overflow: "hidden",
                        }}
                      >
                        {segments.map(seg => (
                          <div
                            key={seg.id}
                            title={`${monthLabel(mo)}${isEdge ? " (неполный месяц)" : ""} · ${seg.id === -1 ? "Прочие врачи" : totalsByDoctor.get(seg.id)!.name}: ${fmtFull(seg.v)} тг`}
                            style={{
                              height: Math.max(1, Math.round((seg.v / maxMonthTotal) * barH)),
                              background: seg.id === -1 ? OTHER_COLOR : colorOf(seg.id),
                              flexShrink: 0,
                            }}
                          />
                        ))}
                      </div>
                      <div style={{ fontSize: 9, color: C.textMuted, marginTop: 4, textAlign: "center", whiteSpace: "nowrap", transform: mo.endsWith("-01") ? "none" : "scale(0.001)", height: 12 }}>
                        {mo.endsWith("-01") ? mo.slice(0, 4) : "·"}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* legend */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 14, marginTop: 10, fontSize: 10.5, color: C.textSub }}>
              {topIds.map(id => (
                <span key={id} style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <span style={{ width: 9, height: 9, background: colorOf(id), borderRadius: 2, display: "inline-block" }} />
                  {totalsByDoctor.get(id)!.name}
                </span>
              ))}
              {rankedDoctorIds.length > topIds.length && (
                <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <span style={{ width: 9, height: 9, background: OTHER_COLOR, borderRadius: 2, display: "inline-block" }} />
                  Прочие врачи ({rankedDoctorIds.length - topIds.length})
                </span>
              )}
            </div>

            {leaderId != null && leaderShare >= 40 && (
              <div style={{ marginTop: 14, background: C.amberBg, border: "1px solid #fde68a", borderRadius: 10, padding: "10px 14px", fontSize: 12, color: "#78350f" }}>
                ⚠️ <b>{totalsByDoctor.get(leaderId)!.name}</b> формирует {leaderShare.toFixed(0)}% выручки клиники за выбранный период — высокая зависимость кассы от загрузки одного врача.
              </div>
            )}
          </div>

          {/* ── PER-DOCTOR TABLE ── */}
          <div style={{ ...card, padding: 20 }}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 16, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>Врачи за выбранный период</span>
              <span style={{ fontSize: 11, color: C.textMuted }}>{rankedDoctorIds.length} врачей</span>
            </div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                <thead>
                  <tr style={{ background: "#fafaf9" }}>
                    {["Врач", "Выручка", "Доля", "Приёмов", "Средний чек", "Динамика по месяцам"].map(h => (
                      <th key={h} style={{ padding: "7px 10px", textAlign: h === "Врач" ? "left" : "right", color: C.textMuted, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5, borderBottom: `1px solid ${C.border}`, whiteSpace: "nowrap" }}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rankedDoctorIds.map((id, i) => {
                    const d = totalsByDoctor.get(id)!;
                    const share = grandTotal > 0 ? d.total / grandTotal * 100 : 0;
                    const check = d.patients > 0 ? d.total / d.patients : 0;
                    const spark = months.map(mo => monthMap.get(mo)!.byDoctor.get(id) ?? 0);
                    const color = colorOf(id);
                    return (
                      <tr key={id} style={{ background: i % 2 === 0 ? "#fff" : "#fafaf9", borderBottom: `1px solid ${C.border}` }}>
                        <td style={{ padding: "8px 10px" }}>
                          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <span style={{ width: 9, height: 9, borderRadius: 3, background: color, flexShrink: 0 }} />
                            <span style={{ fontWeight: 600, color: C.text }}>{d.name}</span>
                            {d.role === "anesthesiologist" && (
                              <span style={{ fontSize: 9.5, color: C.textMuted, background: C.bg, border: `1px solid ${C.border2}`, borderRadius: 5, padding: "1px 6px" }}>
                                анестезиолог
                              </span>
                            )}
                          </span>
                        </td>
                        <td style={{ padding: "8px 10px", textAlign: "right", fontWeight: 700, color: C.text, whiteSpace: "nowrap" }}>{fmtFull(d.total)} тг</td>
                        <td style={{ padding: "8px 10px", textAlign: "right", color: C.textSub, whiteSpace: "nowrap" }}>{share.toFixed(1)}%</td>
                        <td style={{ padding: "8px 10px", textAlign: "right", color: C.textSub }}>{fmtFull(d.patients)}</td>
                        <td style={{ padding: "8px 10px", textAlign: "right", color: C.textSub, whiteSpace: "nowrap" }}>{fmtFull(check)} тг</td>
                        <td style={{ padding: "8px 10px" }}>
                          <Sparkline values={spark} color={color} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* ── EXPENSES BY CATEGORY, BY MONTH ── */}
          {expenseMonths.length > 0 && (
            <div style={{ ...card, padding: 20, marginTop: 20 }}>
              <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span>Расходы по категориям, по месяцам</span>
                <span style={{ fontSize: 11, color: C.textMuted }}>{fmtFull(grandExpenseTotal)} тг за период</span>
              </div>
              <div style={{ fontSize: 11, color: C.textMuted, marginBottom: 16 }}>
                Категории применяются по приоритету — каждая транзакция попадает ровно в одну, без задвоений.
              </div>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
                  <thead>
                    <tr style={{ background: "#fafaf9" }}>
                      <th style={{ padding: "7px 10px", textAlign: "left", color: C.textMuted, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.4, borderBottom: `1px solid ${C.border}`, whiteSpace: "nowrap" }}>
                        Месяц
                      </th>
                      {EXPENSE_CATEGORY_ORDER.map(cat => (
                        <th key={cat} style={{ padding: "7px 8px", textAlign: "right", color: C.textMuted, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.4, borderBottom: `1px solid ${C.border}`, whiteSpace: "nowrap" }}>
                          {cat}
                        </th>
                      ))}
                      <th style={{ padding: "7px 10px", textAlign: "right", color: C.textMuted, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.4, borderBottom: `1px solid ${C.border}`, whiteSpace: "nowrap" }}>
                        Итого
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {expenseMonths.map((mo, i) => {
                      const cats = expenseByMonth.get(mo)!;
                      const monthTotal = [...cats.values()].reduce((s, v) => s + v, 0);
                      return (
                        <tr key={mo} style={{ background: i % 2 === 0 ? "#fff" : "#fafaf9", borderBottom: `1px solid ${C.border}` }}>
                          <td style={{ padding: "7px 10px", fontWeight: 600, whiteSpace: "nowrap" }}>{monthLabel(mo)}</td>
                          {EXPENSE_CATEGORY_ORDER.map(cat => {
                            const v = cats.get(cat) ?? 0;
                            return (
                              <td key={cat} style={{ padding: "7px 8px", textAlign: "right", color: v ? C.textSub : C.border2, whiteSpace: "nowrap" }}>
                                {v ? fmtFull(v) : "—"}
                              </td>
                            );
                          })}
                          <td style={{ padding: "7px 10px", textAlign: "right", fontWeight: 700, color: C.text, whiteSpace: "nowrap" }}>
                            {fmtFull(monthTotal)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr style={{ borderTop: `1.5px solid ${C.border2}` }}>
                      <td style={{ padding: "8px 10px", fontWeight: 700 }}>Итого</td>
                      {EXPENSE_CATEGORY_ORDER.map(cat => (
                        <td key={cat} style={{ padding: "8px 8px", textAlign: "right", fontWeight: 700, color: C.text, whiteSpace: "nowrap" }}>
                          {fmtFull(expenseTotalsByCategory.get(cat) ?? 0)}
                        </td>
                      ))}
                      <td style={{ padding: "8px 10px", textAlign: "right", fontWeight: 800, color: C.accent, whiteSpace: "nowrap" }}>
                        {fmtFull(grandExpenseTotal)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* category share legend */}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 14, marginTop: 14 }}>
                {EXPENSE_CATEGORY_ORDER.map(cat => {
                  const total = expenseTotalsByCategory.get(cat) ?? 0;
                  if (!total) return null;
                  const pct = grandExpenseTotal > 0 ? total / grandExpenseTotal * 100 : 0;
                  return (
                    <span key={cat} style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11, color: C.textSub }}>
                      <span style={{ width: 9, height: 9, borderRadius: 2, background: EXPENSE_CATEGORY_COLORS[cat] ?? OTHER_COLOR, flexShrink: 0 }} />
                      {cat} — {pct.toFixed(1)}%
                    </span>
                  );
                })}
              </div>

              {otherSharePercent >= 25 && (
                <div style={{ marginTop: 14, background: C.amberBg, border: "1px solid #fde68a", borderRadius: 10, padding: "10px 14px", fontSize: 12, color: "#78350f" }}>
                  ⚠️ Категория «Прочее» — {otherSharePercent.toFixed(0)}% всех расходов за период. Стоит присмотреться к крупным неразмеченным платежам.
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
