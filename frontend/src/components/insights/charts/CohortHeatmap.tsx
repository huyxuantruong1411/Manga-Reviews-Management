import { cn } from "cn";
import type React from "react";
import { useMemo } from "react";
import type { BacklogVelocityRow } from "@/types/insights";

export interface CohortHeatmapProps {
	rows: BacklogVelocityRow[];
}

function rateColorClass(rate: number | null | undefined): string {
	if (rate === null || rate === undefined || !Number.isFinite(rate)) {
		return "insight-pattern-hatched text-muted-foreground";
	}
	if (rate >= 0.4) return "bg-success text-primary-foreground";
	if (rate >= 0.25) return "bg-success/65 text-foreground";
	if (rate >= 0.1) return "bg-success-subtle text-success-foreground";
	if (rate > 0) return "bg-info-subtle text-info-foreground";
	return "bg-muted/60 text-muted-foreground";
}

export const CohortHeatmap: React.FC<CohortHeatmapProps> = ({ rows }) => {
	const { months, windows, cellMap, covMap } = useMemo(() => {
		const monthSet = new Set<string>();
		const winSet = new Set<number>();
		const map = new Map<string, BacklogVelocityRow>();
		const cov = new Map<string, number | null>();

		for (const r of rows) {
			monthSet.add(r.cohort_month);
			winSet.add(r.milestone_window_days);
			map.set(`${r.cohort_month}|${r.milestone_window_days}`, r);
			if (!cov.has(r.cohort_month)) {
				cov.set(r.cohort_month, r.status_event_coverage_rate);
			}
		}

		return {
			months: Array.from(monthSet).sort(),
			windows: Array.from(winSet).sort((a, b) => a - b),
			cellMap: map,
			covMap: cov,
		};
	}, [rows]);

	if (months.length === 0) {
		return (
			<p className="py-8 text-center text-xs text-muted-foreground">
				Chưa có dữ liệu cohort theo tháng.
			</p>
		);
	}

	return (
		<section
			className="space-y-2 overflow-x-auto pb-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
			aria-label="Bảng nhiệt tốc độ hoàn thành theo tháng"
			// biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard scrolling required by axe scrollable-region-focusable.
			tabIndex={0}
		>
			<div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
				<span className="inline-flex items-center gap-1.5">
					<span className="insight-pattern-hatched size-3 rounded-sm border border-border" />
					Chưa trưởng thành (ẩn giá trị)
				</span>
				<span className="inline-flex items-center gap-1.5">
					<span className="size-3 rounded-sm bg-success-subtle" /> 10–25%
				</span>
				<span className="inline-flex items-center gap-1.5">
					<span className="size-3 rounded-sm bg-success/65" /> 25–40%
				</span>
				<span className="inline-flex items-center gap-1.5">
					<span className="size-3 rounded-sm bg-success" /> ≥ 40%
				</span>
			</div>

			<table className="w-full min-w-[420px] border-separate border-spacing-1.5 text-xs">
				<thead>
					<tr>
						<th className="px-2 text-left text-muted-foreground">Tháng thêm</th>
						{windows.map((w) => (
							<th key={w} className="px-2 text-center text-muted-foreground">
								{w} ngày
							</th>
						))}
						<th className="px-2 text-right text-muted-foreground">
							Độ phủ audit
						</th>
					</tr>
				</thead>
				<tbody>
					{months.map((m) => {
						const cov = covMap.get(m);
						return (
							<tr key={m}>
								<th className="px-2 text-left font-medium text-foreground tabular-nums">
									{m}
								</th>
								{windows.map((w) => {
									const cell = cellMap.get(`${m}|${w}`);
									const matured = Boolean(cell?.is_cohort_matured);
									const rate = matured ? cell?.cohort_completion_rate : null;
									return (
										<td
											key={w}
											title={
												matured && rate !== null && rate !== undefined
													? `Hoàn thành ${(rate * 100).toFixed(1)}% (n=${cell?.mature_eligible_count ?? 0})`
													: "Chưa đủ thời gian theo dõi hoặc mẫu < 10"
											}
											className={cn(
												"rounded-md px-3 py-2 text-center font-semibold tabular-nums",
												rateColorClass(rate),
											)}
										>
											{matured && rate !== null && rate !== undefined
												? `${(rate * 100).toFixed(0)}%`
												: "—"}
										</td>
									);
								})}
								<td className="px-2 text-right text-muted-foreground tabular-nums">
									{cov !== null && cov !== undefined
										? `${(cov * 100).toFixed(0)}%`
										: "—"}
								</td>
							</tr>
						);
					})}
				</tbody>
			</table>
		</section>
	);
};
