import { cn } from "cn";
import type React from "react";
import { useCallback, useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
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
		if (val >= 1.4) return "bg-success/65 text-foreground";
		if (val >= 1.1) return "bg-success-subtle text-success-foreground";
		if (val <= 0.5) return "bg-destructive text-primary-foreground";
		if (val <= 0.8) return "bg-destructive-subtle text-destructive-foreground";
		return "bg-muted/60 text-foreground";
	}
	if (metric === "confidence_a_to_b") {
		if (val >= 0.5) return "bg-success text-primary-foreground";
		if (val >= 0.3) return "bg-success/65 text-foreground";
		if (val >= 0.15) return "bg-success-subtle text-success-foreground";
		return "bg-muted/60 text-foreground";
	}
	if (val >= 0.8) return "bg-success text-primary-foreground";
	if (val >= 0.4) return "bg-success/65 text-foreground";
	if (val >= 0.15) return "bg-success-subtle text-success-foreground";
	if (val <= -0.8) return "bg-destructive text-primary-foreground";
	if (val <= -0.4) return "bg-destructive/65 text-foreground";
	if (val <= -0.15) return "bg-destructive-subtle text-destructive-foreground";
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

			<div className="inline-block min-w-max rounded-xl border border-border bg-card p-2">
				<table className="border-separate border-spacing-1 text-xs">
					<thead>
						<tr>
							<th className="w-28 px-1 text-left text-muted-foreground">Tag</th>
							{tags.map((t) => (
								<th
									key={t.id}
									className="w-12 max-w-12 truncate px-0.5 text-center font-medium text-muted-foreground"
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
								<th className="max-w-28 truncate pr-2 text-left font-medium text-foreground">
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
									return (
										<td key={colTag.id} className="p-0">
											<Button
												type="button"
												variant="ghost"
												size="icon-sm"
												data-cell={`${rIdx}-${cIdx}`}
												onKeyDown={(e) => handleCellKeyDown(e, rIdx, cIdx)}
												onClick={() => onSelectPair(pair.mart_row_key)}
												title={`${pair.tag_label_a} × ${pair.tag_label_b}: ${displayText} (n=${pair.co_occurrence_count})`}
												className={cn(
													"size-10 rounded-md text-2xs font-semibold tabular-nums",
													meetsSupport
														? cellIntensityClass(val, metric)
														: "insight-pattern-hatched border border-border/60 text-muted-foreground",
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
