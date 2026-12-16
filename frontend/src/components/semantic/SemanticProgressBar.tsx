import type React from "react";
import { Progress } from "@/components/ui/progress";
import { formatViNumber } from "@/lib/semanticFormat";

interface SemanticProgressBarProps {
	completed: number;
	total: number;
	unitLabel?: string;
	etaText?: string | null;
	ariaLabel?: string;
	percentOverride?: number;
}

export const SemanticProgressBar: React.FC<SemanticProgressBarProps> = ({
	completed,
	total,
	unitLabel = "đơn vị",
	etaText,
	ariaLabel = "Tiến độ xử lý",
	percentOverride,
}) => {
	const safeTotal = Math.max(0, total);
	const safeDone = Math.max(0, completed);
	const computedPct =
		typeof percentOverride === "number"
			? Math.max(0, Math.min(100, Math.round(percentOverride)))
			: safeTotal > 0
				? Math.max(0, Math.min(100, Math.round((safeDone / safeTotal) * 100)))
				: 0;

	return (
		<div className="space-y-1.5">
			<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
				<span className="text-muted-foreground">{ariaLabel}</span>
				<span className="font-mono font-semibold text-foreground">
					{formatViNumber(safeDone)}/{formatViNumber(safeTotal)} {unitLabel} (
					{computedPct}%)
					{etaText ? ` · Còn khoảng ${etaText}` : ""}
				</span>
			</div>
			<Progress
				value={computedPct}
				aria-label={`${ariaLabel}: ${computedPct}%`}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={computedPct}
				className="h-2"
			/>
		</div>
	);
};
