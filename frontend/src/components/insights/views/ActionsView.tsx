import { useVirtualizer } from "@tanstack/react-virtual";
import { Download, Info, RotateCcw, SlidersHorizontal } from "lucide-react";
import type React from "react";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { ActionRowCard } from "@/components/insights/actions/ActionRowCard";
import { DataState } from "@/components/patterns/DataState";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogMedia,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
	type BatchProgress,
	MAX_BATCH_SIZE,
	type UpdateMangaActionInput,
} from "@/hooks/useInsightActions";
import { exportRowsToCsv } from "@/lib/arrowLoader";
import {
	DEFAULT_FIT_WEIGHTS_V2,
	type FitWeightsV2,
	recomputePredictedRatingV2,
} from "@/lib/insightScoring";
import type { ActionQueueId, MangaInsightProfileRow } from "@/types/insights";

export interface ActionsViewProps {
	loading: boolean;
	isLegacyRelease: boolean;
	rows: MangaInsightProfileRow[];
	initialQueue: ActionQueueId;
	initialSub?: string | null;
	doneIds: Set<string>;
	busyIds: Set<string>;
	batchProgress: BatchProgress;
	onMarkDone: (mangaId: string) => void;
	onExecuteSingle: (input: UpdateMangaActionInput) => Promise<unknown>;
	onExecuteBatch: (inputs: UpdateMangaActionInput[]) => Promise<void>;
	onResetBatchSummary: () => void;
}

const QUEUE_META: Record<ActionQueueId, { label: string; desc: string }> = {
	next_read: {
		label: "Khám phá đọc tiếp",
		desc: "Ưu tiên tác phẩm đã kết thúc phát hành (tùy chọn bật truyện đang ra) và xếp hạng bằng Taste-Fit v2.",
	},
	completed_unrated: {
		label: "Chấm điểm & Review",
		desc: "Bắt đầu từ truyện đã viết review nhưng quên chấm điểm, sau đó đến series và oneshot.",
	},
	stale_backlog: {
		label: "Dọn dẹp & Bất thường",
		desc: "Xử lý xung đột trạng thái đọc/phát hành, truyện đã tải chưa đọc và backlog lệch gu (dự đoán ≤ 6.8).",
	},
	metadata_fix: {
		label: "Sửa Metadata thực chất",
		desc: "Loại bỏ dương tính giả (published_start_date null & ongoing thiếu ch). Chỉ giữ lỗi catalog thực chất.",
	},
	tracker_enrichment: {
		label: "Làm giàu Tracker",
		desc: "Chỉ hiển thị tác phẩm có sẵn liên kết MyAnimeList hoặc AniList để đồng bộ hiệu quả.",
	},
};

const SUB_LENSES: Record<
	ActionQueueId,
	Array<{ id: string; label: string }>
> = {
	next_read: [
		{ id: "all", label: "Top Taste-Fit v2" },
		{ id: "fav_creator", label: "Tác giả ruột" },
		{ id: "award_winning", label: "Đạt giải thưởng" },
		{ id: "plan_to_read", label: "Plan-to-Read đã END" },
	],
	completed_unrated: [
		{ id: "reviewed_unrated", label: "Đã review quên chấm" },
		{ id: "series_unrated", label: "Series chưa chấm" },
		{ id: "oneshot_unrated", label: "Oneshot chưa chấm" },
		{ id: "high_rated_review", label: "Tâm đắc ≥8.5 thiếu review" },
	],
	stale_backlog: [
		{ id: "on_hold_completed", label: "Tạm dừng đã END" },
		{ id: "done_ongoing", label: "Hoàn thành nhưng ongoing" },
		{ id: "downloaded_unread", label: "Đã tải chưa đọc" },
		{ id: "low_fit", label: "Backlog lệch gu (≤ 6.8)" },
	],
	metadata_fix: [
		{ id: "all", label: "Tất cả lỗi thật" },
		{ id: "missing_chapters_completed", label: "Thiếu chương (END)" },
		{ id: "invalid_or_missing_year", label: "Thiếu/sai năm" },
		{ id: "manual_no_mangadex_id", label: "Thủ công thiếu MD ID" },
	],
	tracker_enrichment: [
		{ id: "rated", label: "Đã chấm thiếu điểm ngoài" },
		{ id: "high_fit", label: "Backlog dự đoán ≥ 8.0" },
		{ id: "stale", label: "Tracker cũ > 30 ngày" },
	],
};

const DURATION_CHIPS = [
	{ id: "all", label: "Mọi độ dài" },
	{ id: "short", label: "Ngắn / Oneshot" },
	{ id: "medium", label: "Vừa (16–50)" },
	{ id: "long", label: "Dài (51+)" },
] as const;

type DurationFilter = (typeof DURATION_CHIPS)[number]["id"];

function defaultSubForQueue(q: ActionQueueId): string {
	return SUB_LENSES[q][0]?.id ?? "all";
}

export const ActionsView: React.FC<ActionsViewProps> = ({
	loading,
	isLegacyRelease,
	rows,
	initialQueue,
	initialSub,
	doneIds,
	busyIds,
	batchProgress,
	onMarkDone,
	onExecuteSingle,
	onExecuteBatch,
	onResetBatchSummary,
}) => {
	const [queue, setQueue] = useState<ActionQueueId>(initialQueue);
	const [subLens, setSubLens] = useState<string>(
		initialSub || defaultSubForQueue(initialQueue),
	);
	const [duration, setDuration] = useState<DurationFilter>("all");
	const [includeOngoing, setIncludeOngoing] = useState(false);
	const [weights, setWeights] = useState<FitWeightsV2>(DEFAULT_FIT_WEIGHTS_V2);
	const [ratingDrafts, setRatingDrafts] = useState<Record<string, number>>({});
	const [batchConfirmOpen, setBatchConfirmOpen] = useState(false);

	const scrollRef = useRef<HTMLDivElement>(null);
	const topSpacerRef = useRef<HTMLDivElement>(null);
	const bottomSpacerRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		setQueue(initialQueue);
		setSubLens(
			initialSub && SUB_LENSES[initialQueue].some((s) => s.id === initialSub)
				? initialSub
				: defaultSubForQueue(initialQueue),
		);
	}, [initialQueue, initialSub]);

	const handleQueueChange = useCallback((nextQueue: ActionQueueId) => {
		setQueue(nextQueue);
		setSubLens(defaultSubForQueue(nextQueue));
	}, []);

	const handleDraftRatingChange = useCallback(
		(mangaId: string, val: number) => {
			setRatingDrafts((prev) => ({ ...prev, [mangaId]: val }));
		},
		[],
	);

	const isV2Data = useMemo(
		() => rows.some((r) => r.is_real_metadata_gap !== undefined),
		[rows],
	);

	const activeRows = useMemo(
		() => rows.filter((r) => !doneIds.has(r.manga_id)),
		[rows, doneIds],
	);

	const queueCounts = useMemo<Record<ActionQueueId, number>>(() => {
		let nextRead = 0;
		let rateRev = 0;
		let cleanup = 0;
		let meta = 0;
		let tracker = 0;
		for (const r of activeRows) {
			if (isV2Data) {
				const unreadPool =
					r.read_status === "unread" || r.read_status === "plan_to_read";
				const pubOk = includeOngoing || r.publication_status === "completed";
				if (unreadPool && pubOk && r.predicted_rating !== null) nextRead += 1;
				if (
					r.is_reviewed_unrated ||
					r.is_completed_series_unrated ||
					r.is_completed_oneshot_unrated ||
					r.is_high_rated_no_review ||
					r.is_favorite_draft_review
				) {
					rateRev += 1;
				}
				if (
					r.is_on_hold_pub_completed ||
					r.is_read_completed_pub_ongoing ||
					r.is_downloaded_unread ||
					r.is_backlog_low_fit
				) {
					cleanup += 1;
				}
				if (r.is_real_metadata_gap) meta += 1;
				if (
					r.is_enrichable_rated ||
					r.is_enrichable_high_fit_backlog ||
					r.has_stale_tracker
				) {
					tracker += 1;
				}
			} else {
				if (r.is_next_read_candidate) nextRead += 1;
				if (r.is_completed_unrated) rateRev += 1;
				if (r.is_stale_backlog) cleanup += 1;
				if (r.needs_metadata_fix) meta += 1;
				if (r.needs_tracker_enrichment) tracker += 1;
			}
		}
		return {
			next_read: nextRead,
			completed_unrated: rateRev,
			stale_backlog: cleanup,
			metadata_fix: meta,
			tracker_enrichment: tracker,
		};
	}, [activeRows, isV2Data, includeOngoing]);

	const items = useMemo(() => {
		const scoreOf = (r: MangaInsightProfileRow) =>
			recomputePredictedRatingV2(r, weights) ?? r.predicted_rating ?? 0;

		if (queue === "next_read") {
			return activeRows
				.filter((r) => {
					const unreadPool =
						r.read_status === "unread" || r.read_status === "plan_to_read";
					if (!unreadPool) return false;
					if (
						isV2Data &&
						!includeOngoing &&
						r.publication_status !== "completed"
					) {
						return false;
					}
					if (subLens === "fav_creator") {
						return Boolean(r.is_fav_creator_work);
					}
					if (subLens === "award_winning") {
						return Boolean(r.is_award_winning);
					}
					if (subLens === "plan_to_read") {
						return r.read_status === "plan_to_read";
					}
					return r.predicted_rating !== null || r.is_next_read_candidate;
				})
				.filter((r) => {
					if (duration === "all") return true;
					const ch = r.declared_chapters;
					if (duration === "short") {
						return Boolean(r.is_oneshot) || (ch !== null && ch <= 15);
					}
					if (duration === "medium") {
						return ch !== null && ch > 15 && ch <= 50;
					}
					return ch !== null && ch > 50;
				})
				.map((row) => ({ row, displayScore: scoreOf(row) }))
				.sort((a, b) => b.displayScore - a.displayScore);
		}

		if (queue === "completed_unrated") {
			if (!isV2Data) {
				return activeRows
					.filter((r) => r.is_completed_unrated)
					.map((row) => ({ row, displayScore: row.predicted_rating }));
			}
			return activeRows
				.filter((r) => {
					if (subLens === "reviewed_unrated")
						return Boolean(r.is_reviewed_unrated);
					if (subLens === "series_unrated")
						return Boolean(r.is_completed_series_unrated);
					if (subLens === "oneshot_unrated")
						return Boolean(r.is_completed_oneshot_unrated);
					return Boolean(
						r.is_high_rated_no_review || r.is_favorite_draft_review,
					);
				})
				.sort((a, b) => (b.personal_rating ?? 0) - (a.personal_rating ?? 0))
				.map((row) => ({ row, displayScore: row.predicted_rating }));
		}

		if (queue === "stale_backlog") {
			if (!isV2Data) {
				return activeRows
					.filter((r) => r.is_stale_backlog)
					.sort((a, b) => (b.backlog_age_days ?? 0) - (a.backlog_age_days ?? 0))
					.map((row) => ({ row, displayScore: row.predicted_rating }));
			}
			return activeRows
				.filter((r) => {
					if (subLens === "on_hold_completed")
						return Boolean(r.is_on_hold_pub_completed);
					if (subLens === "done_ongoing")
						return Boolean(r.is_read_completed_pub_ongoing);
					if (subLens === "downloaded_unread")
						return Boolean(r.is_downloaded_unread);
					return Boolean(r.is_backlog_low_fit);
				})
				.sort((a, b) =>
					subLens === "low_fit"
						? (a.predicted_rating ?? 10) - (b.predicted_rating ?? 10)
						: (b.downloaded_pages ?? 0) - (a.downloaded_pages ?? 0),
				)
				.map((row) => ({ row, displayScore: row.predicted_rating }));
		}

		if (queue === "metadata_fix") {
			if (!isV2Data) {
				return activeRows
					.filter((r) => r.needs_metadata_fix)
					.sort(
						(a, b) => b.missing_key_fields_count - a.missing_key_fields_count,
					)
					.map((row) => ({ row, displayScore: row.predicted_rating }));
			}
			return activeRows
				.filter((r) => {
					if (!r.is_real_metadata_gap) return false;
					if (subLens === "all") return true;
					return (r.real_metadata_gap_reasons_csv ?? "").includes(subLens);
				})
				.map((row) => ({ row, displayScore: row.predicted_rating }));
		}

		// tracker_enrichment
		if (!isV2Data) {
			return activeRows
				.filter((r) => r.needs_tracker_enrichment)
				.sort((a, b) => (b.personal_rating ?? 0) - (a.personal_rating ?? 0))
				.map((row) => ({ row, displayScore: row.predicted_rating }));
		}
		return activeRows
			.filter((r) => {
				if (subLens === "rated") return Boolean(r.is_enrichable_rated);
				if (subLens === "high_fit")
					return Boolean(r.is_enrichable_high_fit_backlog);
				return Boolean(r.has_stale_tracker);
			})
			.sort((a, b) =>
				subLens === "high_fit"
					? scoreOf(b) - scoreOf(a)
					: (b.personal_rating ?? 0) - (a.personal_rating ?? 0),
			)
			.map((row) => ({ row, displayScore: scoreOf(row) }));
	}, [activeRows, queue, subLens, duration, includeOngoing, isV2Data, weights]);

	const useVirtual = items.length > 100;
	const virtualizer = useVirtualizer({
		count: items.length,
		getScrollElement: () => scrollRef.current,
		estimateSize: () => 96,
		overscan: 6,
		enabled: useVirtual,
	});
	const virtualItems = useVirtual ? virtualizer.getVirtualItems() : [];

	useLayoutEffect(() => {
		if (!useVirtual) {
			if (topSpacerRef.current) topSpacerRef.current.style.height = "0px";
			if (bottomSpacerRef.current) bottomSpacerRef.current.style.height = "0px";
			return;
		}
		const totalSize = virtualizer.getTotalSize();
		const topPad = virtualItems.length > 0 ? virtualItems[0].start : 0;
		const bottomPad =
			virtualItems.length > 0
				? totalSize - virtualItems[virtualItems.length - 1].end
				: 0;
		if (topSpacerRef.current) topSpacerRef.current.style.height = `${topPad}px`;
		if (bottomSpacerRef.current)
			bottomSpacerRef.current.style.height = `${bottomPad}px`;
	}, [useVirtual, virtualItems, virtualizer]);

	const handleExportCsv = useCallback(() => {
		exportRowsToCsv(
			`insights-queue-${queue}-${subLens}`,
			[
				{ header: "manga_id", value: (x) => x.row.manga_id },
				{ header: "title", value: (x) => x.row.manga_title },
				{ header: "read_status", value: (x) => x.row.read_status },
				{
					header: "publication_status",
					value: (x) => x.row.publication_status ?? "",
				},
				{ header: "personal_rating", value: (x) => x.row.personal_rating },
				{
					header: "predicted_rating",
					value: (x) => x.displayScore?.toFixed(2) ?? "",
				},
				{
					header: "real_metadata_gap",
					value: (x) => x.row.real_metadata_gap_reasons_csv ?? "",
				},
			],
			items,
		);
	}, [items, queue, subLens]);

	const batchEligibleCount = Math.min(MAX_BATCH_SIZE, items.length);
	const handleConfirmBatch = async () => {
		setBatchConfirmOpen(false);
		const slice = items.slice(0, MAX_BATCH_SIZE);
		const inputs: UpdateMangaActionInput[] = [];
		if (queue === "tracker_enrichment") {
			for (const it of slice) inputs.push({ kind: "enrich", manga: it.row });
		} else if (queue === "next_read") {
			for (const it of slice) {
				inputs.push({ kind: "status", manga: it.row, targetStatus: "reading" });
			}
		} else if (queue === "metadata_fix") {
			for (const it of slice) {
				if (it.row.has_mangadex_id)
					inputs.push({ kind: "sync", manga: it.row });
			}
		}
		await onExecuteBatch(inputs);
	};

	if (isLegacyRelease && rows.length === 0) {
		return (
			<Card>
				<CardContent className="py-12 text-center text-sm text-muted-foreground">
					Trung tâm hành động cần mart <code>gld_manga_insight_profile</code>{" "}
					(chạy lại pipeline v2.0 để bật đầy đủ 5 nhiệm vụ).
				</CardContent>
			</Card>
		);
	}

	const canBatch =
		queue === "tracker_enrichment" ||
		queue === "next_read" ||
		(queue === "metadata_fix" && items.some((x) => x.row.has_mangadex_id));

	const sliderConfigs: Array<{
		key: keyof FitWeightsV2;
		label: string;
		ariaLabel: string;
	}> = [
		{
			key: "genreTheme",
			label: "Genre / Theme",
			ariaLabel: "Trọng số Genre và Theme",
		},
		{ key: "format", label: "Format", ariaLabel: "Trọng số Format" },
		{
			key: "length",
			label: "Độ dài (tách Oneshot)",
			ariaLabel: "Trọng số Độ dài",
		},
		{
			key: "prominence",
			label: "Độ phủ (Link + Alt)",
			ariaLabel: "Trọng số Độ phủ metadata",
		},
		{
			key: "creator",
			label: "Tác giả / Họa sĩ",
			ariaLabel: "Trọng số Tác giả và Họa sĩ",
		},
	];

	return (
		<div className="space-y-4">
			<Tabs
				value={queue}
				onValueChange={(v) => handleQueueChange(v as ActionQueueId)}
			>
				<TabsList className="h-auto w-full flex-wrap justify-start gap-1">
					{(Object.keys(QUEUE_META) as ActionQueueId[]).map((qid) => (
						<TabsTrigger key={qid} value={qid} className="text-xs">
							{QUEUE_META[qid].label} ({queueCounts[qid]})
						</TabsTrigger>
					))}
				</TabsList>

				<TabsContent value={queue} className="mt-4 space-y-4">
					{/* Sub-lens chips */}
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex flex-wrap gap-1.5">
							{SUB_LENSES[queue].map((lens) => (
								<Button
									key={lens.id}
									type="button"
									size="sm"
									variant={subLens === lens.id ? "default" : "outline"}
									onClick={() => setSubLens(lens.id)}
									aria-pressed={subLens === lens.id}
									className="h-8 text-xs"
								>
									{lens.label}
								</Button>
							))}
						</div>

						{queue === "next_read" && (
							<div className="flex flex-wrap items-center gap-3">
								<div className="flex items-center gap-2">
									<Switch
										id="include-ongoing-toggle"
										checked={includeOngoing}
										onCheckedChange={setIncludeOngoing}
										aria-label="Gồm đang xuất bản"
									/>
									<Label
										htmlFor="include-ongoing-toggle"
										className="text-xs text-muted-foreground"
									>
										Gồm đang xuất bản
									</Label>
								</div>
							</div>
						)}
					</div>

					{/* Duration chips & 5-slider What-If tuner for next_read */}
					{queue === "next_read" && (
						<Card>
							<CardHeader className="pb-2">
								<div className="flex flex-wrap items-center justify-between gap-2">
									<CardTitle className="flex items-center gap-2 font-heading text-sm font-bold">
										<SlidersHorizontal className="size-4 text-primary" />
										<span>Tùy chỉnh trọng số gợi ý (What-If v2)</span>
									</CardTitle>
									<Button
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => setWeights(DEFAULT_FIT_WEIGHTS_V2)}
									>
										<RotateCcw className="size-3.5" />
										<span>Khôi phục mặc định</span>
									</Button>
								</div>
							</CardHeader>
							<CardContent className="space-y-4">
								<div className="flex flex-wrap items-center gap-1.5">
									<span className="mr-1 text-xs text-muted-foreground">
										Độ dài:
									</span>
									{DURATION_CHIPS.map((chip) => (
										<Button
											key={chip.id}
											type="button"
											size="sm"
											variant={duration === chip.id ? "secondary" : "ghost"}
											onClick={() => setDuration(chip.id)}
											aria-pressed={duration === chip.id}
											className="h-7 px-2.5 text-xs"
										>
											{chip.label}
										</Button>
									))}
								</div>
								<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
									{sliderConfigs.map((sc) => (
										<div key={sc.key} className="space-y-1.5">
											<Label className="text-xs text-muted-foreground">
												{sc.label}: {weights[sc.key].toFixed(1)}
											</Label>
											<Slider
												min={0}
												max={2}
												step={0.1}
												value={[weights[sc.key]]}
												aria-label={sc.ariaLabel}
												onValueChange={([v]) =>
													setWeights((p) => ({
														...p,
														[sc.key]: v ?? DEFAULT_FIT_WEIGHTS_V2[sc.key],
													}))
												}
											/>
										</div>
									))}
								</div>
							</CardContent>
						</Card>
					)}

					{/* Toolbar */}
					<div className="flex flex-wrap items-center justify-between gap-2">
						<p className="text-xs text-muted-foreground">
							{QUEUE_META[queue].desc} ({items.length} mục)
						</p>
						<div className="flex flex-wrap items-center gap-2">
							{canBatch && items.length > 0 && (
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={batchProgress.running}
									onClick={() => setBatchConfirmOpen(true)}
								>
									Xử lý hàng loạt (tối đa {batchEligibleCount})
								</Button>
							)}
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={items.length === 0}
								onClick={handleExportCsv}
							>
								<Download className="size-3.5" />
								<span>Xuất CSV</span>
							</Button>
						</div>
					</div>

					{batchProgress.total > 0 && (
						<Card className="border-primary/30 bg-card">
							<CardContent
								className="space-y-2 py-3 text-xs"
								aria-live="polite"
							>
								<div className="flex flex-wrap items-center justify-between gap-2">
									<span>
										{batchProgress.running
											? "Đang xử lý hàng loạt…"
											: "Hoàn tất xử lý hàng loạt"}
										:{" "}
										<strong>
											{batchProgress.completed}/{batchProgress.total}
										</strong>{" "}
										(thành công: {batchProgress.succeeded}, bỏ qua conflict:{" "}
										{batchProgress.conflicts}, lỗi: {batchProgress.failed})
									</span>
									{!batchProgress.running && (
										<Button
											type="button"
											variant="ghost"
											size="sm"
											onClick={onResetBatchSummary}
										>
											Đóng
										</Button>
									)}
								</div>
								<Progress
									value={Math.round(
										(batchProgress.completed / batchProgress.total) * 100,
									)}
								/>
							</CardContent>
						</Card>
					)}

					<DataState
						isLoading={loading}
						isEmpty={!loading && items.length === 0}
						emptyTitle="Danh sách đã sạch!"
						emptyDescription="Không có mục nào khớp với bộ lọc hiện tại trong snapshot này."
					>
						{useVirtual ? (
							<div
								ref={scrollRef}
								className="max-h-[70dvh] overflow-y-auto rounded-2xl border border-border bg-muted/15 p-2"
							>
								<div ref={topSpacerRef} aria-hidden="true" />
								<div className="space-y-2">
									{virtualItems.map((vi) => {
										const entry = items[vi.index];
										if (!entry) return null;
										return (
											<div
												key={entry.row.manga_id}
												ref={virtualizer.measureElement}
												data-index={vi.index}
											>
												<ActionRowCard
													manga={entry.row}
													queue={queue}
													subLens={subLens}
													displayScore={entry.displayScore}
													busy={busyIds.has(entry.row.manga_id)}
													draftRating={ratingDrafts[entry.row.manga_id] ?? 7.5}
													onDraftRatingChange={handleDraftRatingChange}
													onExecuteSingle={onExecuteSingle}
													onMarkDone={onMarkDone}
												/>
											</div>
										);
									})}
								</div>
								<div ref={bottomSpacerRef} aria-hidden="true" />
							</div>
						) : (
							<div className="space-y-2">
								{items.map((entry) => (
									<ActionRowCard
										key={entry.row.manga_id}
										manga={entry.row}
										queue={queue}
										subLens={subLens}
										displayScore={entry.displayScore}
										busy={busyIds.has(entry.row.manga_id)}
										draftRating={ratingDrafts[entry.row.manga_id] ?? 7.5}
										onDraftRatingChange={handleDraftRatingChange}
										onExecuteSingle={onExecuteSingle}
										onMarkDone={onMarkDone}
									/>
								))}
							</div>
						)}
					</DataState>
				</TabsContent>
			</Tabs>

			<AlertDialog open={batchConfirmOpen} onOpenChange={setBatchConfirmOpen}>
				<AlertDialogContent>
					<AlertDialogHeader className="pt-1">
						<AlertDialogMedia className="border-info-border/70 bg-info-subtle text-info ring-4 ring-info/10">
							<Info className="size-6" aria-hidden="true" />
						</AlertDialogMedia>
						<AlertDialogTitle>Xác nhận xử lý hàng loạt</AlertDialogTitle>
						<AlertDialogDescription>
							Hệ thống sẽ kiểm tra trạng thái trực tiếp của tối đa{" "}
							<strong>{batchEligibleCount}</strong> manga trước khi ghi (chạy 3
							mục song song). Các mục đã thay đổi sau snapshot sẽ tự động được
							bỏ qua.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Hủy</AlertDialogCancel>
						<AlertDialogAction onClick={() => void handleConfirmBatch()}>
							Tiếp tục
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
};
