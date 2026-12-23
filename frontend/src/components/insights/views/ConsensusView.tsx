import { ArrowRight } from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import { ConsensusScatterChart } from "@/components/insights/charts/ConsensusScatterChart";
import { ChartControlBar } from "@/components/insights/shared/ChartControlBar";
import { ChartTableToggle } from "@/components/insights/shared/ChartTableToggle";
import { MetricExplainer } from "@/components/insights/shared/MetricExplainer";
import { ReliabilityBadge } from "@/components/insights/shared/ReliabilityBadge";
import { StatCard } from "@/components/patterns/StatCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { Switch } from "@/components/ui/switch";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { labelProviderVi } from "@/config/insights/insightTemplates";
import type {
	ExternalConsensusRow,
	FocusTarget,
	MangaInsightProfileRow,
} from "@/types/insights";

export interface ConsensusViewProps {
	loading: boolean;
	rows: ExternalConsensusRow[];
	mangaRows?: MangaInsightProfileRow[];
	isPopulationFiltered?: boolean;
	onSelectFocus: (target: FocusTarget) => void;
	onOpenTrackerQueue: () => void;
}

type DirectionFilter = "all" | "higher" | "lower";
type ScatterMode = "ext_vs_personal" | "ext_vs_gap" | "sample_vs_gap";

const SCATTER_META: Record<
	ScatterMode,
	{
		label: string;
		title: string;
		xAxis: "external_score" | "sample_count";
		yAxis: "personal_rating" | "gap";
	}
> = {
	ext_vs_personal: {
		label: "Cộng đồng × Cá nhân",
		title: "So sánh điểm cá nhân × Cộng đồng",
		xAxis: "external_score",
		yAxis: "personal_rating",
	},
	ext_vs_gap: {
		label: "Cộng đồng × Chênh lệch Gap",
		title: "Chênh lệch điểm (Gap) theo điểm cộng đồng",
		xAxis: "external_score",
		yAxis: "gap",
	},
	sample_vs_gap: {
		label: "Số lượt chấm × Chênh lệch Gap",
		title: "Chênh lệch điểm (Gap) theo độ phổ biến cộng đồng",
		xAxis: "sample_count",
		yAxis: "gap",
	},
};

export const ConsensusView: React.FC<ConsensusViewProps> = ({
	loading,
	rows,
	mangaRows,
	isPopulationFiltered = false,
	onSelectFocus,
	onOpenTrackerQueue,
}) => {
	const [providerFilter, setProviderFilter] = useState<string>("all");
	const [directionFilter, setDirectionFilter] =
		useState<DirectionFilter>("all");
	const [search, setSearch] = useState<string>("");
	const [outlierThreshold, setOutlierThreshold] = useState<number>(2.0);
	const [outliersOnlyOnChart, setOutliersOnlyOnChart] =
		useState<boolean>(false);
	const [scatterMode, setScatterMode] =
		useState<ScatterMode>("ext_vs_personal");

	const isModified =
		providerFilter !== "all" ||
		directionFilter !== "all" ||
		search !== "" ||
		outlierThreshold !== 2.0 ||
		outliersOnlyOnChart;

	const activeFilterCount = [
		providerFilter !== "all",
		directionFilter !== "all",
		search.trim() !== "",
		outliersOnlyOnChart,
	].filter(Boolean).length;

	const handleReset = () => {
		setProviderFilter("all");
		setDirectionFilter("all");
		setSearch("");
		setOutlierThreshold(2.0);
		setOutliersOnlyOnChart(false);
	};

	const isLiveCohort = Boolean(isPopulationFiltered && mangaRows);

	const cohortMangaIds = useMemo(
		() =>
			isLiveCohort && mangaRows
				? new Set(mangaRows.map((m) => m.manga_id))
				: null,
		[isLiveCohort, mangaRows],
	);

	const baseFiltered = useMemo(() => {
		const q = search.trim().toLowerCase();
		return rows.filter((r) => {
			if (cohortMangaIds && !cohortMangaIds.has(r.manga_id)) return false;
			if (providerFilter !== "all" && r.provider_source !== providerFilter)
				return false;
			if (directionFilter === "higher" && (r.personal_external_gap ?? 0) <= 0)
				return false;
			if (directionFilter === "lower" && (r.personal_external_gap ?? 0) >= 0)
				return false;
			if (q && !r.manga_title.toLowerCase().includes(q)) return false;
			return true;
		});
	}, [rows, cohortMangaIds, providerFilter, directionFilter, search]);

	const activeScatter = SCATTER_META[scatterMode];

	const chartRows = useMemo(
		() =>
			outliersOnlyOnChart
				? baseFiltered.filter((r) => (r.abs_gap ?? 0) >= outlierThreshold)
				: baseFiltered,
		[baseFiltered, outliersOnlyOnChart, outlierThreshold],
	);

	const providerStats = useMemo(() => {
		const groups = new Map<string, number[]>();
		for (const r of baseFiltered) {
			if (
				r.score_kind !== "provider_aggregate" ||
				r.personal_external_gap === null
			)
				continue;
			const list = groups.get(r.provider_source) ?? [];
			list.push(r.personal_external_gap);
			groups.set(r.provider_source, list);
		}
		return Array.from(groups.entries()).map(([provider, gaps]) => {
			const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
			return { provider, n: gaps.length, mean };
		});
	}, [baseFiltered]);

	const outliers = useMemo(() => {
		return baseFiltered
			.filter((r) => (r.abs_gap ?? 0) >= outlierThreshold)
			.sort((a, b) => (b.abs_gap ?? 0) - (a.abs_gap ?? 0));
	}, [baseFiltered, outlierThreshold]);

	return (
		<div className="space-y-6">
			<ChartControlBar
				summary={`${chartRows.length} điểm · ${outliers.length} lệch mạnh`}
				activeCount={activeFilterCount}
				isModified={isModified}
				onReset={handleReset}
			>
				<div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
					<div className="space-y-1.5">
						<Label
							htmlFor="consensus-provider-select"
							className="text-xs text-muted-foreground"
						>
							Nguồn đối chiếu
						</Label>
						<Select value={providerFilter} onValueChange={setProviderFilter}>
							<SelectTrigger
								id="consensus-provider-select"
								aria-label="Nguồn đối chiếu"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="all">Tất cả nguồn</SelectItem>
								<SelectItem value="myanimelist_aggregate">
									MyAnimeList
								</SelectItem>
								<SelectItem value="anilist_aggregate">AniList</SelectItem>
								<SelectItem value="myanimelist_reviews">Review MAL</SelectItem>
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-1.5">
						<Label
							htmlFor="consensus-dir-select"
							className="text-xs text-muted-foreground"
						>
							Hướng chênh lệch
						</Label>
						<Select
							value={directionFilter}
							onValueChange={(v) => setDirectionFilter(v as DirectionFilter)}
						>
							<SelectTrigger
								id="consensus-dir-select"
								aria-label="Hướng chênh lệch"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="all">Cả hai hướng</SelectItem>
								<SelectItem value="higher">
									Tôi chấm cao hơn (&gt; 0)
								</SelectItem>
								<SelectItem value="lower">
									Cộng đồng chấm cao hơn (&lt; 0)
								</SelectItem>
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-1.5">
						<Label
							htmlFor="consensus-search-input"
							className="text-xs text-muted-foreground"
						>
							Tìm manga
						</Label>
						<Input
							id="consensus-search-input"
							type="search"
							value={search}
							onChange={(e) => setSearch(e.target.value)}
							placeholder="Nhập tên manga..."
							aria-label="Tìm manga so sánh"
							className="h-9 text-xs"
						/>
					</div>

					<div className="space-y-2">
						<Label className="text-xs text-muted-foreground">
							Ngưỡng lệch mạnh: |gap| ≥ {outlierThreshold.toFixed(1)}
						</Label>
						<Slider
							min={0.5}
							max={4.0}
							step={0.5}
							value={[outlierThreshold]}
							onValueChange={([v]) => setOutlierThreshold(v ?? 2.0)}
							aria-label="Ngưỡng chênh lệch điểm"
						/>
					</div>
				</div>

				<div className="mt-4 flex flex-wrap items-center gap-4 border-t border-border/60 pt-3">
					<div className="flex items-center gap-2">
						<Switch
							id="consensus-outliers-only"
							checked={outliersOnlyOnChart}
							onCheckedChange={setOutliersOnlyOnChart}
						/>
						<Label htmlFor="consensus-outliers-only" className="text-xs">
							Chỉ hiện các bộ lệch ≥ {outlierThreshold.toFixed(1)} trên biểu đồ
						</Label>
					</div>
				</div>
			</ChartControlBar>

			<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
				{providerStats.map((st) => (
					<StatCard
						key={st.provider}
						label={`Độ khắt khe vs ${labelProviderVi(st.provider)}`}
						value={`${st.mean >= 0 ? "+" : ""}${st.mean.toFixed(2)}`}
						hint={`n=${st.n} manga (${st.mean < 0 ? "chấm khắt khe hơn" : "chấm dễ dãi hơn"})`}
						accent={Math.abs(st.mean) >= 0.5 ? "warning" : "info"}
					/>
				))}
				<Card className="flex flex-col justify-center">
					<CardContent className="flex flex-wrap items-center justify-between gap-2 p-4">
						<p className="text-xs text-muted-foreground">
							Bổ sung điểm MAL/AniList cho các manga bạn đã chấm.
						</p>
						<Button type="button" size="sm" onClick={onOpenTrackerQueue}>
							Làm giàu tracker
							<ArrowRight className="size-3.5" />
						</Button>
					</CardContent>
				</Card>
			</div>

			<ChartTableToggle
				title={activeScatter.title}
				description={
					activeScatter.yAxis === "gap"
						? `Đường ngang y=0 là đồng thuận tuyệt đối; dải nét mờ biểu thị ±${outlierThreshold.toFixed(1)} điểm.`
						: `Đường chéo nét đứt y=x là đồng thuận tuyệt đối; dải nét mờ biểu thị ±${outlierThreshold.toFixed(1)} điểm.`
				}
				exportFilename="external-consensus"
				extraActions={
					<div className="flex flex-wrap items-center gap-2">
						{isLiveCohort && mangaRows && (
							<Badge variant="secondary" className="text-xs tabular-nums">
								Tính trực tiếp trên {mangaRows.length} manga đã lọc
							</Badge>
						)}
						<MetricExplainer
							metricId="personal_external_gap"
							caveatCode="sparse_external"
						/>
					</div>
				}
				toolbarExtra={
					<div className="flex items-center gap-2">
						<Label
							htmlFor="consensus-axis-mode"
							className="shrink-0 text-xs text-muted-foreground"
						>
							Trục X / Trục Y
						</Label>
						<Select
							value={scatterMode}
							onValueChange={(v) => setScatterMode(v as ScatterMode)}
						>
							<SelectTrigger
								id="consensus-axis-mode"
								aria-label="Chọn cặp trục X và Y"
								className="h-8 w-56 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{(Object.keys(SCATTER_META) as ScatterMode[]).map((k) => (
									<SelectItem key={k} value={k}>
										{SCATTER_META[k].label}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
				}
				isLoading={loading}
				isEmpty={!loading && chartRows.length === 0}
				emptyTitle="Không có manga nào khớp bộ lọc"
				emptyDescription="Thử giảm ngưỡng chênh lệch hoặc đổi nguồn đối chiếu."
				rows={chartRows}
				rowKey={(r) => r.mart_row_key}
				columns={[
					{ key: "t", header: "Manga", render: (r) => r.manga_title },
					{
						key: "p",
						header: "Nguồn",
						render: (r) => labelProviderVi(r.provider_source),
						csvValue: (r) => r.provider_source,
					},
					{
						key: "pr",
						header: "Cá nhân",
						align: "right",
						render: (r) => r.personal_rating ?? "—",
						csvValue: (r) => r.personal_rating,
					},
					{
						key: "ex",
						header: "Cộng đồng (0–10)",
						align: "right",
						render: (r) => r.external_score_normalized_10?.toFixed(2) ?? "—",
						csvValue: (r) => r.external_score_normalized_10,
					},
					{
						key: "gap",
						header: "Chênh lệch",
						align: "right",
						render: (r) => r.personal_external_gap?.toFixed(2) ?? "—",
						csvValue: (r) => r.personal_external_gap,
					},
				]}
				chart={
					<ConsensusScatterChart
						rows={chartRows}
						bandThreshold={outlierThreshold}
						xAxis={activeScatter.xAxis}
						yAxis={activeScatter.yAxis}
						onSelectManga={(id) => onSelectFocus({ type: "manga", key: id })}
					/>
				}
			/>

			<Card>
				<CardHeader className="pb-2">
					<CardTitle className="font-heading text-base font-bold">
						Các bộ lệch mạnh (|gap| ≥ {outlierThreshold.toFixed(1)}) —{" "}
						{outliers.length} dòng
					</CardTitle>
				</CardHeader>
				<CardContent>
					{outliers.length === 0 ? (
						<p className="py-6 text-center text-xs text-muted-foreground">
							Chưa có manga nào lệch ≥ {outlierThreshold.toFixed(1)} điểm so với
							bộ lọc hiện tại.
						</p>
					) : (
						<section
							className="overflow-x-auto rounded-lg border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
							aria-label="Bảng các bộ lệch mạnh"
							// biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard scrolling required by axe scrollable-region-focusable.
							tabIndex={0}
						>
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>Manga</TableHead>
										<TableHead>Nguồn</TableHead>
										<TableHead className="text-right">Cá nhân</TableHead>
										<TableHead className="text-right">Cộng đồng</TableHead>
										<TableHead className="text-right">Lệch</TableHead>
										<TableHead className="text-right">Độ mới (ngày)</TableHead>
										<TableHead>Tin cậy</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{outliers.map((o) => (
										<TableRow
											key={o.mart_row_key}
											className="cursor-pointer hover:bg-accent/40"
											onClick={() =>
												onSelectFocus({ type: "manga", key: o.manga_id })
											}
										>
											<TableCell className="font-medium">
												{o.manga_title}
											</TableCell>
											<TableCell>
												{labelProviderVi(o.provider_source)}
											</TableCell>
											<TableCell className="text-right tabular-nums">
												{o.personal_rating ?? "—"}
											</TableCell>
											<TableCell className="text-right tabular-nums">
												{o.external_score_normalized_10?.toFixed(2) ?? "—"}
											</TableCell>
											<TableCell className="text-right font-semibold tabular-nums">
												{o.personal_external_gap !== null
													? `${o.personal_external_gap >= 0 ? "+" : ""}${o.personal_external_gap.toFixed(2)}`
													: "—"}
											</TableCell>
											<TableCell className="text-right tabular-nums">
												{o.freshness_days ?? "—"}
											</TableCell>
											<TableCell>
												<ReliabilityBadge status={o.reliability_status} />
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</section>
					)}
				</CardContent>
			</Card>
		</div>
	);
};
