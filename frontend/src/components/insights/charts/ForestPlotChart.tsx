import type React from "react";
import { useMemo } from "react";
import {
	CartesianGrid,
	ComposedChart,
	ErrorBar,
	Legend,
	ReferenceLine,
	ResponsiveContainer,
	Scatter,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import { CHART_TOOLTIP_PROPS } from "@/components/analytics/chartTheme";
import {
	computeNiceDomain,
	formatAxisNumber,
	formatCategoryTick,
	getHorizontalBarChartHeight,
} from "@/lib/chartFormatters";

export interface ForestDatum {
	id: string;
	label: string;
	estimate: number;
	raw?: number | null;
	errorLow: number;
	errorHigh: number;
	n: number;
	reliability: string;
	robust?: boolean;
}

export interface ForestPlotChartProps {
	data: ForestDatum[];
	baseline: number;
	showRaw?: boolean;
	showErrorBars?: boolean;
	autoZoom?: boolean;
	domainBounds?: [number, number];
	metricLabel?: string;
	secondaryLabel?: string;
	valueUnit?: string;
	baselineLabel?: string;
	heightClass?: string;
	onSelect?: (id: string) => void;
}

export const ForestPlotChart: React.FC<ForestPlotChartProps> = ({
	data,
	baseline,
	showRaw = false,
	showErrorBars = true,
	autoZoom = true,
	domainBounds = [1, 10],
	metricLabel = "Shrunk Mean",
	secondaryLabel = "Raw Mean",
	valueUnit,
	baselineLabel,
	heightClass = "h-[440px]",
	onSelect,
}) => {
	const { chartData, labelById } = useMemo(() => {
		const map = new Map<string, string>();
		const rows = data.map((d) => {
			map.set(d.id, d.label);
			const clampedLow = Math.max(
				0,
				Math.min(d.errorLow, d.estimate - domainBounds[0]),
			);
			const clampedHigh = Math.max(
				0,
				Math.min(d.errorHigh, domainBounds[1] - d.estimate),
			);
			return {
				...d,
				errorBar: [clampedLow, clampedHigh] as [number, number],
			};
		});
		return { chartData: rows, labelById: map };
	}, [data, domainBounds]);

	const xDomain = useMemo<[number, number]>(() => {
		if (!autoZoom || chartData.length === 0) return domainBounds;
		const values: number[] = [baseline];
		for (const d of chartData) {
			values.push(d.estimate);
			if (showErrorBars) {
				values.push(d.estimate - d.errorBar[0]);
				values.push(d.estimate + d.errorBar[1]);
			}
			if (showRaw && typeof d.raw === "number" && Number.isFinite(d.raw)) {
				values.push(d.raw);
			}
		}
		return computeNiceDomain(values, domainBounds);
	}, [autoZoom, chartData, baseline, showErrorBars, showRaw, domainBounds]);

	const dynamicHeight = getHorizontalBarChartHeight(data.length, 32, 96, 340);

	return (
		<div
			className={
				heightClass === "h-[440px]" ? "w-full" : `w-full ${heightClass}`
			}
			role="img"
			aria-label={`Biểu đồ forest plot ${metricLabel} kèm khoảng tin cậy`}
		>
			<ResponsiveContainer width="100%" height={dynamicHeight}>
				<ComposedChart
					layout="vertical"
					data={chartData}
					margin={{ top: 30, right: 28, bottom: 24, left: 8 }}
				>
					<CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
					<XAxis
						type="number"
						domain={xDomain}
						allowDataOverflow
						padding={{ left: 10, right: 14 }}
						tickFormatter={(v: number) => formatAxisNumber(v, valueUnit ?? "")}
						tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
					/>
					<YAxis
						type="category"
						dataKey="id"
						interval={0}
						width={156}
						padding={{ top: 10, bottom: 10 }}
						tickFormatter={(id: string) =>
							formatCategoryTick(labelById.get(id) ?? id, 20)
						}
						tick={{ fill: "var(--foreground)", fontSize: 12 }}
					/>
					<ReferenceLine
						x={baseline}
						stroke="var(--muted-foreground)"
						strokeDasharray="4 4"
						label={{
							value:
								baselineLabel ?? `Nền ${baseline.toFixed(2)}${valueUnit ?? ""}`,
							position: "top",
							dy: -4,
							fill: "var(--muted-foreground)",
							fontSize: 12,
						}}
					/>
					<Tooltip
						{...CHART_TOOLTIP_PROPS}
						labelFormatter={(_, payload) => {
							const item = payload?.[0]?.payload as ForestDatum | undefined;
							return item ? `${item.label} (n=${item.n})` : "";
						}}
						formatter={(val, name, item) => {
							if (typeof val === "number") {
								const formatted = `${val.toFixed(2)}${valueUnit ?? ""}`;
								const dk = (item as { dataKey?: string } | undefined)?.dataKey;
								if (dk === "raw" || name === secondaryLabel) {
									return [formatted, secondaryLabel];
								}
								return [formatted, metricLabel];
							}
							return [String(val ?? "—"), String(name)];
						}}
					/>
					<Legend verticalAlign="bottom" height={28} />
					<Scatter
						name={metricLabel}
						dataKey="estimate"
						fill="var(--chart-1)"
						onClick={(point) => {
							const id = (point?.payload as { id?: string } | undefined)?.id;
							if (onSelect && typeof id === "string") {
								onSelect(id);
							}
						}}
					>
						{showErrorBars && (
							<ErrorBar
								dataKey="errorBar"
								direction="x"
								stroke="var(--chart-2)"
								strokeWidth={2}
								width={6}
							/>
						)}
					</Scatter>
					{showRaw && (
						<Scatter
							name={secondaryLabel}
							dataKey="raw"
							fill="var(--chart-4)"
						/>
					)}
				</ComposedChart>
			</ResponsiveContainer>
		</div>
	);
};
