import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	FolderHeart,
	LayoutGrid,
	PanelLeftClose,
	PanelLeftOpen,
	PanelRightClose,
	PanelRightOpen,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { semanticApi } from "@/api/semantic";
import { ActionFeedbackBanner } from "@/components/semantic/ActionFeedbackBanner";
import { Button } from "@/components/ui/button";
import { useActionFeedback } from "@/hooks/useActionFeedback";
import { usePageSets } from "@/hooks/usePageSets";
import { useSelectionPreview } from "@/hooks/useSelectionPreview";
import {
	buildSelectionSpecV1,
	type ChapterPageHit,
	computeShiftRangePageUids,
	createDefaultMangaDraft,
	isPageSelectable,
	type MangaSelectionDraft,
	parseChapterPageHits,
	type SampleDraft,
	type SelectionBuilderState,
} from "@/lib/semanticSpec";
import type {
	MangaListItem,
	PageSetDTO,
	SelectionGridPageItem,
	SelectionSpecV1,
} from "@/types/semantic";
import { PageGrid } from "./PageGrid";
import { PageSetList } from "./PageSetList";
import { SelectionBasket } from "./SelectionBasket";
import { SourceTree } from "./SourceTree";

interface SelectTabProps {
	initialSetId?: string | null;
	fromSource?: string | null;
	initialMangaId?: string | null;
	initialMangaTitle?: string | null;
	onProceedExtract: (spec: SelectionSpecV1) => void;
	onGoCuration?: (mangaId: string, mangaTitle?: string) => void;
}

const DEFAULT_SAMPLE: SampleDraft = {
	enabled: false,
	per: "manga",
	n: 10,
	seed: 42,
	stratify: "none",
};

export const SelectTab: React.FC<SelectTabProps> = ({
	initialSetId,
	fromSource,
	initialMangaId = null,
	initialMangaTitle = null,
	onProceedExtract,
	onGoCuration,
}) => {
	const queryClient = useQueryClient();
	const appliedInitialMangaRef = useRef<string | null>(null);
	const [subView, setSubView] = useState<"builder" | "sets">("builder");
	const [showSourceTree, setShowSourceTree] = useState(true);
	const [showBasket, setShowBasket] = useState(true);
	const [focusedManga, setFocusedManga] = useState<MangaListItem | null>(null);
	const [focusedChapterId, setFocusedChapterId] = useState<string | null>(null);

	useEffect(() => {
		if (!initialMangaId || appliedInitialMangaRef.current === initialMangaId) {
			return;
		}
		appliedInitialMangaRef.current = initialMangaId;
		setFocusedChapterId(null);
		if (initialMangaTitle) {
			setFocusedManga({ id: initialMangaId, title: initialMangaTitle });
			return;
		}
		let cancelled = false;
		semanticApi
			.getMangaById(initialMangaId)
			.then((resolved) => {
				if (!cancelled) {
					setFocusedManga(
						resolved ?? { id: initialMangaId, title: initialMangaId },
					);
				}
			})
			.catch(() => {
				if (!cancelled) {
					setFocusedManga({ id: initialMangaId, title: initialMangaId });
				}
			});
		return () => {
			cancelled = true;
		};
	}, [initialMangaId, initialMangaTitle]);
	const [extraGridPages, setExtraGridPages] = useState<SelectionGridPageItem[]>(
		[],
	);
	const [nextCursor, setNextCursor] = useState<string | null>(null);
	const [loadingMore, setLoadingMore] = useState(false);

	const [mangaDrafts, setMangaDrafts] = useState<
		Record<string, MangaSelectionDraft>
	>({});
	const [includedPageUids, setIncludedPageUids] = useState<string[]>([]);
	const [excludedPageUids, setExcludedPageUids] = useState<string[]>([]);
	const [selectedPageSetIds, setSelectedPageSetIds] = useState<string[]>(() =>
		initialSetId ? [initialSetId] : [],
	);
	const [chapterPageHits, setChapterPageHits] = useState<ChapterPageHit[]>(
		() => {
			if (fromSource !== "panel_words") return [];
			try {
				const raw = sessionStorage.getItem("semantic_panel_words_hits");
				return raw ? parseChapterPageHits(JSON.parse(raw)) : [];
			} catch {
				return [];
			}
		},
	);
	const [includeReview, setIncludeReview] = useState(false);
	const [sample, setSample] = useState<SampleDraft>(DEFAULT_SAMPLE);
	const [shiftAnchorUid, setShiftAnchorUid] = useState<string | null>(null);

	const maxPages = 5000;

	const builderState: SelectionBuilderState = useMemo(
		() => ({
			mangaDrafts,
			includedPageUids,
			excludedPageUids,
			selectedPageSetIds,
			chapterPageHits,
			includeReview,
			maxPages,
			sample,
		}),
		[
			mangaDrafts,
			includedPageUids,
			excludedPageUids,
			selectedPageSetIds,
			chapterPageHits,
			includeReview,
			sample,
		],
	);

	const spec = useMemo(
		() => buildSelectionSpecV1(builderState),
		[builderState],
	);
	const previewState = useSelectionPreview(spec, 250);
	const pageSetsHook = usePageSets();

	const gridQuery = useQuery({
		queryKey: [
			"semantic",
			"selection",
			"pages",
			focusedManga?.id ?? null,
			focusedChapterId,
		],
		enabled: Boolean(focusedManga?.id),
		queryFn: () =>
			semanticApi.listSelectionPages({
				manga_id: focusedManga?.id ?? "",
				chapter_id: focusedChapterId ?? undefined,
				limit: 48,
			}),
	});

	useEffect(() => {
		setExtraGridPages([]);
		setNextCursor(gridQuery.data?.next_cursor ?? null);
	}, [gridQuery.data]);

	const allGridItems = useMemo(() => {
		const raw = [...(gridQuery.data?.items ?? []), ...extraGridPages];
		return Array.from(new Map(raw.map((it) => [it.page_uid, it])).values());
	}, [gridQuery.data, extraGridPages]);

	const previewSelectableSet = useMemo(
		() => new Set(previewState.preview?.selectable_page_uids ?? []),
		[previewState.preview],
	);
	const includedSet = useMemo(
		() => new Set(includedPageUids),
		[includedPageUids],
	);
	const excludedSet = useMemo(
		() => new Set(excludedPageUids),
		[excludedPageUids],
	);

	const isCellSelected = useCallback(
		(item: SelectionGridPageItem): boolean => {
			if (!isPageSelectable(item, includeReview)) return false;
			if (excludedSet.has(item.page_uid)) return false;
			if (includedSet.has(item.page_uid)) return true;
			if (previewSelectableSet.has(item.page_uid)) return true;
			const draft = mangaDrafts[item.manga_id];
			if (draft && draft.chapterMode === "all" && draft.pageMode === "all") {
				return true;
			}
			return false;
		},
		[
			includeReview,
			excludedSet,
			includedSet,
			previewSelectableSet,
			mangaDrafts,
		],
	);

	const handleTogglePage = useCallback(
		(item: SelectionGridPageItem, shiftKey: boolean) => {
			if (!isPageSelectable(item, includeReview)) return;

			if (shiftKey && shiftAnchorUid) {
				const rangeUids = computeShiftRangePageUids(
					allGridItems,
					shiftAnchorUid,
					item.page_uid,
					includeReview,
				);
				setExcludedPageUids((prev) =>
					prev.filter((uid) => !rangeUids.includes(uid)),
				);
				setIncludedPageUids((prev) =>
					Array.from(new Set([...prev, ...rangeUids])),
				);
				setShiftAnchorUid(item.page_uid);
				return;
			}

			setShiftAnchorUid(item.page_uid);
			const currentlySelected = isCellSelected(item);
			const coveredByRule = Boolean(
				mangaDrafts[item.manga_id] || selectedPageSetIds.length > 0,
			);

			if (currentlySelected) {
				setIncludedPageUids((prev) =>
					prev.filter((uid) => uid !== item.page_uid),
				);
				if (coveredByRule) {
					setExcludedPageUids((prev) =>
						prev.includes(item.page_uid) ? prev : [...prev, item.page_uid],
					);
				}
			} else {
				setExcludedPageUids((prev) =>
					prev.filter((uid) => uid !== item.page_uid),
				);
				setIncludedPageUids((prev) =>
					prev.includes(item.page_uid) ? prev : [...prev, item.page_uid],
				);
			}
		},
		[
			includeReview,
			shiftAnchorUid,
			allGridItems,
			isCellSelected,
			mangaDrafts,
			selectedPageSetIds,
		],
	);

	const handleSelectAllUnlocked = useCallback((unlockedUids: string[]) => {
		setExcludedPageUids((prev) =>
			prev.filter((uid) => !unlockedUids.includes(uid)),
		);
		setIncludedPageUids((prev) =>
			Array.from(new Set([...prev, ...unlockedUids])),
		);
	}, []);

	const handleLoadMoreGrid = async () => {
		if (!focusedManga || !nextCursor || loadingMore) return;
		setLoadingMore(true);
		try {
			const res = await semanticApi.listSelectionPages({
				manga_id: focusedManga.id,
				chapter_id: focusedChapterId ?? undefined,
				limit: 48,
				cursor: nextCursor,
			});
			setExtraGridPages((prev) => [...prev, ...res.items]);
			setNextCursor(res.next_cursor);
		} finally {
			setLoadingMore(false);
		}
	};

	const handleOverridden = useCallback(() => {
		void queryClient.invalidateQueries({ queryKey: ["semantic", "selection"] });
		void queryClient.invalidateQueries({ queryKey: ["semantic", "curation"] });
		previewState.refetch();
	}, [queryClient, previewState]);

	const handleQuickScanManga = useCallback(
		async (mangaId: string) => {
			await semanticApi.startCurationScan({ manga_ids: [mangaId] });
			handleOverridden();
		},
		[handleOverridden],
	);

	const desktopBuilderGridClass =
		showSourceTree && showBasket
			? "lg:grid-cols-[244px_minmax(0,1fr)] xl:grid-cols-[232px_minmax(0,1fr)_248px] 2xl:grid-cols-[272px_minmax(0,1fr)_280px]"
			: showSourceTree && !showBasket
				? "lg:grid-cols-[244px_minmax(0,1fr)] xl:grid-cols-[264px_minmax(0,1fr)]"
				: !showSourceTree && showBasket
					? "xl:grid-cols-[minmax(0,1fr)_280px]"
					: "grid-cols-1";

	const feedback = useActionFeedback();

	const handleClearAll = () => {
		const snapshot = {
			mangaDrafts,
			includedPageUids,
			excludedPageUids,
			selectedPageSetIds,
			chapterPageHits,
			sample,
			shiftAnchorUid,
		};
		const hadSelection =
			Object.keys(mangaDrafts).length > 0 ||
			includedPageUids.length > 0 ||
			excludedPageUids.length > 0 ||
			selectedPageSetIds.length > 0 ||
			chapterPageHits.length > 0;
		setMangaDrafts({});
		setIncludedPageUids([]);
		setExcludedPageUids([]);
		setSelectedPageSetIds([]);
		setChapterPageHits([]);
		sessionStorage.removeItem("semantic_panel_words_hits");
		setSample(DEFAULT_SAMPLE);
		setShiftAnchorUid(null);
		if (hadSelection) {
			feedback.notifyUndo(
				"Đã xóa toàn bộ lựa chọn trang hiện tại.",
				() => {
					setMangaDrafts(snapshot.mangaDrafts);
					setIncludedPageUids(snapshot.includedPageUids);
					setExcludedPageUids(snapshot.excludedPageUids);
					setSelectedPageSetIds(snapshot.selectedPageSetIds);
					setChapterPageHits(snapshot.chapterPageHits);
					setSample(snapshot.sample);
					setShiftAnchorUid(snapshot.shiftAnchorUid);
				},
				8000,
			);
		}
	};

	const handleApplySet = (ps: PageSetDTO) => {
		setSelectedPageSetIds((prev) =>
			prev.includes(ps.set_id) ? prev : [...prev, ps.set_id],
		);
		setSubView("builder");
	};

	return (
		<div className="space-y-4 pb-20 lg:pb-0">
			<ActionFeedbackBanner
				inlineError={feedback.inlineError}
				undoState={feedback.undoState}
				onRetry={() => void feedback.retryLast()}
				onDismissError={feedback.clearError}
				onTriggerUndo={() => void feedback.triggerUndo()}
				onDismissUndo={feedback.dismissUndo}
			/>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex flex-wrap items-center gap-2">
					<Button
						type="button"
						size="sm"
						variant={subView === "builder" ? "default" : "outline"}
						onClick={() => setSubView("builder")}
					>
						<LayoutGrid className="mr-1.5 h-4 w-4" aria-hidden="true" />
						Chọn đa chế độ
					</Button>
					<Button
						type="button"
						size="sm"
						variant={subView === "sets" ? "default" : "outline"}
						onClick={() => setSubView("sets")}
					>
						<FolderHeart className="mr-1.5 h-4 w-4" aria-hidden="true" />
						Tập đã lưu ({pageSetsHook.pageSets.length})
					</Button>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					{chapterPageHits.length > 0 && (
						<span className="text-xs text-muted-foreground">
							Đã nạp {chapterPageHits.length} trang từ tìm kiếm Panel Words
						</span>
					)}
					{subView === "builder" && (
						<div className="hidden lg:flex items-center gap-1.5">
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => setShowSourceTree((v) => !v)}
							>
								{showSourceTree ? (
									<PanelLeftClose
										className="mr-1.5 h-3.5 w-3.5"
										aria-hidden="true"
									/>
								) : (
									<PanelLeftOpen
										className="mr-1.5 h-3.5 w-3.5"
										aria-hidden="true"
									/>
								)}
								{showSourceTree ? "Ẩn cây nguồn" : "Hiện cây nguồn"}
							</Button>
							<Button
								type="button"
								size="sm"
								variant="outline"
								className="hidden xl:inline-flex"
								onClick={() => setShowBasket((v) => !v)}
							>
								{showBasket ? (
									<PanelRightClose
										className="mr-1.5 h-3.5 w-3.5"
										aria-hidden="true"
									/>
								) : (
									<PanelRightOpen
										className="mr-1.5 h-3.5 w-3.5"
										aria-hidden="true"
									/>
								)}
								{showBasket
									? "Ẩn giỏ"
									: `Hiện giỏ (${previewState.preview?.totals.selectable ?? 0})`}
							</Button>
						</div>
					)}
				</div>
			</div>

			{subView === "sets" ? (
				<PageSetList
					pageSets={pageSetsHook.pageSets}
					isLoading={pageSetsHook.isLoading}
					isError={pageSetsHook.isError}
					onRetry={() => void pageSetsHook.refetch()}
					onApplySet={handleApplySet}
					onFreeze={async (setId) => {
						await pageSetsHook.freezePageSet.mutateAsync(setId);
					}}
					onDuplicate={async (setId, name) => {
						await pageSetsHook.duplicatePageSet.mutateAsync({ setId, name });
					}}
					onCombine={async (setId, op, other_set_id, name) => {
						await pageSetsHook.combinePageSets.mutateAsync({
							setId,
							op,
							other_set_id,
							name,
						});
					}}
					onDelete={async (setId) => {
						await pageSetsHook.deletePageSet.mutateAsync(setId);
					}}
				/>
			) : (
				<div className={`grid grid-cols-1 gap-4 ${desktopBuilderGridClass}`}>
					{showSourceTree && (
						<SourceTree
							mangaDrafts={mangaDrafts}
							focusedMangaId={focusedManga?.id ?? null}
							focusedChapterId={focusedChapterId}
							pinnedManga={focusedManga}
							autoExpandMangaId={initialMangaId ?? null}
							includeReview={includeReview}
							sample={sample}
							selectedPageSetIds={selectedPageSetIds}
							pageSets={pageSetsHook.pageSets}
							onToggleManga={(manga, checked) => {
								setFocusedManga(manga);
								setFocusedChapterId(null);
								setMangaDrafts((prev) => {
									const next = { ...prev };
									if (checked) {
										if (!next[manga.id]) {
											next[manga.id] = createDefaultMangaDraft(
												manga.id,
												manga.title,
											);
										}
									} else {
										delete next[manga.id];
									}
									return next;
								});
							}}
							onUpdateMangaDraft={(mangaId, updater) => {
								setMangaDrafts((prev) => {
									const existing = prev[mangaId];
									if (!existing) return prev;
									return { ...prev, [mangaId]: updater(existing) };
								});
							}}
							onFocusManga={(manga, chapterId = null) => {
								setFocusedManga(manga);
								setFocusedChapterId(chapterId);
							}}
							onIncludeReviewChange={setIncludeReview}
							onSampleChange={setSample}
							onTogglePageSet={(setId, checked) => {
								setSelectedPageSetIds((prev) =>
									checked
										? prev.includes(setId)
											? prev
											: [...prev, setId]
										: prev.filter((id) => id !== setId),
								);
							}}
						/>
					)}

					<PageGrid
						focusedMangaId={focusedManga?.id ?? null}
						focusedMangaTitle={focusedManga?.title}
						items={allGridItems}
						total={gridQuery.data?.total ?? 0}
						nextCursor={nextCursor}
						isLoading={gridQuery.isLoading || loadingMore}
						isError={gridQuery.isError}
						includeReview={includeReview}
						selectedChecker={isCellSelected}
						onTogglePage={handleTogglePage}
						onSelectAllUnlocked={handleSelectAllUnlocked}
						onLoadMore={() => void handleLoadMoreGrid()}
						onRetry={() => void gridQuery.refetch()}
						onOverridden={handleOverridden}
						onQuickScanManga={handleQuickScanManga}
						onGoCuration={onGoCuration}
					/>

					<SelectionBasket
						spec={spec}
						preview={previewState.preview}
						isLoading={previewState.isLoading}
						error={previewState.error}
						maxPages={maxPages}
						desktopVisible={showBasket}
						onClearAll={handleClearAll}
						onSavePageSet={async (payload) => {
							await pageSetsHook.createPageSet.mutateAsync(payload);
						}}
						onProceedExtract={() => onProceedExtract(spec)}
					/>
				</div>
			)}
		</div>
	);
};
