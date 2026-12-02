import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import * as d3 from "d3";
import { generateMonthlyPdfReport } from "./pdf-report";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  Cell,
} from "recharts";

const CATEGORY_COLORS = {
  Alimentari: "#2563eb",
  Trasporti: "#059669",
  Svago: "#d97706",
  Casa: "#7c3aed",
  Altro: "#64748b",
};

const FALLBACK_COLORS = ["#0284c7", "#db2777", "#65a30d", "#ea580c", "#475569"];

function getCategoryColor(cat, index = 0) {
  return CATEGORY_COLORS[cat] || FALLBACK_COLORS[index % FALLBACK_COLORS.length];
}

function readIsDarkTheme() {
  return typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "dark";
}

function useIsDarkTheme() {
  const [isDark, setIsDark] = useState(readIsDarkTheme);
  useEffect(() => {
    const onThemeChange = () => setIsDark(readIsDarkTheme());
    window.addEventListener("app-theme-changed", onThemeChange);
    return () => window.removeEventListener("app-theme-changed", onThemeChange);
  }, []);
  return isDark;
}

function formatEuro(value) {
  return `€ ${Number(value || 0).toFixed(2)}`;
}

function CustomMonthlyTooltip({ active, payload }) {
  if (!active || !payload || !payload.length) return null;
  const item = payload[0].payload;
  return (
    <div className="recharts-custom-tooltip">
      <div className="tooltip-title">{item.category}</div>
      <div className="tooltip-value">{formatEuro(item.amount)}</div>
      <div className="tooltip-sub">
        {item.count === 1 ? "1 spesa" : `${item.count} spese`}
      </div>
    </div>
  );
}

function CustomYearlyTooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  const nonZero = payload.filter((p) => Number(p.value) > 0);
  const total = nonZero.reduce((sum, p) => sum + Number(p.value || 0), 0);

  return (
    <div className="recharts-custom-tooltip">
      <div className="tooltip-title">{label}</div>
      {nonZero.length === 0 ? (
        <div className="tooltip-sub">Nessuna spesa</div>
      ) : (
        <>
          {nonZero.map((entry) => (
            <div key={entry.dataKey} className="tooltip-row">
              <span className="tooltip-dot-label">
                <span
                  className="tooltip-dot"
                  style={{ backgroundColor: entry.color }}
                />
                {entry.name}
              </span>
              <span className="tooltip-row-val">{formatEuro(entry.value)}</span>
            </div>
          ))}
          <div className="tooltip-total">
            <span>Totale</span>
            <span>{formatEuro(total)}</span>
          </div>
        </>
      )}
    </div>
  );
}

function ReportsBarChart({ mode, monthlyData, yearlyData, categories }) {
  const isDark = useIsDarkTheme();
  const gridStroke = isDark ? "#334155" : "#e5e7eb";
  const xTickFill = isDark ? "#cbd5e1" : "#374151";
  const yTickFill = isDark ? "#94a3b8" : "#6b7280";
  const axisStroke = isDark ? "#475569" : "#d1d5db";
  const cursorFill = isDark ? "rgba(59, 130, 246, 0.14)" : "rgba(37, 99, 235, 0.06)";

  if (mode === "monthly") {
    const hasData = Array.isArray(monthlyData) && monthlyData.some((d) => d.amount > 0);
    if (!hasData) {
      return (
        <div className="chart-empty-state">
          Nessuna spesa registrata nel mese selezionato per generare il grafico.
        </div>
      );
    }

    return (
      <div className="chart-canvas-wrap">
        <ResponsiveContainer width="100%" height={270}>
          <BarChart
            data={monthlyData}
            margin={{ top: 12, right: 12, left: 0, bottom: 8 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
            <XAxis
              dataKey="category"
              tick={{ fill: xTickFill, fontSize: 12, fontWeight: 600 }}
              axisLine={{ stroke: axisStroke }}
              tickLine={false}
            />
            <YAxis
              tick={{ fill: yTickFill, fontSize: 12 }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v) => `€${v}`}
              width={56}
            />
            <Tooltip content={<CustomMonthlyTooltip />} cursor={{ fill: cursorFill }} />
            <Bar dataKey="amount" name="Importo (€)" radius={[6, 6, 0, 0]} maxBarSize={56}>
              {monthlyData.map((entry, idx) => (
                <Cell
                  key={entry.category}
                  fill={getCategoryColor(entry.category, idx)}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  }

  const hasYearlyData = Array.isArray(yearlyData) && yearlyData.some((d) => d.total > 0);
  if (!hasYearlyData) {
    return (
      <div className="chart-empty-state">
        Nessuna spesa registrata nell&apos;anno selezionato per generare il grafico.
      </div>
    );
  }

  const activeCategories = Array.isArray(categories) && categories.length
    ? categories
    : Object.keys(CATEGORY_COLORS);

  return (
    <div className="chart-canvas-wrap">
      <ResponsiveContainer width="100%" height={300}>
        <BarChart
          data={yearlyData}
          margin={{ top: 12, right: 12, left: 0, bottom: 8 }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
          <XAxis
            dataKey="month"
            tick={{ fill: xTickFill, fontSize: 11, fontWeight: 600 }}
            axisLine={{ stroke: axisStroke }}
            tickLine={false}
          />
          <YAxis
            tick={{ fill: yTickFill, fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            tickFormatter={(v) => `€${v}`}
            width={56}
          />
          <Tooltip content={<CustomYearlyTooltip />} cursor={{ fill: cursorFill }} />
          <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "8px", color: xTickFill }} />
          {activeCategories.map((cat, idx) => (
            <Bar
              key={cat}
              dataKey={cat}
              stackId="a"
              fill={getCategoryColor(cat, idx)}
              radius={idx === activeCategories.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]}
              maxBarSize={38}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function D3MonthlyPieChart({ monthlyData }) {
  const isDark = useIsDarkTheme();
  const svgRef = useRef(null);
  const [hoveredCategory, setHoveredCategory] = useState(null);

  const { items, total } = useMemo(() => {
    const raw = Array.isArray(monthlyData) ? monthlyData : [];
    const positive = raw
      .filter((d) => Number(d.amount) > 0)
      .map((d, idx) => ({
        category: d.category,
        amount: Number(d.amount),
        count: Number(d.count || 0),
        color: getCategoryColor(d.category, idx),
      }))
      .sort((a, b) => b.amount - a.amount);

    const sum = d3.sum(positive, (d) => d.amount);
    const enriched = positive.map((d) => ({
      ...d,
      percentage: sum > 0 ? (d.amount / sum) * 100 : 0,
    }));
    return { items: enriched, total: sum };
  }, [monthlyData]);

  useEffect(() => {
    setHoveredCategory(null);
  }, [items]);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const svg = d3.select(svgEl);
    svg.selectAll("*").remove();

    if (!items.length || total <= 0) return;

    const size = 250;
    const radius = 104;

    const g = svg
      .attr("viewBox", `0 0 ${size} ${size}`)
      .append("g")
      .attr("transform", `translate(${size / 2}, ${size / 2})`);

    const pie = d3
      .pie()
      .value((d) => d.amount)
      .sort(null);

    const arc = d3
      .arc()
      .innerRadius(0)
      .outerRadius(radius);

    const labelArc = d3
      .arc()
      .innerRadius(radius * 0.56)
      .outerRadius(radius * 0.56);

    const arcs = pie(items);

    const sliceGroups = g
      .selectAll("g.d3-pie-slice")
      .data(arcs, (d) => d.data.category)
      .enter()
      .append("g")
      .attr("class", "d3-pie-slice")
      .style("cursor", "pointer")
      .on("mouseenter", (_, d) => setHoveredCategory(d.data.category))
      .on("mouseleave", () => setHoveredCategory(null))
      .on("click", (_, d) =>
        setHoveredCategory((prev) =>
          prev === d.data.category ? null : d.data.category
        )
      );

    sliceGroups
      .append("path")
      .attr("d", arc)
      .attr("fill", (d) => d.data.color)
      .attr("stroke", isDark ? "#1e293b" : "#ffffff")
      .attr("stroke-width", 2.2)
      .attr("stroke-linejoin", "round");

    sliceGroups
      .filter((d) => d.endAngle - d.startAngle >= 0.34)
      .append("text")
      .attr("transform", (d) => `translate(${labelArc.centroid(d)})`)
      .attr("text-anchor", "middle")
      .attr("dominant-baseline", "central")
      .attr("fill", "#ffffff")
      .attr("font-size", "12px")
      .attr("font-weight", "700")
      .style("pointer-events", "none")
      .style("text-shadow", "0 1px 3px rgba(15, 23, 42, 0.45)")
      .text((d) => `${d.data.percentage.toFixed(0)}%`);
  }, [items, total, isDark]);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || !items.length) return;

    const radius = 104;
    const normalArc = d3.arc().innerRadius(0).outerRadius(radius);
    const hoverArc = d3.arc().innerRadius(0).outerRadius(radius + 7);

    const svg = d3.select(svgEl);
    svg
      .selectAll("g.d3-pie-slice path")
      .transition()
      .duration(150)
      .attr("d", (d) =>
        hoveredCategory === d.data.category ? hoverArc(d) : normalArc(d)
      )
      .style("opacity", (d) =>
        hoveredCategory && hoveredCategory !== d.data.category ? 0.65 : 1
      );
  }, [hoveredCategory, items]);

  if (!items.length || total <= 0) {
    return (
      <div className="chart-empty-state">
        Nessuna spesa registrata nel mese selezionato per calcolare le percentuali.
      </div>
    );
  }

  const activeItem = items.find((d) => d.category === hoveredCategory) || null;

  return (
    <div className="d3-pie-layout">
      <div className="d3-pie-stage">
        <svg
          ref={svgRef}
          className="d3-pie-svg"
          role="img"
          aria-label="Grafico a torta percentuale spese mensili per categoria"
        />
        {activeItem ? (
          <div className="d3-pie-focus-pill" role="status" aria-live="polite">
            <span
              className="tooltip-dot"
              style={{ backgroundColor: activeItem.color }}
            />
            <strong>{activeItem.category}</strong>
            <span>{activeItem.percentage.toFixed(1)}%</span>
            <span className="d3-focus-amount">{formatEuro(activeItem.amount)}</span>
          </div>
        ) : (
          <div className="d3-pie-total-caption">
            Totale mese: <strong>{formatEuro(total)}</strong>
          </div>
        )}
      </div>

      <ul className="d3-pie-legend" aria-label="Ripartizione percentuale per categoria">
        {items.map((item) => {
          const isHovered = hoveredCategory === item.category;
          const isDimmed = hoveredCategory !== null && !isHovered;
          return (
            <li
              key={item.category}
              className={`d3-legend-item ${isHovered ? "is-active" : ""} ${isDimmed ? "is-dimmed" : ""}`}
              onMouseEnter={() => setHoveredCategory(item.category)}
              onMouseLeave={() => setHoveredCategory(null)}
              onClick={() =>
                setHoveredCategory((prev) =>
                  prev === item.category ? null : item.category
                )
              }
            >
              <div className="d3-legend-top">
                <span className="d3-legend-cat">
                  <span
                    className="d3-legend-dot"
                    style={{ backgroundColor: item.color }}
                  />
                  <span>{item.category}</span>
                  <span className="d3-legend-count">
                    ({item.count === 1 ? "1 spesa" : `${item.count} spese`})
                  </span>
                </span>
                <span className="d3-legend-nums">
                  <span className="d3-legend-pct">{item.percentage.toFixed(1)}%</span>
                  <span className="d3-legend-amt">{formatEuro(item.amount)}</span>
                </span>
              </div>
              <div className="d3-legend-bar-track" aria-hidden="true">
                <div
                  className="d3-legend-bar-fill"
                  style={{
                    width: `${Math.max(item.percentage, 2)}%`,
                    backgroundColor: item.color,
                  }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

let chartRoot = null;
let pieRoot = null;

window.renderReportsChart = function (payload) {
  const container = document.getElementById("reports-chart-root");
  if (!container) return;

  if (!chartRoot) {
    chartRoot = createRoot(container);
  }

  chartRoot.render(
    <ReportsBarChart
      mode={payload?.mode || "monthly"}
      monthlyData={payload?.monthlyData || []}
      yearlyData={payload?.yearlyData || []}
      categories={payload?.categories || []}
    />
  );
};

window.renderReportsPieChart = function (payload) {
  const container = document.getElementById("reports-pie-root");
  if (!container) return;

  if (!pieRoot) {
    pieRoot = createRoot(container);
  }

  pieRoot.render(
    <D3MonthlyPieChart monthlyData={payload?.monthlyData || []} />
  );
};

window.generateMonthlyPdfReport = generateMonthlyPdfReport;


