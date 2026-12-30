import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
	AlertCircle,
	AlertTriangle,
	BookOpen,
	CheckCircle2,
	FolderDown,
	RefreshCw,
	Search,
} from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import { semanticApi } from "@/api/semantic";
import { ActionFeedbackBanner } from "@/components/semantic/ActionFeedbackBanner";
import { MangaBulkAuditExportDialog } from "@/components/semantic/exports/MangaBulkAuditExportDialog";
import { ComparePages } from "@/components/semantic/library/ComparePages";
import { GraphExplorer } from "@/components/semantic/library/GraphExplorer";
import { LibraryPageInspector } from "@/components/semantic/library/LibraryPageInspector";
import {
	type LayerViewMode,
	LibrarySvgViewer,
} from "@/components/semantic/library/LibrarySvgViewer";
import { SimilarGrid } from "@/components/semantic/library/SimilarGrid";
import { MangaSearchPicker } from "@/components/semantic/MangaSearchPicker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useActionFeedback } from "@/hooks/useActionFeedback";
import { useExtractedPages, usePageRecord } from "@/hooks/usePageRecord";
import type { CoordMode, SearchMode } from "@/types/semantic";

interface LibraryTabProps {
	selectedPageUid: string | null;
	onSelectPage: (pageUid: string) => void;
	onGoExtract: () => void;
}

export const LibraryTab: React.FC<LibraryTabProps> = ({
	selectedPageUid,
	onSelectPage,
	onGoExtract,
}) => {
	const queryClient = useQueryClient();
	const [selectedMangaId, setSelectedMangaId] = useState("all");
	const [selectedMangaTitle, setSelectedMangaTitle] = useState<string | null>(
		null,
	);
	const [pageFilterText, setPageFilterText] = useState("");
	const [onlyStale, setOnlyStale] = useState(false);
	const [coordsMode, setCoordsMode] = useState<CoordMode>("normalized");
	const [layerMode, setLayerMode] = useState<LayerViewMode>("original");
	const [showPanels, setShowPanels] = useState(true);
	const [showBalloons, setShowBalloons] = useState(true);
	const [showTexts, setShowTexts] = useState(true);
	const [showEntities, setShowEntities] = useState(true);
	const [imgRetryKey, setImgRetryKey] = useState(0);
	const [imgState, setImgState] = useState<{
		key: string;
		loaded: boolean;
		failed: boolean;
	}>({ key: "", loaded: false, failed: false });
	const [searchMode, setSearchMode] = useState<SearchMode>("vector_similar");
	const [searchInput, setSearchInput] = useState("");
	const [hasSearched, setHasSearched] = useState(false);
	const [compareUid, setCompareUid] = useState<string | null>(null);
	const [bulkExportOpen, setBulkExportOpen] = useState(false);

	const pagesQuery = useExtractedPages({
		manga_id: selectedMangaId !== "all" ? selectedMangaId : undefined,
		is_stale: onlyStale ? true : undefined,
		limit: 200,
	});

	const items = pagesQuery.data?.items ?? [];
	const filteredItems = useMemo(() => {
		const q = pageFilterText.trim().toLowerCase();
		if (!q) return items;
		return items.filter(
			(item) =>
				item.page_uid.toLowerCase().includes(q) ||
				(item.manga_title ?? "").toLowerCase().includes(q) ||
				`ch.${item.chapter_number}`.toLowerCase().includes(q),
		);
	}, [items, pageFilterText]);
	const effectiveUid = selectedPageUid ?? filteredItems[0]?.page_uid ?? null;
	const imgViewKey = `${effectiveUid ?? ""}:${layerMode}:${imgRetryKey}`;
	const imgLoaded = imgState.key === imgViewKey && imgState.loaded;
	const imgFailed = imgState.key === imgViewKey && imgState.failed;
	// Always request normalized coordinates for the SVG overlay (`viewBox` scales cleanly), while also supporting inspector coords
	const recordQuery = usePageRecord(effectiveUid, "normalized");
	const inspectorRecordQuery = usePageRecord(
		coordsMode === "normalized" ? null : effectiveUid,
		coordsMode,
	);

	const feedback = useActionFeedback();

	const invalidateMutation = useMutation({
		mutationFn: async (stageKeys: string[]) => {
			if (!effectiveUid || stageKeys.length === 0) return null;
			return semanticApi.invalidateFeatures({
				page_uids: [effectiveUid],
				stage_keys: stageKeys,
				reason: "manual_marked_stale_from_ui",
			});
		},
		onSuccess: () => {
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "extracted-pages"],
			});
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "page-record", effectiveUid],
			});
			feedback.notifySuccess(
				"Đã đánh dấu làm mới (stale) các đặc trưng đã chọn.",
			);
		},
		onError: (err, stageKeys) => {
			feedback.notifyError(err, "Không thể đánh dấu làm mới đặc trưng.", () =>
				invalidateMutation.mutateAsync(stageKeys),
			);
		},
	});

	const searchMutation = useMutation({
		mutationFn: async (overrideMode?: SearchMode) => {
			const mode = overrideMode ?? searchMode;
			setHasSearched(true);
			if (mode === "vector_similar") {
				return semanticApi.searchFeatures({
					mode: "vector_similar",
					page_uid: effectiveUid ?? undefined,
					k: 8,
				});
			}
			if (mode === "tags") {
				const tagList = searchInput
					.split(",")
					.map((t) => t.trim())
					.filter(Boolean);
				return semanticApi.searchFeatures({
					mode: "tags",
					tags: tagList.length > 0 ? tagList : ["monochrome"],
					k: 8,
				});
			}
			if (mode === "hybrid") {
				const tagList = searchInput
					.split(",")
					.map((s) => s.trim())
					.filter(Boolean);
				return semanticApi.searchFeatures({
					mode: "hybrid",
					page_uid: effectiveUid ?? undefined,
					text: searchInput.trim() || undefined,
					tags: tagList.length > 0 ? tagList : undefined,
					k: 8,
				});
			}
			return semanticApi.searchFeatures({
				mode: "text",
				text: searchInput.trim() || "chapter",
				k: 8,
			});
		},
		onError: (err, overrideMode) => {
			feedback.notifyError(err, "Tìm kiếm đặc trưng thất bại.", () =>
				searchMutation.mutateAsync(overrideMode),
			);
		},
	});

	const activeOverlayLayers = useMemo(() => {
		const out: string[] = [];
		if (showPanels) out.push("panels");
		if (showBalloons) out.push("balloons");
		if (showTexts) out.push("text");
		if (showEntities) out.push("entities");
		return out;
	}, [showPanels, showBalloons, showTexts, showEntities]);

	if (pagesQuery.isLoading) {
		return (
			<div
				className="space-y-4"
				role="status"
				aria-label="Đang tải thư viện đặc trưng"
			>
				<Skeleton className="h-20 w-full" />
				<Skeleton className="h-96 w-full" />
			</div>
		);
	}

	if (pagesQuery.isError) {
		return (
			<Card className="border-destructive/40">
				<CardContent className="py-8 flex flex-col items-center gap-3 text-center">
					<AlertCircle
						className="h-8 w-8 text-destructive"
						aria-hidden="true"
					/>
					<p className="text-sm text-muted-foreground">
						Không tải được danh sách trang đã trích xuất đặc trưng.
					</p>
					<Button type="button" onClick={() => void pagesQuery.refetch()}>
						<RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
						Thử lại
					</Button>
				</CardContent>
			</Card>
		);
	}

	if (items.length === 0) {
		const hasFilter = onlyStale || selectedMangaId !== "all";
		return (
			<Card>
				<CardContent className="py-12 text-center space-y-3">
					<BookOpen
						className="mx-auto h-10 w-10 text-muted-foreground"
						aria-hidden="true"
					/>
					<p className="text-base font-medium">
						{selectedMangaId !== "all"
							? `Chưa có trang đã trích xuất cho "${selectedMangaTitle || selectedMangaId}"`
							: onlyStale
								? "Không có trang nào đang ở trạng thái cũ (stale)"
								: "Chưa có trang nào được trích xuất đặc trưng"}
					</p>
					<p className="text-sm text-muted-foreground">
						{hasFilter
							? "Thử bỏ bộ lọc hiện tại hoặc chạy job trích xuất cho bộ này."
							: "Chạy một job ở tab Trích xuất để xem lớp phủ SVG, các lớp ảnh tách biệt và Page Record."}
					</p>
					<div className="flex flex-wrap justify-center gap-2">
						{hasFilter && (
							<Button
								type="button"
								variant="outline"
								onClick={() => {
									setOnlyStale(false);
									setSelectedMangaId("all");
									setSelectedMangaTitle(null);
								}}
							>
								Hiện tất cả trang
							</Button>
						)}
						<Button type="button" onClick={onGoExtract}>
							Đi tới tab Trích xuất
						</Button>
					</div>
				</CardContent>
			</Card>
		);
	}

	const rec = recordQuery.data ?? null;
	const displayRec =
		coordsMode === "normalized" ? rec : (inspectorRecordQuery.data ?? rec);
	const bundle = rec?.bundle ?? null;

	const extractedStageKeys = Object.keys(rec?.features ?? {}).filter((k) =>
		Boolean(rec?.features[k]?.feature_id),
	);

	const pageAuditPdfUrl = effectiveUid
		? semanticApi.getPageAuditPdfUrl(effectiveUid, {
				coords: coordsMode,
				layers: activeOverlayLayers,
				include_layers: true,
				include_original: true,
			})
		: null;
	const pageAuditBundleUrl = effectiveUid
		? semanticApi.getPageAuditBundleUrl(effectiveUid, {
				coords: coordsMode,
				layers: activeOverlayLayers,
				include_layers: true,
				include_original: true,
			})
		: null;

	const handleDownloadRecordJson = () => {
		if (!displayRec) return;
		const filename = `page-record-${displayRec.page.page_uid}.json`;
		const blob = new Blob([JSON.stringify(displayRec, null, 2)], {
			type: "application/json",
		});
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = filename;
		a.click();
		URL.revokeObjectURL(url);
		feedback.notifySuccess(`Đã tải xuống ${filename}.`);
	};

	return (
		<div className="space-y-4">
			<ActionFeedbackBanner
				inlineError={feedback.inlineError}
				undoState={feedback.undoState}
				onRetry={() => void feedback.retryLast()}
				onDismissError={feedback.clearError}
				onTriggerUndo={() => void feedback.triggerUndo()}
				onDismissUndo={feedback.dismissUndo}
			/>
			{/* Filter bar */}
			<Card>
				<CardContent className="py-3 flex flex-wrap items-center justify-between gap-3">
					<div className="flex flex-wrap items-center gap-3">
						<span className="text-sm font-medium">
							Trang đã trích xuất ({pagesQuery.data?.total ?? items.length})
						</span>
						<MangaSearchPicker
							value={selectedMangaId}
							selectedTitleHint={selectedMangaTitle}
							onChange={(val, item) => {
								setSelectedMangaId(val);
								setSelectedMangaTitle(item?.title ?? null);
							}}
							ariaLabel="Lọc thư viện đặc trưng theo bộ manga"
							testId="library-manga-picker"
						/>
						<Button
							type="button"
							size="sm"
							data-testid="library-bulk-manga-export-btn"
							onClick={() => setBulkExportOpen(true)}
						>
							<FolderDown className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							Tải hàng loạt theo Manga
						</Button>
						<div className="flex items-center gap-2 text-xs">
							<Checkbox
								id="lib-only-stale"
								checked={onlyStale}
								onCheckedChange={(c) => setOnlyStale(Boolean(c))}
								aria-label="Chỉ hiện trang có đặc trưng cũ (stale)"
							/>
							<label htmlFor="lib-only-stale" className="cursor-pointer">
								Chỉ hiện trang cũ (stale)
							</label>
						</div>
					</div>

					<div className="flex flex-wrap items-center gap-2">
						<Select
							value={searchMode}
							onValueChange={(v) => setSearchMode(v as SearchMode)}
						>
							<SelectTrigger
								className="w-36 h-9 text-xs"
								aria-label="Chế độ tìm kiếm đặc trưng"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="vector_similar">Tương tự ảnh</SelectItem>
								<SelectItem value="tags">Theo thẻ WD</SelectItem>
								<SelectItem value="text">Theo thoại OCR</SelectItem>
								<SelectItem value="hybrid">Tìm kiếm lai (Hybrid)</SelectItem>
							</SelectContent>
						</Select>
						{searchMode !== "vector_similar" && (
							<Input
								value={searchInput}
								onChange={(e) => setSearchInput(e.target.value)}
								placeholder={
									searchMode === "tags"
										? "sword, night, outdoors…"
										: searchMode === "hybrid"
											? "Từ khóa / thẻ (ngăn cách dấu phẩy)…"
											: "Từ khóa thoại/SFX…"
								}
								aria-label="Từ khóa tìm kiếm đặc trưng"
								className="w-48 h-9 text-xs"
							/>
						)}
						<Button
							type="button"
							size="sm"
							variant="secondary"
							disabled={
								searchMutation.isPending ||
								(searchMode === "vector_similar" && !effectiveUid)
							}
							onClick={() => searchMutation.mutate(undefined)}
						>
							<Search className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							Tìm trang giống
						</Button>
						<Select
							value={coordsMode}
							onValueChange={(v) => setCoordsMode(v as CoordMode)}
						>
							<SelectTrigger
								className="w-44 h-9 text-xs"
								aria-label="Hệ tọa độ hiển thị"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="normalized">
									Tọa độ chuẩn hóa [0..1]
								</SelectItem>
								<SelectItem value="pixel">Tọa độ Pixel gốc</SelectItem>
								<SelectItem value="lmm_1000">Tọa độ LMM [0..1000]</SelectItem>
							</SelectContent>
						</Select>
					</div>
				</CardContent>
			</Card>

			<div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
				{/* Left column: Extracted pages list */}
				<Card className="lg:col-span-3">
					<CardHeader className="pb-2 space-y-2">
						<CardTitle className="text-sm">
							Danh sách trang ({filteredItems.length})
						</CardTitle>
						<Input
							value={pageFilterText}
							onChange={(e) => setPageFilterText(e.target.value)}
							placeholder="Lọc page_uid / tên / ch.…"
							aria-label="Lọc nhanh trang đã trích xuất"
							className="h-8 text-xs"
						/>
					</CardHeader>
					<CardContent className="space-y-2 max-h-[640px] overflow-y-auto">
						{filteredItems.map((item) => {
							const isSelected = item.page_uid === effectiveUid;
							return (
								<button
									key={item.page_uid}
									type="button"
									onClick={() => {
										onSelectPage(item.page_uid);
									}}
									className={`w-full text-left rounded-lg border p-2.5 transition-colors space-y-1 ${
										isSelected
											? "border-brand-orange bg-brand-orange/5"
											: "border-border hover:bg-muted/40"
									}`}
								>
									<div className="flex items-center justify-between gap-1.5">
										<span className="text-xs font-semibold truncate">
											{item.manga_title || "Manga"} • Ch.{item.chapter_number} #
											{item.page_number}
										</span>
										{item.is_stale ? (
											<Badge variant="destructive" className="gap-1 text-xs">
												<AlertTriangle className="h-3 w-3" aria-hidden="true" />
												<span>Cũ</span>
											</Badge>
										) : (
											<Badge variant="secondary" className="gap-1 text-xs">
												<CheckCircle2
													className="h-3 w-3 text-success"
													aria-hidden="true"
												/>
												<span>{item.stage_count} stage</span>
											</Badge>
										)}
									</div>
									<p className="text-xs font-mono text-muted-foreground truncate">
										{item.page_uid}
									</p>
								</button>
							);
						})}
					</CardContent>
				</Card>

				<LibrarySvgViewer
					rec={rec}
					isLoading={recordQuery.isLoading}
					layerMode={layerMode}
					onLayerModeChange={(mode) => {
						setLayerMode(mode);
					}}
					showPanels={showPanels}
					onShowPanelsChange={setShowPanels}
					showBalloons={showBalloons}
					onShowBalloonsChange={setShowBalloons}
					showTexts={showTexts}
					onShowTextsChange={setShowTexts}
					showEntities={showEntities}
					onShowEntitiesChange={setShowEntities}
					imgLoaded={imgLoaded}
					imgFailed={imgFailed}
					imgRetryKey={imgRetryKey}
					onImgLoad={() =>
						setImgState({ key: imgViewKey, loaded: true, failed: false })
					}
					onImgError={() =>
						setImgState({ key: imgViewKey, loaded: false, failed: true })
					}
					onRetryImage={() => {
						setImgRetryKey((k) => k + 1);
					}}
				/>

				<LibraryPageInspector
					isLoading={recordQuery.isLoading}
					displayRec={displayRec}
					bundle={bundle}
					extractedStageKeys={extractedStageKeys}
					invalidatePending={invalidateMutation.isPending}
					onInvalidate={(stageKeys) => invalidateMutation.mutate(stageKeys)}
					onDownloadJson={handleDownloadRecordJson}
					pageAuditPdfUrl={pageAuditPdfUrl}
					pageAuditBundleUrl={pageAuditBundleUrl}
				/>
			</div>

			<SimilarGrid
				hits={searchMutation.data?.hits}
				vectorTable={searchMutation.data?.vector_table}
				isLoading={searchMutation.isPending}
				isError={searchMutation.isError}
				hasSearched={hasSearched}
				onRetry={() => searchMutation.mutate(undefined)}
				onOpenPage={(uid) => {
					onSelectPage(uid);
				}}
				onComparePage={(uid) => setCompareUid(uid)}
			/>

			<ComparePages
				leftRecord={rec}
				rightPageUid={compareUid}
				onClose={() => setCompareUid(null)}
			/>

			<GraphExplorer
				mangaId={rec?.page.manga_id}
				onOpenPage={(uid) => {
					onSelectPage(uid);
				}}
			/>

			<MangaBulkAuditExportDialog
				open={bulkExportOpen}
				onOpenChange={setBulkExportOpen}
				initialMangaId={
					selectedMangaId !== "all"
						? selectedMangaId
						: (rec?.page.manga_id ?? null)
				}
				initialCoords={coordsMode}
				initialLayers={activeOverlayLayers}
				onGoExtract={onGoExtract}
			/>
		</div>
	);
};
