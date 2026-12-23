import type React from "react";
import {
	CartesianGrid,
	ReferenceLine,
	ResponsiveContainer,
	Scatter,
	ScatterChart,
	Tooltip,
	XAxis,
	YAxis,
	ZAxis,
} from "recharts";
import { CHART_TOOLTIP_PROPS } from "@/components/analytics/chartTheme";
import { formatAxisNumber } from "@/lib/chartFormatters";

export interface QuadrantPoint {
	id: string;
	label: string;
	x: number;
	y: number;
	size?: number;
	subtitle?: string;
}

export interface QuadrantScatterChartProps {
	data: QuadrantPoint[];
	xLabel: string;
	yLabel: string;
	xRef: number;
	yRef: number;
	quadrantLabels: {
		topRight: string;
		topLeft: string;
		bottomRight: string;
		bottomLeft: string;
	};
	heightClass?: string;
	onSelect?: (id: string) => void;
}

export const QuadrantScatterChart: React.FC<QuadrantScatterChartProps> = ({
	data,
	xLabel,
	yLabel,
	xRef,
	yRef,
	quadrantLabels,
	heightClass = "h-[360px]",
	onSelect,
}) => {
	return (
		<div className="space-y-2">
			<div className="grid grid-cols-2 gap-1.5 text-xs text-muted-foreground">
				<span>↖ {quadrantLabels.topLeft}</span>
				<span className="text-right">{quadrantLabels.topRight} ↗</span>
				<span>↙ {quadrantLabels.bottomLeft}</span>
				<span className="text-right">{quadrantLabels.bottomRight} ↘</span>
			</div>
			<div
				className={`w-full ${heightClass}`}
				role="img"
				aria-label={`Biểu đồ góc phần tư ${xLabel} và ${yLabel}`}
			>
				<ResponsiveContainer width="100%" height="100%">
					<ScatterChart margin={{ top: 16, right: 24, bottom: 32, left: 16 }}>
						<CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
						<XAxis
							type="number"
							dataKey="x"
							name={xLabel}
							padding={{ left: 16, right: 16 }}
							tickFormatter={(v: number) => formatAxisNumber(v)}
							tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
							label={{
								value: xLabel,
								position: "insideBottom",
								offset: -16,
								fill: "var(--muted-foreground)",
								fontSize: 12,
							}}
						/>
						<YAxis
							type="number"
							dataKey="y"
							name={yLabel}
							width={68}
							padding={{ top: 16, bottom: 16 }}
							tickFormatter={(v: number) => formatAxisNumber(v)}
							tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
							label={{
								value: yLabel,
								angle: -90,
								position: "insideLeft",
								fill: "var(--muted-foreground)",
								fontSize: 12,
							}}
						/>
						<ZAxis type="number" dataKey="size" range={[50, 260]} />
						<ReferenceLine
							x={xRef}
							stroke="var(--muted-foreground)"
							strokeDasharray="4 4"
						/>
						<ReferenceLine
							y={yRef}
							stroke="var(--muted-foreground)"
							strokeDasharray="4 4"
						/>
						<Tooltip
							{...CHART_TOOLTIP_PROPS}
							formatter={(val, name) =>
								typeof val === "number"
									? [val.toFixed(2), String(name)]
									: [String(val ?? "—"), String(name)]
							}
							labelFormatter={(_, payload) => {
								const first = payload?.[0]?.payload as
									| QuadrantPoint
									| undefined;
								return first
									? `${first.label}${first.subtitle ? ` · ${first.subtitle}` : ""}`
									: "";
							}}
						/>
						<Scatter
							data={data}
							fill="var(--chart-1)"
							onClick={(point) => {
								const id = (point?.payload as { id?: string } | undefined)?.id;
								if (onSelect && typeof id === "string") {
									onSelect(id);
								}
							}}
						/>
					</ScatterChart>
				</ResponsiveContainer>
			</div>
		</div>
	);
};
