import type React from "react";
import {
	CartesianGrid,
	Legend,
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
import { labelProviderVi } from "@/config/insights/insightTemplates";
import { computeNiceDomain, formatAxisNumber } from "@/lib/chartFormatters";
import type { ExternalConsensusRow } from "@/types/insights";

export interface ConsensusScatterChartProps {
	rows: ExternalConsensusRow[];
	bandThreshold?: number;
	xAxis?: "external_score" | "sample_count";
	yAxis?: "personal_rating" | "gap";
	onSelectManga?: (mangaId: string) => void;
}

export const ConsensusScatterChart: React.FC<ConsensusScatterChartProps> = ({
	rows,
	bandThreshold = 1.0,
	xAxis = "external_score",
	yAxis = "personal_rating",
	onSelectManga,
}) => {
	const groups = [
		"myanimelist_aggregate",
		"anilist_aggregate",
		"myanimelist_reviews",
	] as const;
	const colors = [
		"var(--chart-1)",
		"var(--chart-2)",
		"var(--chart-4)",
	] as const;

	const isGapY = yAxis === "gap";
	const isSampleX = xAxis === "sample_count";

	const series = groups.map((provider, idx) => ({
		provider,
		color: colors[idx],
		data: rows
			.filter((r) => {
				if (r.provider_source !== provider) return false;
				const hasX = isSampleX
					? r.external_sample_count !== null &&
						Number.isFinite(r.external_sample_count)
					: r.external_score_normalized_10 !== null;
				const hasY = isGapY
					? r.personal_external_gap !== null
					: r.personal_rating !== null;
				return hasX && hasY;
			})
			.map((r) => ({
				id: r.manga_id,
				title: r.manga_title,
				x: isSampleX
					? (r.external_sample_count as number)
					: (r.external_score_normalized_10 as number),
				y: isGapY
					? (r.personal_external_gap as number)
					: (r.personal_rating as number),
				size: r.external_sample_count ?? 100,
			})),
	}));

	const xName = isSampleX ? "Số lượt chấm" : "Cộng đồng (0–10)";
	const xLabelText = isSampleX
		? "Số lượt chấm cộng đồng"
		: "Điểm cộng đồng (chuẩn hóa 0–10)";
	const yName = isGapY ? "Chênh lệch" : "Cá nhân";
	const yLabelText = isGapY
		? "Chênh lệch (Cá nhân − Cộng đồng)"
		: "Điểm cá nhân";

	const gapDomain: [number, number] = isGapY
		? computeNiceDomain(
				[
					-5,
					5,
					...rows
						.map((r) => r.personal_external_gap)
						.filter((v): v is number => v !== null && Number.isFinite(v)),
				],
				[-10, 10],
			)
		: [1, 10];

	return (
		<div
			className="h-[390px] w-full"
			role="img"
			aria-label={`${yLabelText} theo ${xLabelText}`}
		>
			<ResponsiveContainer width="100%" height="100%">
				<ScatterChart margin={{ top: 12, right: 24, bottom: 34, left: 16 }}>
					<CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
					<XAxis
						type="number"
						dataKey="x"
						domain={isSampleX ? ["auto", "auto"] : [1, 10]}
						padding={{ left: 12, right: 12 }}
						tickFormatter={(v: number) => formatAxisNumber(v)}
						name={xName}
						tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
						label={{
							value: xLabelText,
							position: "insideBottom",
							offset: -16,
							fill: "var(--muted-foreground)",
							fontSize: 12,
						}}
					/>
					<YAxis
						type="number"
						dataKey="y"
						domain={gapDomain}
						width={64}
						padding={{ top: 12, bottom: 12 }}
						tickFormatter={(v: number) => formatAxisNumber(v)}
						name={yName}
						tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
						label={{
							value: yLabelText,
							angle: -90,
							position: "insideLeft",
							fill: "var(--muted-foreground)",
							fontSize: 12,
						}}
					/>
					<ZAxis type="number" dataKey="size" range={[50, 220]} />
					{isGapY ? (
						<>
							<ReferenceLine
								y={0}
								stroke="var(--foreground)"
								strokeDasharray="4 4"
							/>
							{bandThreshold > 0 && bandThreshold < 6 && (
								<>
									<ReferenceLine
										y={bandThreshold}
										stroke="var(--muted-foreground)"
										strokeDasharray="2 4"
									/>
									<ReferenceLine
										y={-bandThreshold}
										stroke="var(--muted-foreground)"
										strokeDasharray="2 4"
									/>
								</>
							)}
						</>
					) : (
						!isSampleX && (
							<>
								<ReferenceLine
									segment={[
										{ x: 1, y: 1 },
										{ x: 10, y: 10 },
									]}
									stroke="var(--foreground)"
									strokeDasharray="4 4"
								/>
								{bandThreshold > 0 && bandThreshold < 9 && (
									<>
										<ReferenceLine
											segment={[
												{ x: 1, y: 1 + bandThreshold },
												{ x: 10 - bandThreshold, y: 10 },
											]}
											stroke="var(--muted-foreground)"
											strokeDasharray="2 4"
										/>
										<ReferenceLine
											segment={[
												{ x: 1 + bandThreshold, y: 1 },
												{ x: 10, y: 10 - bandThreshold },
											]}
											stroke="var(--muted-foreground)"
											strokeDasharray="2 4"
										/>
									</>
								)}
							</>
						)
					)}
					<Tooltip
						{...CHART_TOOLTIP_PROPS}
						formatter={(val, name) =>
							typeof val === "number"
								? [val.toFixed(2), String(name)]
								: [String(val ?? "—"), String(name)]
						}
						labelFormatter={(_, payload) => {
							const p = payload?.[0]?.payload as { title?: string } | undefined;
							return p?.title ?? "";
						}}
					/>
					<Legend verticalAlign="top" height={34} />
					{series
						.filter((s) => s.data.length > 0)
						.map((s) => (
							<Scatter
								key={s.provider}
								name={labelProviderVi(s.provider)}
								data={s.data}
								fill={s.color}
								onClick={(point) => {
									const id = (point?.payload as { id?: string } | undefined)
										?.id;
									if (onSelectManga && typeof id === "string") {
										onSelectManga(id);
									}
								}}
							/>
						))}
				</ScatterChart>
			</ResponsiveContainer>
		</div>
	);
};
