import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchRoomOccupancyDaily, fetchRoomOccupancyMonthly } from "../../api/finance";
import type { RoomOccupancyDailyRow, RoomOccupancyMonthlyRow } from "../../types/finance";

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
  shadow: "0 1px 3px rgba(0,0,0,0.07), 0 1px 2px rgba(0,0,0,0.04)",
};
const card = {
  background: C.surface,
  border: `1px solid ${C.border}`,
  borderRadius: 12,
  boxShadow: C.shadow,
};

// Fixed categorical order for the top cabinets; anything past this folds into "Прочие".
const PALETTE = ["#2563eb", "#ea580c", "#0d9488", "#d97706", "#db2777", "#7c3aed"];
const OTHER_COLOR = "#b3afa6";

// ── helpers ───────────────────────────────────────────────────────────────────
function fmtFull(v: number): string {
  return new Intl.NumberFormat("ru-KZ").format(Math.round(v));
}

function fmtHours(minutes: number): string {
  const h = minutes / 60;
  if (h >= 100) return `${Math.round(h)} ч`;
  return `${h.toFixed(1)} ч`;
}

function monthLabel(ym: string): string {
  const [y, m] = ym.split("-");
  const names = ["Янв","Фев","Мар","Апр","Май","Июн","Июл","Авг","Сен","Окт","Ноя","Дек"];
  return `${names[parseInt(m) - 1]} ${y.slice(2)}`;
}

function dayLabel(iso: string): string {
  const d = new Date(iso + "T00:00:00");
  return `${d.getDate()}`;
}

function weekdayShort(iso: string): string {
  const d = new Date(iso + "T00:00:00");
  const names = ["Вс","Пн","Вт","Ср","Чт","Пт","Сб"];
  return names[d.getDay()];
}

function cabinetLabel(cabinet: string): string {
  if (!cabinet) return "Без кабинета";
  if (/^\d+$/.test(cabinet)) return `Кабинет ${cabinet}`;
  return cabinet;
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
export default function OccupancyTab() {
  const [from, setFrom] = useState(firstDayOfMonth());
  const [to, setTo] = useState(lastDayOfMonth());
  const [rows, setRows] = useState<RoomOccupancyMonthlyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // drill-down: null = месячный вид за весь выбранный период; "YYYY-MM" = дневной вид одного месяца
  const [drillMonth, setDrillMonth] = useState<string | null>(null);
  const [dailyRows, setDailyRows] = useState<RoomOccupancyDailyRow[]>([]);
  const [dailyLoading, setDailyLoading] = useState(false);
  const [dailyError, setDailyError] = useState<string | null>(null);

  const isAll = from === "" && to === "";

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    setDrillMonth(null);
    fetchRoomOccupancyMonthly(from, to)
      .then(setRows)
      .catch(() => setError("Ошибка загрузки загруженности кресел"))
      .finally(() => setLoading(false));
  }, [from, to]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!drillMonth) return;
    setDailyLoading(true);
    setDailyError(null);
    fetchRoomOccupancyDaily(drillMonth)
      .then(setDailyRows)
      .catch(() => setDailyError("Ошибка загрузки по дням"))
      .finally(() => setDailyLoading(false));
  }, [drillMonth]);

  // ── pivot: months, cabinet ranking (period-wide, drives colors everywhere) ──
  const months = useMemo(
    () => [...new Set(rows.map(r => r.month))].sort(),
    [rows],
  );

  const totalsByCabinet = useMemo(() => {
    const m = new Map<string, { minutes: number; appointments: number }>();
    for (const r of rows) {
      const cur = m.get(r.cabinet) ?? { minutes: 0, appointments: 0 };
      cur.minutes += r.minutes;
      cur.appointments += r.appointments;
      m.set(r.cabinet, cur);
    }
    return m;
  }, [rows]);

  const rankedCabinets = useMemo(
    () => [...totalsByCabinet.keys()].sort((a, b) => totalsByCabinet.get(b)!.minutes - totalsByCabinet.get(a)!.minutes),
    [totalsByCabinet],
  );
  const topCabinets = rankedCabinets.slice(0, PALETTE.length);
  const topSet = useMemo(() => new Set(topCabinets), [topCabinets]);
  const colorOf = (cabinet: string) => topSet.has(cabinet) ? PALETTE[topCabinets.indexOf(cabinet)] : OTHER_COLOR;

  const monthMap = useMemo(() => {
    const m = new Map<string, { byCabinet: Map<string, number>; minutes: number; appointments: number }>();
    for (const mo of months) m.set(mo, { byCabinet: new Map(), minutes: 0, appointments: 0 });
    for (const r of rows) {
      const rec = m.get(r.month)!;
      rec.byCabinet.set(r.cabinet, (rec.byCabinet.get(r.cabinet) ?? 0) + r.minutes);
      rec.minutes += r.minutes;
      rec.appointments += r.appointments;
    }
    return m;
  }, [rows, months]);

  const grandMinutes = useMemo(() => rows.reduce((s, r) => s + r.minutes, 0), [rows]);
  const grandAppointments = useMemo(() => rows.reduce((s, r) => s + r.appointments, 0), [rows]);
  const avgDurationMin = grandAppointments > 0 ? grandMinutes / grandAppointments : 0;
  const busiestCabinet = rankedCabinets[0];
  const busiestShare = busiestCabinet != null && grandMinutes > 0
    ? (totalsByCabinet.get(busiestCabinet)!.minutes / grandMinutes * 100)
    : 0;

  // ── daily drill-down pivot (reuses the same cabinet colors/ranking) ────────
  const days = useMemo(
    () => [...new Set(dailyRows.map(r => r.date))].sort(),
    [dailyRows],
  );
  const dayMap = useMemo(() => {
    const m = new Map<string, { byCabinet: Map<string, number>; minutes: number; appointments: number }>();
    for (const d of days) m.set(d, { byCabinet: new Map(), minutes: 0, appointments: 0 });
    for (const r of dailyRows) {
      const rec = m.get(r.date)!;
      rec.byCabinet.set(r.cabinet, (rec.byCabinet.get(r.cabinet) ?? 0) + r.minutes);
      rec.minutes += r.minutes;
      rec.appointments += r.appointments;
    }
    return m;
  }, [dailyRows, days]);
  const monthTotalsByCabinet = useMemo(() => {
    const m = new Map<string, { minutes: number; appointments: number }>();
    for (const r of dailyRows) {
      const cur = m.get(r.cabinet) ?? { minutes: 0, appointments: 0 };
      cur.minutes += r.minutes;
      cur.appointments += r.appointments;
      m.set(r.cabinet, cur);
    }
    return m;
  }, [dailyRows]);
  const monthRankedCabinets = useMemo(
    () => [...monthTotalsByCabinet.keys()].sort((a, b) => monthTotalsByCabinet.get(b)!.minutes - monthTotalsByCabinet.get(a)!.minutes),
    [monthTotalsByCabinet],
  );
  const monthGrandMinutes = useMemo(() => dailyRows.reduce((s, r) => s + r.minutes, 0), [dailyRows]);

  const inputStyle: React.CSSProperties = {
    background: C.surface, border: `1px solid ${C.border2}`, borderRadius: 8,
    padding: "6px 12px", fontSize: 13, fontFamily: "inherit", color: C.text, cursor: "pointer",
  };

  const maxMonthMinutes = Math.max(...months.map(m => monthMap.get(m)!.minutes), 1);
  const maxDayMinutes = Math.max(...days.map(d => dayMap.get(d)!.minutes), 1);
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
          title="Показать загруженность за всю историю"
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
        <div style={{ padding: 40, textAlign: "center", color: C.textSub }}>Загрузка загруженности кресел…</div>
      ) : rows.length === 0 ? (
        <div style={{ ...card, padding: 30, textAlign: "center", color: C.textMuted, fontSize: 13 }}>
          Нет данных за выбранный период. Проверьте, что синхронизация MacDent (sync_room_occupancy) выполнялась.
        </div>
      ) : (
        <>
          {/* ── KPI CARDS (за весь выбранный период, не меняются при drill-down) ── */}
          <div style={{ display: "flex", gap: 16, marginBottom: 20 }}>
            <KpiCard label="Записей за период" value={fmtFull(grandAppointments)} sub={`${months.length} мес. в выборке`} color={C.accent} bg={C.accentBg} border="#bfdbfe" />
            <KpiCard label="Забронировано часов" value={fmtHours(grandMinutes)} sub={`${fmtFull(grandMinutes)} мин`} color={C.green} bg={C.greenBg} border="#bbf7d0" />
            <KpiCard
              label="Самый загруженный кабинет"
              value={busiestCabinet != null ? `${busiestShare.toFixed(0)}%` : "—"}
              sub={busiestCabinet != null ? cabinetLabel(busiestCabinet) : undefined}
              color={C.amber} bg={C.amberBg} border="#fde68a"
            />
            <KpiCard label="Средняя длительность записи" value={`${Math.round(avgDurationMin)} мин`} sub={`${rankedCabinets.length} кабинетов в выборке`} color={C.teal} bg={C.tealBg} border="#a5f3fc" />
          </div>

          {/* ── STACKED CHART: months, drill into days ── */}
          <div style={{ ...card, padding: 20, marginBottom: 20 }}>
            {drillMonth == null ? (
              <>
                <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4 }}>Загруженность кресел по месяцам, с разбивкой по кабинетам</div>
                <div style={{ fontSize: 11, color: C.textMuted, marginBottom: 16 }}>
                  Нажмите на столбец месяца, чтобы посмотреть по дням.
                </div>

                <div style={{ overflowX: "auto" }}>
                  <div style={{ display: "flex", alignItems: "flex-end", gap: 4, minWidth: months.length * 34, paddingBottom: 4 }}>
                    {months.map((mo) => {
                      const rec = monthMap.get(mo)!;
                      const segments = [...topCabinets, "__other__"]
                        .map(cab => cab === "__other__"
                          ? { cab, v: [...rec.byCabinet.entries()].filter(([c]) => !topSet.has(c)).reduce((s, [, v]) => s + v, 0) }
                          : { cab, v: rec.byCabinet.get(cab) ?? 0 })
                        .filter(s => s.v > 0);
                      return (
                        <div
                          key={mo}
                          onClick={() => setDrillMonth(mo)}
                          title={`${monthLabel(mo)} · ${fmtHours(rec.minutes)}, ${rec.appointments} записей — нажмите для просмотра по дням`}
                          style={{ display: "flex", flexDirection: "column", alignItems: "center", flex: 1, minWidth: 26, cursor: "pointer" }}
                        >
                          <div style={{ display: "flex", flexDirection: "column-reverse", width: 18, height: barH, borderRadius: "3px 3px 0 0", overflow: "hidden" }}>
                            {segments.map(seg => (
                              <div
                                key={seg.cab}
                                style={{
                                  height: Math.max(1, Math.round((seg.v / maxMonthMinutes) * barH)),
                                  background: seg.cab === "__other__" ? OTHER_COLOR : colorOf(seg.cab),
                                  flexShrink: 0,
                                }}
                              />
                            ))}
                          </div>
                          <div style={{ fontSize: 9, color: C.textMuted, marginTop: 4, textAlign: "center", whiteSpace: "nowrap" }}>
                            {monthLabel(mo)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
                  <button
                    onClick={() => setDrillMonth(null)}
                    style={{ ...inputStyle, fontWeight: 600, padding: "4px 10px", fontSize: 12 }}
                  >
                    ← Все месяцы
                  </button>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>
                    {monthLabel(drillMonth)} — загруженность по дням
                  </div>
                </div>
                <div style={{ fontSize: 11, color: C.textMuted, marginBottom: 16 }}>
                  Разбивка по кабинетам, наведите курсор на столбец дня для деталей.
                </div>

                {dailyError && (
                  <div style={{ background: C.redBg, border: `1px solid #fecaca`, borderRadius: 10, padding: "10px 14px", marginBottom: 16, color: C.red, fontSize: 12 }}>
                    ⚠️ {dailyError}
                  </div>
                )}

                {dailyLoading ? (
                  <div style={{ padding: 30, textAlign: "center", color: C.textSub }}>Загрузка по дням…</div>
                ) : days.length === 0 ? (
                  <div style={{ padding: 30, textAlign: "center", color: C.textMuted, fontSize: 13 }}>Нет записей за этот месяц.</div>
                ) : (
                  <div style={{ overflowX: "auto" }}>
                    <div style={{ display: "flex", alignItems: "flex-end", gap: 3, minWidth: days.length * 22, paddingBottom: 4 }}>
                      {days.map((d) => {
                        const rec = dayMap.get(d)!;
                        const segments = [...topCabinets, "__other__"]
                          .map(cab => cab === "__other__"
                            ? { cab, v: [...rec.byCabinet.entries()].filter(([c]) => !topSet.has(c)).reduce((s, [, v]) => s + v, 0) }
                            : { cab, v: rec.byCabinet.get(cab) ?? 0 })
                          .filter(s => s.v > 0);
                        return (
                          <div
                            key={d}
                            title={`${weekdayShort(d)} ${dayLabel(d)} ${monthLabel(drillMonth)} · ${fmtHours(rec.minutes)}, ${rec.appointments} записей`}
                            style={{ display: "flex", flexDirection: "column", alignItems: "center", flex: 1, minWidth: 14 }}
                          >
                            <div style={{ display: "flex", flexDirection: "column-reverse", width: 12, height: barH, borderRadius: "2px 2px 0 0", overflow: "hidden" }}>
                              {segments.map(seg => (
                                <div
                                  key={seg.cab}
                                  style={{
                                    height: Math.max(1, Math.round((seg.v / maxDayMinutes) * barH)),
                                    background: seg.cab === "__other__" ? OTHER_COLOR : colorOf(seg.cab),
                                    flexShrink: 0,
                                  }}
                                />
                              ))}
                            </div>
                            <div style={{ fontSize: 8, color: C.textMuted, marginTop: 4, textAlign: "center", whiteSpace: "nowrap" }}>
                              {dayLabel(d)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}

            {/* legend (shared between month/day views for color consistency) */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 14, marginTop: 10, fontSize: 10.5, color: C.textSub }}>
              {topCabinets.map(cab => (
                <span key={cab} style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <span style={{ width: 9, height: 9, background: colorOf(cab), borderRadius: 2, display: "inline-block" }} />
                  {cabinetLabel(cab)}
                </span>
              ))}
              {rankedCabinets.length > topCabinets.length && (
                <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <span style={{ width: 9, height: 9, background: OTHER_COLOR, borderRadius: 2, display: "inline-block" }} />
                  Прочие кабинеты ({rankedCabinets.length - topCabinets.length})
                </span>
              )}
            </div>
          </div>

          {/* ── CABINET SUMMARY TABLE (за весь период, или за выбранный месяц при drill-down) ── */}
          <div style={{ ...card, padding: 20 }}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 16, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>{drillMonth == null ? "Кабинеты за выбранный период" : `Кабинеты — ${monthLabel(drillMonth)}`}</span>
              <span style={{ fontSize: 11, color: C.textMuted }}>
                {(drillMonth == null ? rankedCabinets.length : monthRankedCabinets.length)} кабинетов
              </span>
            </div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                <thead>
                  <tr style={{ background: "#fafaf9" }}>
                    {["Кабинет", "Записей", "Часов", "Доля", "Ср. длительность"].map(h => (
                      <th key={h} style={{ padding: "7px 10px", textAlign: h === "Кабинет" ? "left" : "right", color: C.textMuted, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5, borderBottom: `1px solid ${C.border}`, whiteSpace: "nowrap" }}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(drillMonth == null
                    ? rankedCabinets.map(cab => ({ cab, ...totalsByCabinet.get(cab)! }))
                    : monthRankedCabinets.map(cab => ({ cab, ...monthTotalsByCabinet.get(cab)! }))
                  ).map((row, i) => {
                    const totalMinutes = drillMonth == null ? grandMinutes : monthGrandMinutes;
                    const share = totalMinutes > 0 ? row.minutes / totalMinutes * 100 : 0;
                    const avg = row.appointments > 0 ? row.minutes / row.appointments : 0;
                    return (
                      <tr key={row.cab} style={{ background: i % 2 === 0 ? "#fff" : "#fafaf9", borderBottom: `1px solid ${C.border}` }}>
                        <td style={{ padding: "8px 10px" }}>
                          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <span style={{ width: 9, height: 9, borderRadius: 3, background: colorOf(row.cab), flexShrink: 0 }} />
                            <span style={{ fontWeight: 600, color: C.text }}>{cabinetLabel(row.cab)}</span>
                          </span>
                        </td>
                        <td style={{ padding: "8px 10px", textAlign: "right", color: C.textSub }}>{fmtFull(row.appointments)}</td>
                        <td style={{ padding: "8px 10px", textAlign: "right", fontWeight: 700, color: C.text, whiteSpace: "nowrap" }}>{fmtHours(row.minutes)}</td>
                        <td style={{ padding: "8px 10px", textAlign: "right", color: C.textSub }}>{share.toFixed(1)}%</td>
                        <td style={{ padding: "8px 10px", textAlign: "right", color: C.textSub, whiteSpace: "nowrap" }}>{Math.round(avg)} мин</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div style={{ marginTop: 14, fontSize: 11, color: C.textMuted }}>
              Источник — записи MacDent (zapis/find). Учитываются все записи с указанным кабинетом, статус отмены/неявки в API не размечен.
            </div>
          </div>
        </>
      )}
    </div>
  );
}
