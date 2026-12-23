import type React from "react";
import { useMemo } from "react";
import {
	CartesianGrid,
	ComposedChart,
	ErrorBar,
	ReferenceLine,
	ResponsiveContainer,
	Scatter,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import { CHART_TOOLTIP_PROPS } from "@/components/analytics/chartTheme";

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
	const chartData = useMemo(
		() =>
			data.map((d) => ({
				...d,
				errorBar: [d.errorLow, d.errorHigh] as [number, number],
			})),
		[data],
	);

	const xDomain = useMemo<[number, number]>(() => {
		if (!autoZoom || data.length === 0) return domainBounds;
		let minVal = baseline;
		let maxVal = baseline;
		for (const d of data) {
			const lo = showErrorBars ? d.estimate - d.errorLow : d.estimate;
			const hi = showErrorBars ? d.estimate + d.errorHigh : d.estimate;
			if (lo < minVal) minVal = lo;
			if (hi > maxVal) maxVal = hi;
			if (showRaw && typeof d.raw === "number" && Number.isFinite(d.raw)) {
				if (d.raw < minVal) minVal = d.raw;
				if (d.raw > maxVal) maxVal = d.raw;
			}
		}
		const span = Math.max(0.5, maxVal - minVal);
		const pad = Math.max(0.25, span * 0.1);
		const clampedMin = Math.max(
			domainBounds[0],
			Math.floor((minVal - pad) * 10) / 10,
		);
		const clampedMax = Math.min(
			domainBounds[1],
			Math.ceil((maxVal + pad) * 10) / 10,
		);
		if (clampedMax <= clampedMin) return domainBounds;
		return [clampedMin, clampedMax];
	}, [autoZoom, data, baseline, showErrorBars, showRaw, domainBounds]);

	return (
		<div
			className={`w-full ${heightClass}`}
			role="img"
			aria-label={`Biểu đồ forest plot ${metricLabel} kèm khoảng tin cậy`}
		>
			<ResponsiveContainer width="100%" height="100%">
				<ComposedChart
					layout="vertical"
					data={chartData}
					margin={{ top: 12, right: 24, bottom: 12, left: 16 }}
				>
					<CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
					<XAxis
						type="number"
						domain={xDomain}
						unit={valueUnit}
						tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
					/>
					<YAxis
						type="category"
						dataKey="label"
						width={136}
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
							fill: "var(--muted-foreground)",
							fontSize: 12,
						}}
					/>
					<Tooltip
						{...CHART_TOOLTIP_PROPS}
						formatter={(val, name) => {
							if (typeof val === "number") {
								const formatted = `${val.toFixed(2)}${valueUnit ?? ""}`;
								if (name === "estimate") return [formatted, metricLabel];
								if (name === "raw") return [formatted, secondaryLabel];
							}
							return [String(val ?? "—"), String(name)];
						}}
					/>
					<Scatter
						name="estimate"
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
						<Scatter name="raw" dataKey="raw" fill="var(--chart-4)" />
					)}
				</ComposedChart>
			</ResponsiveContainer>
		</div>
	);
};
