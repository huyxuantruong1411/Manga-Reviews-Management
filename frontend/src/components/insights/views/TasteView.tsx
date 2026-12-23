import type React from "react";
import { useMemo, useState } from "react";
import {
	type ForestDatum,
	ForestPlotChart,
} from "@/components/insights/charts/ForestPlotChart";
import { QuadrantScatterChart } from "@/components/insights/charts/QuadrantScatterChart";
import { ChartControlBar } from "@/components/insights/shared/ChartControlBar";
import { ChartTableToggle } from "@/components/insights/shared/ChartTableToggle";
import { MetricExplainer } from "@/components/insights/shared/MetricExplainer";
import { ReliabilityBadge } from "@/components/insights/shared/ReliabilityBadge";
import { Badge } from "@/components/ui/badge";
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
import { recomputeTasteFromPopulation } from "@/lib/dynamicChartEngine";
import {
	isKRobustClient,
	meetsMinReliability,
	recomputeShrunkMean,
} from "@/lib/insightScoring";
import type {
	CohortScope,
	FocusTarget,
	MangaInsightProfileRow,
	MinReliability,
	TasteCalibrationRow,
} from "@/types/insights";

export interface TasteViewProps {
	loading: boolean;
	rows: TasteCalibrationRow[];
	mangaRows?: MangaInsightProfileRow[];
	isPopulationFiltered?: boolean;
	scope: CohortScope;
	minRel: MinReliability;
	fdrOnly: boolean;
	onSelectFocus: (target: FocusTarget) => void;
}

type EstimatorKey =
	| "shrunk_mean"
	| "raw_mean"
	| "median"
	| "shrunk_lift"
	| "coverage";
type SortKey = "metric_desc" | "metric_asc" | "n" | "share" | "name";
type QuadXKey = "library_share" | "rated_manga_count" | "rating_coverage_rate";
type QuadYKey = "shrunk_lift" | "raw_lift" | "rating_stddev";

const DIM_LABELS: Record<string, string> = {
	tag: "Thẻ (Tags)",
	publication_demographic: "Đối tượng (Demographic)",
	original_language: "Ngôn ngữ gốc",
	content_rating: "Phân loại nội dung",
	publication_status: "Trạng thái phát hành",
};

const TAG_SUBTYPE_LABELS: Record<string, string> = {
	all: "Mọi nhóm tag",
	genre: "Genre (Thể loại)",
	theme: "Theme (Chủ đề)",
	format: "Format (Định dạng)",
	content: "Content (Nội dung)",
	NSFW: "NSFW",
};

const ESTIMATOR_META: Record<
	EstimatorKey,
	{ label: string; bounds: [number, number]; unit?: string; explainer: string }
> = {
	shrunk_mean: {
		label: "Điểm co (Shrunk Mean)",
		bounds: [1, 10],
		explainer: "shrunk_mean_personal_rating",
	},
	raw_mean: {
		label: "Điểm TB thô (Raw Mean)",
		bounds: [1, 10],
		explainer: "shrunk_mean_personal_rating",
	},
	median: {
		label: "Trung vị (Median)",
		bounds: [1, 10],
		explainer: "shrunk_mean_personal_rating",
	},
	shrunk_lift: {
		label: "Shrunk Lift vs nền",
		bounds: [-4, 4],
		explainer: "shrunk_lift_vs_baseline",
	},
	coverage: {
		label: "Độ phủ chấm điểm (%)",
		bounds: [0, 100],
		unit: "%",
		explainer: "shrunk_mean_personal_rating",
	},
};

export const TasteView: React.FC<TasteViewProps> = ({
	loading,
	rows,
	mangaRows,
	isPopulationFiltered = false,
	scope,
	minRel,
	fdrOnly,
	onSelectFocus,
}) => {
	const [dimensionType, setDimensionType] = useState<string>("tag");
	const [tagSubtype, setTagSubtype] = useState<string>("all");
	const [estimator, setEstimator] = useState<EstimatorKey>("shrunk_mean");
	const [sortBy, setSortBy] = useState<SortKey>("metric_desc");
	const [topN, setTopN] = useState<number>(20);
	const [search, setSearch] = useState<string>("");
	const [priorK, setPriorK] = useState<number>(10);
	const [minRated, setMinRated] = useState<number>(1);
	const [showRaw, setShowRaw] = useState<boolean>(true);
	const [autoZoom, setAutoZoom] = useState<boolean>(true);
	const [robustOnly, setRobustOnly] = useState<boolean>(false);
	const [quadX, setQuadX] = useState<QuadXKey>("library_share");
	const [quadY, setQuadY] = useState<QuadYKey>("shrunk_lift");

	const isModified =
		dimensionType !== "tag" ||
		tagSubtype !== "all" ||
		estimator !== "shrunk_mean" ||
		sortBy !== "metric_desc" ||
		topN !== 20 ||
		search !== "" ||
		priorK !== 10 ||
		minRated !== 1 ||
		!showRaw ||
		!autoZoom ||
		robustOnly;

	const activeFilterCount = [
		dimensionType !== "tag",
		tagSubtype !== "all",
		search.trim() !== "",
		minRated > 1,
		robustOnly,
	].filter(Boolean).length;

	const handleReset = () => {
		setDimensionType("tag");
		setTagSubtype("all");
		setEstimator("shrunk_mean");
		setSortBy("metric_desc");
		setTopN(20);
		setSearch("");
		setPriorK(10);
		setMinRated(1);
		setShowRaw(true);
		setAutoZoom(true);
		setRobustOnly(false);
	};

	const isLiveCohort = Boolean(isPopulationFiltered && mangaRows);

	const sourceRows = useMemo(
		() =>
			isLiveCohort && mangaRows
				? recomputeTasteFromPopulation(mangaRows, rows, dimensionType, priorK)
				: rows,
		[isLiveCohort, mangaRows, rows, dimensionType, priorK],
	);

	const filtered = useMemo(() => {
		const q = search.trim().toLowerCase();
		const list = sourceRows
			.filter((r) => {
				if (!isLiveCohort && r.cohort_scope !== scope) return false;
				if (r.dimension_type !== dimensionType) return false;
				if (
					dimensionType === "tag" &&
					tagSubtype !== "all" &&
					r.dimension_subtype !== tagSubtype
				) {
					return false;
				}
				if (r.rated_manga_count < minRated) return false;
				if (!meetsMinReliability(r.reliability_status, minRel)) return false;
				if (
					fdrOnly &&
					r.metric_definition_version !== "live_cohort" &&
					dimensionType === "tag" &&
					r.fdr_q_value !== null &&
					!r.passes_fdr
				) {
					return false;
				}
				if (q && !r.dimension_value.toLowerCase().includes(q)) return false;
				return (
					r.raw_mean_personal_rating !== null && r.global_baseline_mean !== null
				);
			})
			.map((r) => {
				const shrunk = recomputeShrunkMean(
					r.raw_mean_personal_rating,
					r.rated_manga_count,
					r.global_baseline_mean,
					priorK,
				);
				const base = r.global_baseline_mean ?? 0;
				const lift = shrunk !== null ? shrunk - base : 0;
				const rawLift = (r.raw_mean_personal_rating ?? base) - base;
				const robust =
					r.is_k_robust ??
					isKRobustClient(
						r.raw_mean_personal_rating,
						r.rated_manga_count,
						r.global_baseline_mean,
					);
				const coveragePct = (r.rating_coverage_rate ?? 0) * 100;
				let primaryVal = shrunk ?? base;
				if (estimator === "raw_mean")
					primaryVal = r.raw_mean_personal_rating ?? base;
				else if (estimator === "median")
					primaryVal = r.raw_median_personal_rating ?? base;
				else if (estimator === "shrunk_lift") primaryVal = lift;
				else if (estimator === "coverage") primaryVal = coveragePct;
				return {
					row: r,
					shrunk: shrunk ?? base,
					lift,
					rawLift,
					robust,
					primaryVal,
					coveragePct,
				};
			})
			.filter((item) => (!robustOnly ? true : item.robust));

		list.sort((a, b) => {
			if (sortBy === "metric_asc") return a.primaryVal - b.primaryVal;
			if (sortBy === "n")
				return b.row.rated_manga_count - a.row.rated_manga_count;
			if (sortBy === "share")
				return (b.row.library_share ?? 0) - (a.row.library_share ?? 0);
			if (sortBy === "name")
				return a.row.dimension_value.localeCompare(b.row.dimension_value);
			return b.primaryVal - a.primaryVal;
		});
		return list;
	}, [
		sourceRows,
		isLiveCohort,
		scope,
		dimensionType,
		tagSubtype,
		minRated,
		minRel,
		fdrOnly,
		search,
		priorK,
		estimator,
		robustOnly,
		sortBy,
	]);

	const baseline = useMemo(() => {
		const rawBase = filtered[0]?.row.global_baseline_mean ?? 7.0;
		if (estimator === "shrunk_lift") return 0;
		if (estimator === "coverage") {
			if (filtered.length === 0) return 20;
			return filtered.reduce((s, f) => s + f.coveragePct, 0) / filtered.length;
		}
		return rawBase;
	}, [filtered, estimator]);

	const forestData = useMemo<ForestDatum[]>(
		() =>
			filtered
				.slice(0, topN)
				.map(({ row, shrunk, lift, robust, primaryVal }) => {
					const showCi =
						estimator === "shrunk_mean" || estimator === "raw_mean";
					const ciBase =
						estimator === "raw_mean"
							? (row.raw_mean_personal_rating ?? shrunk)
							: shrunk;
					const lo =
						showCi && row.ci95_lower !== null
							? Math.max(0, ciBase - row.ci95_lower)
							: estimator === "shrunk_lift" && row.ci95_lower !== null
								? Math.max(
										0,
										lift - (row.ci95_lower - (row.global_baseline_mean ?? 0)),
									)
								: 0;
					const hi =
						showCi && row.ci95_upper !== null
							? Math.max(0, row.ci95_upper - ciBase)
							: estimator === "shrunk_lift" && row.ci95_upper !== null
								? Math.max(
										0,
										row.ci95_upper - (row.global_baseline_mean ?? 0) - lift,
									)
								: 0;
					return {
						id: row.dimension_entity_id ?? row.dimension_value,
						label: row.dimension_value,
						estimate: primaryVal,
						raw:
							estimator === "shrunk_mean"
								? row.raw_mean_personal_rating
								: estimator === "shrunk_lift"
									? (row.raw_mean_personal_rating ?? 0) -
										(row.global_baseline_mean ?? 0)
									: undefined,
						errorLow: lo,
						errorHigh: hi,
						n: row.rated_manga_count,
						reliability: row.reliability_status,
						robust,
					};
				}),
		[filtered, topN, estimator],
	);

	const quadrantConfig = useMemo(() => {
		const getX = (f: (typeof filtered)[number]) => {
			if (quadX === "rated_manga_count") return f.row.rated_manga_count;
			if (quadX === "rating_coverage_rate") return f.coveragePct;
			return (f.row.library_share ?? 0) * 100;
		};
		const getY = (f: (typeof filtered)[number]) => {
			if (quadY === "raw_lift") return f.rawLift;
			if (quadY === "rating_stddev") return f.row.rating_stddev ?? 0;
			return f.lift;
		};

		const valid = filtered.filter((f) => {
			if (quadX === "library_share" && f.row.library_share === null)
				return false;
			if (quadY === "rating_stddev" && f.row.rating_stddev === null)
				return false;
			return true;
		});

		const xVals = valid.map(getX).sort((a, b) => a - b);
		const xRef =
			xVals.length > 0
				? Number(xVals[Math.floor(xVals.length / 2)].toFixed(2))
				: quadX === "rating_coverage_rate"
					? 25
					: quadX === "rated_manga_count"
						? 15
						: 5;
		const yRef = quadY === "rating_stddev" ? 1.2 : 0;

		const xLabel =
			quadX === "rated_manga_count"
				? "Số manga đã chấm (n)"
				: quadX === "rating_coverage_rate"
					? "Độ phủ chấm điểm (%)"
					: "Tỉ trọng thư viện (%)";
		const yLabel =
			quadY === "raw_lift"
				? "Raw Lift vs nền"
				: quadY === "rating_stddev"
					? "Độ lệch chuẩn điểm (σ)"
					: "Shrunk Lift vs nền";

		const quadrantLabels =
			quadY === "rating_stddev"
				? {
						topRight: "Phổ biến, ý kiến phân hóa",
						topLeft: "Nhỏ, ý kiến phân hóa",
						bottomRight: "Phổ biến, nhất quán",
						bottomLeft: "Nhỏ, nhất quán",
					}
				: {
						topRight: "Cốt lõi",
						topLeft: "Viên ngọc ẩn",
						bottomRight: "Sưu tầm thừa",
						bottomLeft: "Ít hợp",
					};

		const points = valid.map((f) => ({
			id: f.row.dimension_entity_id ?? f.row.dimension_value,
			label: f.row.dimension_value,
			x: Number(getX(f).toFixed(2)),
			y: Number(getY(f).toFixed(2)),
			size: f.row.rated_manga_count,
			subtitle: `n=${f.row.rated_manga_count}`,
		}));

		return { points, xRef, yRef, xLabel, yLabel, quadrantLabels };
	}, [filtered, quadX, quadY]);

	const estMeta = ESTIMATOR_META[estimator];
	const handleSelect = (id: string) => {
		if (dimensionType === "tag") {
			onSelectFocus({ type: "tag", key: id });
		}
	};

	return (
		<div className="space-y-6">
			<ChartControlBar
				summary={`${filtered.length} nhóm`}
				activeCount={activeFilterCount}
				isModified={isModified}
				onReset={handleReset}
			>
				<div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
					<div className="space-y-1.5">
						<Label
							htmlFor="taste-dim-select"
							className="text-xs text-muted-foreground"
						>
							Chiều phân tích
						</Label>
						<Select value={dimensionType} onValueChange={setDimensionType}>
							<SelectTrigger
								id="taste-dim-select"
								aria-label="Chiều phân tích"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{Object.entries(DIM_LABELS).map(([k, lbl]) => (
									<SelectItem key={k} value={k}>
										{lbl}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>

					{dimensionType === "tag" && (
						<div className="space-y-1.5">
							<Label
								htmlFor="taste-subtype-select"
								className="text-xs text-muted-foreground"
							>
								Nhóm tag
							</Label>
							<Select value={tagSubtype} onValueChange={setTagSubtype}>
								<SelectTrigger
									id="taste-subtype-select"
									aria-label="Nhóm tag"
									className="h-9 text-xs"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{Object.entries(TAG_SUBTYPE_LABELS).map(([k, lbl]) => (
										<SelectItem key={k} value={k}>
											{lbl}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
					)}

					<div className="space-y-1.5">
						<Label
							htmlFor="taste-estimator-select"
							className="flex items-center gap-1 text-xs text-muted-foreground"
						>
							<span>Độ đo lường</span>
							<MetricExplainer metricId={estMeta.explainer} />
						</Label>
						<Select
							value={estimator}
							onValueChange={(v) => setEstimator(v as EstimatorKey)}
						>
							<SelectTrigger
								id="taste-estimator-select"
								aria-label="Độ đo lường"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{(Object.keys(ESTIMATOR_META) as EstimatorKey[]).map((k) => (
									<SelectItem key={k} value={k}>
										{ESTIMATOR_META[k].label}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-1.5">
						<Label
							htmlFor="taste-sort-select"
							className="text-xs text-muted-foreground"
						>
							Sắp xếp
						</Label>
						<Select
							value={sortBy}
							onValueChange={(v) => setSortBy(v as SortKey)}
						>
							<SelectTrigger
								id="taste-sort-select"
								aria-label="Sắp xếp"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="metric_desc">Độ đo Cao → Thấp</SelectItem>
								<SelectItem value="metric_asc">Độ đo Thấp → Cao</SelectItem>
								<SelectItem value="n">Cỡ mẫu (n) giảm dần</SelectItem>
								<SelectItem value="share">Tỉ trọng thư viện</SelectItem>
								<SelectItem value="name">Tên A → Z</SelectItem>
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-1.5">
						<Label
							htmlFor="taste-topn-select"
							className="text-xs text-muted-foreground"
						>
							Số mục hiển thị
						</Label>
						<Select
							value={String(topN)}
							onValueChange={(v) => setTopN(Number(v))}
						>
							<SelectTrigger
								id="taste-topn-select"
								aria-label="Số mục hiển thị"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{[10, 20, 30, 50].map((n) => (
									<SelectItem key={n} value={String(n)}>
										Top {n}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-1.5">
						<Label
							htmlFor="taste-search-input"
							className="text-xs text-muted-foreground"
						>
							Tìm nhanh nhóm
						</Label>
						<Input
							id="taste-search-input"
							type="search"
							value={search}
							onChange={(e) => setSearch(e.target.value)}
							placeholder="Ví dụ: Psychological, Seinen..."
							aria-label="Tìm nhóm phân tích"
							className="h-9 text-xs"
						/>
					</div>

					<div className="space-y-2">
						<div className="flex items-center justify-between text-xs">
							<Label className="text-muted-foreground">
								Độ thận trọng k = {priorK}
							</Label>
							<Badge variant="outline" className="tabular-nums">
								{filtered.filter((f) => f.robust).length} robust
							</Badge>
						</div>
						<Slider
							min={0}
							max={30}
							step={1}
							value={[priorK]}
							onValueChange={([val]) => setPriorK(val ?? 10)}
							aria-label="Độ thận trọng thống kê k"
						/>
					</div>

					<div className="space-y-2">
						<Label className="text-xs text-muted-foreground">
							Cỡ mẫu tối thiểu: n ≥ {minRated}
						</Label>
						<Slider
							min={1}
							max={30}
							step={1}
							value={[minRated]}
							onValueChange={([val]) => setMinRated(val ?? 1)}
							aria-label="Cỡ mẫu tối thiểu"
						/>
					</div>
				</div>

				<div className="mt-4 flex flex-wrap items-center gap-5 border-t border-border/60 pt-3">
					<div className="flex items-center gap-2">
						<Switch
							id="taste-show-raw"
							checked={showRaw}
							onCheckedChange={setShowRaw}
						/>
						<Label htmlFor="taste-show-raw" className="text-xs">
							Hiện Raw đối chiếu
						</Label>
					</div>
					<div className="flex items-center gap-2">
						<Switch
							id="taste-auto-zoom"
							checked={autoZoom}
							onCheckedChange={setAutoZoom}
						/>
						<Label htmlFor="taste-auto-zoom" className="text-xs">
							Tự phóng to trục X
						</Label>
					</div>
					<div className="flex items-center gap-2">
						<Switch
							id="taste-robust-only"
							checked={robustOnly}
							onCheckedChange={setRobustOnly}
						/>
						<Label htmlFor="taste-robust-only" className="text-xs">
							Chỉ tín hiệu ổn định (k-robust)
						</Label>
					</div>
				</div>
			</ChartControlBar>

			<ChartTableToggle
				title={`Forest Plot — ${estMeta.label}`}
				description="So sánh nhóm với baseline toàn thư viện. Bấm vào điểm (với chiều Thẻ) để mở chi tiết."
				exportFilename="taste-calibration"
				extraActions={
					isLiveCohort && mangaRows ? (
						<Badge variant="secondary" className="text-xs tabular-nums">
							Tính trực tiếp trên {mangaRows.length} manga đã lọc
						</Badge>
					) : undefined
				}
				isLoading={loading}
				isEmpty={!loading && forestData.length === 0}
				emptyTitle="Không có nhóm nào đạt ngưỡng lọc"
				emptyDescription="Thử tắt lọc FDR, hạ cỡ mẫu tối thiểu hoặc xóa từ khóa tìm kiếm."
				rows={filtered}
				rowKey={(item) => item.row.mart_row_key}
				columns={[
					{
						key: "label",
						header: "Nhóm",
						render: (i) => i.row.dimension_value,
						csvValue: (i) => i.row.dimension_value,
					},
					{
						key: "n",
						header: "Đã chấm",
						align: "right",
						render: (i) => i.row.rated_manga_count,
						csvValue: (i) => i.row.rated_manga_count,
					},
					{
						key: "cov",
						header: "Độ phủ",
						align: "right",
						render: (i) => `${i.coveragePct.toFixed(0)}%`,
						csvValue: (i) => Number(i.coveragePct.toFixed(1)),
					},
					{
						key: "raw",
						header: "Raw",
						align: "right",
						render: (i) => i.row.raw_mean_personal_rating?.toFixed(2) ?? "—",
						csvValue: (i) => i.row.raw_mean_personal_rating,
					},
					{
						key: "shrunk",
						header: `Shrunk (k=${priorK})`,
						align: "right",
						render: (i) => i.shrunk.toFixed(2),
						csvValue: (i) => Number(i.shrunk.toFixed(3)),
					},
					{
						key: "lift",
						header: "Lift",
						align: "right",
						render: (i) => `${i.lift >= 0 ? "+" : ""}${i.lift.toFixed(2)}`,
						csvValue: (i) => Number(i.lift.toFixed(3)),
					},
					{
						key: "fdr",
						header: "FDR q",
						align: "right",
						render: (i) => i.row.fdr_q_value?.toFixed(3) ?? "—",
						csvValue: (i) => i.row.fdr_q_value,
					},
					{
						key: "rel",
						header: "Tin cậy",
						render: (i) => (
							<ReliabilityBadge status={i.row.reliability_status} />
						),
						csvValue: (i) => i.row.reliability_status,
					},
				]}
				chart={
					<ForestPlotChart
						data={forestData}
						baseline={baseline}
						showRaw={
							showRaw &&
							(estimator === "shrunk_mean" || estimator === "shrunk_lift")
						}
						showErrorBars={
							estimator === "shrunk_mean" ||
							estimator === "raw_mean" ||
							estimator === "shrunk_lift"
						}
						autoZoom={autoZoom}
						domainBounds={estMeta.bounds}
						metricLabel={estMeta.label}
						secondaryLabel={
							estimator === "shrunk_lift" ? "Raw Lift" : "Raw Mean"
						}
						valueUnit={estMeta.unit}
						onSelect={handleSelect}
					/>
				}
			/>

			<ChartTableToggle
				title="Góc phần tư tùy chỉnh (Quadrant Explorer)"
				description="Tự đổi trục X và Y để khám phá viên ngọc ẩn, nhóm sưu tầm thừa hoặc nhóm phân hóa."
				exportFilename="taste-quadrant"
				isLoading={loading}
				isEmpty={!loading && quadrantConfig.points.length === 0}
				emptyTitle="Chưa có dữ liệu góc phần tư"
				emptyDescription="Thử đổi trục đo hoặc nới lỏng bộ lọc phía trên."
				rows={quadrantConfig.points}
				rowKey={(p) => p.id}
				toolbarExtra={
					<>
						<div className="flex items-center gap-2">
							<Label
								htmlFor="taste-quad-x"
								className="shrink-0 text-xs text-muted-foreground"
							>
								Trục X
							</Label>
							<Select
								value={quadX}
								onValueChange={(v) => setQuadX(v as QuadXKey)}
							>
								<SelectTrigger
									id="taste-quad-x"
									aria-label="Trục X góc phần tư"
									className="h-8 w-44 text-xs"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="library_share">
										Tỉ trọng thư viện (%)
									</SelectItem>
									<SelectItem value="rated_manga_count">
										Số manga đã chấm (n)
									</SelectItem>
									<SelectItem value="rating_coverage_rate">
										Độ phủ chấm điểm (%)
									</SelectItem>
								</SelectContent>
							</Select>
						</div>
						<div className="flex items-center gap-2">
							<Label
								htmlFor="taste-quad-y"
								className="shrink-0 text-xs text-muted-foreground"
							>
								Trục Y
							</Label>
							<Select
								value={quadY}
								onValueChange={(v) => setQuadY(v as QuadYKey)}
							>
								<SelectTrigger
									id="taste-quad-y"
									aria-label="Trục Y góc phần tư"
									className="h-8 w-44 text-xs"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="shrunk_lift">
										Shrunk Lift vs nền
									</SelectItem>
									<SelectItem value="raw_lift">Raw Lift vs nền</SelectItem>
									<SelectItem value="rating_stddev">
										Độ lệch chuẩn (σ)
									</SelectItem>
								</SelectContent>
							</Select>
						</div>
					</>
				}
				columns={[
					{ key: "label", header: "Nhóm", render: (p) => p.label },
					{
						key: "x",
						header: quadrantConfig.xLabel,
						align: "right",
						render: (p) => p.x.toFixed(2),
					},
					{
						key: "y",
						header: quadrantConfig.yLabel,
						align: "right",
						render: (p) => p.y.toFixed(2),
					},
					{ key: "size", header: "n", align: "right", render: (p) => p.size },
				]}
				chart={
					<QuadrantScatterChart
						data={quadrantConfig.points}
						xLabel={quadrantConfig.xLabel}
						yLabel={quadrantConfig.yLabel}
						xRef={quadrantConfig.xRef}
						yRef={quadrantConfig.yRef}
						quadrantLabels={quadrantConfig.quadrantLabels}
						onSelect={handleSelect}
					/>
				}
			/>
		</div>
	);
};
