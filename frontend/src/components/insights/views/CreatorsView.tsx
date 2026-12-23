import type React from "react";
import { useMemo, useState } from "react";
import {
	type ForestDatum,
	ForestPlotChart,
} from "@/components/insights/charts/ForestPlotChart";
import { QuadrantScatterChart } from "@/components/insights/charts/QuadrantScatterChart";
import { ChartControlBar } from "@/components/insights/shared/ChartControlBar";
import { ChartTableToggle } from "@/components/insights/shared/ChartTableToggle";
import { ReliabilityBadge } from "@/components/insights/shared/ReliabilityBadge";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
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
import { recomputeCreatorsFromPopulation } from "@/lib/dynamicChartEngine";
import { recomputeShrunkMean } from "@/lib/insightScoring";
import type {
	CreatorConsistencyRow,
	FocusTarget,
	MangaInsightProfileRow,
} from "@/types/insights";

export interface CreatorsViewProps {
	loading: boolean;
	rows: CreatorConsistencyRow[];
	mangaRows?: MangaInsightProfileRow[];
	isPopulationFiltered?: boolean;
	onSelectFocus: (target: FocusTarget) => void;
}

type RoleFilter = "author" | "artist" | "all";
type SortKey = "shrunk" | "raw" | "rated_count" | "backlog_work_count";
type DispersionKey = "rating_stddev" | "rating_iqr";

export const CreatorsView: React.FC<CreatorsViewProps> = ({
	loading,
	rows,
	mangaRows,
	isPopulationFiltered = false,
	onSelectFocus,
}) => {
	const [role, setRole] = useState<RoleFilter>("author");
	const [search, setSearch] = useState<string>("");
	const [minRated, setMinRated] = useState<number>(3);
	const [priorK, setPriorK] = useState<number>(5);
	const [dispersionMetric, setDispersionMetric] =
		useState<DispersionKey>("rating_stddev");
	const [sortBy, setSortBy] = useState<SortKey>("shrunk");
	const [topN, setTopN] = useState<number>(20);
	const [highConfidenceOnly, setHighConfidenceOnly] = useState<boolean>(true);
	const [autoZoom, setAutoZoom] = useState<boolean>(true);

	const isModified =
		role !== "author" ||
		search !== "" ||
		minRated !== 3 ||
		priorK !== 5 ||
		dispersionMetric !== "rating_stddev" ||
		sortBy !== "shrunk" ||
		topN !== 20 ||
		!highConfidenceOnly ||
		!autoZoom;

	const activeFilterCount = [
		role !== "author",
		search.trim() !== "",
		minRated !== 3,
		!highConfidenceOnly,
	].filter(Boolean).length;

	const handleReset = () => {
		setRole("author");
		setSearch("");
		setMinRated(3);
		setPriorK(5);
		setDispersionMetric("rating_stddev");
		setSortBy("shrunk");
		setTopN(20);
		setHighConfidenceOnly(true);
		setAutoZoom(true);
	};

	const isLiveCohort = Boolean(isPopulationFiltered && mangaRows);

	const sourceRows = useMemo(
		() =>
			isLiveCohort && mangaRows
				? recomputeCreatorsFromPopulation(mangaRows, rows, priorK)
				: rows,
		[isLiveCohort, mangaRows, rows, priorK],
	);

	const baseline = sourceRows[0]?.global_baseline_mean ?? 7.0;

	const eligible = useMemo(() => {
		const q = search.trim().toLowerCase();
		const list = sourceRows
			.filter((r) => {
				if (role !== "all" && r.role !== role) return false;
				if (highConfidenceOnly && r.identity_confidence !== "high")
					return false;
				if (r.rated_work_count < minRated) return false;
				if (q && !r.creator_name.toLowerCase().includes(q)) return false;
				return true;
			})
			.map((r) => {
				const base = r.global_baseline_mean ?? baseline;
				const shrunk =
					recomputeShrunkMean(
						r.raw_mean_rating,
						r.rated_work_count,
						base,
						priorK,
					) ??
					r.shrunk_mean_rating ??
					base;
				return { row: r, shrunk, lift: shrunk - base };
			});

		list.sort((a, b) => {
			if (sortBy === "raw")
				return (b.row.raw_mean_rating ?? 0) - (a.row.raw_mean_rating ?? 0);
			if (sortBy === "rated_count")
				return b.row.rated_work_count - a.row.rated_work_count;
			if (sortBy === "backlog_work_count")
				return (
					(b.row.backlog_work_count ?? 0) - (a.row.backlog_work_count ?? 0)
				);
			return b.shrunk - a.shrunk;
		});
		return list;
	}, [
		sourceRows,
		role,
		highConfidenceOnly,
		minRated,
		search,
		priorK,
		sortBy,
		baseline,
	]);

	const forestData = useMemo<ForestDatum[]>(
		() =>
			eligible.slice(0, topN).map(({ row: c, shrunk }) => {
				const lo =
					c.ci95_lower !== null ? Math.max(0, shrunk - c.ci95_lower) : 0;
				const hi =
					c.ci95_upper !== null ? Math.max(0, c.ci95_upper - shrunk) : 0;
				return {
					id: c.creator_id,
					label:
						role === "all"
							? `${c.creator_name} (${c.role === "artist" ? "HS" : "TG"})`
							: c.creator_name,
					estimate: shrunk,
					raw: c.raw_mean_rating,
					errorLow: lo,
					errorHigh: hi,
					n: c.rated_work_count,
					reliability: c.reliability_status,
				};
			}),
		[eligible, topN, role],
	);

	const dispersionLabel =
		dispersionMetric === "rating_iqr"
			? "Khoảng tứ phân vị (IQR)"
			: "Độ lệch chuẩn điểm (σ)";

	const quadrantData = useMemo(
		() =>
			eligible
				.filter((item) => item.row[dispersionMetric] !== null)
				.map((item) => ({
					id: item.row.creator_id,
					label: item.row.creator_name,
					x: Number((item.row[dispersionMetric] as number).toFixed(2)),
					y: Number(item.lift.toFixed(2)),
					size: item.row.rated_work_count,
					subtitle: `n=${item.row.rated_work_count}`,
				})),
		[eligible, dispersionMetric],
	);

	return (
		<div className="space-y-6">
			<ChartControlBar
				summary={`${eligible.length} hồ sơ`}
				activeCount={activeFilterCount}
				isModified={isModified}
				onReset={handleReset}
			>
				<div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
					<div className="space-y-1.5">
						<Label
							htmlFor="creator-role-select"
							className="text-xs text-muted-foreground"
						>
							Vai trò
						</Label>
						<Select
							value={role}
							onValueChange={(v) => setRole(v as RoleFilter)}
						>
							<SelectTrigger
								id="creator-role-select"
								aria-label="Vai trò tác giả"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="author">Tác giả (Author)</SelectItem>
								<SelectItem value="artist">Họa sĩ (Artist)</SelectItem>
								<SelectItem value="all">Cả hai vai trò</SelectItem>
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-1.5">
						<Label
							htmlFor="creator-sort-select"
							className="text-xs text-muted-foreground"
						>
							Sắp xếp
						</Label>
						<Select
							value={sortBy}
							onValueChange={(v) => setSortBy(v as SortKey)}
						>
							<SelectTrigger
								id="creator-sort-select"
								aria-label="Sắp xếp tác giả"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="shrunk">Shrunk Mean giảm dần</SelectItem>
								<SelectItem value="raw">Raw Mean giảm dần</SelectItem>
								<SelectItem value="rated_count">Số tác phẩm đã chấm</SelectItem>
								<SelectItem value="backlog_work_count">
									Còn nhiều backlog chưa đọc
								</SelectItem>
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-1.5">
						<Label
							htmlFor="creator-disp-select"
							className="text-xs text-muted-foreground"
						>
							Độ đo phân tán (Trục X)
						</Label>
						<Select
							value={dispersionMetric}
							onValueChange={(v) => setDispersionMetric(v as DispersionKey)}
						>
							<SelectTrigger
								id="creator-disp-select"
								aria-label="Độ đo phân tán"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="rating_stddev">Độ lệch chuẩn (σ)</SelectItem>
								<SelectItem value="rating_iqr">
									Khoảng tứ phân vị (IQR)
								</SelectItem>
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-1.5">
						<Label
							htmlFor="creator-topn-select"
							className="text-xs text-muted-foreground"
						>
							Số mục hiển thị
						</Label>
						<Select
							value={String(topN)}
							onValueChange={(v) => setTopN(Number(v))}
						>
							<SelectTrigger
								id="creator-topn-select"
								aria-label="Số tác giả hiển thị"
								className="h-9 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{[10, 20, 30].map((n) => (
									<SelectItem key={n} value={String(n)}>
										Top {n}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-1.5">
						<Label
							htmlFor="creator-search-input"
							className="text-xs text-muted-foreground"
						>
							Tìm nhanh tên
						</Label>
						<Input
							id="creator-search-input"
							type="search"
							value={search}
							onChange={(e) => setSearch(e.target.value)}
							placeholder="Ví dụ: Urasawa, Inoue..."
							aria-label="Tìm tác giả hoặc họa sĩ"
							className="h-9 text-xs"
						/>
					</div>

					<div className="space-y-2">
						<Label className="text-xs text-muted-foreground">
							Số tác phẩm đã chấm tối thiểu: {minRated}
						</Label>
						<Slider
							min={1}
							max={10}
							step={1}
							value={[minRated]}
							onValueChange={([v]) => setMinRated(v ?? 3)}
							aria-label="Số tác phẩm đã chấm tối thiểu"
						/>
					</div>

					<div className="space-y-2">
						<Label className="text-xs text-muted-foreground">
							Độ thận trọng k = {priorK}
						</Label>
						<Slider
							min={0}
							max={20}
							step={1}
							value={[priorK]}
							onValueChange={([v]) => setPriorK(v ?? 5)}
							aria-label="Độ thận trọng k tác giả"
						/>
					</div>
				</div>

				<div className="mt-4 flex flex-wrap items-center gap-5 border-t border-border/60 pt-3">
					<div className="flex items-center gap-2">
						<Switch
							id="creator-high-conf"
							checked={highConfidenceOnly}
							onCheckedChange={setHighConfidenceOnly}
						/>
						<Label htmlFor="creator-high-conf" className="text-xs">
							Chỉ định danh UUID chuẩn (high confidence)
						</Label>
					</div>
					<div className="flex items-center gap-2">
						<Switch
							id="creator-auto-zoom"
							checked={autoZoom}
							onCheckedChange={setAutoZoom}
						/>
						<Label htmlFor="creator-auto-zoom" className="text-xs">
							Tự phóng to trục X
						</Label>
					</div>
				</div>
			</ChartControlBar>

			{!loading && eligible.length < 5 && (
				<Card className="border-warning-border bg-warning-subtle">
					<CardContent className="py-4 text-xs text-warning-foreground">
						Đang có ít hồ sơ thỏa bộ lọc. Bạn có thể hạ ngưỡng tác phẩm đã chấm
						tối thiểu hoặc chấm điểm thêm để xếp hạng đáng tin cậy hơn.
					</CardContent>
				</Card>
			)}

			<ChartTableToggle
				title={`Xếp hạng điểm co (Shrunk k=${priorK}) & CI95`}
				description="Bấm vào tên/điểm để mở danh sách tác phẩm và liên kết sang trang tác giả."
				exportFilename="creator-consistency"
				extraActions={
					isLiveCohort && mangaRows ? (
						<Badge variant="secondary" className="text-xs tabular-nums">
							Tính trực tiếp trên {mangaRows.length} manga đã lọc
						</Badge>
					) : undefined
				}
				isLoading={loading}
				isEmpty={!loading && eligible.length === 0}
				rows={eligible}
				rowKey={(item) => item.row.mart_row_key}
				columns={[
					{
						key: "n",
						header: "Tên",
						render: (i) => i.row.creator_name,
						csvValue: (i) => i.row.creator_name,
					},
					{
						key: "role",
						header: "Vai trò",
						render: (i) => (i.row.role === "artist" ? "Họa sĩ" : "Tác giả"),
						csvValue: (i) => i.row.role,
					},
					{
						key: "r",
						header: "Đã chấm / Tổng",
						align: "right",
						render: (i) =>
							`${i.row.rated_work_count}/${i.row.distinct_manga_count}`,
						csvValue: (i) => i.row.rated_work_count,
					},
					{
						key: "raw",
						header: "Raw",
						align: "right",
						render: (i) => i.row.raw_mean_rating?.toFixed(2) ?? "—",
						csvValue: (i) => i.row.raw_mean_rating,
					},
					{
						key: "s",
						header: `Shrunk (k=${priorK})`,
						align: "right",
						render: (i) => i.shrunk.toFixed(2),
						csvValue: (i) => Number(i.shrunk.toFixed(3)),
					},
					{
						key: "sd",
						header: dispersionMetric === "rating_iqr" ? "IQR" : "σ",
						align: "right",
						render: (i) => i.row[dispersionMetric]?.toFixed(2) ?? "—",
						csvValue: (i) => i.row[dispersionMetric],
					},
					{
						key: "bl",
						header: "Backlog",
						align: "right",
						render: (i) => i.row.backlog_work_count ?? 0,
						csvValue: (i) => i.row.backlog_work_count ?? 0,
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
						showRaw
						autoZoom={autoZoom}
						onSelect={(id) => onSelectFocus({ type: "creator", key: id })}
					/>
				}
			/>

			<ChartTableToggle
				title={`Góc phần tư: ${dispersionLabel} × Shrunk Lift`}
				description="Trục X càng thấp càng ổn định. Góc trên-trái là nhóm yêu thích nhất quán."
				exportFilename="creator-consistency-quadrant"
				isLoading={loading}
				isEmpty={!loading && quadrantData.length === 0}
				rows={quadrantData}
				rowKey={(p) => p.id}
				columns={[
					{ key: "l", header: "Tên", render: (p) => p.label },
					{
						key: "x",
						header: dispersionMetric === "rating_iqr" ? "IQR" : "σ",
						align: "right",
						render: (p) => p.x.toFixed(2),
					},
					{
						key: "y",
						header: "Lift",
						align: "right",
						render: (p) => p.y.toFixed(2),
					},
				]}
				chart={
					<QuadrantScatterChart
						data={quadrantData}
						xLabel={dispersionLabel}
						yLabel="Shrunk Lift"
						xRef={dispersionMetric === "rating_iqr" ? 1.5 : 1.2}
						yRef={0}
						quadrantLabels={{
							topLeft: "Yêu thích ổn định",
							topRight: "Thất thường (cao)",
							bottomLeft: "Ổn định nhưng nhạt",
							bottomRight: "Không hợp",
						}}
						onSelect={(id) => onSelectFocus({ type: "creator", key: id })}
					/>
				}
			/>
		</div>
	);
};
