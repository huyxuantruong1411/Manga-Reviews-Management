import { cn } from "cn";
import { AnimatePresence, motion } from "motion/react";
import type React from "react";
import { useMemo } from "react";
import { MOTION_EASE } from "@/components/motion/MotionPrimitives";
import { useAppearance } from "@/hooks/useAppearance";
import { useDelayedHover } from "@/hooks/useDelayedHover";
import type { BacklogVelocityRow } from "@/types/insights";

export interface CohortHeatmapProps {
	rows: BacklogVelocityRow[];
}

function rateColorClass(rate: number | null | undefined): string {
	if (rate === null || rate === undefined || !Number.isFinite(rate)) {
		return "insight-pattern-hatched text-muted-foreground";
	}
	if (rate >= 0.4) return "bg-success text-primary-foreground";
	if (rate >= 0.25)
		return "bg-success-subtle text-success-foreground border border-success-border";
	if (rate >= 0.1) return "bg-success-subtle/60 text-success-foreground";
	if (rate > 0) return "bg-info-subtle text-info-foreground";
	return "bg-muted/60 text-muted-foreground";
}

export const CohortHeatmap: React.FC<CohortHeatmapProps> = ({ rows }) => {
	const { resolvedMotion } = useAppearance();
	const {
		hovered: activeCell,
		onEnter: handleCellEnter,
		onLeave: handleCellLeave,
	} = useDelayedHover<{
		month: string;
		window: number;
		cell?: BacklogVelocityRow;
	}>();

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

	const activeReadout = activeCell
		? (() => {
				const matured = Boolean(activeCell.cell?.is_cohort_matured);
				const rate = matured ? activeCell.cell?.cohort_completion_rate : null;
				if (matured && rate !== null && rate !== undefined) {
					return `Cohort ${activeCell.month} · ${activeCell.window} ngày: Hoàn thành ${(rate * 100).toFixed(1)}% (n=${activeCell.cell?.mature_eligible_count ?? 0})`;
				}
				return `Cohort ${activeCell.month} · ${activeCell.window} ngày: Chưa đủ thời gian theo dõi hoặc mẫu < 10.`;
			})()
		: "Di chuột qua từng ô để xem tỉ lệ hoàn thành chi tiết của cohort.";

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

			<div
				aria-live="polite"
				className="flex min-h-8 items-center rounded-lg border border-border/60 bg-muted/35 px-3 py-1.5 text-xs"
			>
				{resolvedMotion === "off" ? (
					<span
						className={
							activeCell
								? "font-medium text-foreground tabular-nums"
								: "text-muted-foreground"
						}
					>
						{activeReadout}
					</span>
				) : (
					<AnimatePresence mode="wait" initial={false}>
						<motion.span
							key={
								activeCell ? `${activeCell.month}|${activeCell.window}` : "idle"
							}
							initial={
								resolvedMotion === "subtle"
									? { opacity: 0.5 }
									: { opacity: 0, y: 2 }
							}
							animate={{ opacity: 1, y: 0 }}
							exit={
								resolvedMotion === "subtle"
									? { opacity: 0.5 }
									: { opacity: 0, y: -2 }
							}
							transition={{
								duration: resolvedMotion === "subtle" ? 0.1 : 0.14,
								ease: MOTION_EASE,
							}}
							className={
								activeCell
									? "font-medium text-foreground tabular-nums"
									: "text-muted-foreground"
							}
						>
							{activeReadout}
						</motion.span>
					</AnimatePresence>
				)}
			</div>

			<table className="w-full min-w-[420px] border-separate border-spacing-1.5 text-xs">
				<thead>
					<tr>
						<th className="px-2 text-left text-muted-foreground">Tháng thêm</th>
						{windows.map((w) => (
							<th
								key={w}
								className={cn(
									"rounded-md px-2 py-0.5 text-center transition-colors duration-200 ease-out",
									activeCell?.window === w
										? "bg-accent/60 font-semibold text-primary"
										: "text-muted-foreground",
								)}
							>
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
								<th
									className={cn(
										"rounded-md px-2 py-0.5 text-left font-medium tabular-nums transition-colors duration-200 ease-out",
										activeCell?.month === m
											? "bg-accent/60 font-semibold text-primary"
											: "text-foreground",
									)}
								>
									{m}
								</th>
								{windows.map((w) => {
									const cell = cellMap.get(`${m}|${w}`);
									const matured = Boolean(cell?.is_cohort_matured);
									const rate = matured ? cell?.cohort_completion_rate : null;
									const isActive =
										activeCell?.month === m && activeCell?.window === w;
									return (
										<td
											key={w}
											onMouseEnter={() =>
												handleCellEnter({ month: m, window: w, cell })
											}
											onMouseLeave={handleCellLeave}
											title={
												matured && rate !== null && rate !== undefined
													? `Hoàn thành ${(rate * 100).toFixed(1)}% (n=${cell?.mature_eligible_count ?? 0})`
													: "Chưa đủ thời gian theo dõi hoặc mẫu < 10"
											}
											className={cn(
												"rounded-md px-3 py-2 text-center font-semibold tabular-nums transition-[transform,opacity,box-shadow] duration-200 ease-out",
												rateColorClass(rate),
												isActive && "scale-[1.02] ring-2 ring-primary/65",
												activeCell !== null && !isActive && "opacity-75",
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
