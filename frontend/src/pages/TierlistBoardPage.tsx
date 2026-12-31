import {
	AlertTriangle,
	ArrowLeft,
	Check,
	Download,
	Edit3,
	FileDown,
	FileText,
	ImageIcon,
	Keyboard,
	ListPlus,
	Redo2,
	RefreshCw,
	Settings2,
	SlidersHorizontal,
	Sparkles,
	Undo2,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import client, { apiErrorMessage } from "@/api/client";
import { listMangaLists } from "@/api/mangaLists";
import {
	autoSeedTierboard,
	getTierboard,
	updateTierboard,
} from "@/api/tierboards";
import {
	exportTierboardToJson,
	exportTierboardToMarkdown,
	exportTierboardToPng,
} from "@/components/tierlist/TierlistExportService";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type { TagOption } from "@/features/manga-lists/TriStateTagPicker";
import {
	buildTierboardUpdatePayload,
	type GeneralBoardMeta,
	hydrateTierboardDetailFromBoard,
	type ItemCustomization,
	isGeneralMetaEqual,
	tierboardDetailToBoardState,
} from "@/features/tierboard/adapters";
import { type BoardState, moveItems } from "@/features/tierboard/model";
import { QuickRankDialog } from "@/features/tierboard/QuickRankDialog";
import { TierBoard } from "@/features/tierboard/TierBoard";
import { TierboardImportDialog } from "@/features/tierboard/TierboardImportDialog";
import { TierboardItemModal } from "@/features/tierboard/TierboardItemModal";
import { TierboardSyncDialog } from "@/features/tierboard/TierboardSyncDialog";
import type { BoardCardItem } from "@/features/tierboard/types";
import { useAutosave } from "@/features/tierboard/useAutosave";
import { useBoardHistory } from "@/features/tierboard/useBoardHistory";
import { useAlert } from "@/hooks/useAlert";
import { useMangaBlur } from "@/hooks/useMangaBlur";
import type { MangaListSummary } from "@/types/mangaList";
import type { TierboardDetail, TierboardHydratedItem } from "@/types/tierboard";
import type { CardSize } from "@/types/tierlist";

interface BoardSnapshot {
	board: BoardState;
	meta: GeneralBoardMeta;
	customizations: Record<string, ItemCustomization>;
}

const mapToRecord = (
	map: ReadonlyMap<string, ItemCustomization>,
): Record<string, ItemCustomization> => {
	const out: Record<string, ItemCustomization> = {};
	for (const [k, v] of map.entries()) out[k] = v;
	return out;
};

const recordToMap = (
	rec: Record<string, ItemCustomization>,
): Map<string, ItemCustomization> => new Map(Object.entries(rec));

export const TierlistBoardPage: React.FC = () => {
	const { id } = useParams<{ id: string }>();
	const { showToast } = useAlert();
	const { rules, settings: blurSettings, shouldBlur } = useMangaBlur();

	const [baseDetail, setBaseDetail] = useState<TierboardDetail | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [tags, setTags] = useState<TagOption[]>([]);
	const [lists, setLists] = useState<MangaListSummary[]>([]);

	const [itemsById, setItemsById] = useState<
		Map<string, TierboardHydratedItem>
	>(new Map());
	const [customizationsById, setCustomizationsById] = useState<
		Map<string, ItemCustomization>
	>(new Map());
	const [meta, setMeta] = useState<GeneralBoardMeta>({
		title: "",
		description: null,
		settings: {
			card_aspect: "portrait",
			card_size: "normal",
			show_title: false,
			show_rating: false,
		},
	});

	const [editingTitle, setEditingTitle] = useState(false);
	const [titleDraft, setTitleDraft] = useState("");
	const [importOpen, setImportOpen] = useState(false);
	const [quickRankOpen, setQuickRankOpen] = useState(false);
	const [syncOpen, setSyncOpen] = useState(false);
	const [syncMode, setSyncMode] = useState<"sync" | "edit">("sync");
	const [customizingItem, setCustomizingItem] = useState<BoardCardItem | null>(
		null,
	);
	const [exportingPng, setExportingPng] = useState(false);

	const initialBoard = useMemo<BoardState>(
		() => ({ rows: [], poolIds: [], excludedIds: [] }),
		[],
	);
	const history = useBoardHistory({ board: initialBoard });

	const itemsRef = useRef(itemsById);
	itemsRef.current = itemsById;
	const metaRef = useRef(meta);
	metaRef.current = meta;
	const boardRef = useRef(history.board);
	boardRef.current = history.board;
	const customRef = useRef(customizationsById);
	customRef.current = customizationsById;

	const autosave = useAutosave<BoardSnapshot>({
		entityKey: id ? `tierboard:draft:${id}` : null,
		initialRevision: baseDetail?.revision ?? 1,
		enableRouteBlocker: true,
		serializeDraft: (snap) => snap,
		saveFn: async (snap, expectedRevision) => {
			if (!id) throw new Error("Missing board id");
			const payload = buildTierboardUpdatePayload(
				snap.board,
				recordToMap(snap.customizations),
				snap.meta,
				expectedRevision,
			);
			const updated = await updateTierboard(id, payload);
			return { revision: updated.revision };
		},
		fetchLatestRevisionFn: async () => {
			if (!id) return 1;
			const latest = await getTierboard(id);
			return latest.revision;
		},
	});

	const applyServerDetail = useCallback(
		(detail: TierboardDetail) => {
			const adapted = tierboardDetailToBoardState(detail);
			setBaseDetail(detail);
			setItemsById(adapted.itemsById);
			setCustomizationsById(adapted.customizationsById);
			setMeta(adapted.meta);
			setTitleDraft(detail.title);
			history.reset({ board: adapted.board });
			autosave.resetSync(detail.revision);
		},
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[history.reset, autosave.resetSync],
	);

	const loadBoard = useCallback(
		async (signal?: AbortSignal) => {
			if (!id) return;
			setLoading(true);
			setError("");
			try {
				const [detail, tagsRes, listsRes] = await Promise.all([
					getTierboard(id, signal),
					client.get<TagOption[]>("/api/tags/", { signal }),
					listMangaLists(signal),
				]);
				setTags(tagsRes.data || []);
				setLists(listsRes || []);
				applyServerDetail(detail);
			} catch (err) {
				if (!signal?.aborted) {
					setError(apiErrorMessage(err, "Không tải được bảng xếp hạng."));
				}
			} finally {
				if (!signal?.aborted) setLoading(false);
			}
		},
		[id, applyServerDetail],
	);

	useEffect(() => {
		const controller = new AbortController();
		loadBoard(controller.signal);
		return () => controller.abort();
	}, [loadBoard]);

	const queueSnapshot = useCallback(
		(
			nextBoard: BoardState,
			nextMeta: GeneralBoardMeta,
			nextCustom: ReadonlyMap<string, ItemCustomization>,
		) => {
			autosave.queueSave({
				board: nextBoard,
				meta: nextMeta,
				customizations: mapToRecord(nextCustom),
			});
		},
		[autosave.queueSave],
	);

	const handleCommitBoard = useCallback(
		(nextBoard: BoardState) => {
			history.commit(nextBoard);
			queueSnapshot(nextBoard, metaRef.current, customRef.current);
		},
		[history.commit, queueSnapshot],
	);

	const handleUndo = useCallback(() => {
		const prev = history.undo();
		if (prev) queueSnapshot(prev.board, metaRef.current, customRef.current);
	}, [history.undo, queueSnapshot]);

	const handleRedo = useCallback(() => {
		const next = history.redo();
		if (next) queueSnapshot(next.board, metaRef.current, customRef.current);
	}, [history.redo, queueSnapshot]);

	const updateMeta = useCallback(
		(nextMeta: GeneralBoardMeta) => {
			if (isGeneralMetaEqual(metaRef.current, nextMeta)) return;
			setMeta(nextMeta);
			queueSnapshot(boardRef.current, nextMeta, customRef.current);
		},
		[queueSnapshot],
	);

	const handleSaveTitle = () => {
		const trimmed = titleDraft.trim();
		setEditingTitle(false);
		if (!trimmed || trimmed === meta.title) {
			setTitleDraft(meta.title);
			return;
		}
		updateMeta({ ...meta, title: trimmed });
	};

	const handleSaveCustomization = (
		mangaId: string,
		next: ItemCustomization,
	) => {
		const nextMap = new Map(customRef.current);
		nextMap.set(mangaId, next);
		setCustomizationsById(nextMap);
		queueSnapshot(boardRef.current, metaRef.current, nextMap);
	};

	const flushAndGetRevision = useCallback(async (): Promise<number | null> => {
		if (autosave.hasUnsavedChanges) {
			await autosave.flush();
		}
		if (!id) return null;
		const latest = await getTierboard(id);
		return latest.revision;
	}, [autosave.hasUnsavedChanges, autosave.flush, id]);

	const handleAutoSeed = async () => {
		if (!id) return;
		try {
			await flushAndGetRevision();
			const updated = await autoSeedTierboard(id);
			applyServerDetail(updated);
			showToast("Đã tự xếp các truyện có điểm từ pool.", "success");
		} catch (err) {
			showToast(apiErrorMessage(err, "Không tự xếp được."), "error");
		}
	};

	const boardItemsMap = useMemo(() => {
		const out = new Map<string, BoardCardItem>();
		for (const [mid, item] of itemsById.entries()) {
			const custom = customizationsById.get(mid);
			out.set(mid, {
				...item,
				note: custom?.note ?? item.note ?? null,
				selected_cover_art_id:
					custom?.selected_cover_art_id ?? item.selected_cover_art_id ?? null,
				selected_minio_key:
					custom?.selected_minio_key ?? item.selected_minio_key ?? null,
			});
		}
		return out;
	}, [itemsById, customizationsById]);

	const buildExportDetail = (): TierboardDetail | null => {
		if (!baseDetail) return null;
		return hydrateTierboardDetailFromBoard(
			baseDetail,
			history.board,
			itemsById,
			customizationsById,
			meta,
			autosave.revision,
		);
	};

	const handleExportPng = async () => {
		const detail = buildExportDetail();
		if (!detail) return;
		setExportingPng(true);
		try {
			await exportTierboardToPng(detail, {
				safeExport: rules.enabled || blurSettings.enabled,
				streaming: rules.enabled,
				isCensored: (item) =>
					Boolean(item.cover_censored) ||
					shouldBlur({
						content_rating: item.content_rating,
						tag_ids: item.tag_ids,
					}),
			});
			showToast("Đã xuất ảnh PNG.", "success");
		} catch (err) {
			showToast(apiErrorMessage(err, "Không xuất được ảnh PNG."), "error");
		} finally {
			setExportingPng(false);
		}
	};

	const handleExportMarkdown = () => {
		const detail = buildExportDetail();
		if (!detail) return;
		exportTierboardToMarkdown(detail);
		showToast("Đã xuất file Markdown.", "success");
	};

	const handleExportJson = () => {
		const detail = buildExportDetail();
		if (!detail) return;
		exportTierboardToJson(detail);
		showToast("Đã xuất file JSON.", "success");
	};

	if (loading) {
		return (
			<div className="w-full space-y-4">
				<Skeleton className="h-12 w-full" />
				<Skeleton className="h-28 w-full" />
				<Skeleton className="h-28 w-full" />
				<Skeleton className="h-28 w-full" />
			</div>
		);
	}

	if (error || !baseDetail) {
		return (
			<div className="w-full">
				<Card className="space-y-4 p-8 text-center">
					<p className="text-sm text-destructive">
						{error || "Không tìm thấy bảng xếp hạng."}
					</p>
					<div className="flex justify-center gap-2">
						<Button asChild variant="outline">
							<Link to="/tierlists">Quay lại Tierlist Studio</Link>
						</Button>
						<Button type="button" onClick={() => loadBoard()}>
							Thử lại
						</Button>
					</div>
				</Card>
			</div>
		);
	}

	const rankedCount = history.board.rows.reduce(
		(acc, r) => acc + r.itemIds.length,
		0,
	);
	const totalActive = rankedCount + history.board.poolIds.length;
	const showRatingEffective =
		meta.settings.show_rating &&
		!(blurSettings.enabled && blurSettings.hideRating);

	return (
		<div className="w-full space-y-4">
			{/* Top Toolbar */}
			<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
				<div className="flex min-w-0 flex-wrap items-center gap-2.5">
					<Button asChild size="icon-xs" variant="ghost" aria-label="Quay lại">
						<Link to="/tierlists">
							<ArrowLeft className="size-4" aria-hidden="true" />
						</Link>
					</Button>
					{editingTitle ? (
						<div className="flex items-center gap-1.5">
							<Input
								value={titleDraft}
								onChange={(e) => setTitleDraft(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === "Enter") handleSaveTitle();
									if (e.key === "Escape") {
										setEditingTitle(false);
										setTitleDraft(meta.title);
									}
								}}
								className="h-8 w-56"
								aria-label="Tên bảng xếp hạng"
							/>
							<Button type="button" size="xs" onClick={handleSaveTitle}>
								<Check className="size-3.5" aria-hidden="true" />
							</Button>
						</div>
					) : (
						<div className="flex min-w-0 items-center gap-1.5">
							<h1 className="truncate text-base font-bold text-foreground md:text-lg">
								{meta.title}
							</h1>
							<Button
								type="button"
								size="icon-xs"
								variant="ghost"
								aria-label="Đổi tên bảng"
								onClick={() => setEditingTitle(true)}
							>
								<Edit3 className="size-3.5" aria-hidden="true" />
							</Button>
						</div>
					)}

					<Badge variant="outline" className="text-xs">
						{rankedCount}/{totalActive} đã xếp
					</Badge>

					{autosave.status === "saving" && (
						<Badge variant="secondary" className="text-xs">
							Đang lưu…
						</Badge>
					)}
					{autosave.status === "pending" && (
						<Badge variant="outline" className="text-xs">
							Chưa lưu
						</Badge>
					)}
					{(autosave.status === "saved" || autosave.status === "idle") && (
						<Badge
							variant="outline"
							className="text-xs text-emerald-700 dark:text-emerald-400"
						>
							Đã lưu ✓
						</Badge>
					)}
					{autosave.status === "error" && (
						<Button
							type="button"
							size="xs"
							variant="destructive"
							onClick={() => autosave.retry()}
						>
							Lưu lỗi – Thử lại
						</Button>
					)}
				</div>

				<div className="flex flex-wrap items-center gap-1.5">
					<Button
						type="button"
						size="icon-xs"
						variant="outline"
						aria-label="Hoàn tác"
						disabled={!history.canUndo}
						onClick={handleUndo}
					>
						<Undo2 className="size-4" aria-hidden="true" />
					</Button>
					<Button
						type="button"
						size="icon-xs"
						variant="outline"
						aria-label="Làm lại"
						disabled={!history.canRedo}
						onClick={handleRedo}
					>
						<Redo2 className="size-4" aria-hidden="true" />
					</Button>

					<Button
						type="button"
						size="sm"
						variant="secondary"
						onClick={() => setImportOpen(true)}
					>
						<ListPlus className="mr-1 size-4" aria-hidden="true" />
						Thêm truyện
					</Button>

					{baseDetail.filter ? (
						<>
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => {
									setSyncMode("sync");
									setSyncOpen(true);
								}}
							>
								<RefreshCw className="mr-1 size-4" aria-hidden="true" />
								Đồng bộ
							</Button>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								onClick={() => {
									setSyncMode("edit");
									setSyncOpen(true);
								}}
							>
								<SlidersHorizontal className="mr-1 size-4" aria-hidden="true" />
								Sửa bộ lọc
							</Button>
						</>
					) : (
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={() => {
								setSyncMode("edit");
								setSyncOpen(true);
							}}
						>
							<SlidersHorizontal className="mr-1 size-4" aria-hidden="true" />
							Gắn bộ lọc
						</Button>
					)}

					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={history.board.poolIds.length === 0}
						onClick={() => setQuickRankOpen(true)}
					>
						<Keyboard className="mr-1 size-4" aria-hidden="true" />
						Xếp nhanh
					</Button>

					<Button
						type="button"
						size="sm"
						variant="outline"
						onClick={handleAutoSeed}
					>
						<Sparkles className="mr-1 size-4" aria-hidden="true" />
						Tự xếp điểm
					</Button>

					<Popover>
						<PopoverTrigger asChild>
							<Button
								type="button"
								size="icon-sm"
								variant="outline"
								aria-label="Cài đặt hiển thị bảng"
							>
								<Settings2 className="size-4" aria-hidden="true" />
							</Button>
						</PopoverTrigger>
						<PopoverContent className="w-64 space-y-3" align="end">
							<p className="text-xs font-semibold text-foreground">
								Hiển thị thẻ truyện
							</p>
							<div className="flex items-center justify-between text-xs">
								<Label htmlFor="tb-show-title">Hiện tên trên bìa</Label>
								<Switch
									id="tb-show-title"
									checked={meta.settings.show_title}
									onCheckedChange={(checked) =>
										updateMeta({
											...meta,
											settings: { ...meta.settings, show_title: checked },
										})
									}
								/>
							</div>
							<div className="flex items-center justify-between text-xs">
								<Label htmlFor="tb-show-rating">Hiện điểm cá nhân</Label>
								<Switch
									id="tb-show-rating"
									checked={meta.settings.show_rating}
									onCheckedChange={(checked) =>
										updateMeta({
											...meta,
											settings: { ...meta.settings, show_rating: checked },
										})
									}
								/>
							</div>
							<div className="space-y-1.5">
								<Label className="text-xs">Tỷ lệ khung bìa</Label>
								<div className="grid grid-cols-2 gap-1.5">
									<Button
										type="button"
										size="xs"
										variant={
											meta.settings.card_aspect === "portrait"
												? "default"
												: "outline"
										}
										onClick={() =>
											updateMeta({
												...meta,
												settings: { ...meta.settings, card_aspect: "portrait" },
											})
										}
									>
										2:3 Dọc
									</Button>
									<Button
										type="button"
										size="xs"
										variant={
											meta.settings.card_aspect === "square"
												? "default"
												: "outline"
										}
										onClick={() =>
											updateMeta({
												...meta,
												settings: { ...meta.settings, card_aspect: "square" },
											})
										}
									>
										1:1 Vuông
									</Button>
								</div>
							</div>
						</PopoverContent>
					</Popover>

					<Popover>
						<PopoverTrigger asChild>
							<Button type="button" size="sm" variant="outline">
								<Download className="mr-1 size-4" aria-hidden="true" />
								Xuất bảng
							</Button>
						</PopoverTrigger>
						<PopoverContent className="w-52 p-1.5" align="end">
							<div className="flex flex-col gap-1">
								<Button
									type="button"
									size="sm"
									variant="ghost"
									disabled={exportingPng}
									className="justify-start gap-2"
									onClick={handleExportPng}
								>
									<ImageIcon className="size-4" aria-hidden="true" />
									{exportingPng ? "Đang tạo PNG…" : "Xuất ảnh PNG sắc nét"}
								</Button>
								<Button
									type="button"
									size="sm"
									variant="ghost"
									className="justify-start gap-2"
									onClick={handleExportMarkdown}
								>
									<FileText className="size-4" aria-hidden="true" />
									Xuất Markdown
								</Button>
								<Button
									type="button"
									size="sm"
									variant="ghost"
									className="justify-start gap-2"
									onClick={handleExportJson}
								>
									<FileDown className="size-4" aria-hidden="true" />
									Xuất JSON
								</Button>
							</div>
						</PopoverContent>
					</Popover>
				</div>
			</div>

			{/* Restorable Local Draft Banner */}
			{autosave.restorableDraft && (
				<Alert>
					<AlertTriangle className="size-4" aria-hidden="true" />
					<AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
						<span>
							Phát hiện bản nháp chưa đồng bộ lưu cục bộ lúc{" "}
							{new Date(autosave.restorableDraft.savedAt).toLocaleTimeString(
								"vi-VN",
							)}
							.
						</span>
						<div className="flex items-center gap-2">
							<Button
								type="button"
								size="xs"
								variant="outline"
								onClick={autosave.discardRestorableDraft}
							>
								Bỏ qua
							</Button>
							<Button
								type="button"
								size="xs"
								onClick={() => {
									const restored = autosave.acceptRestorableDraft();
									if (!restored) return;
									history.reset({ board: restored.snapshot.board });
									setMeta(restored.snapshot.meta);
									setCustomizationsById(
										recordToMap(restored.snapshot.customizations),
									);
									autosave.queueSave(restored.snapshot);
								}}
							>
								Khôi phục bản nháp
							</Button>
						</div>
					</AlertDescription>
				</Alert>
			)}

			{/* 409 Conflict Banner */}
			{autosave.status === "conflict" && (
				<Alert variant="destructive">
					<AlertTriangle className="size-4" aria-hidden="true" />
					<AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
						<span>
							Bảng đã được chỉnh sửa ở nơi khác (xung đột phiên bản). Chọn tải
							lại bản mới nhất hoặc ghi đè bằng bản hiện tại.
						</span>
						<div className="flex items-center gap-2">
							<Button
								type="button"
								size="xs"
								variant="outline"
								onClick={() => loadBoard()}
							>
								Tải lại bản mới
							</Button>
							<Button
								type="button"
								size="xs"
								variant="destructive"
								onClick={() => autosave.forceOverwrite()}
							>
								Ghi đè bản hiện tại
							</Button>
						</div>
					</AlertDescription>
				</Alert>
			)}

			{/* TierBoard Engine */}
			<TierBoard
				board={history.board}
				itemsById={boardItemsMap}
				settings={{
					card_aspect: meta.settings.card_aspect,
					card_size: meta.settings.card_size,
					show_title: meta.settings.show_title,
					show_rating: showRatingEffective,
					show_role_badge: false,
				}}
				onCommitBoard={handleCommitBoard}
				onUndo={handleUndo}
				onRedo={handleRedo}
				canUndo={history.canUndo}
				canRedo={history.canRedo}
				onCustomizeItem={(item) => setCustomizingItem(item)}
				onCardSizeChange={(size: CardSize) =>
					updateMeta({
						...meta,
						settings: { ...meta.settings, card_size: size },
					})
				}
				hasLastRead
				shortcutsActive={
					!importOpen && !syncOpen && !customizingItem && !quickRankOpen
				}
			/>

			<QuickRankDialog
				open={quickRankOpen}
				onOpenChange={setQuickRankOpen}
				rows={history.board.rows}
				poolIds={history.board.poolIds}
				itemsById={boardItemsMap}
				hideRating={Boolean(blurSettings.enabled && blurSettings.hideRating)}
				onRankItem={(mangaId, rowId) => {
					const nextBoard = moveItems(boardRef.current, [mangaId], rowId);
					handleCommitBoard(nextBoard);
				}}
				onUndoLastRank={handleUndo}
			/>

			<TierboardImportDialog
				open={importOpen}
				onOpenChange={setImportOpen}
				boardId={baseDetail._id}
				expectedRevision={autosave.revision}
				beforeCommit={flushAndGetRevision}
				onImported={(updated) => applyServerDetail(updated)}
			/>

			<TierboardSyncDialog
				open={syncOpen}
				onOpenChange={setSyncOpen}
				mode={syncMode}
				boardId={baseDetail._id}
				initialFilter={baseDetail.filter ?? null}
				expectedRevision={autosave.revision}
				tags={tags}
				lists={lists}
				beforeCommit={flushAndGetRevision}
				onSynced={(updated) => applyServerDetail(updated)}
			/>

			<TierboardItemModal
				item={customizingItem}
				current={
					customizingItem
						? customizationsById.get(customizingItem.manga_id)
						: undefined
				}
				onClose={() => setCustomizingItem(null)}
				onSave={handleSaveCustomization}
			/>

			{/* Unsaved Navigation Blocker */}
			<AlertDialog open={autosave.blockerState === "blocked"}>
				<AlertDialogContent>
					<AlertDialogHeader className="pt-1">
						<AlertDialogMedia className="border-warning-border/70 bg-warning-subtle text-warning ring-4 ring-warning/10">
							<AlertTriangle className="size-6" aria-hidden="true" />
						</AlertDialogMedia>
						<AlertDialogTitle>Bạn có thay đổi chưa lưu</AlertDialogTitle>
						<AlertDialogDescription>
							Bạn muốn lưu bảng xếp hạng trước khi rời trang hay bỏ thay đổi?
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel onClick={autosave.stayBlocked}>
							Ở lại
						</AlertDialogCancel>
						<Button
							type="button"
							variant="destructive"
							className="font-semibold sm:min-w-24"
							onClick={autosave.proceedBlocked}
						>
							Rời không lưu
						</Button>
						<AlertDialogAction onClick={autosave.saveAndProceedBlocked}>
							Lưu & Rời đi
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
};

export default TierlistBoardPage;
