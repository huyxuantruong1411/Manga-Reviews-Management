import {
	AlertTriangle,
	ArrowRight,
	CheckCircle2,
	Database,
	GitCompareArrows,
	Sparkles,
	Star,
	Wrench,
} from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { InsightCard } from "@/components/insights/shared/InsightCard";
import { MetricExplainer } from "@/components/insights/shared/MetricExplainer";
import { DataState } from "@/components/patterns/DataState";
import { StatCard } from "@/components/patterns/StatCard";
import { StatusBadge } from "@/components/patterns/StatusBadge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	formatInsightHeadline,
	INSIGHT_FAMILY_LABELS,
} from "@/config/insights/insightTemplates";
import {
	meetsMinReliability,
	selectDiverseTopInsights,
} from "@/lib/insightScoring";
import type {
	CohortScope,
	ExternalConsensusRow,
	FitBacktestRow,
	InsightFamily,
	InsightFeedRow,
	InsightViewId,
	MangaInsightProfileRow,
	MinReliability,
	TasteCalibrationRow,
} from "@/types/insights";

export interface OverviewViewProps {
	loading: boolean;
	isLegacyRelease: boolean;
	feedRows: InsightFeedRow[];
	previousFeedRows?: InsightFeedRow[];
	previousReleaseId?: string | null;
	tasteRows: TasteCalibrationRow[];
	consensusRows: ExternalConsensusRow[];
	backtestRows: FitBacktestRow[];
	mangaRows: MangaInsightProfileRow[];
	scope: CohortScope;
	minRel: MinReliability;
	fdrOnly: boolean;
	dismissedIds: Set<string>;
	onDismiss: (insightId: string) => void;
	onPrimaryAction: (row: InsightFeedRow) => void;
	onInspectInsight: (row: InsightFeedRow) => void;
	onOpenExplorer: (row: InsightFeedRow) => void;
	onNavigateView: (view: InsightViewId, queue?: string, sub?: string) => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
	loading,
	isLegacyRelease,
	feedRows,
	previousFeedRows = [],
	previousReleaseId,
	tasteRows,
	consensusRows,
	backtestRows,
	mangaRows,
	scope,
	minRel,
	fdrOnly,
	dismissedIds,
	onDismiss,
	onPrimaryAction,
	onInspectInsight,
	onOpenExplorer,
	onNavigateView,
}) => {
	const [familyFilter, setFamilyFilter] = useState<"all" | InsightFamily>(
		"all",
	);

	const visibleInsights = useMemo(() => {
		return feedRows
			.filter((row) => {
				if (dismissedIds.has(row.insight_id)) return false;
				if (row.cohort_scope !== scope && row.insight_family === "taste")
					return false;
				if (
					row.insight_type !== "OCR_COVERAGE_LOW" &&
					!meetsMinReliability(row.reliability_status, minRel)
				) {
					return false;
				}
				if (
					fdrOnly &&
					row.insight_family === "taste" &&
					row.fdr_q_value !== null &&
					!row.passes_fdr
				) {
					return false;
				}
				if (familyFilter !== "all" && row.insight_family !== familyFilter)
					return false;
				return true;
			})
			.sort((a, b) => b.priority_score - a.priority_score);
	}, [feedRows, dismissedIds, scope, minRel, fdrOnly, familyFilter]);

	const top3 = useMemo(
		() => selectDiverseTopInsights(visibleInsights, 3),
		[visibleInsights],
	);
	const top3Ids = useMemo(() => new Set(top3.map((r) => r.insight_id)), [top3]);
	const rest = useMemo(
		() => visibleInsights.filter((r) => !top3Ids.has(r.insight_id)),
		[visibleInsights, top3Ids],
	);

	const tasteDna = useMemo(() => {
		const tags = tasteRows
			.filter(
				(r) =>
					r.cohort_scope === scope &&
					r.dimension_type === "tag" &&
					r.shrunk_lift_vs_baseline !== null &&
					r.rated_manga_count >= 5,
			)
			.sort(
				(a, b) =>
					(b.shrunk_lift_vs_baseline ?? 0) - (a.shrunk_lift_vs_baseline ?? 0),
			);

		const pos = tags
			.filter((t) => (t.shrunk_lift_vs_baseline ?? 0) > 0)
			.slice(0, 5);
		const neg = [...tags]
			.reverse()
			.filter((t) => (t.shrunk_lift_vs_baseline ?? 0) < 0)
			.slice(0, 3);

		const gaps = consensusRows
			.filter(
				(c) =>
					c.score_kind === "provider_aggregate" &&
					c.personal_external_gap !== null,
			)
			.map((c) => c.personal_external_gap as number);
		const meanGap =
			gaps.length > 0 ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null;

		const ratedCount = mangaRows.filter(
			(m) => m.personal_rating !== null,
		).length;
		const totalCount = mangaRows.length;

		return { pos, neg, meanGap, ratedCount, totalCount };
	}, [tasteRows, consensusRows, mangaRows, scope]);

	const actionCounts = useMemo(() => {
		let favCreatorUnread = 0;
		let reviewedUnrated = 0;
		let realMetaFix = 0;
		let unratedDone = 0;
		for (const m of mangaRows) {
			if (m.is_fav_creator_unread_completed) favCreatorUnread += 1;
			if (m.is_reviewed_unrated) reviewedUnrated += 1;
			if (m.is_real_metadata_gap ?? m.needs_metadata_fix) realMetaFix += 1;
			if (m.is_completed_unrated) unratedDone += 1;
		}
		return { favCreatorUnread, reviewedUnrated, realMetaFix, unratedDone };
	}, [mangaRows]);

	const sortedBacktest = useMemo(() => {
		const order: Record<string, number> = {
			full_model: 0,
			genre_theme_only: 1,
			creator_only: 2,
			length_only: 3,
			prominence_only: 4,
			format_only: 5,
			tag_only: 6,
			demographic_only: 7,
			baseline_mean: 8,
		};
		return [...backtestRows].sort(
			(a, b) => (order[a.model_variant] ?? 99) - (order[b.model_variant] ?? 99),
		);
	}, [backtestRows]);

	const VARIANT_LABELS: Record<string, string> = {
		full_model: "Taste-Fit v2 (5 thành phần)",
		genre_theme_only: "Chỉ Genre / Theme",
		creator_only: "Chỉ Tác giả / Họa sĩ",
		length_only: "Chỉ Độ dài (tách Oneshot)",
		prominence_only: "Chỉ Độ phủ (Link + Tên phụ)",
		format_only: "Chỉ Format",
		tag_only: "Chỉ Tag (v1.1)",
		demographic_only: "Chỉ Demographic (v1.1)",
		baseline_mean: "Baseline TB thư viện",
	};

	const fullModel = useMemo(
		() => backtestRows.find((b) => b.model_variant === "full_model") ?? null,
		[backtestRows],
	);
	const weakModel =
		fullModel !== null &&
		((fullModel.spearman_rho !== null && fullModel.spearman_rho < 0.15) ||
			(fullModel.mae !== null &&
				fullModel.baseline_mae !== null &&
				fullModel.mae >= fullModel.baseline_mae));

	const releaseDiff = useMemo(() => {
		if (
			!previousReleaseId ||
			previousFeedRows.length === 0 ||
			feedRows.length === 0
		) {
			return null;
		}
		const prevMap = new Map(previousFeedRows.map((r) => [r.insight_id, r]));
		const currIds = new Set(feedRows.map((r) => r.insight_id));
		const added = feedRows.filter((r) => !prevMap.has(r.insight_id));
		const removed = previousFeedRows.filter((r) => !currIds.has(r.insight_id));
		const changed = feedRows
			.map((curr) => {
				const prev = prevMap.get(curr.insight_id);
				if (!prev || curr.metric_value === null || prev.metric_value === null)
					return null;
				const delta = curr.metric_value - prev.metric_value;
				if (Math.abs(delta) < 0.05) return null;
				return { curr, delta };
			})
			.filter((x): x is { curr: InsightFeedRow; delta: number } => x !== null)
			.slice(0, 5);
		return { added, removed, changed };
	}, [previousReleaseId, previousFeedRows, feedRows]);

	if (isLegacyRelease && feedRows.length === 0) {
		return (
			<Card>
				<CardContent className="flex flex-col items-center gap-3 py-12 text-center">
					<Database className="size-8 text-muted-foreground" />
					<p className="font-heading text-base font-bold">
						Release hiện tại chưa có Insight Feed (pipeline v1.0)
					</p>
					<p className="max-w-lg text-xs text-muted-foreground">
						Chạy lại pipeline Analytics v1.1 để sinh các mart{" "}
						<code>gld_insight_feed</code>,{" "}
						<code>gld_manga_insight_profile</code> và{" "}
						<code>gld_fit_backtest</code>. Trong lúc chờ, các tab Gu đọc / Kết
						hợp tag / Explorer vẫn hoạt động.
					</p>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => onNavigateView("taste")}
					>
						Mở phân tích Gu đọc
						<ArrowRight className="size-3.5" />
					</Button>
				</CardContent>
			</Card>
		);
	}

	return (
		<DataState
			isLoading={loading}
			isEmpty={
				!loading && visibleInsights.length === 0 && mangaRows.length === 0
			}
			emptyTitle="Chưa có insight nào đạt ngưỡng đã chọn"
			emptyDescription="Thử hạ mức độ tin cậy tối thiểu hoặc tắt lọc FDR để xem thêm tín hiệu."
		>
			<div className="space-y-6">
				{/* 4 High-ROI Action Counters */}
				<div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
					<StatCard
						label="Tác giả ruột chưa đọc"
						value={actionCounts.favCreatorUnread}
						hint="Truyện đã END chờ khám phá"
						accent="primary"
						icon={<Sparkles className="size-5" />}
						onClick={() =>
							onNavigateView("actions", "next_read", "fav_creator")
						}
					/>
					<StatCard
						label="Đã review quên chấm"
						value={
							actionCounts.reviewedUnrated > 0
								? actionCounts.reviewedUnrated
								: actionCounts.unratedDone
						}
						hint={
							actionCounts.reviewedUnrated > 0
								? "Ưu tiên chấm điểm nhanh"
								: "Hoàn thành chưa chấm"
						}
						accent="warning"
						icon={<Star className="size-5" />}
						onClick={() =>
							onNavigateView(
								"actions",
								"completed_unrated",
								actionCounts.reviewedUnrated > 0
									? "reviewed_unrated"
									: "series_unrated",
							)
						}
					/>
					<StatCard
						label="Độ chính xác Taste-Fit"
						value={
							fullModel?.spearman_rho !== null &&
							fullModel?.spearman_rho !== undefined
								? `ρ = ${fullModel.spearman_rho.toFixed(2)}`
								: "—"
						}
						hint={
							fullModel?.mae_improvement_pct !== null &&
							fullModel?.mae_improvement_pct !== undefined
								? `MAE tốt hơn ${(fullModel.mae_improvement_pct * 100).toFixed(1)}%`
								: "Kiểm chứng Exact LOO"
						}
						accent="info"
						icon={<CheckCircle2 className="size-5" />}
						onClick={() => onNavigateView("ecosystem")}
					/>
					<StatCard
						label="Lỗi metadata thực chất"
						value={actionCounts.realMetaFix}
						hint="Không tính ongoing / start date"
						accent="default"
						icon={<Wrench className="size-5" />}
						onClick={() => onNavigateView("actions", "metadata_fix")}
					/>
				</div>

				{/* Taste DNA + Backtest Reliability */}
				<div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
					<Card className="lg:col-span-2">
						<CardHeader className="pb-2">
							<CardTitle className="font-heading text-base font-bold">
								Hồ sơ gu đọc (Taste DNA)
							</CardTitle>
						</CardHeader>
						<CardContent className="space-y-3 text-xs">
							<div className="space-y-1.5">
								<p className="font-semibold text-muted-foreground">
									Tag yêu thích nổi trội
								</p>
								<div className="flex flex-wrap gap-1.5">
									{tasteDna.pos.length > 0 ? (
										tasteDna.pos.map((t) => (
											<StatusBadge key={t.mart_row_key} tone="success">
												{t.dimension_value} +
												{t.shrunk_lift_vs_baseline?.toFixed(2)}
											</StatusBadge>
										))
									) : (
										<span className="text-muted-foreground">Chưa đủ mẫu</span>
									)}
								</div>
							</div>
							<div className="space-y-1.5">
								<p className="font-semibold text-muted-foreground">
									Tag thường chấm thấp hơn nền
								</p>
								<div className="flex flex-wrap gap-1.5">
									{tasteDna.neg.length > 0 ? (
										tasteDna.neg.map((t) => (
											<StatusBadge key={t.mart_row_key} tone="destructive">
												{t.dimension_value}{" "}
												{t.shrunk_lift_vs_baseline?.toFixed(2)}
											</StatusBadge>
										))
									) : (
										<span className="text-muted-foreground">
											Chưa ghi nhận tín hiệu âm rõ rệt
										</span>
									)}
								</div>
							</div>
							<div className="flex flex-wrap gap-4 border-t border-border/60 pt-2.5 text-muted-foreground tabular-nums">
								<span>
									Độ phủ chấm điểm:{" "}
									<strong className="text-foreground">
										{tasteDna.ratedCount} / {tasteDna.totalCount}
									</strong>
								</span>
								<span>
									So với cộng đồng:{" "}
									<strong className="text-foreground">
										{tasteDna.meanGap !== null
											? `${tasteDna.meanGap >= 0 ? "+" : ""}${tasteDna.meanGap.toFixed(2)} điểm`
											: "Chưa đủ dữ liệu"}
									</strong>
								</span>
							</div>
						</CardContent>
					</Card>

					<Card>
						<CardHeader className="pb-2">
							<CardTitle className="flex items-center gap-1.5 font-heading text-base font-bold">
								<span>Độ tin cậy gợi ý</span>
								<MetricExplainer metricId="spearman_rho" />
							</CardTitle>
						</CardHeader>
						<CardContent className="space-y-3 text-xs tabular-nums">
							{fullModel ? (
								<>
									<div className="grid grid-cols-2 gap-3">
										<div>
											<p className="text-muted-foreground">Spearman ρ</p>
											<p className="font-heading text-xl font-bold text-foreground">
												{fullModel.spearman_rho?.toFixed(2) ?? "—"}
											</p>
										</div>
										<div>
											<p className="text-muted-foreground">MAE vs Baseline</p>
											<p className="font-heading text-xl font-bold text-foreground">
												{fullModel.mae?.toFixed(2) ?? "—"}{" "}
												<span className="text-xs font-normal text-muted-foreground">
													/ {fullModel.baseline_mae?.toFixed(2) ?? "—"}
												</span>
											</p>
										</div>
									</div>
									<p className="text-muted-foreground">
										Đánh giá Exact Leave-One-Out trên{" "}
										<strong>{fullModel.evaluated_manga_count}</strong> manga đã
										chấm.
									</p>
									{sortedBacktest.length > 1 && (
										<div className="space-y-1 border-t border-border/60 pt-2">
											{sortedBacktest.map((b) => (
												<div
													key={b.model_variant}
													className="flex items-center justify-between gap-2 text-xs"
												>
													<span
														className={
															b.model_variant === "full_model"
																? "font-semibold text-foreground"
																: "text-muted-foreground"
														}
													>
														{VARIANT_LABELS[b.model_variant] ?? b.model_variant}
													</span>
													<span className="shrink-0 tabular-nums text-foreground">
														{b.spearman_rho !== null &&
														b.spearman_rho !== undefined
															? `ρ ${b.spearman_rho.toFixed(2)}`
															: "nền"}{" "}
														· MAE {b.mae?.toFixed(2) ?? "—"}
													</span>
												</div>
											))}
										</div>
									)}
									{weakModel && (
										<Alert className="border-warning-border bg-warning-subtle py-2 text-warning-foreground">
											<AlertTriangle className="size-4" />
											<AlertTitle className="text-xs font-bold">
												Tín hiệu gợi ý đang yếu
											</AlertTitle>
											<AlertDescription className="text-xs">
												Hãy chấm bù các truyện đã đọc để mô hình phân tách tốt
												hơn.
											</AlertDescription>
										</Alert>
									)}
								</>
							) : (
								<p className="text-muted-foreground">
									Chưa có dữ liệu backtest trong snapshot này.
								</p>
							)}
						</CardContent>
					</Card>
				</div>

				{/* Release Diff (WP6) */}
				{releaseDiff &&
					(releaseDiff.added.length > 0 ||
						releaseDiff.removed.length > 0 ||
						releaseDiff.changed.length > 0) && (
						<Card>
							<CardHeader className="pb-2">
								<CardTitle className="flex items-center gap-2 font-heading text-base font-bold">
									<GitCompareArrows className="size-4 text-primary" />
									<span>Thay đổi so với snapshot {previousReleaseId}</span>
								</CardTitle>
							</CardHeader>
							<CardContent className="flex flex-wrap gap-3 text-xs">
								<Badge variant="outline">Mới: {releaseDiff.added.length}</Badge>
								<Badge variant="outline">
									Đã hết: {releaseDiff.removed.length}
								</Badge>
								<Badge variant="outline">
									Biến động giá trị: {releaseDiff.changed.length}
								</Badge>
								{releaseDiff.added.slice(0, 3).map((item) => (
									<span
										key={item.insight_id}
										className="truncate rounded-md bg-success-subtle px-2 py-1 text-success-foreground"
									>
										+ {formatInsightHeadline(item)}
									</span>
								))}
							</CardContent>
						</Card>
					)}

				{/* Top 3 Highlighted Insights */}
				<div className="space-y-3">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<h2 className="font-heading text-lg font-bold text-foreground">
							Top 3 phát hiện nổi bật
						</h2>
						<Select
							value={familyFilter}
							onValueChange={(val) =>
								setFamilyFilter(val as "all" | InsightFamily)
							}
						>
							<SelectTrigger
								aria-label="Lọc nhóm insight"
								className="h-8 w-48 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="all">Tất cả nhóm insight</SelectItem>
								{(Object.keys(INSIGHT_FAMILY_LABELS) as InsightFamily[]).map(
									(fam) => (
										<SelectItem key={fam} value={fam}>
											{INSIGHT_FAMILY_LABELS[fam]}
										</SelectItem>
									),
								)}
							</SelectContent>
						</Select>
					</div>

					{top3.length === 0 ? (
						<Card>
							<CardContent className="py-8 text-center text-xs text-muted-foreground">
								Không có insight phù hợp với bộ lọc hiện tại.{" "}
								<Link
									to="/insights?view=taste"
									className="font-semibold text-primary underline"
								>
									Xem Gu đọc
								</Link>
							</CardContent>
						</Card>
					) : (
						<div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
							{top3.map((row) => (
								<InsightCard
									key={row.insight_id}
									row={row}
									featured
									onPrimaryAction={onPrimaryAction}
									onInspect={onInspectInsight}
									onOpenExplorer={onOpenExplorer}
									onDismiss={onDismiss}
								/>
							))}
						</div>
					)}
				</div>

				{/* Remaining Insight Feed */}
				{rest.length > 0 && (
					<div className="space-y-3">
						<h2 className="font-heading text-base font-bold text-foreground">
							Các tín hiệu khác ({rest.length})
						</h2>
						<div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
							{rest.map((row) => (
								<InsightCard
									key={row.insight_id}
									row={row}
									onPrimaryAction={onPrimaryAction}
									onInspect={onInspectInsight}
									onOpenExplorer={onOpenExplorer}
									onDismiss={onDismiss}
								/>
							))}
						</div>
					</div>
				)}
			</div>
		</DataState>
	);
};
