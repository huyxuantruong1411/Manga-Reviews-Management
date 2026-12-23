import type React from "react";
import { useMemo, useState } from "react";
import { QuadrantScatterChart } from "@/components/insights/charts/QuadrantScatterChart";
import {
	type SynergyMetricKey,
	TagSynergyMatrix,
} from "@/components/insights/charts/TagSynergyMatrix";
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
import { recomputeSynergyFromPopulation } from "@/lib/dynamicChartEngine";
import { meetsMinReliability } from "@/lib/insightScoring";
import type {
	FocusTarget,
	MangaInsightProfileRow,
	MinReliability,
	TagSynergyRow,
} from "@/types/insights";

export interface SynergyViewProps {
	loading: boolean;
	rows: TagSynergyRow[];
	mangaRows?: MangaInsightProfileRow[];
	isPopulationFiltered?: boolean;
	minRel: MinReliability;
	onSelectFocus: (target: FocusTarget) => void;
}

type QuadXKey = "smoothed_pmi" | "lift" | "support" | "confidence_a_to_b";
type QuadYKey =
	| "shrunk_rating_lift"
	| "synergy_excess_lift"
	| "shrunk_pair_mean_rating";

const METRIC_LABELS: Record<SynergyMetricKey, string> = {
	smoothed_pmi: "Smoothed PMI",
	shrunk_rating_lift: "Shrunk Rating Lift",
	synergy_excess_lift: "Synergy Excess Lift",
	lift: "Co-occurrence Lift",
	confidence_a_to_b: "Confidence A → B (%)",
};

export const SynergyView: React.FC<SynergyViewProps> = ({
	loading,
	rows,
	mangaRows,
	isPopulationFiltered = false,
	minRel,
	onSelectFocus,
}) => {
	const [metric, setMetric] = useState<SynergyMetricKey>("smoothed_pmi");
	const [tagGroup, setTagGroup] = useState<string>("all");
	const [matrixSize, setMatrixSize] = useState<number>(14);
	const [searchTag, setSearchTag] = useState<string>("");
	const [minSupport, setMinSupport] = useState<number>(15);
	const [minRated, setMinRated] = useState<number>(5);
	const [fdrOnlyPairs, setFdrOnlyPairs] = useState<boolean>(false);
	const [quadX, setQuadX] = useState<QuadXKey>("smoothed_pmi");
	const [quadY, setQuadY] = useState<QuadYKey>("shrunk_rating_lift");

	const isModified =
		metric !== "smoothed_pmi" ||
		tagGroup !== "all" ||
		matrixSize !== 14 ||
		searchTag !== "" ||
		minSupport !== 15 ||
		minRated !== 5 ||
		fdrOnlyPairs;

	const activeFilterCount = [
		tagGroup !== "all",
		searchTag.trim() !== "",
		minSupport !== 15,
		minRated !== 5,
		fdrOnlyPairs,
	].filter(Boolean).length;

	const handleReset = () => {
		setMetric("smoothed_pmi");
		setTagGroup("all");
		setMatrixSize(14);
		setSearchTag("");
		setMinSupport(15);
		setMinRated(5);
		setFdrOnlyPairs(false);
	};

	const isLiveCohort = Boolean(isPopulationFiltered && mangaRows);

	const sourceRows = useMemo(
		() =>
			isLiveCohort && mangaRows
				? recomputeSynergyFromPopulation(mangaRows, rows, minSupport)
				: rows,
		[isLiveCohort, mangaRows, rows, minSupport],
	);

	const filteredPairs = useMemo(() => {
		const q = searchTag.trim().toLowerCase();
		return sourceRows
			.filter((r) => {
				if (r.co_occurrence_count < minSupport) return false;
				if (r.rated_pair_count < minRated) return false;
				if (!meetsMinReliability(r.reliability_status, minRel)) return false;
				if (
					tagGroup !== "all" &&
					r.tag_group_a !== tagGroup &&
					r.tag_group_b !== tagGroup
				) {
					return false;
				}
				if (fdrOnlyPairs && r.pair_fdr_q_value !== null && !r.passes_fdr) {
					return false;
				}
				if (
					q &&
					!r.tag_label_a.toLowerCase().includes(q) &&
					!r.tag_label_b.toLowerCase().includes(q)
				) {
					return false;
				}
				return true;
			})
			.sort((a, b) => (b[metric] ?? -99) - (a[metric] ?? -99));
	}, [
		sourceRows,
		minSupport,
		minRated,
		minRel,
		tagGroup,
		fdrOnlyPairs,
		searchTag,
		metric,
	]);

	const scatterConfig = useMemo(() => {
		const xLabel =
			quadX === "lift"
				? "Co-occurrence Lift"
				: quadX === "support"
					? "Support (%)"
					: quadX === "confidence_a_to_b"
						? "Confidence A→B (%)"
						: "Smoothed PMI";
		const yLabel =
			quadY === "synergy_excess_lift"
				? "Synergy Excess Lift"
				: quadY === "shrunk_pair_mean_rating"
					? "Điểm co cặp tag"
					: "Shrunk Rating Lift";
		const xRef =
			quadX === "lift"
				? 1
				: quadX === "support"
					? 3
					: quadX === "confidence_a_to_b"
						? 30
						: 0;
		const yRef = quadY === "shrunk_pair_mean_rating" ? 7.5 : 0;

		const points = filteredPairs.slice(0, 120).map((p) => {
			const xRaw =
				quadX === "support"
					? p.support * 100
					: quadX === "confidence_a_to_b"
						? (p.confidence_a_to_b ?? 0) * 100
						: (p[quadX] ?? 0);
			const yRaw = p[quadY] ?? 0;
			return {
				id: p.mart_row_key,
				label: `${p.tag_label_a} × ${p.tag_label_b}`,
				x: Number(xRaw.toFixed(2)),
				y: Number(yRaw.toFixed(2)),
				size: p.co_occurrence_count,
				subtitle: `n=${p.co_occurrence_count}`,
			};
		});

		return { points, xLabel, yLabel, xRef, yRef };
	}, [filteredPairs, quadX, quadY]);

	const explainerId =
		metric === "lift" || metric === "confidence_a_to_b"
			? "smoothed_pmi"
			: metric;

	return (
		<div className="space-y-6">
			<ChartControlBar
				summary={`${filteredPairs.length} cặp tag`}
				activeCount={activeFilterCount}
				isModified={isModified}
				onReset={handleReset}
			>
				<div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
					<div className="space-y-1.5">
						<Label
							htmlFor="synergy-metric-select"
							className="flex items-center gap-1 text-xs text-muted-foreground"
						>
							<span>Chỉ số màu Heatmap</span>
							<MetricExplainer metricId={explainerId} />
						</Label>
						<Select
							value={metric}
							onValueChange={(v) => setMetric(v as SynergyMetricKey)}
						>
							<SelectTrigger
								id="synergy-metric-select"
								aria-label="Chỉ số màu Heatmap"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{(Object.keys(METRIC_LABELS) as SynergyMetricKey[]).map((k) => (
									<SelectItem key={k} value={k}>
										{METRIC_LABELS[k]}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-1.5">
						<Label
							htmlFor="synergy-group-select"
							className="text-xs text-muted-foreground"
						>
							Lọc nhóm thẻ (ít nhất 1 tag)
						</Label>
						<Select value={tagGroup} onValueChange={setTagGroup}>
							<SelectTrigger
								id="synergy-group-select"
								aria-label="Lọc nhóm thẻ"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="all">Mọi nhóm</SelectItem>
								<SelectItem value="genre">Genre</SelectItem>
								<SelectItem value="theme">Theme</SelectItem>
								<SelectItem value="format">Format</SelectItem>
								<SelectItem value="content">Content</SelectItem>
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-1.5">
						<Label
							htmlFor="synergy-size-select"
							className="text-xs text-muted-foreground"
						>
							Kích thước ma trận (desktop)
						</Label>
						<Select
							value={String(matrixSize)}
							onValueChange={(v) => setMatrixSize(Number(v))}
						>
							<SelectTrigger
								id="synergy-size-select"
								aria-label="Kích thước ma trận"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{[8, 12, 14, 16].map((n) => (
									<SelectItem key={n} value={String(n)}>
										{n} × {n} thẻ
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-1.5">
						<Label
							htmlFor="synergy-search-input"
							className="text-xs text-muted-foreground"
						>
							Tìm hoặc ghim thẻ
						</Label>
						<Input
							id="synergy-search-input"
							type="search"
							value={searchTag}
							onChange={(e) => setSearchTag(e.target.value)}
							placeholder="Ví dụ: Mystery, Drama..."
							aria-label="Tìm hoặc ghim thẻ"
							className="h-9 text-xs"
						/>
					</div>

					<div className="space-y-2">
						<Label className="text-xs text-muted-foreground">
							Support tối thiểu: {minSupport} manga
						</Label>
						<Slider
							min={5}
							max={50}
							step={1}
							value={[minSupport]}
							onValueChange={([v]) => setMinSupport(v ?? 15)}
							aria-label="Support tối thiểu"
						/>
					</div>

					<div className="space-y-2">
						<Label className="text-xs text-muted-foreground">
							Số manga đã chấm tối thiểu: {minRated}
						</Label>
						<Slider
							min={1}
							max={20}
							step={1}
							value={[minRated]}
							onValueChange={([v]) => setMinRated(v ?? 5)}
							aria-label="Số manga đã chấm tối thiểu"
						/>
					</div>
				</div>

				<div className="mt-4 flex flex-wrap items-center gap-4 border-t border-border/60 pt-3">
					<div className="flex items-center gap-2">
						<Switch
							id="synergy-fdr-pairs"
							checked={fdrOnlyPairs}
							onCheckedChange={setFdrOnlyPairs}
						/>
						<Label htmlFor="synergy-fdr-pairs" className="text-xs">
							Chỉ cặp vượt kiểm định FDR
						</Label>
					</div>
				</div>
			</ChartControlBar>

			<ChartTableToggle
				title="Ma trận kết hợp tag (Heatmap)"
				description={`Đang tô màu theo ${METRIC_LABELS[metric]}. Dùng phím mũi tên để di chuyển và Enter để xem chi tiết cặp.`}
				exportFilename="tag-synergy-matrix"
				extraActions={
					isLiveCohort && mangaRows ? (
						<Badge variant="secondary" className="text-xs tabular-nums">
							Tính trực tiếp trên {mangaRows.length} manga đã lọc
						</Badge>
					) : undefined
				}
				isLoading={loading}
				isEmpty={!loading && sourceRows.length === 0}
				rows={filteredPairs}
				rowKey={(p) => p.mart_row_key}
				columns={[
					{
						key: "pair",
						header: "Cặp tag",
						render: (p) => `${p.tag_label_a} × ${p.tag_label_b}`,
					},
					{
						key: "co",
						header: "Cùng xuất hiện",
						align: "right",
						render: (p) => p.co_occurrence_count,
					},
					{
						key: "pmi",
						header: "PMI",
						align: "right",
						render: (p) => p.smoothed_pmi?.toFixed(2) ?? "—",
						csvValue: (p) => p.smoothed_pmi,
					},
					{
						key: "lift",
						header: "Lift",
						align: "right",
						render: (p) => p.lift?.toFixed(2) ?? "—",
						csvValue: (p) => p.lift,
					},
					{
						key: "conf",
						header: "Conf A→B",
						align: "right",
						render: (p) =>
							p.confidence_a_to_b !== null
								? `${Math.round(p.confidence_a_to_b * 100)}%`
								: "—",
						csvValue: (p) => p.confidence_a_to_b,
					},
					{
						key: "rlift",
						header: "Rating Lift",
						align: "right",
						render: (p) => p.shrunk_rating_lift?.toFixed(2) ?? "—",
						csvValue: (p) => p.shrunk_rating_lift,
					},
					{
						key: "excess",
						header: "Excess",
						align: "right",
						render: (p) => p.synergy_excess_lift?.toFixed(2) ?? "—",
						csvValue: (p) => p.synergy_excess_lift,
					},
					{
						key: "rel",
						header: "Tin cậy",
						render: (p) => <ReliabilityBadge status={p.reliability_status} />,
						csvValue: (p) => p.reliability_status,
					},
				]}
				chart={
					<>
						<div className="hidden md:block">
							<TagSynergyMatrix
								rows={tagGroup === "all" ? sourceRows : filteredPairs}
								metric={metric}
								minSupport={minSupport}
								maxTags={matrixSize}
								focusTagQuery={searchTag}
								onSelectPair={(key) => onSelectFocus({ type: "pair", key })}
							/>
						</div>
						<div className="md:hidden">
							<TagSynergyMatrix
								rows={tagGroup === "all" ? sourceRows : filteredPairs}
								metric={metric}
								minSupport={minSupport}
								maxTags={Math.min(8, matrixSize)}
								focusTagQuery={searchTag}
								onSelectPair={(key) => onSelectFocus({ type: "pair", key })}
							/>
						</div>
					</>
				}
			/>

			<ChartTableToggle
				title={`Góc phần tư: ${scatterConfig.xLabel} × ${scatterConfig.yLabel}`}
				description="Tùy biến 2 trục để phát hiện các 'Combo vàng' vừa xuất hiện mạnh vừa có điểm cao."
				exportFilename="tag-synergy-quadrant"
				isLoading={loading}
				isEmpty={!loading && scatterConfig.points.length === 0}
				emptyTitle="Không có cặp nào đạt ngưỡng lọc"
				emptyDescription="Thử giảm thanh trượt Support hoặc số lượng đã chấm."
				rows={scatterConfig.points}
				rowKey={(p) => p.id}
				toolbarExtra={
					<>
						<div className="flex items-center gap-2">
							<Label
								htmlFor="synergy-quad-x"
								className="shrink-0 text-xs text-muted-foreground"
							>
								Trục X
							</Label>
							<Select
								value={quadX}
								onValueChange={(v) => setQuadX(v as QuadXKey)}
							>
								<SelectTrigger
									id="synergy-quad-x"
									aria-label="Trục X kết hợp tag"
									className="h-8 w-44 text-xs"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="smoothed_pmi">Smoothed PMI</SelectItem>
									<SelectItem value="lift">Co-occurrence Lift</SelectItem>
									<SelectItem value="support">Support (%)</SelectItem>
									<SelectItem value="confidence_a_to_b">
										Confidence A→B (%)
									</SelectItem>
								</SelectContent>
							</Select>
						</div>
						<div className="flex items-center gap-2">
							<Label
								htmlFor="synergy-quad-y"
								className="shrink-0 text-xs text-muted-foreground"
							>
								Trục Y
							</Label>
							<Select
								value={quadY}
								onValueChange={(v) => setQuadY(v as QuadYKey)}
							>
								<SelectTrigger
									id="synergy-quad-y"
									aria-label="Trục Y kết hợp tag"
									className="h-8 w-44 text-xs"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="shrunk_rating_lift">
										Shrunk Rating Lift
									</SelectItem>
									<SelectItem value="synergy_excess_lift">
										Synergy Excess Lift
									</SelectItem>
									<SelectItem value="shrunk_pair_mean_rating">
										Điểm co cặp tag
									</SelectItem>
								</SelectContent>
							</Select>
						</div>
					</>
				}
				columns={[
					{ key: "label", header: "Cặp tag", render: (p) => p.label },
					{
						key: "x",
						header: scatterConfig.xLabel,
						align: "right",
						render: (p) => p.x.toFixed(2),
					},
					{
						key: "y",
						header: scatterConfig.yLabel,
						align: "right",
						render: (p) => p.y.toFixed(2),
					},
					{ key: "size", header: "n", align: "right", render: (p) => p.size },
				]}
				chart={
					<QuadrantScatterChart
						data={scatterConfig.points}
						xLabel={scatterConfig.xLabel}
						yLabel={scatterConfig.yLabel}
						xRef={scatterConfig.xRef}
						yRef={scatterConfig.yRef}
						quadrantLabels={{
							topRight: "Combo vàng",
							topLeft: "Hiếm nhưng hợp",
							bottomRight: "Hay gặp nhưng nhạt",
							bottomLeft: "Ít hợp",
						}}
						onSelect={(id) => onSelectFocus({ type: "pair", key: id })}
					/>
				}
			/>
		</div>
	);
};
