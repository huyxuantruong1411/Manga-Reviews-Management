import { cn } from "cn";
import type React from "react";
import { useMemo } from "react";
import { StatusBadge } from "@/components/patterns/StatusBadge";
import { summarizeReliabilityDistribution } from "@/lib/insightScoring";

const WIDTH_BUCKET_CLASSES = [
	"w-0",
	"w-[5%]",
	"w-[10%]",
	"w-[15%]",
	"w-[20%]",
	"w-[25%]",
	"w-[30%]",
	"w-[35%]",
	"w-[40%]",
	"w-[45%]",
	"w-[50%]",
	"w-[55%]",
	"w-[60%]",
	"w-[65%]",
	"w-[70%]",
	"w-[75%]",
	"w-[80%]",
	"w-[85%]",
	"w-[90%]",
	"w-[95%]",
	"w-full",
] as const;

function pctToWidthClass(count: number, total: number): string {
	if (total <= 0 || count <= 0) return "hidden";
	const pct = (count / total) * 100;
	const bucket = Math.max(1, Math.min(20, Math.round(pct / 5)));
	return WIDTH_BUCKET_CLASSES[bucket];
}

export interface ReliabilityDistributionBarProps {
	counts?: Record<string, number>;
	className?: string;
	compact?: boolean;
}

export const ReliabilityDistributionBar: React.FC<
	ReliabilityDistributionBarProps
> = ({ counts, className, compact = false }) => {
	const summary = useMemo(
		() => summarizeReliabilityDistribution(counts),
		[counts],
	);

	return (
		<div className={cn("space-y-1.5", className)}>
			<div className="flex flex-wrap items-center gap-2">
				<StatusBadge tone={summary.dominantTone} dot>
					{summary.label}
				</StatusBadge>
				{!compact && summary.total > 0 && (
					<span className="text-xs text-muted-foreground">
						Cao: {summary.high} · TB: {summary.medium} · Thấp: {summary.low} ·
						Thiếu: {summary.insufficient_data}
					</span>
				)}
			</div>
			{summary.total > 0 && (
				<div
					role="img"
					aria-label={`Phân bố độ tin cậy: Cao ${summary.high}, Trung bình ${summary.medium}, Thấp ${summary.low}, Thiếu dữ liệu ${summary.insufficient_data}`}
					className="flex h-2 w-full max-w-xs overflow-hidden rounded-full bg-muted"
				>
					<div
						className={cn(
							"h-full bg-success transition-all",
							pctToWidthClass(summary.high, summary.total),
						)}
					/>
					<div
						className={cn(
							"h-full bg-info transition-all",
							pctToWidthClass(summary.medium, summary.total),
						)}
					/>
					<div
						className={cn(
							"h-full bg-warning transition-all",
							pctToWidthClass(summary.low, summary.total),
						)}
					/>
					<div
						className={cn(
							"h-full bg-destructive/70 transition-all",
							pctToWidthClass(summary.insufficient_data, summary.total),
						)}
					/>
				</div>
			)}
		</div>
	);
};
