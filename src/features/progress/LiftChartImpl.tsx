import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { CHART_ACCENT, CHART_GRID, CHART_INK, CHART_INK_MUTED, CHART_SURFACE, type LiftPoint } from './charts';

/**
 * One lift over time: a 2px line over a faint wash, a crosshair tooltip, and
 * the latest value labelled at the end of the line. A single series, so no
 * legend — the heading above says what is plotted.
 */
export default function LiftChartImpl({ points, unit }: { points: LiftPoint[]; unit: string }) {
  const last = points.length - 1;
  return (
    <ResponsiveContainer width="100%" height={200}>
      <AreaChart data={points} margin={{ top: 12, right: 40, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke={CHART_GRID} strokeWidth={1} />
        <XAxis
          dataKey="label"
          tickLine={false}
          axisLine={false}
          tick={{ fill: CHART_INK_MUTED, fontSize: 11 }}
          interval="preserveStartEnd"
          minTickGap={60}
        />
        <YAxis
          tickLine={false}
          axisLine={false}
          tick={{ fill: CHART_INK_MUTED, fontSize: 11 }}
          width={40}
          domain={['dataMin - 5', 'dataMax + 5']}
          allowDecimals={false}
          tickFormatter={(value: number) => String(Math.round(value))}
        />
        <Tooltip
          cursor={{ stroke: CHART_INK_MUTED, strokeWidth: 1 }}
          content={({ active, payload }) => {
            const point = payload?.[0]?.payload as LiftPoint | undefined;
            if (!active || !point) return null;
            return (
              <div className="rounded-md bg-chalk px-2.5 py-1.5 text-xs text-ink">
                <strong className="block text-sm">
                  {point.value}
                  {unit}
                </strong>
                <span>{point.detail}</span>
              </div>
            );
          }}
        />
        <Area
          type="linear"
          dataKey="value"
          stroke={CHART_ACCENT}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill={CHART_ACCENT}
          fillOpacity={0.1}
          isAnimationActive={false}
          dot={(props: { cx?: number; cy?: number; index?: number }) =>
            props.index === last && props.cx !== undefined && props.cy !== undefined ? (
              <g key="end">
                <circle cx={props.cx} cy={props.cy} r={5} fill={CHART_ACCENT} stroke={CHART_SURFACE} strokeWidth={2} />
                <text x={props.cx + 9} y={props.cy + 4} fill={CHART_INK} fontSize={12} fontWeight={600}>
                  {points[last]!.value}
                </text>
              </g>
            ) : (
              <g key={`dot-${props.index}`} />
            )
          }
          activeDot={{ r: 5, fill: CHART_ACCENT, stroke: CHART_SURFACE, strokeWidth: 2 }}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
