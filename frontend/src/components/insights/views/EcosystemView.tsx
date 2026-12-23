import { Activity, BookMarked, Globe2, Layers } from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import {
	Bar,
	BarChart,
	CartesianGrid,
	ComposedChart,
	Legend,
	Line,
	ReferenceLine,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import {
	CHART_BAR_CURSOR,
	CHART_TOOLTIP_PROPS,
} from "@/components/analytics/chartTheme";
import { BinningConfigBar } from "@/components/insights/shared/BinningConfigBar";
import { ChartControlBar } from "@/components/insights/shared/ChartControlBar";
import { ChartTableToggle } from "@/components/insights/shared/ChartTableToggle";
import { MetricExplainer } from "@/components/insights/shared/MetricExplainer";
import { ReliabilityBadge } from "@/components/insights/shared/ReliabilityBadge";
import { DataState } from "@/components/patterns/DataState";
import { StatCard } from "@/components/patterns/StatCard";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import {
	computeNiceDomain,
	formatAxisNumber,
	formatCategoryTick,
	getHorizontalBarChartHeight,
} from "@/lib/chartFormatters";
import {
	AXIS_PRESETS,
	aggregateBinnedSeries,
	CHART_METRIC_META,
	type ChartMetricKey,
	type DynamicAxisKey,
	parseCustomCutpoints,
} from "@/lib/dynamicChartEngine";
import type {
	EcosystemFormatRow,
	MangaInsightProfileRow,
	ReliabilityStatus,
} from "@/types/insights";

export interface EcosystemViewProps {
	loading: boolean;
	isLegacyRelease: boolean;
	rows: EcosystemFormatRow[];
	mangaRows: MangaInsightProfileRow[];
	isPopulationFiltered?: boolean;
}

type RatingMetricKey = "raw" | "shrunk" | "lift";
type ArchetypeMetricKey = "rating" | "completed_share" | "manga_count";
type ProminenceAxisKey =
	| "link_count"
	| "alt_title_count"
	| "description_char_count"
	| "publication_year";
type PlatformGroupKey =
	| "all"
	| "official"
	| "commercial_jp"
	| "tracker"
	| "reader";

const PRIMARY_ALLOWED_AXES: DynamicAxisKey[] = [
	"declared_chapters",
	"link_count",
	"alt_title_count",
	"description_char_count",
	"publication_year",
	"backlog_age_days",
	"review_total_words",
	"publication_demographic",
	"original_language",
	"publication_status",
	"taste_archetype",
];

function fmtPct(v: number | null | undefined, digits = 1): string {
	if (v === null || v === undefined || !Number.isFinite(v)) return "—";
	return `${(v * 100).toFixed(digits)}%`;
}

function fmtNum(v: number | null | undefined, digits = 2): string {
	if (v === null || v === undefined || !Number.isFinite(v)) return "—";
	return v.toFixed(digits);
}

function extractRatingMetric(
	r: EcosystemFormatRow,
	metric: RatingMetricKey,
): number | null {
	if (metric === "shrunk") return r.shrunk_mean_rating;
	if (metric === "lift") return r.shrunk_lift_vs_baseline;
	return r.avg_personal_rating;
}

function getAdaptiveYDomain(
	metric: ChartMetricKey,
	values: Array<number | null | undefined>,
	isBar: boolean,
): [number | "auto", number | "auto"] {
	const meta = CHART_METRIC_META[metric];
	if (meta.isPct) return [0, 100];
	const nums = values.filter(
		(v): v is number => v !== null && v !== undefined && Number.isFinite(v),
	);
	if (meta.isLift) {
		return nums.length > 0
			? computeNiceDomain([0, ...nums], [-4, 4])
			: [-2, 2.5];
	}
	if (meta.isRating) {
		if (isBar) return [0, 10];
		const minV = nums.length > 0 ? Math.min(...nums) : 5;
		return [minV < 5 ? Math.max(0, Math.floor(minV)) : 5, 10];
	}
	return [0, "auto"];
}

function getSeriesMetricDomain(
	ratingMetric: RatingMetricKey,
	values: Array<number | null | undefined>,
	isBar: boolean,
): [number, number] {
	const nums = values.filter(
		(v): v is number => v !== null && v !== undefined && Number.isFinite(v),
	);
	if (ratingMetric === "lift") {
		return nums.length > 0
			? computeNiceDomain([0, ...nums], [-4, 4])
			: [-2, 2.5];
	}
	if (isBar) return [0, 10];
	const minV = nums.length > 0 ? Math.min(...nums) : 5;
	return [minV < 5 ? Math.max(0, Math.floor(minV)) : 5, 10];
}

const RATING_METRIC_LABELS: Record<RatingMetricKey, string> = {
	raw: "Điểm TB thô",
	shrunk: "Điểm co (Shrunk k=10)",
	lift: "Shrunk Lift vs nền",
};

export const EcosystemView: React.FC<EcosystemViewProps> = ({
	loading,
	isLegacyRelease,
	rows,
	mangaRows,
	isPopulationFiltered = false,
}) => {
	// Primary dynamic chart controls (from user request: arbitrary X-axis & binning!)
	const [primaryAxis, setPrimaryAxis] =
		useState<DynamicAxisKey>("declared_chapters");
	const [primaryCutpoints, setPrimaryCutpoints] =
		useState<string>("15, 50, 150");
	const [primaryBarMetric, setPrimaryBarMetric] =
		useState<ChartMetricKey>("completedPct");
	const [primaryLineMetric, setPrimaryLineMetric] = useState<
		ChartMetricKey | "none"
	>("avgRating");
	const [separateOneshot, setSeparateOneshot] = useState<boolean>(true);
	const [includeMissingLength, setIncludeMissingLength] =
		useState<boolean>(false);

	// Secondary Ecosystem controls
	const [ratingMetric, setRatingMetric] = useState<RatingMetricKey>("raw");
	const [archetypeMetric, setArchetypeMetric] =
		useState<ArchetypeMetricKey>("rating");
	const [prominenceAxis, setProminenceAxis] =
		useState<ProminenceAxisKey>("link_count");
	const [prominenceCutpoints, setProminenceCutpoints] =
		useState<string>("3, 6, 9");
	const [platformGroup, setPlatformGroup] = useState<PlatformGroupKey>("all");
	const [minRated, setMinRated] = useState<number>(0);

	const isModified =
		primaryAxis !== "declared_chapters" ||
		primaryCutpoints !== "15, 50, 150" ||
		primaryBarMetric !== "completedPct" ||
		primaryLineMetric !== "avgRating" ||
		!separateOneshot ||
		ratingMetric !== "raw" ||
		archetypeMetric !== "rating" ||
		prominenceAxis !== "link_count" ||
		prominenceCutpoints !== "3, 6, 9" ||
		platformGroup !== "all" ||
		minRated !== 0 ||
		includeMissingLength;

	const activeFilterCount = [
		primaryAxis !== "declared_chapters",
		primaryCutpoints !== "15, 50, 150",
		platformGroup !== "all",
		minRated > 0,
		includeMissingLength,
	].filter(Boolean).length;

	const handleReset = () => {
		setPrimaryAxis("declared_chapters");
		setPrimaryCutpoints("15, 50, 150");
		setPrimaryBarMetric("completedPct");
		setPrimaryLineMetric("avgRating");
		setSeparateOneshot(true);
		setIncludeMissingLength(false);
		setRatingMetric("raw");
		setArchetypeMetric("rating");
		setProminenceAxis("link_count");
		setProminenceCutpoints("3, 6, 9");
		setPlatformGroup("all");
		setMinRated(0);
	};

	const activeMetricLabel = RATING_METRIC_LABELS[ratingMetric];
	const hasMangaRows = mangaRows.length > 0;

	const dynamicPrimaryBins = useMemo(() => {
		if (!hasMangaRows) return [];
		const parsed = parseCustomCutpoints(primaryCutpoints);
		return aggregateBinnedSeries(mangaRows, {
			axis: primaryAxis,
			cutpoints: parsed,
			separateOneshot,
			includeMissing: includeMissingLength,
			shrinkageK: 10,
		}).filter((b) => b.ratedCount >= minRated);
	}, [
		hasMangaRows,
		mangaRows,
		primaryAxis,
		primaryCutpoints,
		separateOneshot,
		includeMissingLength,
		minRated,
	]);

	const grouped = useMemo(() => {
		const mapEcoRow = (r: EcosystemFormatRow) => {
			const val = extractRatingMetric(r, ratingMetric);
			return {
				...r,
				completedPct:
					r.completed_share !== null
						? Number((r.completed_share * 100).toFixed(1))
						: 0,
				metricValueRounded: val !== null ? Number(val.toFixed(2)) : null,
			};
		};

		// Dynamic Archetypes computed directly from filtered mangaRows when available
		interface ArchetypeDisplayRow {
			mart_row_key: string;
			facet_label: string;
			manga_count: number;
			rated_count: number;
			library_share: number | null;
			completed_share: number | null;
			metricValueRounded: number | null;
			reliability_status: ReliabilityStatus;
			archChartVal: number;
		}
		const archetypes: ArchetypeDisplayRow[] = hasMangaRows
			? aggregateBinnedSeries(mangaRows, {
					axis: "taste_archetype",
					shrinkageK: 10,
				})
					.filter((b) => b.ratedCount >= minRated)
					.map((b) => {
						const metricVal =
							ratingMetric === "shrunk"
								? b.shrunkMean
								: ratingMetric === "lift"
									? b.shrunkLift
									: b.avgRating;
						const archChartVal =
							archetypeMetric === "completed_share"
								? b.completedPct
								: archetypeMetric === "manga_count"
									? b.mangaCount
									: (metricVal ?? 0);
						return {
							mart_row_key: `archetype:${b.key}`,
							facet_label: b.label,
							manga_count: b.mangaCount,
							rated_count: b.ratedCount,
							library_share:
								mangaRows.length > 0 ? b.mangaCount / mangaRows.length : 0,
							completed_share:
								b.mangaCount > 0 ? b.completedCount / b.mangaCount : 0,
							metricValueRounded: metricVal,
							reliability_status: b.reliability,
							archChartVal,
						};
					})
					.sort((a, b) => b.archChartVal - a.archChartVal)
			: rows
					.filter(
						(r) =>
							r.facet_type === "taste_archetype" && r.rated_count >= minRated,
					)
					.map((r) => {
						const mapped = mapEcoRow(r);
						const archChartVal =
							archetypeMetric === "completed_share"
								? mapped.completedPct
								: archetypeMetric === "manga_count"
									? r.manga_count
									: (mapped.metricValueRounded ?? 0);
						return {
							mart_row_key: mapped.mart_row_key,
							facet_label: mapped.facet_label,
							manga_count: mapped.manga_count,
							rated_count: mapped.rated_count,
							library_share: mapped.library_share,
							completed_share: mapped.completed_share,
							metricValueRounded: mapped.metricValueRounded,
							reliability_status: mapped.reliability_status,
							archChartVal,
						};
					})
					.sort((a, b) => b.archChartVal - a.archChartVal);

		// Dynamic Prominence buckets with custom cutpoints
		interface PromBinDisplayRow {
			mart_row_key: string;
			facet_label: string;
			manga_count: number;
			completedPct: number;
			completed_share: number | null;
			metricValueRounded: number | null;
		}
		const promBins: PromBinDisplayRow[] = hasMangaRows
			? aggregateBinnedSeries(mangaRows, {
					axis: prominenceAxis,
					cutpoints: parseCustomCutpoints(prominenceCutpoints),
					includeMissing: false,
					shrinkageK: 10,
				})
					.filter((b) => b.ratedCount >= minRated)
					.map((b) => ({
						mart_row_key: `prom:${b.key}`,
						facet_label: b.label,
						manga_count: b.mangaCount,
						completedPct: b.completedPct,
						completed_share:
							b.mangaCount > 0 ? b.completedCount / b.mangaCount : 0,
						metricValueRounded:
							ratingMetric === "shrunk"
								? b.shrunkMean
								: ratingMetric === "lift"
									? b.shrunkLift
									: b.avgRating,
					}))
			: rows
					.filter(
						(r) =>
							r.facet_type ===
								(prominenceAxis === "alt_title_count"
									? "prominence_alts_bucket"
									: "prominence_links_bucket") && r.rated_count >= minRated,
					)
					.sort((a, b) => a.facet_order - b.facet_order)
					.map((r) => {
						const mapped = mapEcoRow(r);
						return {
							mart_row_key: mapped.mart_row_key,
							facet_label: mapped.facet_label,
							manga_count: mapped.manga_count,
							completedPct: mapped.completedPct,
							completed_share: mapped.completed_share,
							metricValueRounded: mapped.metricValueRounded,
						};
					});

		const platforms = rows
			.filter((r) => {
				if (r.facet_type !== "platform_link") return false;
				if (platformGroup !== "all" && r.secondary_group !== platformGroup)
					return false;
				return r.rated_count >= minRated;
			})
			.sort((a, b) => b.manga_count - a.manga_count)
			.map(mapEcoRow);

		const formatTags = rows
			.filter((r) => r.facet_type === "format_tag" && r.rated_count >= minRated)
			.map(mapEcoRow)
			.sort(
				(a, b) => (b.metricValueRounded ?? -99) - (a.metricValueRounded ?? -99),
			);

		const ratingHistory = rows.filter(
			(r) =>
				r.facet_type === "behavioral_dynamics" &&
				r.secondary_group === "rating_history",
		);
		const reviewDepth = rows.filter(
			(r) =>
				r.facet_type === "behavioral_dynamics" &&
				r.secondary_group === "review_depth",
		);

		const oneshot = rows.find(
			(r) =>
				r.facet_type === "length_oneshot_separated" &&
				r.facet_key === "00_oneshot",
		);
		const epic = rows.find(
			(r) =>
				r.facet_type === "length_oneshot_separated" &&
				r.facet_key === "04_151_plus",
		);
		const officialEn = rows.find(
			(r) =>
				r.facet_type === "platform_link" && r.facet_key === "official_english",
		);
		const multiRev = reviewDepth.find((r) => r.facet_key === "multi_review");

		return {
			archetypes,
			platforms,
			promBins,
			formatTags,
			ratingHistory,
			reviewDepth,
			oneshot,
			epic,
			officialEn,
			multiRev,
		};
	}, [
		rows,
		mangaRows,
		hasMangaRows,
		ratingMetric,
		archetypeMetric,
		prominenceAxis,
		prominenceCutpoints,
		platformGroup,
		minRated,
	]);

	if (isLegacyRelease && rows.length === 0 && !hasMangaRows) {
		return (
			<Card>
				<CardContent className="flex flex-col items-center gap-2 py-12 text-center">
					<Layers className="size-8 text-muted-foreground" />
					<p className="font-heading text-base font-bold">
						Cần snapshot v2.0 để xem Hệ sinh thái & Format
					</p>
					<p className="max-w-lg text-xs text-muted-foreground">
						Nhấn nút <strong>Cập nhật dữ liệu ngay</strong> ở phía trên để tự
						động xây dựng dữ liệu mới nhất.
					</p>
				</CardContent>
			</Card>
		);
	}

	const barMeta = CHART_METRIC_META[primaryBarMetric];
	const lineMeta =
		primaryLineMetric !== "none" ? CHART_METRIC_META[primaryLineMetric] : null;
	const barDomain = getAdaptiveYDomain(
		primaryBarMetric,
		dynamicPrimaryBins.map((b) => b[primaryBarMetric]),
		true,
	);
	const lineDomain = lineMeta
		? getAdaptiveYDomain(
				lineMeta.key,
				dynamicPrimaryBins.map((b) => b[lineMeta.key]),
				false,
			)
		: undefined;

	const archetypeBarName =
		archetypeMetric === "completed_share"
			? "Tỉ lệ hoàn thành (%)"
			: archetypeMetric === "manga_count"
				? "Số manga"
				: activeMetricLabel;
	const archetypeDomain: [number | "auto", number | "auto"] =
		archetypeMetric === "completed_share"
			? [0, 100]
			: archetypeMetric === "manga_count"
				? [0, "auto"]
				: getSeriesMetricDomain(
						ratingMetric,
						grouped.archetypes.map((a) => a.metricValueRounded),
						true,
					);
	const promLineDomain = getSeriesMetricDomain(
		ratingMetric,
		grouped.promBins.map((b) => b.metricValueRounded),
		false,
	);
	const formatTagDomain = getSeriesMetricDomain(
		ratingMetric,
		grouped.formatTags.map((f) => f.metricValueRounded),
		true,
	);
	const visiblePlatforms = grouped.platforms.slice(0, 12);

	return (
		<DataState
			isLoading={loading}
			isEmpty={!loading && rows.length === 0 && !hasMangaRows}
			emptyTitle="Chưa có dữ liệu Hệ sinh thái & Format"
			emptyDescription="Nhấn nút Cập nhật dữ liệu ngay ở phía trên để tạo dữ liệu phân tích đa diện."
		>
			<div className="space-y-6">
				<ChartControlBar
					summary={`${dynamicPrimaryBins.length} nhóm trục X`}
					activeCount={activeFilterCount}
					isModified={isModified}
					onReset={handleReset}
				>
					<div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
						<div className="space-y-1.5">
							<Label
								htmlFor="eco-rating-metric"
								className="text-xs text-muted-foreground"
							>
								Độ đo điểm (các biểu đồ phụ)
							</Label>
							<Select
								value={ratingMetric}
								onValueChange={(v) => setRatingMetric(v as RatingMetricKey)}
							>
								<SelectTrigger
									id="eco-rating-metric"
									aria-label="Độ đo điểm hiển thị"
									className="h-9 text-xs"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="raw">Điểm TB thô</SelectItem>
									<SelectItem value="shrunk">Điểm co (Shrunk k=10)</SelectItem>
									<SelectItem value="lift">Shrunk Lift vs nền</SelectItem>
								</SelectContent>
							</Select>
						</div>

						<div className="space-y-1.5">
							<Label
								htmlFor="eco-archetype-metric"
								className="text-xs text-muted-foreground"
							>
								Độ đo biểu đồ Archetype
							</Label>
							<Select
								value={archetypeMetric}
								onValueChange={(v) =>
									setArchetypeMetric(v as ArchetypeMetricKey)
								}
							>
								<SelectTrigger
									id="eco-archetype-metric"
									aria-label="Độ đo biểu đồ Archetype"
									className="h-9 text-xs"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="rating">Theo độ đo điểm</SelectItem>
									<SelectItem value="completed_share">
										Tỉ lệ hoàn thành (%)
									</SelectItem>
									<SelectItem value="manga_count">Số manga</SelectItem>
								</SelectContent>
							</Select>
						</div>

						<div className="space-y-1.5">
							<Label
								htmlFor="eco-platform-group"
								className="text-xs text-muted-foreground"
							>
								Nhóm nền tảng
							</Label>
							<Select
								value={platformGroup}
								onValueChange={(v) => setPlatformGroup(v as PlatformGroupKey)}
							>
								<SelectTrigger
									id="eco-platform-group"
									aria-label="Nhóm nền tảng"
									className="h-9 text-xs"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="all">Tất cả nhóm</SelectItem>
									<SelectItem value="official">Official</SelectItem>
									<SelectItem value="commercial_jp">Commercial JP</SelectItem>
									<SelectItem value="tracker">Tracker</SelectItem>
									<SelectItem value="reader">Reader</SelectItem>
								</SelectContent>
							</Select>
						</div>

						<div className="space-y-2">
							<Label className="text-xs text-muted-foreground">
								Đã chấm tối thiểu: n ≥ {minRated}
							</Label>
							<Slider
								min={0}
								max={50}
								step={5}
								value={[minRated]}
								onValueChange={([v]) => setMinRated(v ?? 0)}
								aria-label="Số manga đã chấm tối thiểu"
							/>
						</div>
					</div>
				</ChartControlBar>

				{/* 4 Hero Summary Cards */}
				<div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
					<StatCard
						label="Oneshot (tách riêng)"
						value={
							grouped.oneshot
								? fmtNum(extractRatingMetric(grouped.oneshot, ratingMetric))
								: "—"
						}
						hint={
							grouped.oneshot
								? `${grouped.oneshot.manga_count} bộ · ${fmtPct(grouped.oneshot.completed_share, 0)} đã xong`
								: "Chưa có dữ liệu"
						}
						accent="default"
						icon={<BookMarked className="size-5" />}
					/>
					<StatCard
						label="Series dài 151+ ch"
						value={
							grouped.epic
								? fmtNum(extractRatingMetric(grouped.epic, ratingMetric))
								: "—"
						}
						hint={
							grouped.epic
								? `${grouped.epic.manga_count} bộ · ${fmtPct(grouped.epic.completed_share, 0)} đã xong`
								: "Chưa có dữ liệu"
						}
						accent="primary"
						icon={<Layers className="size-5" />}
					/>
					<StatCard
						label="Có Official English"
						value={
							grouped.officialEn
								? fmtNum(extractRatingMetric(grouped.officialEn, ratingMetric))
								: "—"
						}
						hint={
							grouped.officialEn
								? `${grouped.officialEn.manga_count} bộ · ${fmtPct(grouped.officialEn.completed_share, 0)} đã xong`
								: "Chưa có dữ liệu"
						}
						accent="info"
						icon={<Globe2 className="size-5" />}
					/>
					<StatCard
						label="Đa review (2+)"
						value={
							grouped.multiRev
								? `${Math.round(grouped.multiRev.metric_value ?? 0)} từ`
								: "—"
						}
						hint={
							grouped.multiRev
								? `${grouped.multiRev.manga_count} bộ · TB ${fmtNum(grouped.multiRev.avg_personal_rating)}/10`
								: "Chưa có dữ liệu"
						}
						accent="warning"
						icon={<Activity className="size-5" />}
					/>
				</div>

				{/* Primary Dynamic Chart: Arbitrary X-axis, custom cutpoints & Y metrics */}
				<ChartTableToggle
					title="Nghịch lý Công sức – Chất lượng (tách riêng Oneshot)"
					description={`Tự chọn trục X (${AXIS_PRESETS[primaryAxis].label}), mốc chia khoảng và 2 độ đo trên biểu đồ — đang tính trực tiếp trên ${mangaRows.length} manga.`}
					exportFilename="ecosystem-effort-quality"
					extraActions={
						<MetricExplainer
							metricId="observed_completion_share"
							caveatCode="right_censored"
						/>
					}
					toolbarExtra={
						<BinningConfigBar
							idPrefix="eco-primary"
							axis={primaryAxis}
							allowedAxes={PRIMARY_ALLOWED_AXES}
							onAxisChange={setPrimaryAxis}
							cutpointsText={primaryCutpoints}
							onCutpointsChange={setPrimaryCutpoints}
							barMetric={primaryBarMetric}
							onBarMetricChange={setPrimaryBarMetric}
							lineMetric={primaryLineMetric}
							onLineMetricChange={setPrimaryLineMetric}
							separateOneshot={separateOneshot}
							onSeparateOneshotChange={setSeparateOneshot}
							includeMissing={includeMissingLength}
							onIncludeMissingChange={setIncludeMissingLength}
						/>
					}
					isLoading={loading}
					isEmpty={!loading && dynamicPrimaryBins.length === 0}
					emptyTitle="Không có nhóm dữ liệu khớp bộ lọc"
					emptyDescription="Thử nới lỏng nhóm đối tượng đang xét hoặc chỉnh lại mốc chia trục X."
					rows={dynamicPrimaryBins}
					rowKey={(r) => r.key}
					columns={[
						{ key: "l", header: "Nhóm trục X", render: (r) => r.label },
						{
							key: "n",
							header: "Số bộ",
							align: "right",
							render: (r) => r.mangaCount,
						},
						{
							key: "r",
							header: "Đã chấm",
							align: "right",
							render: (r) => r.ratedCount,
						},
						{
							key: "b",
							header: barMeta.label,
							align: "right",
							render: (r) => {
								const v = r[primaryBarMetric];
								return v !== null && v !== undefined
									? `${v}${barMeta.unit}`
									: "—";
							},
							csvValue: (r) => r[primaryBarMetric],
						},
						...(lineMeta
							? [
									{
										key: "line",
										header: lineMeta.label,
										align: "right" as const,
										render: (r: (typeof dynamicPrimaryBins)[number]) => {
											const v = r[lineMeta.key];
											return v !== null && v !== undefined
												? `${v}${lineMeta.unit}`
												: "—";
										},
										csvValue: (r: (typeof dynamicPrimaryBins)[number]) =>
											r[lineMeta.key],
									},
								]
							: []),
						{
							key: "rel",
							header: "Tin cậy",
							render: (r) => <ReliabilityBadge status={r.reliability} />,
							csvValue: (r) => r.reliability,
						},
					]}
					chart={
						<div className="h-[380px] w-full">
							<ResponsiveContainer width="100%" height="100%">
								<ComposedChart
									data={dynamicPrimaryBins}
									margin={{ top: 16, right: 24, bottom: 24, left: 8 }}
								>
									<CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
									<XAxis
										dataKey="label"
										interval={0}
										angle={dynamicPrimaryBins.length > 6 ? -20 : 0}
										textAnchor={
											dynamicPrimaryBins.length > 6 ? "end" : "middle"
										}
										height={dynamicPrimaryBins.length > 6 ? 58 : 36}
										tickFormatter={(v: string) => formatCategoryTick(v, 18)}
										tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
									/>
									<YAxis
										yAxisId="left"
										domain={barDomain}
										unit={barMeta.unit || undefined}
										tickFormatter={(v: number) => formatAxisNumber(v)}
										tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
									/>
									{lineMeta && (
										<YAxis
											yAxisId="right"
											orientation="right"
											domain={lineDomain}
											unit={lineMeta.unit || undefined}
											tickFormatter={(v: number) => formatAxisNumber(v)}
											tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
										/>
									)}
									{lineMeta?.isLift && (
										<ReferenceLine
											yAxisId="right"
											y={0}
											stroke="var(--muted-foreground)"
											strokeDasharray="4 4"
										/>
									)}
									<Tooltip {...CHART_TOOLTIP_PROPS} cursor={CHART_BAR_CURSOR} />
									<Legend />
									<Bar
										yAxisId="left"
										dataKey={primaryBarMetric}
										name={barMeta.label}
										fill="var(--chart-2)"
										radius={[6, 6, 0, 0]}
									/>
									{lineMeta && (
										<Line
											yAxisId="right"
											type="monotone"
											dataKey={lineMeta.key}
											name={lineMeta.label}
											stroke="var(--chart-1)"
											strokeWidth={3}
											dot={{ r: 5 }}
											connectNulls
										/>
									)}
								</ComposedChart>
							</ResponsiveContainer>
						</div>
					}
				/>

				{/* 8 Taste Archetypes */}
				<ChartTableToggle
					title="8 cụm Archetype trong thư viện"
					description={
						isPopulationFiltered
							? `Đang tính trực tiếp trên ${mangaRows.length} manga đã lọc.`
							: "Phân cụm xác định loại trừ lẫn nhau theo giải thưởng, định dạng, độ dài, bản quyền và liên kết."
					}
					exportFilename="ecosystem-archetypes"
					isLoading={loading}
					isEmpty={!loading && grouped.archetypes.length === 0}
					rows={grouped.archetypes}
					rowKey={(r) => r.mart_row_key}
					columns={[
						{ key: "l", header: "Archetype", render: (r) => r.facet_label },
						{
							key: "n",
							header: "Số bộ",
							align: "right",
							render: (r) => r.manga_count,
						},
						{
							key: "sh",
							header: "Tỉ trọng",
							align: "right",
							render: (r) => fmtPct(r.library_share),
							csvValue: (r) =>
								r.library_share !== null
									? Number((r.library_share * 100).toFixed(2))
									: "",
						},
						{
							key: "c",
							header: "Hoàn thành",
							align: "right",
							render: (r) => fmtPct(r.completed_share),
							csvValue: (r) =>
								r.completed_share !== null
									? Number((r.completed_share * 100).toFixed(2))
									: "",
						},
						{
							key: "avg",
							header: activeMetricLabel,
							align: "right",
							render: (r) => fmtNum(r.metricValueRounded),
							csvValue: (r) => r.metricValueRounded,
						},
						{
							key: "rel",
							header: "Tin cậy",
							render: (r) => <ReliabilityBadge status={r.reliability_status} />,
							csvValue: (r) => r.reliability_status,
						},
					]}
					chart={
						<div className="w-full">
							<ResponsiveContainer
								width="100%"
								height={getHorizontalBarChartHeight(
									grouped.archetypes.length,
									38,
									72,
									300,
								)}
							>
								<BarChart
									data={grouped.archetypes}
									layout="vertical"
									margin={{ top: 12, right: 28, bottom: 20, left: 8 }}
								>
									<CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
									<XAxis
										type="number"
										domain={archetypeDomain}
										unit={
											archetypeMetric === "completed_share" ? "%" : undefined
										}
										tickFormatter={(v: number) => formatAxisNumber(v)}
										tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
									/>
									<YAxis
										type="category"
										dataKey="facet_label"
										interval={0}
										width={186}
										tickFormatter={(v: string) => formatCategoryTick(v, 24)}
										tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
									/>
									{ratingMetric === "lift" && archetypeMetric === "rating" && (
										<ReferenceLine
											x={0}
											stroke="var(--muted-foreground)"
											strokeDasharray="4 4"
										/>
									)}
									<Tooltip {...CHART_TOOLTIP_PROPS} cursor={CHART_BAR_CURSOR} />
									<Bar
										dataKey="archChartVal"
										name={archetypeBarName}
										fill="var(--chart-3)"
										radius={[0, 6, 6, 0]}
									/>
								</BarChart>
							</ResponsiveContainer>
						</div>
					}
				/>

				{/* Platform Ecosystem + Customizable Prominence Signal */}
				<div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
					<ChartTableToggle
						title="Hệ sinh thái nền tảng liên kết"
						description="Chỉ lưu tên nền tảng & chỉ số tổng hợp — tuyệt đối không xuất URL thô."
						exportFilename="ecosystem-platforms"
						extraActions={
							<>
								{isPopulationFiltered && (
									<Badge variant="outline" className="text-xs">
										Toàn snapshot
									</Badge>
								)}
								<MetricExplainer metricId="prominence_signal" />
							</>
						}
						isLoading={loading}
						isEmpty={!loading && grouped.platforms.length === 0}
						rows={grouped.platforms}
						rowKey={(r) => r.mart_row_key}
						columns={[
							{ key: "p", header: "Nền tảng", render: (r) => r.facet_label },
							{
								key: "g",
								header: "Nhóm",
								render: (r) => (
									<Badge variant="outline" className="text-xs">
										{r.secondary_group ?? "other"}
									</Badge>
								),
								csvValue: (r) => r.secondary_group ?? "other",
							},
							{
								key: "n",
								header: "Manga",
								align: "right",
								render: (r) => r.manga_count,
							},
							{
								key: "c",
								header: "Xong",
								align: "right",
								render: (r) => fmtPct(r.completed_share, 0),
								csvValue: (r) =>
									r.completed_share !== null
										? Number((r.completed_share * 100).toFixed(1))
										: "",
							},
							{
								key: "avg",
								header: activeMetricLabel,
								align: "right",
								render: (r) => fmtNum(r.metricValueRounded),
								csvValue: (r) => r.metricValueRounded,
							},
						]}
						chart={
							<div className="w-full">
								<ResponsiveContainer
									width="100%"
									height={getHorizontalBarChartHeight(
										visiblePlatforms.length,
										32,
										64,
										300,
									)}
								>
									<BarChart
										data={visiblePlatforms}
										layout="vertical"
										margin={{ top: 12, right: 24, bottom: 20, left: 8 }}
									>
										<CartesianGrid
											strokeDasharray="3 3"
											stroke="var(--border)"
										/>
										<XAxis
											type="number"
											tickFormatter={(v: number) => formatAxisNumber(v)}
											tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
										/>
										<YAxis
											type="category"
											dataKey="facet_label"
											interval={0}
											width={142}
											tickFormatter={(v: string) => formatCategoryTick(v, 18)}
											tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
										/>
										<Tooltip
											{...CHART_TOOLTIP_PROPS}
											cursor={CHART_BAR_CURSOR}
										/>
										<Bar
											dataKey="manga_count"
											name="Số manga"
											fill="var(--chart-4)"
											radius={[0, 6, 6, 0]}
										/>
									</BarChart>
								</ResponsiveContainer>
							</div>
						}
					/>

					<ChartTableToggle
						title={`Tín hiệu độ phủ: ${AXIS_PRESETS[prominenceAxis].label}`}
						description={`${activeMetricLabel} và tỉ lệ hoàn thành theo mốc chia tùy chỉnh.`}
						exportFilename={`ecosystem-${prominenceAxis}`}
						toolbarExtra={
							<>
								<div className="flex items-center gap-2">
									<Label
										htmlFor="eco-prom-axis"
										className="shrink-0 text-xs text-muted-foreground"
									>
										Trục X
									</Label>
									<Select
										value={prominenceAxis}
										onValueChange={(v) => {
											const next = v as ProminenceAxisKey;
											setProminenceAxis(next);
											if (AXIS_PRESETS[next].defaultCutpoints) {
												setProminenceCutpoints(
													AXIS_PRESETS[next].defaultCutpoints ?? "",
												);
											}
										}}
									>
										<SelectTrigger
											id="eco-prom-axis"
											aria-label="Trục Prominence"
											className="h-8 w-44 text-xs"
										>
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											<SelectItem value="link_count">
												Số liên kết nền tảng
											</SelectItem>
											<SelectItem value="alt_title_count">
												Số tên phụ (alt_titles)
											</SelectItem>
											<SelectItem value="description_char_count">
												Độ dài mô tả (ký tự)
											</SelectItem>
											<SelectItem value="publication_year">
												Năm phát hành
											</SelectItem>
										</SelectContent>
									</Select>
								</div>
								<div className="flex items-center gap-2">
									<Label
										htmlFor="eco-prom-cuts"
										className="shrink-0 text-xs text-muted-foreground"
									>
										Mốc chia
									</Label>
									<Input
										id="eco-prom-cuts"
										type="text"
										value={prominenceCutpoints}
										onChange={(e) => setProminenceCutpoints(e.target.value)}
										aria-label="Mốc chia độ phủ"
										className="h-8 w-36 text-xs tabular-nums"
									/>
								</div>
							</>
						}
						isLoading={loading}
						isEmpty={!loading && grouped.promBins.length === 0}
						rows={grouped.promBins}
						rowKey={(r) => r.mart_row_key}
						columns={[
							{ key: "b", header: "Phân tầng", render: (r) => r.facet_label },
							{
								key: "n",
								header: "Manga",
								align: "right",
								render: (r) => r.manga_count,
							},
							{
								key: "c",
								header: "Hoàn thành",
								align: "right",
								render: (r) => fmtPct(r.completed_share),
								csvValue: (r) =>
									r.completed_share !== null
										? Number((r.completed_share * 100).toFixed(1))
										: "",
							},
							{
								key: "avg",
								header: activeMetricLabel,
								align: "right",
								render: (r) => fmtNum(r.metricValueRounded),
								csvValue: (r) => r.metricValueRounded,
							},
						]}
						chart={
							<div className="h-[360px] w-full">
								<ResponsiveContainer width="100%" height="100%">
									<ComposedChart
										data={grouped.promBins}
										margin={{ top: 16, right: 24, bottom: 22, left: 8 }}
									>
										<CartesianGrid
											strokeDasharray="3 3"
											stroke="var(--border)"
										/>
										<XAxis
											dataKey="facet_label"
											interval={0}
											angle={grouped.promBins.length > 5 ? -20 : 0}
											textAnchor={
												grouped.promBins.length > 5 ? "end" : "middle"
											}
											height={grouped.promBins.length > 5 ? 56 : 36}
											tickFormatter={(v: string) => formatCategoryTick(v, 16)}
											tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
										/>
										<YAxis
											yAxisId="left"
											unit="%"
											domain={[0, 100]}
											tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
										/>
										<YAxis
											yAxisId="right"
											orientation="right"
											domain={promLineDomain}
											tickFormatter={(v: number) => formatAxisNumber(v)}
											tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
										/>
										{ratingMetric === "lift" && (
											<ReferenceLine
												yAxisId="right"
												y={0}
												stroke="var(--muted-foreground)"
												strokeDasharray="4 4"
											/>
										)}
										<Tooltip
											{...CHART_TOOLTIP_PROPS}
											cursor={CHART_BAR_CURSOR}
										/>
										<Legend />
										<Bar
											yAxisId="left"
											dataKey="completedPct"
											name="Hoàn thành (%)"
											fill="var(--chart-7)"
											radius={[6, 6, 0, 0]}
										/>
										<Line
											yAxisId="right"
											type="monotone"
											dataKey="metricValueRounded"
											name={activeMetricLabel}
											stroke="var(--chart-1)"
											strokeWidth={3}
											dot={{ r: 5 }}
											connectNulls
										/>
									</ComposedChart>
								</ResponsiveContainer>
							</div>
						}
					/>
				</div>

				{/* Format Tags */}
				<ChartTableToggle
					title="Hiệu ứng các thẻ định dạng (Format Tags)"
					description={`So sánh ${activeMetricLabel} giữa các format tag như Oneshot, Award Winning, Adaptation, Full Color...`}
					exportFilename="ecosystem-format-tags"
					extraActions={
						isPopulationFiltered ? (
							<Badge variant="outline" className="text-xs">
								Toàn snapshot
							</Badge>
						) : undefined
					}
					isLoading={loading}
					isEmpty={!loading && grouped.formatTags.length === 0}
					emptyTitle="Chưa có dữ liệu Format Tag khớp bộ lọc"
					emptyDescription="Thử giảm ngưỡng số manga đã chấm tối thiểu."
					rows={grouped.formatTags}
					rowKey={(r) => r.mart_row_key}
					columns={[
						{ key: "f", header: "Format Tag", render: (r) => r.facet_label },
						{
							key: "n",
							header: "Manga",
							align: "right",
							render: (r) => r.manga_count,
						},
						{
							key: "r",
							header: "Đã chấm",
							align: "right",
							render: (r) => r.rated_count,
						},
						{
							key: "c",
							header: "Hoàn thành",
							align: "right",
							render: (r) => fmtPct(r.completed_share),
							csvValue: (r) =>
								r.completed_share !== null
									? Number((r.completed_share * 100).toFixed(1))
									: "",
						},
						{
							key: "m",
							header: activeMetricLabel,
							align: "right",
							render: (r) => fmtNum(r.metricValueRounded),
							csvValue: (r) => r.metricValueRounded,
						},
						{
							key: "rel",
							header: "Tin cậy",
							render: (r) => <ReliabilityBadge status={r.reliability_status} />,
							csvValue: (r) => r.reliability_status,
						},
					]}
					chart={
						<div className="w-full">
							<ResponsiveContainer
								width="100%"
								height={getHorizontalBarChartHeight(
									grouped.formatTags.length,
									32,
									64,
									300,
								)}
							>
								<BarChart
									data={grouped.formatTags}
									layout="vertical"
									margin={{ top: 12, right: 28, bottom: 20, left: 8 }}
								>
									<CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
									<XAxis
										type="number"
										domain={formatTagDomain}
										tickFormatter={(v: number) => formatAxisNumber(v)}
										tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
									/>
									<YAxis
										type="category"
										dataKey="facet_label"
										interval={0}
										width={154}
										tickFormatter={(v: string) => formatCategoryTick(v, 20)}
										tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
									/>
									{ratingMetric === "lift" && (
										<ReferenceLine
											x={0}
											stroke="var(--muted-foreground)"
											strokeDasharray="4 4"
										/>
									)}
									<Tooltip {...CHART_TOOLTIP_PROPS} cursor={CHART_BAR_CURSOR} />
									<Bar
										dataKey="metricValueRounded"
										name={activeMetricLabel}
										fill="var(--chart-5)"
										radius={[0, 6, 6, 0]}
									/>
								</BarChart>
							</ResponsiveContainer>
						</div>
					}
				/>

				{/* Behavioral Dynamics */}
				<div className="grid grid-cols-1 gap-4 md:grid-cols-2">
					<Card>
						<CardHeader className="pb-2">
							<CardTitle className="font-heading text-base font-bold">
								Động học điều chỉnh điểm (Audit History)
							</CardTitle>
						</CardHeader>
						<CardContent className="space-y-2 text-xs tabular-nums">
							{grouped.ratingHistory.length === 0 ? (
								<p className="text-muted-foreground">
									Chưa có sự kiện update_rating trong snapshot.
								</p>
							) : (
								grouped.ratingHistory.map((item) => (
									<div
										key={item.mart_row_key}
										className="flex items-center justify-between rounded-lg border border-border px-3 py-2"
									>
										<span className="font-semibold text-foreground">
											{item.facet_label}
										</span>
										<div className="flex items-center gap-3 text-muted-foreground">
											<span>{item.manga_count} lượt</span>
											{item.metric_value !== null && (
												<Badge variant="outline">
													Δ {item.metric_value >= 0 ? "+" : ""}
													{item.metric_value.toFixed(2)}
												</Badge>
											)}
										</div>
									</div>
								))
							)}
						</CardContent>
					</Card>

					<Card>
						<CardHeader className="pb-2">
							<CardTitle className="font-heading text-base font-bold">
								Độ sâu review (Đơn vs Đa review)
							</CardTitle>
						</CardHeader>
						<CardContent className="space-y-2 text-xs tabular-nums">
							{grouped.reviewDepth.length === 0 ? (
								<p className="text-muted-foreground">
									Chưa có dữ liệu review trong snapshot.
								</p>
							) : (
								grouped.reviewDepth.map((item) => (
									<div
										key={item.mart_row_key}
										className="flex items-center justify-between rounded-lg border border-border px-3 py-2"
									>
										<span className="font-semibold text-foreground">
											{item.facet_label}
										</span>
										<div className="flex items-center gap-3 text-muted-foreground">
											<span>{item.manga_count} manga</span>
											<span>TB {Math.round(item.metric_value ?? 0)} từ</span>
											<Badge variant="secondary">
												{fmtNum(item.avg_personal_rating)}/10
											</Badge>
										</div>
									</div>
								))
							)}
						</CardContent>
					</Card>
				</div>
			</div>
		</DataState>
	);
};
