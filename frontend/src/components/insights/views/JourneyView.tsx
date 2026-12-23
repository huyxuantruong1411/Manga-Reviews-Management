import type React from "react";
import { useMemo, useState } from "react";
import {
	Bar,
	BarChart,
	CartesianGrid,
	ErrorBar,
	Legend,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import {
	CHART_BAR_CURSOR,
	CHART_TOOLTIP_PROPS,
} from "@/components/analytics/chartTheme";
import { CohortHeatmap } from "@/components/insights/charts/CohortHeatmap";
import { QuadrantScatterChart } from "@/components/insights/charts/QuadrantScatterChart";
import { ChartControlBar } from "@/components/insights/shared/ChartControlBar";
import { ChartTableToggle } from "@/components/insights/shared/ChartTableToggle";
import { MetricExplainer } from "@/components/insights/shared/MetricExplainer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { labelBucketVi } from "@/config/insights/insightTemplates";
import { formatAxisNumber, formatCategoryTick } from "@/lib/chartFormatters";
import {
	aggregateBinnedSeries,
	parseCustomCutpoints,
} from "@/lib/dynamicChartEngine";
import type {
	BacklogVelocityRow,
	FocusTarget,
	MangaInsightProfileRow,
	SeriesCompletionRow,
} from "@/types/insights";

export interface JourneyViewProps {
	loading: boolean;
	completionRows: SeriesCompletionRow[];
	velocityRows: BacklogVelocityRow[];
	mangaRows: MangaInsightProfileRow[];
	isPopulationFiltered?: boolean;
	onSelectFocus: (target: FocusTarget) => void;
}

type CompletionMetricKey =
	| "observed_completion_share"
	| "non_oneshot_completed_share"
	| "drop_or_hold_share"
	| "right_censored_active_share"
	| "avg_personal_rating";

type TriageXKey =
	| "backlog_age_days"
	| "declared_chapters"
	| "link_count"
	| "publication_year";
type TriageYKey =
	| "predicted_rating"
	| "external_best_score_10"
	| "description_char_count";

const COMPLETION_METRIC_META: Record<
	CompletionMetricKey,
	{ label: string; isPct: boolean }
> = {
	observed_completion_share: { label: "Tỉ lệ hoàn thành (%)", isPct: true },
	non_oneshot_completed_share: {
		label: "Hoàn thành — tách Oneshot (%)",
		isPct: true,
	},
	drop_or_hold_share: { label: "Tạm dừng / Bỏ (%)", isPct: true },
	right_censored_active_share: { label: "Đang chờ / Đọc (%)", isPct: true },
	avg_personal_rating: { label: "Điểm TB cá nhân", isPct: false },
};

const DEMO_SCOPES = [
	{ value: "all", label: "Tất cả Demographic" },
	{ value: "seinen", label: "Seinen" },
	{ value: "shounen", label: "Shounen" },
	{ value: "shoujo", label: "Shoujo" },
	{ value: "josei", label: "Josei" },
	{ value: "unspecified", label: "Chưa rõ" },
] as const;

export const JourneyView: React.FC<JourneyViewProps> = ({
	loading,
	completionRows,
	velocityRows,
	mangaRows,
	isPopulationFiltered = false,
	onSelectFocus,
}) => {
	const [demographicScope, setDemographicScope] = useState<string>("all");
	const [completionMetric, setCompletionMetric] = useState<CompletionMetricKey>(
		"observed_completion_share",
	);
	const [lengthCutpoints, setLengthCutpoints] = useState<string>("15, 50, 150");
	const [separateOneshot, setSeparateOneshot] = useState<boolean>(false);
	const [ageCutpoints, setAgeCutpoints] = useState<string>(
		"30, 90, 180, 365, 730",
	);
	const [triageStatus, setTriageStatus] = useState<string>("all");
	const [completedPubOnly, setCompletedPubOnly] = useState<boolean>(false);
	const [triageAgeRef, setTriageAgeRef] = useState<number>(180);
	const [triageFitRef, setTriageFitRef] = useState<number>(7.5);
	const [triageX, setTriageX] = useState<TriageXKey>("backlog_age_days");
	const [triageY, setTriageY] = useState<TriageYKey>("predicted_rating");

	const isCustomBins =
		lengthCutpoints !== "15, 50, 150" ||
		separateOneshot ||
		isPopulationFiltered;

	const isModified =
		demographicScope !== "all" ||
		completionMetric !== "observed_completion_share" ||
		lengthCutpoints !== "15, 50, 150" ||
		separateOneshot ||
		ageCutpoints !== "30, 90, 180, 365, 730" ||
		triageStatus !== "all" ||
		completedPubOnly ||
		triageAgeRef !== 180 ||
		triageFitRef !== 7.5 ||
		triageX !== "backlog_age_days" ||
		triageY !== "predicted_rating";

	const activeFilterCount = [
		demographicScope !== "all",
		lengthCutpoints !== "15, 50, 150",
		separateOneshot,
		ageCutpoints !== "30, 90, 180, 365, 730",
		triageStatus !== "all",
		completedPubOnly,
	].filter(Boolean).length;

	const handleReset = () => {
		setDemographicScope("all");
		setCompletionMetric("observed_completion_share");
		setLengthCutpoints("15, 50, 150");
		setSeparateOneshot(false);
		setAgeCutpoints("30, 90, 180, 365, 730");
		setTriageStatus("all");
		setCompletedPubOnly(false);
		setTriageAgeRef(180);
		setTriageFitRef(7.5);
		setTriageX("backlog_age_days");
		setTriageY("predicted_rating");
	};

	const metricMeta = COMPLETION_METRIC_META[completionMetric];

	const completionChartData = useMemo(() => {
		if (isCustomBins && mangaRows.length > 0) {
			const demoFiltered =
				demographicScope === "all"
					? mangaRows
					: mangaRows.filter(
							(m) =>
								(m.publication_demographic ?? "unspecified") ===
								demographicScope,
						);
			const completedPool = demoFiltered.filter(
				(m) => m.publication_status === "completed",
			);
			const ongoingPool = demoFiltered.filter(
				(m) =>
					m.publication_status === "ongoing" ||
					m.publication_status === "hiatus",
			);
			const cuts = parseCustomCutpoints(lengthCutpoints);
			const cBins = aggregateBinnedSeries(completedPool, {
				axis: "declared_chapters",
				cutpoints: cuts,
				separateOneshot,
			});
			const oBins = aggregateBinnedSeries(ongoingPool, {
				axis: "declared_chapters",
				cutpoints: cuts,
				separateOneshot,
			});
			const map = new Map<
				string,
				{
					bucket: string;
					order: number;
					completedVal: number | null;
					completedErr: number;
					ongoingVal: number | null;
					ongoingErr: number;
				}
			>();
			const pick = (b: (typeof cBins)[number]): number | null => {
				if (completionMetric === "avg_personal_rating") return b.avgRating;
				if (completionMetric === "drop_or_hold_share") return b.dropOrHoldPct;
				if (completionMetric === "right_censored_active_share") {
					return b.mangaCount > 0
						? Number(
								(
									((b.unreadCount + b.planToReadCount) / b.mangaCount) *
									100
								).toFixed(1),
							)
						: 0;
				}
				return b.completedPct;
			};
			for (const b of cBins) {
				map.set(b.key, {
					bucket: b.label,
					order: b.order,
					completedVal: pick(b),
					completedErr: 0,
					ongoingVal: null,
					ongoingErr: 0,
				});
			}
			for (const b of oBins) {
				const existing = map.get(b.key) ?? {
					bucket: b.label,
					order: b.order,
					completedVal: null,
					completedErr: 0,
					ongoingVal: null,
					ongoingErr: 0,
				};
				existing.ongoingVal = pick(b);
				map.set(b.key, existing);
			}
			return Array.from(map.values()).sort((a, b) => a.order - b.order);
		}

		const grouped = new Map<
			string,
			{
				bucket: string;
				order: number;
				completedVal: number | null;
				completedErr: number;
				ongoingVal: number | null;
				ongoingErr: number;
			}
		>();

		const readMetric = (r: SeriesCompletionRow): number | null => {
			if (completionMetric === "avg_personal_rating") {
				return r.avg_personal_rating ?? null;
			}
			const raw =
				completionMetric === "non_oneshot_completed_share"
					? (r.non_oneshot_completed_share ?? r.observed_completion_share)
					: r[completionMetric];
			return raw !== null && raw !== undefined ? raw * 100 : null;
		};

		const showCi = completionMetric === "observed_completion_share";

		for (const r of completionRows) {
			if (r.demographic_scope !== demographicScope) continue;
			if (
				r.publication_status_cohort !== "completed_publication" &&
				r.publication_status_cohort !== "ongoing_or_hiatus"
			) {
				continue;
			}
			const existing = grouped.get(r.length_bucket) ?? {
				bucket: labelBucketVi(r.length_bucket),
				order: r.length_bucket_order,
				completedVal: null,
				completedErr: 0,
				ongoingVal: null,
				ongoingErr: 0,
			};
			const val = readMetric(r);
			const ciHalf =
				showCi &&
				r.completion_ci95_upper !== null &&
				r.completion_ci95_lower !== null
					? ((r.completion_ci95_upper - r.completion_ci95_lower) / 2) * 100
					: 0;
			if (r.publication_status_cohort === "completed_publication") {
				existing.completedVal = val !== null ? Number(val.toFixed(2)) : null;
				existing.completedErr = Number(ciHalf.toFixed(1));
			} else {
				existing.ongoingVal = val !== null ? Number(val.toFixed(2)) : null;
				existing.ongoingErr = Number(ciHalf.toFixed(1));
			}
			grouped.set(r.length_bucket, existing);
		}
		return Array.from(grouped.values()).sort((a, b) => a.order - b.order);
	}, [
		completionRows,
		demographicScope,
		completionMetric,
		isCustomBins,
		mangaRows,
		lengthCutpoints,
		separateOneshot,
	]);

	const backlogHistogram = useMemo(() => {
		const backlogPool = mangaRows.filter((m) => {
			if (m.backlog_age_days === null) return false;
			if (completedPubOnly && m.publication_status !== "completed")
				return false;
			return true;
		});
		return aggregateBinnedSeries(backlogPool, {
			axis: "backlog_age_days",
			cutpoints: parseCustomCutpoints(ageCutpoints),
			includeMissing: false,
		}).map((b) => ({
			label: b.label,
			unread: b.unreadCount,
			plan: b.planToReadCount,
			hold: b.onHoldCount,
		}));
	}, [mangaRows, completedPubOnly, ageCutpoints]);

	const triageConfig = useMemo(() => {
		const xLabel =
			triageX === "declared_chapters"
				? "Số chương khai báo"
				: triageX === "link_count"
					? "Số liên kết"
					: triageX === "publication_year"
						? "Năm phát hành"
						: "Tuổi backlog (ngày)";
		const yLabel =
			triageY === "external_best_score_10"
				? "Điểm cộng đồng (0–10)"
				: triageY === "description_char_count"
					? "Độ dài mô tả (ký tự)"
					: "Điểm dự đoán";

		const readX = (m: MangaInsightProfileRow): number | null => {
			if (triageX === "declared_chapters") return m.declared_chapters;
			if (triageX === "link_count") return m.link_count ?? null;
			if (triageX === "publication_year") return m.publication_year;
			return m.backlog_age_days;
		};
		const readY = (m: MangaInsightProfileRow): number | null => {
			if (triageY === "external_best_score_10") return m.external_best_score_10;
			if (triageY === "description_char_count")
				return m.description_char_count ?? null;
			return m.predicted_rating;
		};

		const points = mangaRows
			.filter((m) => {
				const isBacklog =
					m.read_status === "unread" ||
					m.read_status === "plan_to_read" ||
					m.read_status === "on_hold";
				if (!isBacklog) return false;
				if (triageStatus !== "all" && m.read_status !== triageStatus)
					return false;
				if (completedPubOnly && m.publication_status !== "completed")
					return false;
				return readX(m) !== null && readY(m) !== null;
			})
			.slice(0, 250)
			.map((m) => ({
				id: m.manga_id,
				label: m.manga_title,
				x: Number((readX(m) as number).toFixed(2)),
				y: Number((readY(m) as number).toFixed(2)),
				size: 80,
				subtitle: m.read_status,
			}));

		const xRef =
			triageX === "backlog_age_days"
				? triageAgeRef
				: triageX === "declared_chapters"
					? 50
					: triageX === "link_count"
						? 6
						: 2018;
		const yRef = triageY === "description_char_count" ? 300 : triageFitRef;

		return { points, xLabel, yLabel, xRef, yRef };
	}, [
		mangaRows,
		triageStatus,
		completedPubOnly,
		triageX,
		triageY,
		triageAgeRef,
		triageFitRef,
	]);

	return (
		<div className="space-y-6">
			<ChartControlBar
				summary={`${triageConfig.points.length} manga triage`}
				activeCount={activeFilterCount}
				isModified={isModified}
				onReset={handleReset}
			>
				<div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-5">
					<div className="space-y-1.5">
						<Label
							htmlFor="journey-demo-select"
							className="text-xs text-muted-foreground"
						>
							Đối tượng (Demographic)
						</Label>
						<Select
							value={demographicScope}
							onValueChange={setDemographicScope}
						>
							<SelectTrigger
								id="journey-demo-select"
								aria-label="Đối tượng Demographic"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{DEMO_SCOPES.map((d) => (
									<SelectItem key={d.value} value={d.value}>
										{d.label}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-1.5">
						<Label
							htmlFor="journey-metric-select"
							className="text-xs text-muted-foreground"
						>
							Độ đo theo độ dài
						</Label>
						<Select
							value={completionMetric}
							onValueChange={(v) =>
								setCompletionMetric(v as CompletionMetricKey)
							}
						>
							<SelectTrigger
								id="journey-metric-select"
								aria-label="Độ đo theo độ dài"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{(
									Object.keys(COMPLETION_METRIC_META) as CompletionMetricKey[]
								).map((k) => (
									<SelectItem key={k} value={k}>
										{COMPLETION_METRIC_META[k].label}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-1.5">
						<Label
							htmlFor="journey-triage-status"
							className="text-xs text-muted-foreground"
						>
							Trạng thái trong Triage
						</Label>
						<Select value={triageStatus} onValueChange={setTriageStatus}>
							<SelectTrigger
								id="journey-triage-status"
								aria-label="Trạng thái trong Triage"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="all">Tất cả backlog</SelectItem>
								<SelectItem value="unread">Chưa đọc (unread)</SelectItem>
								<SelectItem value="plan_to_read">
									Kế hoạch (plan_to_read)
								</SelectItem>
								<SelectItem value="on_hold">Tạm dừng (on_hold)</SelectItem>
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-2">
						<Label className="text-xs text-muted-foreground">
							Ngưỡng tuổi Triage: {triageAgeRef} ngày
						</Label>
						<Slider
							min={30}
							max={730}
							step={15}
							value={[triageAgeRef]}
							onValueChange={([v]) => setTriageAgeRef(v ?? 180)}
							aria-label="Ngưỡng tuổi backlog (ngày)"
						/>
					</div>

					<div className="space-y-2">
						<Label className="text-xs text-muted-foreground">
							Ngưỡng điểm dự đoán: {triageFitRef.toFixed(1)}
						</Label>
						<Slider
							min={5.5}
							max={9.0}
							step={0.1}
							value={[triageFitRef]}
							onValueChange={([v]) => setTriageFitRef(v ?? 7.5)}
							aria-label="Ngưỡng điểm dự đoán"
						/>
					</div>
				</div>

				<div className="mt-4 flex flex-wrap items-center gap-4 border-t border-border/60 pt-3">
					<div className="flex items-center gap-2">
						<Switch
							id="journey-completed-pub"
							checked={completedPubOnly}
							onCheckedChange={setCompletedPubOnly}
						/>
						<Label htmlFor="journey-completed-pub" className="text-xs">
							Backlog chỉ hiện series đã kết thúc phát hành
						</Label>
					</div>
				</div>
			</ChartControlBar>

			<ChartTableToggle
				title={`${metricMeta.label} theo độ dài series`}
				description="Tùy chỉnh mốc chia số chương hoặc tách riêng Oneshot ngay bên dưới."
				exportFilename="journey-series-length"
				extraActions={
					<MetricExplainer
						metricId="observed_completion_share"
						caveatCode="right_censored"
					/>
				}
				toolbarExtra={
					<>
						<div className="flex items-center gap-2">
							<Label
								htmlFor="journey-len-cuts"
								className="shrink-0 text-xs text-muted-foreground"
							>
								Mốc chương
							</Label>
							<Input
								id="journey-len-cuts"
								type="text"
								value={lengthCutpoints}
								onChange={(e) => setLengthCutpoints(e.target.value)}
								aria-label="Mốc chia số chương"
								className="h-8 w-36 text-xs tabular-nums"
							/>
						</div>
						<Button
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setLengthCutpoints("10, 25, 50, 100, 200")}
							className="h-7 px-2 text-xs"
						>
							Chi tiết
						</Button>
						<div className="flex items-center gap-2">
							<Switch
								id="journey-sep-oneshot"
								checked={separateOneshot}
								onCheckedChange={setSeparateOneshot}
							/>
							<Label htmlFor="journey-sep-oneshot" className="text-xs">
								Tách riêng Oneshot
							</Label>
						</div>
					</>
				}
				isLoading={loading}
				isEmpty={!loading && completionChartData.length === 0}
				rows={completionChartData}
				rowKey={(r) => r.bucket}
				columns={[
					{ key: "b", header: "Nhóm độ dài", render: (r) => r.bucket },
					{
						key: "c",
						header: "Đã kết thúc",
						align: "right",
						render: (r) =>
							r.completedVal !== null
								? `${r.completedVal}${metricMeta.isPct ? "%" : ""}`
								: "—",
						csvValue: (r) => r.completedVal,
					},
					{
						key: "o",
						header: "Đang xuất bản",
						align: "right",
						render: (r) =>
							r.ongoingVal !== null
								? `${r.ongoingVal}${metricMeta.isPct ? "%" : ""}`
								: "—",
						csvValue: (r) => r.ongoingVal,
					},
				]}
				chart={
					<div className="h-[360px] w-full">
						<ResponsiveContainer width="100%" height="100%">
							<BarChart
								data={completionChartData}
								margin={{ top: 16, right: 20, bottom: 24, left: 8 }}
							>
								<CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
								<XAxis
									dataKey="bucket"
									interval={0}
									angle={completionChartData.length > 5 ? -18 : 0}
									textAnchor={completionChartData.length > 5 ? "end" : "middle"}
									height={completionChartData.length > 5 ? 54 : 36}
									tickFormatter={(v: string) => formatCategoryTick(v, 18)}
									tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
								/>
								<YAxis
									unit={metricMeta.isPct ? "%" : undefined}
									domain={metricMeta.isPct ? [0, "auto"] : [0, 10]}
									tickFormatter={(v: number) => formatAxisNumber(v)}
									tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
								/>
								<Tooltip {...CHART_TOOLTIP_PROPS} cursor={CHART_BAR_CURSOR} />
								<Legend verticalAlign="bottom" />
								<Bar
									dataKey="completedVal"
									name="Đã kết thúc phát hành"
									fill="var(--chart-3)"
									radius={[6, 6, 0, 0]}
								>
									{!isCustomBins &&
										completionMetric === "observed_completion_share" && (
											<ErrorBar
												dataKey="completedErr"
												stroke="var(--foreground)"
												strokeWidth={1.5}
												width={4}
											/>
										)}
								</Bar>
								<Bar
									dataKey="ongoingVal"
									name="Đang xuất bản / Tạm dừng"
									fill="var(--chart-2)"
									radius={[6, 6, 0, 0]}
								>
									{!isCustomBins &&
										completionMetric === "observed_completion_share" && (
											<ErrorBar
												dataKey="ongoingErr"
												stroke="var(--foreground)"
												strokeWidth={1.5}
												width={4}
											/>
										)}
								</Bar>
							</BarChart>
						</ResponsiveContainer>
					</div>
				}
			/>

			<ChartTableToggle
				title="Tốc độ hoàn thành theo tháng thêm (Cohort Heatmap)"
				description="Các ô chưa đủ thời gian theo dõi hoặc mẫu < 10 được che lại bằng nền gạch chéo."
				exportFilename="journey-cohort-velocity"
				isLoading={loading}
				isEmpty={!loading && velocityRows.length === 0}
				rows={velocityRows}
				rowKey={(r) => r.mart_row_key}
				columns={[
					{ key: "m", header: "Tháng", render: (r) => r.cohort_month },
					{
						key: "w",
						header: "Mốc (ngày)",
						align: "right",
						render: (r) => r.milestone_window_days,
					},
					{
						key: "r",
						header: "Tỉ lệ hoàn thành",
						align: "right",
						render: (r) =>
							r.is_cohort_matured && r.cohort_completion_rate !== null
								? `${(r.cohort_completion_rate * 100).toFixed(1)}%`
								: "Chưa trưởng thành",
						csvValue: (r) =>
							r.is_cohort_matured ? r.cohort_completion_rate : "",
					},
					{
						key: "cov",
						header: "Audit coverage",
						align: "right",
						render: (r) =>
							r.status_event_coverage_rate !== null
								? `${(r.status_event_coverage_rate * 100).toFixed(0)}%`
								: "—",
						csvValue: (r) => r.status_event_coverage_rate,
					},
				]}
				chart={<CohortHeatmap rows={velocityRows} />}
			/>

			<div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
				<ChartTableToggle
					title="Phân bố tuổi backlog"
					description="Tùy chỉnh các mốc ngày chia cột ngay bên dưới."
					exportFilename="journey-backlog-age"
					toolbarExtra={
						<div className="flex flex-wrap items-center gap-2">
							<Label
								htmlFor="journey-age-cuts"
								className="shrink-0 text-xs text-muted-foreground"
							>
								Mốc ngày
							</Label>
							<Input
								id="journey-age-cuts"
								type="text"
								value={ageCutpoints}
								onChange={(e) => setAgeCutpoints(e.target.value)}
								aria-label="Mốc chia tuổi backlog"
								className="h-8 w-44 text-xs tabular-nums"
							/>
							<Button
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setAgeCutpoints("90, 180, 365")}
								className="h-7 px-2 text-xs"
							>
								Quý/Năm
							</Button>
						</div>
					}
					isLoading={loading}
					isEmpty={!loading && mangaRows.length === 0}
					emptyTitle="Chưa có dữ liệu tuổi backlog"
					emptyDescription="Nhấn Cập nhật dữ liệu ngay ở phía trên để sinh dữ liệu mới."
					rows={backlogHistogram}
					rowKey={(b) => b.label}
					columns={[
						{ key: "l", header: "Độ tuổi", render: (b) => b.label },
						{
							key: "u",
							header: "Chưa đọc",
							align: "right",
							render: (b) => b.unread,
						},
						{
							key: "p",
							header: "Kế hoạch",
							align: "right",
							render: (b) => b.plan,
						},
						{
							key: "h",
							header: "Tạm dừng",
							align: "right",
							render: (b) => b.hold,
						},
					]}
					chart={
						<div className="h-[340px] w-full">
							<ResponsiveContainer width="100%" height="100%">
								<BarChart
									data={backlogHistogram}
									margin={{ top: 14, right: 18, bottom: 20, left: 4 }}
								>
									<CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
									<XAxis
										dataKey="label"
										interval={0}
										angle={backlogHistogram.length > 4 ? -18 : 0}
										textAnchor={backlogHistogram.length > 4 ? "end" : "middle"}
										height={backlogHistogram.length > 4 ? 52 : 34}
										tickFormatter={(v: string) => formatCategoryTick(v, 16)}
										tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
									/>
									<YAxis
										allowDecimals={false}
										tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
									/>
									<Tooltip {...CHART_TOOLTIP_PROPS} cursor={CHART_BAR_CURSOR} />
									<Legend />
									<Bar
										dataKey="unread"
										stackId="a"
										name="Chưa đọc"
										fill="var(--chart-2)"
									/>
									<Bar
										dataKey="plan"
										stackId="a"
										name="Kế hoạch"
										fill="var(--chart-7)"
									/>
									<Bar
										dataKey="hold"
										stackId="a"
										name="Tạm dừng"
										fill="var(--chart-8)"
										radius={[6, 6, 0, 0]}
									/>
								</BarChart>
							</ResponsiveContainer>
						</div>
					}
				/>

				<ChartTableToggle
					title="Ma trận phân loại backlog (Triage)"
					description="Tùy chọn tự do biến số trục X và trục Y để phân loại backlog."
					exportFilename="journey-backlog-triage"
					toolbarExtra={
						<>
							<div className="flex items-center gap-1.5">
								<Label
									htmlFor="journey-triage-x"
									className="text-xs text-muted-foreground"
								>
									Trục X
								</Label>
								<Select
									value={triageX}
									onValueChange={(v) => setTriageX(v as TriageXKey)}
								>
									<SelectTrigger
										id="journey-triage-x"
										aria-label="Trục X triage"
										className="h-8 w-36 text-xs"
									>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="backlog_age_days">
											Tuổi backlog
										</SelectItem>
										<SelectItem value="declared_chapters">Số chương</SelectItem>
										<SelectItem value="link_count">Số liên kết</SelectItem>
										<SelectItem value="publication_year">
											Năm phát hành
										</SelectItem>
									</SelectContent>
								</Select>
							</div>
							<div className="flex items-center gap-1.5">
								<Label
									htmlFor="journey-triage-y"
									className="text-xs text-muted-foreground"
								>
									Trục Y
								</Label>
								<Select
									value={triageY}
									onValueChange={(v) => setTriageY(v as TriageYKey)}
								>
									<SelectTrigger
										id="journey-triage-y"
										aria-label="Trục Y triage"
										className="h-8 w-40 text-xs"
									>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="predicted_rating">
											Điểm dự đoán
										</SelectItem>
										<SelectItem value="external_best_score_10">
											Điểm cộng đồng
										</SelectItem>
										<SelectItem value="description_char_count">
											Độ dài mô tả
										</SelectItem>
									</SelectContent>
								</Select>
							</div>
						</>
					}
					isLoading={loading}
					isEmpty={!loading && triageConfig.points.length === 0}
					emptyTitle="Chưa có dữ liệu triage"
					emptyDescription="Thử đổi trục đo hoặc nới lỏng bộ lọc phía trên."
					rows={triageConfig.points}
					rowKey={(p) => p.id}
					columns={[
						{ key: "l", header: "Manga", render: (p) => p.label },
						{
							key: "x",
							header: triageConfig.xLabel,
							align: "right",
							render: (p) => p.x,
						},
						{
							key: "y",
							header: triageConfig.yLabel,
							align: "right",
							render: (p) => p.y.toFixed(2),
						},
					]}
					chart={
						<QuadrantScatterChart
							data={triageConfig.points}
							xLabel={triageConfig.xLabel}
							yLabel={triageConfig.yLabel}
							xRef={triageConfig.xRef}
							yRef={triageConfig.yRef}
							quadrantLabels={{
								topRight: "Đọc ngay (để lâu)",
								topLeft: "Đọc ngay",
								bottomRight: "Cân nhắc bỏ",
								bottomLeft: "Ưu tiên thấp",
							}}
							onSelect={(id) => onSelectFocus({ type: "manga", key: id })}
						/>
					}
				/>
			</div>
		</div>
	);
};
