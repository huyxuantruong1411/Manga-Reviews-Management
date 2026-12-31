import {
	ArrowUpRight,
	Copy,
	EyeOff,
	MoreHorizontal,
	Sparkles,
} from "lucide-react";
import type React from "react";
import { memo, useCallback } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/patterns/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardFooter,
	CardHeader,
} from "@/components/ui/card";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
	formatInsightHeadline,
	INSIGHT_FAMILY_LABELS,
} from "@/config/insights/insightTemplates";
import { CAVEAT_LABELS } from "@/config/insights/metricDefinitions";
import { formatInsightMarkdown } from "@/lib/insightScoring";
import type { InsightFeedRow } from "@/types/insights";
import { MetricExplainer } from "./MetricExplainer";
import { ReliabilityBadge } from "./ReliabilityBadge";

const SEVERITY_TONE: Record<
	InsightFeedRow["severity"],
	"destructive" | "warning" | "success" | "info"
> = {
	critical: "destructive",
	warning: "warning",
	opportunity: "success",
	info: "info",
};

const SEVERITY_LABEL: Record<InsightFeedRow["severity"], string> = {
	critical: "Nghiêm trọng",
	warning: "Cần chú ý",
	opportunity: "Cơ hội",
	info: "Thông tin",
};

const ACTION_LABEL: Record<InsightFeedRow["action_type"], string> = {
	none: "Xem chi tiết",
	open_library_filter: "Xem trong thư viện",
	triage_backlog: "Dọn backlog",
	open_creator: "Xem tác giả",
	open_view: "Mở phân tích",
	rate_completed: "Chấm điểm bù",
	fix_metadata: "Sửa metadata",
	enrich_trackers: "Làm giàu tracker",
	scan_ocr: "Mở Vision Scanner",
};

export interface InsightCardProps {
	row: InsightFeedRow;
	featured?: boolean;
	onPrimaryAction: (row: InsightFeedRow) => void;
	onInspect: (row: InsightFeedRow) => void;
	onOpenExplorer: (row: InsightFeedRow) => void;
	onDismiss: (insightId: string) => void;
}

export const InsightCard: React.FC<InsightCardProps> = memo(
	({
		row,
		featured = false,
		onPrimaryAction,
		onInspect,
		onOpenExplorer,
		onDismiss,
	}) => {
		const headline = formatInsightHeadline(row);
		const caveatText = CAVEAT_LABELS[row.caveat_code];

		const handleCopyMarkdown = useCallback(async () => {
			try {
				await navigator.clipboard.writeText(
					formatInsightMarkdown(row, headline),
				);
				toast.success("Đã sao chép insight dạng Markdown");
			} catch {
				toast.error("Không thể sao chép vào clipboard");
			}
		}, [row, headline]);

		return (
			<Card
				className={
					featured
						? "flex h-full flex-col border-primary/35 bg-card transition-[border-color,background-color,box-shadow] duration-200 ease-out hover:border-primary/55 hover:shadow-sm"
						: "flex h-full flex-col bg-card transition-[border-color,background-color,box-shadow] duration-200 ease-out hover:border-primary/30 hover:shadow-sm"
				}
			>
				<CardHeader className="space-y-2 pb-2">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex flex-wrap items-center gap-1.5">
							<StatusBadge tone={SEVERITY_TONE[row.severity]}>
								{featured && <Sparkles className="size-3" />}
								{SEVERITY_LABEL[row.severity]}
							</StatusBadge>
							<Badge variant="outline" className="text-xs">
								{INSIGHT_FAMILY_LABELS[row.insight_family]}
							</Badge>
							<ReliabilityBadge status={row.reliability_status} />
							{row.passes_fdr && row.fdr_q_value !== null && (
								<StatusBadge tone="info">
									FDR q={row.fdr_q_value.toFixed(3)}
								</StatusBadge>
							)}
						</div>
						<span className="text-xs font-semibold text-muted-foreground tabular-nums">
							{Math.round(row.priority_score)}/100
						</span>
					</div>

					<h3
						className={
							featured
								? "font-heading text-base font-bold leading-snug text-foreground"
								: "font-heading text-sm font-bold leading-snug text-foreground"
						}
					>
						{headline}
					</h3>
				</CardHeader>

				<CardContent className="flex-1 space-y-2 pb-3 text-xs text-muted-foreground">
					<div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
						<span>
							Mẫu:{" "}
							<strong className="text-foreground">n={row.sample_size}</strong>
							{row.denominator_size ? ` / ${row.denominator_size}` : ""}
						</span>
						{row.metric_value !== null && (
							<span className="inline-flex items-center gap-1">
								Giá trị:{" "}
								<strong className="text-foreground">
									{row.metric_value.toFixed(2)}
								</strong>
								{row.baseline_value !== null && (
									<span>(nền {row.baseline_value.toFixed(2)})</span>
								)}
								<MetricExplainer
									metricId={row.metric_name}
									caveatCode={row.caveat_code}
								/>
							</span>
						)}
						{row.ci95_lower !== null && row.ci95_upper !== null && (
							<span>
								CI95 [{row.ci95_lower.toFixed(2)}, {row.ci95_upper.toFixed(2)}]
							</span>
						)}
					</div>
					{caveatText && (
						<p className="line-clamp-2 text-xs text-muted-foreground/90">
							{caveatText}
						</p>
					)}
				</CardContent>

				<CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
					<div className="flex flex-wrap items-center gap-1.5">
						<Button
							type="button"
							size="sm"
							onClick={() => onPrimaryAction(row)}
							className="h-8 text-xs"
						>
							<span>
								{ACTION_LABEL[row.action_type]}
								{row.action_target_count > 0 && row.action_type !== "none"
									? ` (${row.action_target_count})`
									: ""}
							</span>
							<ArrowUpRight className="size-3.5" />
						</Button>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => onInspect(row)}
							className="h-8 text-xs"
						>
							Chi tiết
						</Button>
					</div>

					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<Button
								type="button"
								variant="ghost"
								size="icon-sm"
								aria-label="Tùy chọn insight"
							>
								<MoreHorizontal className="size-4" />
							</Button>
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end">
							{row.explorer_preset_id && (
								<DropdownMenuItem onClick={() => onOpenExplorer(row)}>
									<ArrowUpRight className="size-4" />
									<span>Mở trong Explorer</span>
								</DropdownMenuItem>
							)}
							<DropdownMenuItem onClick={() => void handleCopyMarkdown()}>
								<Copy className="size-4" />
								<span>Sao chép dạng Markdown</span>
							</DropdownMenuItem>
							<DropdownMenuItem onClick={() => onDismiss(row.insight_id)}>
								<EyeOff className="size-4" />
								<span>Ẩn insight này</span>
							</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>
				</CardFooter>
			</Card>
		);
	},
);

InsightCard.displayName = "InsightCard";
