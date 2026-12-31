import { cn } from "cn";
import { ArrowRight, ScanSearch } from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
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
import { ChartControlBar } from "@/components/insights/shared/ChartControlBar";
import { ChartTableToggle } from "@/components/insights/shared/ChartTableToggle";
import { MetricExplainer } from "@/components/insights/shared/MetricExplainer";
import { StatCard } from "@/components/patterns/StatCard";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
	labelAspectVi,
	labelFieldVi,
} from "@/config/insights/insightTemplates";
import { formatAxisNumber, formatCategoryTick } from "@/lib/chartFormatters";
import type {
	FocusTarget,
	MangaInsightProfileRow,
	MetadataHealthRow,
	OcrLexicalRow,
	ReviewAspectRow,
} from "@/types/insights";

export interface QualityViewProps {
	loading: boolean;
	aspectRows: ReviewAspectRow[];
	metadataRows: MetadataHealthRow[];
	ocrRows: OcrLexicalRow[];
	mangaRows: MangaInsightProfileRow[];
	onSelectFocus: (target: FocusTarget) => void;
}

type ReviewCohortKey = "all_active" | "finalized_only";
type AspectMetricKey = "mention_rate" | "evidence_count" | "avg_words";
type AspectSortKey = "high_desc" | "contrast_desc" | "name";
type BandKey = "high" | "mid" | "midLow" | "low" | "unrated";

const BAND_META: Array<{
	key: BandKey;
	bandId: string;
	label: string;
	color: string;
}> = [
	{
		key: "high",
		bandId: "01_9.0_to_10.0",
		label: "9.0–10.0",
		color: "var(--chart-3)",
	},
	{
		key: "mid",
		bandId: "02_7.5_to_8.5",
		label: "7.5–8.5",
		color: "var(--chart-2)",
	},
	{
		key: "midLow",
		bandId: "03_5.0_to_7.0",
		label: "5.0–7.0",
		color: "var(--chart-7)",
	},
	{
		key: "low",
		bandId: "04_below_5.0",
		label: "< 5.0",
		color: "var(--chart-5)",
	},
	{
		key: "unrated",
		bandId: "unrated",
		label: "Chưa chấm",
		color: "var(--chart-4)",
	},
];

const ASPECT_METRIC_META: Record<
	AspectMetricKey,
	{ label: string; unit?: string }
> = {
	mention_rate: { label: "Tần suất nhắc (%)", unit: "%" },
	evidence_count: { label: "Tổng lượt bằng chứng" },
	avg_words: { label: "Độ dài TB review nhắc tới (từ)" },
};

const FIELD_CATEGORIES = [
	{ value: "all", label: "Mọi nhóm trường" },
	{ value: "catalog", label: "Catalog" },
	{ value: "taxonomy", label: "Taxonomy (Tags)" },
	{ value: "identity", label: "Định danh (Creator/ID)" },
	{ value: "external_enrichment", label: "External / Tracker" },
	{ value: "personal", label: "Cá nhân" },
] as const;

function tierClass(rate: number): string {
	if (rate >= 0.9) return "bg-success-subtle text-success-foreground";
	if (rate >= 0.5) return "bg-warning-subtle text-warning-foreground";
	return "bg-destructive-subtle text-destructive-foreground";
}

export const QualityView: React.FC<QualityViewProps> = ({
	loading,
	aspectRows,
	metadataRows,
	ocrRows,
	mangaRows,
	onSelectFocus,
}) => {
	const [reviewCohort, setReviewCohort] =
		useState<ReviewCohortKey>("all_active");
	const [aspectMetric, setAspectMetric] =
		useState<AspectMetricKey>("mention_rate");
	const [aspectSort, setAspectSort] = useState<AspectSortKey>("high_desc");
	const [activeBands, setActiveBands] = useState<BandKey[]>([
		"high",
		"mid",
		"midLow",
		"low",
	]);
	const [fieldCategory, setFieldCategory] = useState<string>("all");
	const [completenessCap, setCompletenessCap] = useState<number>(100);

	const toggleBand = (band: BandKey) => {
		setActiveBands((prev) => {
			if (prev.includes(band)) {
				return prev.length > 1 ? prev.filter((b) => b !== band) : prev;
			}
			return [...prev, band];
		});
	};

	const isModified =
		reviewCohort !== "all_active" ||
		aspectMetric !== "mention_rate" ||
		aspectSort !== "high_desc" ||
		activeBands.length !== 4 ||
		activeBands.includes("unrated") ||
		fieldCategory !== "all" ||
		completenessCap !== 100;

	const activeFilterCount = [
		reviewCohort !== "all_active",
		fieldCategory !== "all",
		completenessCap < 100,
		activeBands.length !== 4 || activeBands.includes("unrated"),
	].filter(Boolean).length;

	const handleReset = () => {
		setReviewCohort("all_active");
		setAspectMetric("mention_rate");
		setAspectSort("high_desc");
		setActiveBands(["high", "mid", "midLow", "low"]);
		setFieldCategory("all");
		setCompletenessCap(100);
	};

	const metricMeta = ASPECT_METRIC_META[aspectMetric];

	const aspectChartData = useMemo(() => {
		const map = new Map<
			string,
			{
				aspect: string;
				key: string;
				high: number;
				highErr: number;
				mid: number;
				midLow: number;
				low: number;
				unrated: number;
			}
		>();

		const readVal = (r: ReviewAspectRow): number => {
			if (aspectMetric === "evidence_count") return r.aspect_evidence_count;
			if (aspectMetric === "avg_words")
				return Math.round(r.avg_words_in_mentioning_reviews ?? 0);
			return Number(((r.aspect_mention_rate ?? 0) * 100).toFixed(1));
		};

		for (const r of aspectRows) {
			if (r.review_cohort !== reviewCohort) continue;
			const entry = map.get(r.aspect) ?? {
				aspect: labelAspectVi(r.aspect),
				key: r.aspect,
				high: 0,
				highErr: 0,
				mid: 0,
				midLow: 0,
				low: 0,
				unrated: 0,
			};
			const val = readVal(r);
			if (r.rating_band === "01_9.0_to_10.0") {
				entry.high = val;
				entry.highErr =
					aspectMetric === "mention_rate" &&
					r.mention_ci95_upper !== null &&
					r.mention_ci95_lower !== null
						? Number(
								(
									((r.mention_ci95_upper - r.mention_ci95_lower) / 2) *
									100
								).toFixed(1),
							)
						: 0;
			} else if (r.rating_band === "02_7.5_to_8.5") {
				entry.mid = val;
			} else if (r.rating_band === "03_5.0_to_7.0") {
				entry.midLow = val;
			} else if (r.rating_band === "04_below_5.0") {
				entry.low = val;
			} else if (r.rating_band === "unrated") {
				entry.unrated = val;
			}
			map.set(r.aspect, entry);
		}

		const list = Array.from(map.values());
		list.sort((a, b) => {
			if (aspectSort === "name") return a.aspect.localeCompare(b.aspect);
			if (aspectSort === "contrast_desc") {
				return Math.abs(b.high - b.low) - Math.abs(a.high - a.low);
			}
			return b.high - a.high;
		});
		return list;
	}, [aspectRows, reviewCohort, aspectMetric, aspectSort]);

	const { fields, slices, healthMap } = useMemo(() => {
		const fSet = new Set<string>();
		const sSet = new Set<string>();
		const map = new Map<string, MetadataHealthRow>();
		for (const r of metadataRows) {
			if (fieldCategory !== "all" && r.field_category !== fieldCategory)
				continue;
			fSet.add(r.field_name);
			sSet.add(r.slice_group);
			map.set(`${r.field_name}|${r.slice_group}`, r);
		}
		const filteredFields = Array.from(fSet).filter((field) => {
			if (completenessCap >= 100) return true;
			const allCell = map.get(`${field}|all_mangas`);
			return !allCell || allCell.field_presence_rate * 100 < completenessCap;
		});
		return {
			fields: filteredFields,
			slices: Array.from(sSet).sort((a, b) =>
				a === "all_mangas" ? -1 : b === "all_mangas" ? 1 : a.localeCompare(b),
			),
			healthMap: map,
		};
	}, [metadataRows, fieldCategory, completenessCap]);

	const ratingCoverage = useMemo(() => {
		const total = mangaRows.length;
		const rated = mangaRows.filter((m) => m.personal_rating !== null).length;
		const completedUnrated = mangaRows.filter(
			(m) => m.is_completed_unrated,
		).length;
		return {
			total,
			rated,
			pct: total > 0 ? Math.round((rated / total) * 100) : 0,
			completedUnrated,
		};
	}, [mangaRows]);

	const ocrSummary = useMemo(() => {
		const scanned = ocrRows.reduce((s, r) => s + r.current_scanned_pages, 0);
		const eligible = ocrRows.reduce(
			(s, r) => s + r.eligible_downloaded_pages,
			0,
		);
		const rate = eligible > 0 ? (scanned / eligible) * 100 : 0;
		return { scanned, eligible, rate };
	}, [ocrRows]);

	return (
		<div className="space-y-6">
			<ChartControlBar
				summary={`${aspectChartData.length} khía cạnh · ${fields.length} trường`}
				activeCount={activeFilterCount}
				isModified={isModified}
				onReset={handleReset}
			>
				<div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-5">
					<div className="space-y-1.5">
						<Label
							htmlFor="quality-cohort-select"
							className="text-xs text-muted-foreground"
						>
							Tập review (Cohort)
						</Label>
						<Select
							value={reviewCohort}
							onValueChange={(v) => setReviewCohort(v as ReviewCohortKey)}
						>
							<SelectTrigger
								id="quality-cohort-select"
								aria-label="Tập review"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="all_active">Tất cả review active</SelectItem>
								<SelectItem value="finalized_only">
									Chỉ review đã hoàn thiện
								</SelectItem>
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-1.5">
						<Label
							htmlFor="quality-metric-select"
							className="text-xs text-muted-foreground"
						>
							Độ đo khía cạnh review
						</Label>
						<Select
							value={aspectMetric}
							onValueChange={(v) => setAspectMetric(v as AspectMetricKey)}
						>
							<SelectTrigger
								id="quality-metric-select"
								aria-label="Độ đo khía cạnh review"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{(Object.keys(ASPECT_METRIC_META) as AspectMetricKey[]).map(
									(k) => (
										<SelectItem key={k} value={k}>
											{ASPECT_METRIC_META[k].label}
										</SelectItem>
									),
								)}
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-1.5">
						<Label
							htmlFor="quality-sort-select"
							className="text-xs text-muted-foreground"
						>
							Sắp xếp khía cạnh
						</Label>
						<Select
							value={aspectSort}
							onValueChange={(v) => setAspectSort(v as AspectSortKey)}
						>
							<SelectTrigger
								id="quality-sort-select"
								aria-label="Sắp xếp khía cạnh"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="high_desc">Band 9–10 giảm dần</SelectItem>
								<SelectItem value="contrast_desc">
									Chênh lệch Cao–Thấp mạnh nhất
								</SelectItem>
								<SelectItem value="name">Tên A → Z</SelectItem>
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-1.5">
						<Label
							htmlFor="quality-cat-select"
							className="text-xs text-muted-foreground"
						>
							Nhóm trường metadata
						</Label>
						<Select value={fieldCategory} onValueChange={setFieldCategory}>
							<SelectTrigger
								id="quality-cat-select"
								aria-label="Nhóm trường metadata"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{FIELD_CATEGORIES.map((c) => (
									<SelectItem key={c.value} value={c.value}>
										{c.label}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-2">
						<Label className="text-xs text-muted-foreground">
							{completenessCap >= 100
								? "Hiện mọi trường metadata"
								: `Chỉ trường thiếu (< ${completenessCap}%)`}
						</Label>
						<Slider
							min={50}
							max={100}
							step={5}
							value={[completenessCap]}
							onValueChange={([v]) => setCompletenessCap(v ?? 100)}
							aria-label="Ngưỡng độ đầy đủ metadata"
						/>
					</div>
				</div>

				<div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
					<span className="mr-1 text-xs text-muted-foreground">
						Band điểm hiển thị:
					</span>
					{BAND_META.map((band) => {
						const active = activeBands.includes(band.key);
						return (
							<Button
								key={band.key}
								type="button"
								size="sm"
								variant={active ? "secondary" : "outline"}
								onClick={() => toggleBand(band.key)}
								aria-pressed={active}
								className="h-7 px-2.5 text-xs"
							>
								{band.label}
							</Button>
						);
					})}
				</div>
			</ChartControlBar>

			<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
				<StatCard
					label="Độ phủ chấm điểm"
					value={`${ratingCoverage.pct}%`}
					hint={`${ratingCoverage.rated}/${ratingCoverage.total} manga · ${ratingCoverage.completedUnrated} đã đọc chưa chấm`}
					accent={ratingCoverage.pct >= 50 ? "success" : "warning"}
				/>
				<StatCard
					label="Độ phủ quét OCR"
					value={`${ocrSummary.rate.toFixed(2)}%`}
					hint={`${ocrSummary.scanned}/${ocrSummary.eligible} trang đã tải`}
					accent={ocrSummary.rate >= 20 ? "success" : "destructive"}
				/>
				<Card className="flex flex-col justify-center">
					<CardContent className="flex flex-wrap items-center justify-between gap-2 p-4">
						<span className="text-xs text-muted-foreground">
							Tăng độ phủ từ vựng OCR qua Vision Scanner.
						</span>
						<Button asChild size="sm" variant="outline">
							<Link to="/panel-words-detector">
								<ScanSearch className="size-3.5" />
								<span>Mở Scanner</span>
								<ArrowRight className="size-3.5" />
							</Link>
						</Button>
					</CardContent>
				</Card>
			</div>

			<ChartTableToggle
				title={`${metricMeta.label} theo khía cạnh & band điểm`}
				description="Chỉ đo tần suất/độ dài từ khóa song ngữ EN+VI; bật/tắt tùy ý từng band điểm."
				exportFilename="review-aspects"
				extraActions={
					<MetricExplainer
						metricId="aspect_mention_rate"
						caveatCode="mention_only"
					/>
				}
				isLoading={loading}
				isEmpty={!loading && aspectChartData.length === 0}
				emptyTitle="Không có dữ liệu khía cạnh cho tập review này"
				emptyDescription="Thử chuyển về 'Tất cả review active' để xem đầy đủ."
				rows={aspectChartData}
				rowKey={(r) => r.key}
				columns={[
					{ key: "a", header: "Khía cạnh", render: (r) => r.aspect },
					...BAND_META.filter((b) => activeBands.includes(b.key)).map((b) => ({
						key: b.key,
						header: b.label,
						align: "right" as const,
						render: (r: (typeof aspectChartData)[number]) =>
							`${r[b.key]}${metricMeta.unit ?? ""}`,
						csvValue: (r: (typeof aspectChartData)[number]) => r[b.key],
					})),
				]}
				chart={
					<div className="h-[380px] w-full">
						<ResponsiveContainer width="100%" height="100%">
							<BarChart
								data={aspectChartData}
								margin={{ top: 16, right: 20, bottom: 24, left: 8 }}
							>
								<CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
								<XAxis
									dataKey="aspect"
									interval={0}
									angle={aspectChartData.length > 5 ? -18 : 0}
									textAnchor={aspectChartData.length > 5 ? "end" : "middle"}
									height={aspectChartData.length > 5 ? 54 : 36}
									tickFormatter={(v: string) => formatCategoryTick(v, 16)}
									tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
								/>
								<YAxis
									unit={metricMeta.unit}
									tickFormatter={(v: number) => formatAxisNumber(v)}
									tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
								/>
								<Tooltip {...CHART_TOOLTIP_PROPS} cursor={CHART_BAR_CURSOR} />
								<Legend verticalAlign="bottom" />
								{BAND_META.filter((b) => activeBands.includes(b.key)).map(
									(b) => (
										<Bar
											key={b.key}
											dataKey={b.key}
											name={`Điểm ${b.label}`}
											fill={b.color}
											radius={[6, 6, 0, 0]}
										>
											{b.key === "high" && aspectMetric === "mention_rate" && (
												<ErrorBar
													dataKey="highErr"
													stroke="var(--foreground)"
													strokeWidth={1.5}
													width={4}
												/>
											)}
										</Bar>
									),
								)}
							</BarChart>
						</ResponsiveContainer>
					</div>
				}
			/>

			<Card>
				<CardHeader className="pb-2">
					<CardTitle className="flex items-center gap-1.5 font-heading text-base font-bold">
						<span>Lưới sức khỏe Metadata</span>
						<MetricExplainer
							metricId="field_presence_rate"
							caveatCode="presence_not_accuracy"
						/>
					</CardTitle>
				</CardHeader>
				<CardContent
					className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
					role="region"
					aria-label="Lưới sức khỏe Metadata"
					tabIndex={0}
				>
					{fields.length === 0 ? (
						<p className="py-6 text-center text-xs text-muted-foreground">
							Không có trường metadata nào khớp bộ lọc hiện tại.
						</p>
					) : (
						<table className="w-full min-w-[560px] border-separate border-spacing-1 text-xs">
							<thead>
								<tr>
									<th className="px-2 text-left text-muted-foreground">
										Trường dữ liệu
									</th>
									{slices.map((s) => (
										<th
											key={s}
											className="px-2 text-center text-muted-foreground"
										>
											{s === "all_mangas" ? "Tất cả" : s.replace("lang_", "")}
										</th>
									))}
								</tr>
							</thead>
							<tbody>
								{fields.map((field) => (
									<tr
										key={field}
										className="transition-colors duration-200 ease-out hover:bg-accent/25"
									>
										<th className="px-2 text-left font-medium text-foreground">
											<Button
												type="button"
												variant="ghost"
												size="sm"
												onClick={() =>
													onSelectFocus({ type: "field", key: field })
												}
												className="h-7 px-1.5 text-xs"
											>
												{labelFieldVi(field)}
											</Button>
										</th>
										{slices.map((s) => {
											const cell = healthMap.get(`${field}|${s}`);
											const rate = cell?.field_presence_rate ?? 0;
											return (
												<td
													key={s}
													className={cn(
														"rounded-md px-2 py-1.5 text-center font-semibold tabular-nums transition-[opacity,box-shadow,transform] duration-200 ease-out hover:ring-2 hover:ring-primary/50",
														cell
															? tierClass(rate)
															: "bg-muted/30 text-muted-foreground",
													)}
												>
													{cell ? `${Math.round(rate * 100)}%` : "—"}
												</td>
											);
										})}
									</tr>
								))}
							</tbody>
						</table>
					)}
				</CardContent>
			</Card>
		</div>
	);
};
