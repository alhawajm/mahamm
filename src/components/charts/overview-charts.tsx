"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  useId,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ReferenceLine,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from "recharts";
import { calendarDateToStorage } from "../../lib/time";
import { Button } from "../ui/controls";
import styles from "./overview-charts.module.css";

type ChartKind = "completion" | "workload";
type ChartPoint = { key: string; label: string; count: number };
type Week = { weekStart: string; count: number };
type WorkloadPerson = {
  id: string;
  nameEn: string;
  nameAr: string | null;
  count: number;
};

const valueAxisWidth = 32;
const dateAxisHeight = 28;
const weekPadding = 12;
const rowHeight = 44;
const tick = { fill: "var(--color-text-muted)", fontSize: "var(--text-xs)" };
const axisLine = { stroke: "var(--chart-axis)" };
const latestTick = { fill: "var(--color-text)", fontSize: "var(--text-xs)" };

function ChartFrame({
  kind,
  title,
  columns,
  points,
  empty,
  formatCount,
  context,
  children,
}: {
  kind: ChartKind;
  title: string;
  columns: readonly [string, string];
  points: readonly ChartPoint[];
  empty: string;
  formatCount(value: number): string;
  context?: ReactNode;
  children: ReactNode;
}) {
  const t = useTranslations("OverviewDashboard.charts");
  const id = useId();
  const [table, setTable] = useState(false);

  return (
    <section
      aria-labelledby={id + "-title"}
      className={styles.panel}
      data-overview-chart={kind}
    >
      <header className={styles.header}>
        <div className={styles.heading}>
          <h2 id={id + "-title"}>{title}</h2>
          {context}
        </div>
        {points.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className={styles.viewButton}
            aria-controls={id + "-content"}
            onClick={() => setTable((current) => !current)}
          >
            {table ? t("viewChart") : t("viewTable")}
          </Button>
        )}
      </header>
      <div className={styles.content} id={id + "-content"}>
        {points.length === 0 ? (
          <p className={styles.empty}>{empty}</p>
        ) : table ? (
          <table className={styles.table} aria-labelledby={id + "-title"}>
            <thead>
              <tr>
                <th scope="col">{columns[0]}</th>
                <th scope="col">{columns[1]}</th>
              </tr>
            </thead>
            <tbody>
              {points.map((point) => (
                <tr key={point.key}>
                  <th scope="row">
                    <bdi dir="auto">{point.label}</bdi>
                  </th>
                  <td>{formatCount(point.count)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          children
        )}
      </div>
    </section>
  );
}

function InteractivePlot({
  kind,
  title,
  rtl,
  points,
  initialIndex,
  targetInsets,
  detail,
  graph,
  labels,
}: {
  kind: ChartKind;
  title: string;
  rtl: boolean;
  points: readonly ChartPoint[];
  initialIndex: number;
  targetInsets: CSSProperties;
  detail(point: ChartPoint): ReactNode;
  graph: ReactNode;
  labels?: ReactNode;
}) {
  const t = useTranslations("OverviewDashboard.charts");
  const instructions = useId();
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const currentIndex = points.findIndex(
    ({ key }) => key === (hoveredKey ?? pickedKey),
  );
  const index = currentIndex < 0 ? initialIndex : currentIndex;
  const active = points[index];

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    let next = index;
    if (event.key === "Escape") {
      setHoveredKey(null);
      setPickedKey(null);
      return;
    }
    if (event.key === "Home") next = 0;
    else if (event.key === "End") next = points.length - 1;
    else if (kind === "workload" && event.key === "ArrowDown") next += 1;
    else if (kind === "workload" && event.key === "ArrowUp") next -= 1;
    else if (kind === "completion" && event.key === "ArrowRight")
      next += rtl ? -1 : 1;
    else if (kind === "completion" && event.key === "ArrowLeft")
      next += rtl ? 1 : -1;
    else return;

    event.preventDefault();
    setHoveredKey(null);
    setPickedKey(points[Math.max(0, Math.min(points.length - 1, next))].key);
  }

  return (
    <div
      aria-label={title}
      aria-describedby={instructions}
      className={styles.interactive}
      onKeyDown={handleKey}
      onPointerLeave={() => setHoveredKey(null)}
      role="group"
      tabIndex={0}
    >
      <span className={styles.srOnly} id={instructions}>
        {t("pointControls")}
      </span>
      <div
        aria-hidden="true"
        className={kind === "workload" ? styles.workload : styles.completion}
      >
        {labels}
        <div className={styles.plot}>
          {graph}
          <div className={styles.targets} data-axis={kind} style={targetInsets}>
            {points.map(({ key }) => (
              <span
                data-chart-mark={key}
                data-active={active.key === key || undefined}
                key={key}
                onPointerMove={(event) => {
                  // Layout changes can put a bar under a stationary pointer.
                  if (event.pointerType !== "touch") setHoveredKey(key);
                }}
                onClick={() => {
                  setHoveredKey(null);
                  setPickedKey(key);
                }}
              />
            ))}
          </div>
        </div>
      </div>
      <output aria-live="polite" className={styles.detail} data-chart-point>
        {detail(active)}
      </output>
    </div>
  );
}

export function CompletionChart({ weeks }: { weeks: readonly Week[] }) {
  const t = useTranslations("OverviewDashboard.charts");
  const locale = useLocale();
  const rtl = locale === "ar";
  const language = rtl ? "ar-BH" : "en-GB";
  const dateOptions = {
    calendar: "gregory",
    numberingSystem: "latn",
    timeZone: "UTC",
  } as const;
  const fullDate = new Intl.DateTimeFormat(language, {
    ...dateOptions,
    dateStyle: "medium",
  });
  const shortDate = new Intl.DateTimeFormat(language, {
    ...dateOptions,
    day: "numeric",
    month: "short",
  });
  const number = new Intl.NumberFormat(language, { numberingSystem: "latn" });
  const title = t("completionTitle");
  const latestIndex = weeks.length - 1;
  const points = weeks.map(({ weekStart, count }, index) => {
    const date = calendarDateToStorage(weekStart);
    return {
      key: weekStart,
      label: t("weekOf", { date: fullDate.format(date) }),
      shortLabel: shortDate.format(date),
      count,
      latest: index === latestIndex ? number.format(count) : undefined,
    };
  });
  const labels = new Map(
    points.map(({ key, shortLabel }) => [key, shortLabel]),
  );
  const axisKeys = points
    .filter(
      (_, index) =>
        index === 0 ||
        index === Math.floor(latestIndex / 2) ||
        index === latestIndex,
    )
    .map(({ key }) => key);
  const max = Math.max(1, ...points.map(({ count }) => count));
  const step = Math.max(1, Math.ceil((max + 1) / 3));
  const ticks = [0, step, step * 2, step * 3];

  return (
    <ChartFrame
      kind="completion"
      title={title}
      columns={[t("week"), t("completed")]}
      points={points}
      empty={t("emptyWeeks")}
      formatCount={number.format}
    >
      {points.length > 0 && (
        <InteractivePlot
          kind="completion"
          title={title}
          rtl={rtl}
          points={points}
          initialIndex={latestIndex}
          targetInsets={{
            insetInlineStart: valueAxisWidth,
            insetBlockStart: weekPadding,
            insetBlockEnd: dateAxisHeight,
          }}
          detail={({ label, count }) =>
            t("completionValue", { label, count: number.format(count) })
          }
          graph={
            <ResponsiveContainer width="100%" height={210}>
              <BarChart
                accessibilityLayer={false}
                barCategoryGap={2}
                data={points}
                margin={{ top: weekPadding, right: 0, bottom: 0, left: 0 }}
              >
                <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                <XAxis
                  dataKey="key"
                  axisLine={axisLine}
                  height={dateAxisHeight}
                  interval={0}
                  reversed={rtl}
                  tick={tick}
                  tickFormatter={(key: string) => labels.get(key) ?? key}
                  tickLine={false}
                  ticks={axisKeys}
                  tickMargin={8}
                />
                <YAxis
                  width={valueAxisWidth}
                  orientation={rtl ? "right" : "left"}
                  axisLine={false}
                  tickLine={false}
                  domain={[0, step * 3]}
                  ticks={ticks}
                  tick={tick}
                  tickFormatter={number.format}
                  allowDecimals={false}
                />
                <Bar
                  dataKey="count"
                  fill="var(--chart-series-1)"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={40}
                  isAnimationActive={false}
                >
                  <LabelList
                    dataKey="latest"
                    offset={6}
                    position="top"
                    fill={latestTick.fill}
                    fontSize={latestTick.fontSize}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          }
        />
      )}
    </ChartFrame>
  );
}

export function WorkloadChart({
  people,
  limit,
}: {
  people: readonly WorkloadPerson[];
  limit: number;
}) {
  const t = useTranslations("OverviewDashboard.charts");
  const rtl = useLocale() === "ar";
  const number = new Intl.NumberFormat(rtl ? "ar-BH" : "en-GB", {
    numberingSystem: "latn",
  });
  const title = t("workloadTitle");
  const points = people
    .map(({ id, nameEn, nameAr, count }) => ({
      key: id,
      label: (rtl && nameAr?.trim()) || nameEn,
      count,
    }))
    .sort((a, b) => b.count - a.count);
  const maximum = Math.max(2, limit + 1, ...points.map(({ count }) => count));

  return (
    <ChartFrame
      kind="workload"
      title={title}
      columns={[t("person"), t("due")]}
      points={points}
      empty={t("emptyWorkload")}
      formatCount={number.format}
      context={
        <p className={styles.limit}>
          {t("softLimit", { count: number.format(limit) })}
        </p>
      }
    >
      {points.length > 0 && (
        <InteractivePlot
          kind="workload"
          title={title}
          rtl={rtl}
          points={points}
          initialIndex={0}
          targetInsets={{ insetBlockEnd: dateAxisHeight }}
          detail={({ label, count }) =>
            t.rich("workloadValue", {
              label,
              count: number.format(count),
              name: (text) => <bdi dir="auto">{text}</bdi>,
            })
          }
          labels={
            <ul className={styles.names}>
              {points.map(({ key, label }) => (
                <li key={key}>
                  <bdi dir="auto">{label}</bdi>
                </li>
              ))}
            </ul>
          }
          graph={
            <ResponsiveContainer
              width="100%"
              height={points.length * rowHeight + dateAxisHeight}
            >
              <BarChart
                accessibilityLayer={false}
                data={points}
                layout="vertical"
                margin={{
                  top: 0,
                  right: weekPadding,
                  bottom: 0,
                  left: weekPadding,
                }}
              >
                <XAxis
                  type="number"
                  domain={[0, maximum]}
                  ticks={[0, maximum]}
                  height={dateAxisHeight}
                  reversed={rtl}
                  axisLine={axisLine}
                  tick={tick}
                  tickLine={false}
                  tickFormatter={number.format}
                  tickMargin={8}
                  allowDecimals={false}
                />
                <YAxis type="category" dataKey="key" hide />
                <Bar
                  dataKey="count"
                  fill="var(--chart-series-1)"
                  radius={rtl ? [4, 0, 0, 4] : [0, 4, 4, 0]}
                  maxBarSize={14}
                  isAnimationActive={false}
                />
                <ReferenceLine
                  x={limit}
                  stroke="var(--chart-axis)"
                  strokeDasharray="4 4"
                  strokeWidth={2}
                />
              </BarChart>
            </ResponsiveContainer>
          }
        />
      )}
    </ChartFrame>
  );
}
