// A thin Preact wrapper around ECharts. Only the chart types we use are bundled.
// Colours come from the CSS tokens in style.css, so charts follow light/dark mode.

import { signal, useSignal } from "@preact/signals";
import { BarChart, LineChart, PieChart, SankeyChart } from "echarts/charts";
import { GridComponent, LegendComponent, MarkLineComponent, TitleComponent, TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { LabelLayout } from "echarts/features";
import { SVGRenderer } from "echarts/renderers";
import { useEffect, useRef } from "preact/hooks";
import { maskedCents, numbersHidden } from "../hide-numbers";
import { formatCompact } from "../money";
import { theme } from "../theme";

echarts.use([BarChart, LineChart, PieChart, SankeyChart, GridComponent, LegendComponent, MarkLineComponent, TitleComponent, TooltipComponent, LabelLayout, SVGRenderer]);

export type ChartOption = echarts.EChartsCoreOption;

/**
 * Phone-width screens, where a chart can drop its side labels to give the plot the room.
 * It follows the screen, so turning a phone redraws the charts that read it.
 */
const phoneWidth = matchMedia("(max-width: 700px)");
export const narrowScreen = signal(phoneWidth.matches);
phoneWidth.addEventListener("change", (e) => (narrowScreen.value = e.matches));

/** The current value of a CSS colour token, e.g. token("--series-1"). */
export function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/**
 * Series colours in their fixed order: six for most charts, up to ten where a chart also labels
 * every mark (past six, some pairs get close). Reading theme makes callers re-render on a theme switch.
 */
export function seriesColors(count: 6 | 10 = 6): string[] {
  void theme.value;
  return Array.from({ length: count }, (_, i) => token(`--series-${i + 1}`));
}

/** Shared look: system font, muted axes, hairline grid, tooltip in the page colours. */
export function baseOption(): ChartOption {
  void theme.value;
  const text = token("--text");
  const muted = token("--muted");
  return {
    textStyle: { fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif", color: text },
    // Brief, and off entirely for people who ask their system for less motion.
    animation: !matchMedia("(prefers-reduced-motion: reduce)").matches,
    animationDuration: 300,
    tooltip: {
      backgroundColor: token("--surface"),
      borderColor: token("--border"),
      textStyle: { color: text, fontSize: 13 },
      confine: true,
    },
    // Not drawn by the chart: Chart draws it above, as a list that wraps.
    legend: { top: 0, left: 0, icon: "roundRect", itemWidth: 10, itemHeight: 10, textStyle: { color: muted } },
    grid: { left: 8, right: 16, top: 36, bottom: 8, containLabel: true },
  };
}

/** Axis styling: no tick marks, hairline baseline, solid hairline gridlines. */
export function axisStyle() {
  return {
    axisLine: { lineStyle: { color: token("--chart-axis") } },
    axisTick: { show: false },
    axisLabel: { color: token("--muted") },
    splitLine: { lineStyle: { color: token("--chart-grid"), type: "solid" as const } },
  };
}

/** The value axis every money chart uses: compact dollars ($1.2K), no axis line. No labels while the numbers are hidden. */
export function moneyAxis() {
  return { type: "value" as const, ...axisStyle(), axisLine: { show: false }, axisLabel: { show: !numbersHidden.value, color: token("--muted"), formatter: formatCompact } };
}

/** Tooltip values in dollars and cents, unless the numbers are hidden. */
export const money = (v: unknown) => maskedCents(Number(v));

/** A tooltip's colour dot, faded to 40% for a lighter-shade series, as its bars are. */
export const tooltipDot = (color: string, faded: boolean) =>
  `<span style="display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;background:${color};opacity:${faded ? 0.4 : 1}"></span>`;

/** Text for tooltip HTML: names (accounts, categories) are the user's own and may hold < or &. */
export const escapeHtml = (text: string) => echarts.format.encodeHTML(text);

/** A tooltip row: dot and name on the left, the value in bold on the right. The name is escaped here. */
export const tooltipRow = (dot: string, name: string, value: string) =>
  `<div style="display:flex;justify-content:space-between;gap:16px"><span>${dot}${escapeHtml(name)}</span><b>${value}</b></div>`;

/** A lighter-shade series ("the rest" of a stack): drawn below full opacity. The legend and tooltip both ask. */
const isFaded = (style: SeriesLike["itemStyle"]) => (style?.opacity ?? 1) < 1;

interface AxisParam { seriesIndex: number; seriesName: string; value: unknown; color: string; axisValueLabel: string }

/**
 * Every axis tooltip with no formatter of its own gets this one, so all charts draw the same
 * square dots as their legends (ECharts' own are round). ECharts would also draw every dot at full
 * strength, so a lighter-shade series (opacity below 1) gets a faded dot here, as its bars are.
 */
function withSquareDots(option: ChartOption): ChartOption {
  const tooltip = option.tooltip as { trigger?: string; formatter?: unknown; valueFormatter?: (v: unknown) => string } | undefined;
  if (tooltip?.trigger !== "axis" || tooltip.formatter) return option;
  const series = (option.series ?? []) as SeriesLike[];
  const show = tooltip.valueFormatter ?? String;
  const formatter = (params: AxisParam[]) =>
    `<div style="margin-bottom:4px">${escapeHtml(params[0]?.axisValueLabel ?? "")}</div>`
    + params.map((p) => tooltipRow(tooltipDot(p.color, isFaded(series[p.seriesIndex]?.itemStyle)), p.seriesName, show(p.value))).join("");
  return { ...option, tooltip: { ...tooltip, formatter } };
}

interface Props {
  option: ChartOption;
  height: number;
  /** What the chart shows, for screen readers. The table view below each chart has the numbers. */
  label: string;
  /** Called with the clicked data item, e.g. a pie slice, for charts that open the ledger. */
  onPick?: (item: { dataIndex: number; name: string }) => void;
}

interface LegendEntry {
  name: string;
  /** Shown small after the name, like a card's "**0883": a pie slice's `note`. */
  note?: string;
  color: string;
  /** A lighter shade ("the rest" of a stack), drawn at 40% like its bars. */
  faded: boolean;
  dashed: boolean;
}

interface SeriesLike {
  type?: string;
  name?: string;
  /** A pie slice's small text after its name in the legend (ECharts ignores it). */
  note?: string;
  itemStyle?: { color?: string; opacity?: number };
  lineStyle?: { type?: string };
  data?: unknown[];
}

/**
 * What the chart's own legend would list, with each name's colour: the legend's data if it names
 * them, otherwise every series (or a pie's slices) in order. None when the chart has no legend.
 */
function legendEntries(option: ChartOption): LegendEntry[] | null {
  const legend = option.legend as { data?: string[]; show?: boolean } | undefined;
  if (!legend || legend.show === false) return null;
  const entries = new Map<string, LegendEntry>();
  const add = (name: string | undefined, style: SeriesLike["itemStyle"], dashed = false, note?: string) => {
    if (name && !entries.has(name)) entries.set(name, { name, note, color: style?.color ?? "", faded: isFaded(style), dashed });
  };
  for (const s of (option.series ?? []) as SeriesLike[]) {
    if (s.type === "pie") for (const d of (s.data ?? []) as SeriesLike[]) add(d.name, d.itemStyle, false, d.note);
    else add(s.name, s.itemStyle, s.lineStyle?.type === "dashed");
  }
  return legend.data ? legend.data.flatMap((n) => entries.get(n) ?? []) : [...entries.values()];
}

export function Chart({ option, height, label, onPick }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  // The legend is drawn here, above the chart, so it wraps on a narrow screen: the chart's own
  // legend can only scroll, which hid names on a phone. Clicking a name still hides its series.
  const legend = legendEntries(option);
  const hidden = useSignal<ReadonlySet<string>>(new Set());
  // The latest handler, read at click time, so the listener is added once.
  const pick = useRef(onPick);
  pick.current = onPick;

  useEffect(() => {
    const c = echarts.init(el.current!, null, { renderer: "svg" });
    chart.current = c;
    c.on("click", (p) => pick.current?.({ dataIndex: p.dataIndex, name: p.name }));
    const resize = new ResizeObserver(() => c.resize());
    resize.observe(el.current!);
    return () => {
      resize.disconnect();
      c.dispose();
    };
  }, []);

  useEffect(() => {
    // The chart keeps its legend (it holds which series are shown) but doesn't draw it, and the
    // plot moves up into the room it took.
    const shown = withSquareDots(option);
    chart.current?.setOption(legend ? {
      ...shown,
      legend: { ...(shown.legend as object), show: false },
      grid: { ...(shown.grid as object), top: 12 },
    } : shown, { notMerge: true });
    // A new option shows every series again (a new Set only when some were hidden, to spare a redraw).
    if (hidden.value.size) hidden.value = new Set();
  }, [option]);

  function toggle(name: string) {
    chart.current?.dispatchAction({ type: "legendToggleSelect", name });
    const next = new Set(hidden.value);
    if (!next.delete(name)) next.add(name);
    hidden.value = next;
  }

  return (
    <>
      {legend && (
        <ul class="legend chart-legend" aria-label="Series">
          {legend.map((x) => (
            <li>
              <button type="button" aria-pressed={!hidden.value.has(x.name)} title={hidden.value.has(x.name) ? `Show ${x.name}` : `Hide ${x.name}`}
                onClick={() => toggle(x.name)}>
                <span class={`swatch ${x.dashed ? "dashed" : ""}`} style={{ "--c": x.color, opacity: x.faded ? 0.4 : 1 }} />
                {x.name}
                {x.note && <span class="choice-note">{x.note}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div ref={el} class="chart" style={{ height }} role="img" aria-label={label} />
    </>
  );
}
