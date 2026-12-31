import { cn } from "cn";
import { AnimatePresence, motion } from "motion/react";
import type React from "react";
import { useCallback, useMemo, useRef } from "react";
import { MOTION_EASE } from "@/components/motion/MotionPrimitives";
import { Button } from "@/components/ui/button";
import { useAppearance } from "@/hooks/useAppearance";
import { useDelayedHover } from "@/hooks/useDelayedHover";
import type { TagSynergyRow } from "@/types/insights";

export type SynergyMetricKey =
	| "smoothed_pmi"
	| "shrunk_rating_lift"
	| "synergy_excess_lift"
	| "lift"
	| "confidence_a_to_b";

export interface TagSynergyMatrixProps {
	rows: TagSynergyRow[];
	metric: SynergyMetricKey;
	minSupport: number;
	maxTags?: number;
	focusTagQuery?: string;
	onSelectPair: (pairKey: string) => void;
}

function cellIntensityClass(
	val: number | null | undefined,
	metric: SynergyMetricKey,
): string {
	if (val === null || val === undefined || !Number.isFinite(val)) {
		return "bg-muted/40 text-muted-foreground";
	}
	if (metric === "lift") {
		if (val >= 2.0) return "bg-success text-primary-foreground";
		if (val >= 1.4)
			return "bg-success-subtle text-success-foreground border border-success-border";
		if (val >= 1.1) return "bg-success-subtle/60 text-success-foreground";
		if (val <= 0.5) return "bg-destructive text-primary-foreground";
		if (val <= 0.8)
			return "bg-destructive-subtle text-destructive-foreground border border-destructive-border";
		return "bg-muted/60 text-foreground";
	}
	if (metric === "confidence_a_to_b") {
		if (val >= 0.5) return "bg-success text-primary-foreground";
		if (val >= 0.3)
			return "bg-success-subtle text-success-foreground border border-success-border";
		if (val >= 0.15) return "bg-success-subtle/60 text-success-foreground";
		return "bg-muted/60 text-foreground";
	}
	if (val >= 0.8) return "bg-success text-primary-foreground";
	if (val >= 0.4)
		return "bg-success-subtle text-success-foreground border border-success-border";
	if (val >= 0.15) return "bg-success-subtle/60 text-success-foreground";
	if (val <= -0.8) return "bg-destructive text-primary-foreground";
	if (val <= -0.4)
		return "bg-destructive-subtle text-destructive-foreground border border-destructive-border";
	if (val <= -0.15)
		return "bg-destructive-subtle/60 text-destructive-foreground";
	return "bg-muted/60 text-foreground";
}

function formatCellValue(
	val: number | null | undefined,
	metric: SynergyMetricKey,
): string {
	if (val === null || val === undefined || !Number.isFinite(val)) return "·";
	if (metric === "confidence_a_to_b") return `${Math.round(val * 100)}%`;
	return val.toFixed(1);
}

export const TagSynergyMatrix: React.FC<TagSynergyMatrixProps> = ({
	rows,
	metric,
	minSupport,
	maxTags = 12,
	focusTagQuery = "",
	onSelectPair,
}) => {
	const gridRef = useRef<HTMLDivElement>(null);
	const { resolvedMotion } = useAppearance();
	const {
		hovered: activeCell,
		onEnter: handleCellEnter,
		onLeave: handleCellLeave,
	} = useDelayedHover<{ rIdx: number; cIdx: number; pair: TagSynergyRow }>();

	const { tags, pairMap } = useMemo(() => {
		const counts = new Map<
			string,
			{ id: string; label: string; count: number }
		>();
		const map = new Map<string, TagSynergyRow>();

		for (const r of rows) {
			if (!counts.has(r.tag_id_a)) {
				counts.set(r.tag_id_a, {
					id: r.tag_id_a,
					label: r.tag_label_a,
					count: r.tag_a_count,
				});
			}
			if (!counts.has(r.tag_id_b)) {
				counts.set(r.tag_id_b, {
					id: r.tag_id_b,
					label: r.tag_label_b,
					count: r.tag_b_count,
				});
			}
			map.set(`${r.tag_id_a}|${r.tag_id_b}`, r);
			map.set(`${r.tag_id_b}|${r.tag_id_a}`, r);
		}

		const q = focusTagQuery.trim().toLowerCase();
		const sorted = Array.from(counts.values()).sort((a, b) => {
			if (q) {
				const aMatch = a.label.toLowerCase().includes(q) ? 1 : 0;
				const bMatch = b.label.toLowerCase().includes(q) ? 1 : 0;
				if (aMatch !== bMatch) return bMatch - aMatch;
			}
			return b.count - a.count;
		});

		return { tags: sorted.slice(0, maxTags), pairMap: map };
	}, [rows, maxTags, focusTagQuery]);

	const handleCellKeyDown = useCallback(
		(e: React.KeyboardEvent, rIdx: number, cIdx: number) => {
			let nextR = rIdx;
			let nextC = cIdx;
			if (e.key === "ArrowRight") nextC = Math.min(tags.length - 1, cIdx + 1);
			else if (e.key === "ArrowLeft") nextC = Math.max(0, cIdx - 1);
			else if (e.key === "ArrowDown")
				nextR = Math.min(tags.length - 1, rIdx + 1);
			else if (e.key === "ArrowUp") nextR = Math.max(0, rIdx - 1);
			else return;

			e.preventDefault();
			const target = gridRef.current?.querySelector<HTMLButtonElement>(
				`[data-cell="${nextR}-${nextC}"]`,
			);
			target?.focus();
		},
		[tags.length],
	);

	if (tags.length < 2) {
		return (
			<p className="py-8 text-center text-xs text-muted-foreground">
				Chưa đủ cặp tag để dựng ma trận heatmap.
			</p>
		);
	}

	const neutralLabel =
		metric === "lift"
			? "Gần 1.0"
			: metric === "confidence_a_to_b"
				? "< 15%"
				: "Gần 0";

	const activeReadout = activeCell
		? `${activeCell.pair.tag_label_a} × ${activeCell.pair.tag_label_b}: ${formatCellValue(activeCell.pair[metric], metric)} (n=${activeCell.pair.co_occurrence_count})`
		: "Di chuột hoặc dùng phím mũi tên qua từng ô để xem chi tiết cặp tag.";

	return (
		<div className="space-y-3 overflow-x-auto pb-2" ref={gridRef}>
			<div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
				<span className="inline-flex items-center gap-1.5">
					<span className="size-3 rounded-sm bg-success/65" /> Cao / Dương mạnh
				</span>
				<span className="inline-flex items-center gap-1.5">
					<span className="size-3 rounded-sm bg-muted/60" /> {neutralLabel}
				</span>
				{metric !== "confidence_a_to_b" && (
					<span className="inline-flex items-center gap-1.5">
						<span className="size-3 rounded-sm bg-destructive/65" /> Thấp / Âm
						mạnh
					</span>
				)}
				<span className="inline-flex items-center gap-1.5">
					<span className="insight-pattern-hatched size-3 rounded-sm border border-border" />
					Dưới support tối thiểu ({minSupport})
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
							key={activeCell ? activeCell.pair.mart_row_key : "idle"}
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

			<div className="inline-block min-w-max rounded-xl border border-border bg-card p-2">
				<table className="border-separate border-spacing-1 text-xs">
					<thead>
						<tr>
							<th className="w-28 px-1 text-left text-muted-foreground">Tag</th>
							{tags.map((t, cIdx) => (
								<th
									key={t.id}
									className={cn(
										"w-12 max-w-12 truncate rounded-md px-0.5 py-0.5 text-center font-medium transition-colors duration-200 ease-out",
										activeCell?.cIdx === cIdx
											? "bg-accent/60 font-semibold text-primary"
											: "text-muted-foreground",
									)}
									title={t.label}
								>
									{t.label.slice(0, 6)}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{tags.map((rowTag, rIdx) => (
							<tr key={rowTag.id}>
								<th
									className={cn(
										"max-w-28 truncate rounded-md px-1 py-0.5 pr-2 text-left font-medium transition-colors duration-200 ease-out",
										activeCell?.rIdx === rIdx
											? "bg-accent/60 font-semibold text-primary"
											: "text-foreground",
									)}
								>
									{rowTag.label}
								</th>
								{tags.map((colTag, cIdx) => {
									if (rowTag.id === colTag.id) {
										return (
											<td
												key={colTag.id}
												className="size-10 rounded-md bg-muted/30"
											/>
										);
									}
									const pair = pairMap.get(`${rowTag.id}|${colTag.id}`);
									if (!pair) {
										return (
											<td
												key={colTag.id}
												className="insight-pattern-hatched size-10 rounded-md border border-border/40"
											/>
										);
									}
									const val = pair[metric];
									const meetsSupport = pair.co_occurrence_count >= minSupport;
									const displayText = formatCellValue(val, metric);
									const isActive =
										activeCell?.rIdx === rIdx && activeCell?.cIdx === cIdx;
									const isCrosshair =
										activeCell !== null &&
										(activeCell.rIdx === rIdx || activeCell.cIdx === cIdx);
									return (
										<td key={colTag.id} className="p-0">
											<Button
												type="button"
												variant="ghost"
												size="icon-sm"
												data-cell={`${rIdx}-${cIdx}`}
												onMouseEnter={() =>
													handleCellEnter({ rIdx, cIdx, pair })
												}
												onMouseLeave={handleCellLeave}
												onFocus={() => handleCellEnter({ rIdx, cIdx, pair })}
												onBlur={handleCellLeave}
												onKeyDown={(e) => handleCellKeyDown(e, rIdx, cIdx)}
												onClick={() => onSelectPair(pair.mart_row_key)}
												title={`${pair.tag_label_a} × ${pair.tag_label_b}: ${displayText} (n=${pair.co_occurrence_count})`}
												className={cn(
													"size-10 rounded-md text-2xs font-semibold tabular-nums transition-[transform,opacity,box-shadow] duration-200 ease-out",
													meetsSupport
														? cellIntensityClass(val, metric)
														: "insight-pattern-hatched border border-border/60 text-muted-foreground",
													isActive &&
														"z-10 scale-[1.06] ring-2 ring-primary/70",
													activeCell !== null && !isCrosshair && "opacity-70",
												)}
											>
												{displayText}
											</Button>
										</td>
									);
								})}
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</div>
	);
};
