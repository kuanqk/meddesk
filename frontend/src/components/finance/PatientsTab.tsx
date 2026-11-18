import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchPatientsMonthly } from "../../api/finance";
import type { PatientsMonthlyRow } from "../../types/finance";

// ── design tokens (same as FinancePage / AnalyticsTab) ────────────────────────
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
  purple: "#7c3aed",
  purpleBg: "#f5f3ff",
  shadow: "0 1px 3px rgba(0,0,0,0.07), 0 1px 2px rgba(0,0,0,0.04)",
};
const card = {
  background: C.surface,
  border: `1px solid ${C.border}`,
  borderRadius: 12,
  boxShadow: C.shadow,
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

// ── main component ────────────────────────────────────────────────────────────
export default function PatientsTab() {
  const [from, setFrom] = useState(firstDayOfMonth());
  const [to, setTo] = useState(lastDayOfMonth());
  const [rows, setRows] = useState<PatientsMonthlyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const isAll = from === "" && to === "";

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    fetchPatientsMonthly(from, to)
      .then(setRows)
      .catch(() => setError("Ошибка загрузки аналитики по пациентам"))
      .finally(() => setLoading(false));
  }, [from, to]);

  useEffect(() => { load(); }, [load]);

  const sorted = useMemo(() => [...rows].sort((a, b) => a.month.localeCompare(b.month)), [rows]);

  const totals = useMemo(() => {
    return rows.reduce((acc, r) => ({
      total: acc.total + r.total_patients,
      newP: acc.newP + r.new_patients,
      repeat: acc.repeat + r.repeat_patients,
      consultations: acc.consultations + r.consultations,
      sevoran: acc.sevoran + r.consultation_to_sevoran,
      repeatPaid: acc.repeatPaid + r.repeat_paid_patients,
      repeatPaidAmount: acc.repeatPaidAmount + n(r.repeat_paid_amount),
    }), { total: 0, newP: 0, repeat: 0, consultations: 0, sevoran: 0, repeatPaid: 0, repeatPaidAmount: 0 });
  }, [rows]);

  const sevoranConversionPct = totals.consultations > 0 ? (totals.sevoran / totals.consultations * 100) : 0;

  const inputStyle: React.CSSProperties = {
    background: C.surface, border: `1px solid ${C.border2}`, borderRadius: 8,
    padding: "6px 12px", fontSize: 13, fontFamily: "inherit", color: C.text, cursor: "pointer",
  };

  const maxTotal = Math.max(...sorted.map(r => r.total_patients), 1);
  const barH = 150;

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
        <div style={{ padding: 40, textAlign: "center", color: C.textSub }}>Загрузка аналитики по пациентам…</div>
      ) : sorted.length === 0 ? (
        <div style={{ ...card, padding: 30, textAlign: "center", color: C.textMuted, fontSize: 13 }}>
          Нет данных за выбранный период.
        </div>
      ) : (
        <>
          {/* ── KPI CARDS ── */}
          <div style={{ display: "flex", gap: 16, marginBottom: 20 }}>
            <KpiCard label="Всего пациентов" value={fmtFull(totals.total)} sub={`${sorted.length} мес. в выборке`} color={C.accent} bg={C.accentBg} border="#bfdbfe" />
            <KpiCard label="Новых" value={fmtFull(totals.newP)} sub={totals.total > 0 ? `${(totals.newP / totals.total * 100).toFixed(0)}% от всех` : undefined} color={C.green} bg={C.greenBg} border="#bbf7d0" />
            <KpiCard
              label="Консультация → севоран"
              value={`${sevoranConversionPct.toFixed(0)}%`}
              sub={`${fmtFull(totals.sevoran)} из ${fmtFull(totals.consultations)} консультаций`}
              color={C.purple} bg={C.purpleBg} border="#ddd6fe"
            />
            <KpiCard
              label="Повторные с оплатой"
              value={fmtFull(totals.repeatPaid)}
              sub={`${fmtCompact(totals.repeatPaidAmount)} тг`}
              color={C.teal} bg={C.tealBg} border="#a5f3fc"
            />
          </div>

          {/* ── MONTHLY BAR CHART: total vs new ── */}
          <div style={{ ...card, padding: 20, marginBottom: 20 }}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4 }}>Пациенты по месяцам</div>
            <div style={{ fontSize: 11, color: C.textMuted, marginBottom: 16 }}>
              Тёмный сегмент — новые пациенты, светлый — повторные.
            </div>

            <div style={{ overflowX: "auto" }}>
              <div style={{ display: "flex", alignItems: "flex-end", gap: 4, minWidth: sorted.length * 34, paddingBottom: 4 }}>
                {sorted.map((r) => {
                  const newH = Math.max(r.new_patients > 0 ? 2 : 0, Math.round((r.new_patients / maxTotal) * barH));
                  const repeatH = Math.max(r.repeat_patients > 0 ? 2 : 0, Math.round((r.repeat_patients / maxTotal) * barH));
                  return (
                    <div key={r.month} style={{ display: "flex", flexDirection: "column", alignItems: "center", flex: 1, minWidth: 26 }}>
                      <div style={{ fontSize: 9, color: C.textMuted, marginBottom: 2 }}>{r.total_patients}</div>
                      <div style={{ display: "flex", flexDirection: "column-reverse", width: 16, height: barH, borderRadius: "3px 3px 0 0", overflow: "hidden" }}>
                        <div title={`Повторные: ${r.repeat_patients}`} style={{ height: repeatH, background: "#bfdbfe", flexShrink: 0 }} />
                        <div title={`Новые: ${r.new_patients}`} style={{ height: newH, background: C.accent, flexShrink: 0 }} />
                      </div>
                      <div style={{ fontSize: 9, color: C.textMuted, marginTop: 4, textAlign: "center", whiteSpace: "nowrap" }}>
                        {monthLabel(r.month)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div style={{ display: "flex", gap: 16, marginTop: 10, fontSize: 10.5, color: C.textSub }}>
              <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <span style={{ width: 9, height: 9, background: C.accent, borderRadius: 2, display: "inline-block" }} />
                Новые
              </span>
              <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <span style={{ width: 9, height: 9, background: "#bfdbfe", borderRadius: 2, display: "inline-block" }} />
                Повторные
              </span>
            </div>
          </div>

          {/* ── MONTHLY TABLE ── */}
          <div style={{ ...card, padding: 20 }}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>По месяцам</span>
              <span style={{ fontSize: 11, color: C.textMuted }}>{sorted.length} мес.</span>
            </div>
            <div style={{ fontSize: 11, color: C.textMuted, marginBottom: 16 }}>
              «Консультация → севоран» — пациенты с консультацией в месяце, у которых визит с севораном/наркозом случился не позже 60 дней после неё.
              «Повторные с оплатой» — пациенты, уже приходившие раньше, которые в этом месяце что-то оплатили.
            </div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                <thead>
                  <tr style={{ background: "#fafaf9" }}>
                    {["Месяц", "Всего", "Новых", "Повторных", "Консультаций", "→ Севоран", "Конверсия", "Повторных с оплатой", "Сумма"].map(h => (
                      <th key={h} style={{ padding: "7px 10px", textAlign: h === "Месяц" ? "left" : "right", color: C.textMuted, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5, borderBottom: `1px solid ${C.border}`, whiteSpace: "nowrap" }}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...sorted].reverse().map((r, i) => {
                    const conv = r.consultations > 0 ? (r.consultation_to_sevoran / r.consultations * 100) : null;
                    return (
                      <tr key={r.month} style={{ background: i % 2 === 0 ? "#fff" : "#fafaf9", borderBottom: `1px solid ${C.border}` }}>
                        <td style={{ padding: "8px 10px", fontWeight: 600 }}>{monthLabel(r.month)}</td>
                        <td style={{ padding: "8px 10px", textAlign: "right", fontWeight: 700, color: C.text }}>{fmtFull(r.total_patients)}</td>
                        <td style={{ padding: "8px 10px", textAlign: "right", color: C.green, fontWeight: 600 }}>{fmtFull(r.new_patients)}</td>
                        <td style={{ padding: "8px 10px", textAlign: "right", color: C.textSub }}>{fmtFull(r.repeat_patients)}</td>
                        <td style={{ padding: "8px 10px", textAlign: "right", color: C.textSub }}>{fmtFull(r.consultations)}</td>
                        <td style={{ padding: "8px 10px", textAlign: "right", color: C.purple, fontWeight: 600 }}>{fmtFull(r.consultation_to_sevoran)}</td>
                        <td style={{ padding: "8px 10px", textAlign: "right", color: C.textSub }}>{conv != null ? `${conv.toFixed(0)}%` : "—"}</td>
                        <td style={{ padding: "8px 10px", textAlign: "right", color: C.teal, fontWeight: 600 }}>{fmtFull(r.repeat_paid_patients)}</td>
                        <td style={{ padding: "8px 10px", textAlign: "right", color: C.textSub, whiteSpace: "nowrap" }}>{fmtFull(n(r.repeat_paid_amount))} тг</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
