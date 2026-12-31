import { ArrowLeft } from "lucide-react";
import type React from "react";
import { startTransition, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import client from "../api/client";
import { ReviewEditor } from "../components/editor/ReviewEditor";
import {
	MangaDetailSkeleton,
	TableRowsSkeleton,
} from "../components/loading/PageSkeletons";
import { ChapterStorageManager } from "../components/manga/ChapterStorageManager";
import { CoverArtGallery } from "../components/manga/CoverArtGallery";
import { PanelLexisTab } from "../components/manga/PanelLexisTab";
import { RecommendationsPanel } from "../components/manga/RecommendationsPanel";
import { ActiveDownloadBanner } from "../features/manga-detail/ActiveDownloadBanner";
import { MangaDetailProvider } from "../features/manga-detail/MangaDetailContext";
import { MangaDetailTabNav } from "../features/manga-detail/MangaDetailTabNav";
import { MangaHeroHeader } from "../features/manga-detail/MangaHeroHeader";
import { MangaMetadataShowcase } from "../features/manga-detail/MangaMetadataShowcase";
import { DetailAuxModals } from "../features/manga-detail/modals/DetailAuxModals";
import { EditMetadataModal } from "../features/manga-detail/modals/EditMetadataModal";
import { LegacyDownloadModal } from "../features/manga-detail/modals/LegacyDownloadModal";
import { SyncProgressModal } from "../features/manga-detail/modals/SyncProgressModal";
import { DetailsOverviewTab } from "../features/manga-detail/tabs/DetailsOverviewTab";
import { LogsActivityTab } from "../features/manga-detail/tabs/LogsActivityTab";
import { ReviewsTabPanel } from "../features/manga-detail/tabs/ReviewsTabPanel";
import type {
	AuditLog,
	Manga,
	MangaDetailTabKey,
	Review,
	Tag,
} from "../features/manga-detail/types";
import { useAltTitlesEditor } from "../features/manga-detail/useAltTitlesEditor";
import { useMangaDetailActions } from "../features/manga-detail/useMangaDetailActions";
import { useMangaDetailShortcuts } from "../features/manga-detail/useMangaDetailShortcuts";
import { useMangaEditForm } from "../features/manga-detail/useMangaEditForm";
import { useMangaHistory } from "../features/manga-detail/useMangaHistory";
import { useMangaLegacyDownload } from "../features/manga-detail/useMangaLegacyDownload";
import { useMangaSync } from "../features/manga-detail/useMangaSync";
import { useAlert } from "../hooks/useAlert";
import { useConfirm } from "../hooks/useConfirm";
import { useDownload } from "../hooks/useDownload";
import { useMangaBlur } from "../hooks/useMangaBlur";

export {
	ALT_TITLE_LANGUAGES,
	ORIGINAL_LANGUAGES,
} from "../features/manga-detail/detailHelpers";
export type {
	AniListMetadata,
	MALMetadata,
	Manga,
	MangaCreatorRef,
	TrackerMetadataCombined,
	TrackerMetadataPayload,
} from "../features/manga-detail/types";

const VALID_TABS: MangaDetailTabKey[] = [
	"details",
	"chapters",
	"panels",
	"reviews",
	"art",
	"recommendations",
	"logs",
];

const TRACKER_TITLES = [
	"myanimelist",
	"anilist",
	"anime-planet",
	"kitsu",
	"mangaupdates",
];

export const MangaDetailPage: React.FC = () => {
	const { id } = useParams<{ id: string }>();
	const navigate = useNavigate();
	const [searchParams, setSearchParams] = useSearchParams();
	const { showAlert, showToast } = useAlert();
	const { confirm } = useConfirm();
	const { rules, settings, shouldBlur } = useMangaBlur();
	const isRatingHidden = settings.enabled && settings.hideRating;

	const [manga, setManga] = useState<Manga | null>(null);
	const [reviews, setReviews] = useState<Review[]>([]);
	const [history, setHistory] = useState<AuditLog[]>([]);
	const [allTags, setAllTags] = useState<Tag[]>([]);
	const [loading, setLoading] = useState(true);
	const [detailError, setDetailError] = useState("");
	const detailRequestRef = useRef<AbortController | null>(null);
	const [zoomedCoverUrl, setZoomedCoverUrl] = useState<string | null>(null);
	const [storageChaptersCount, setStorageChaptersCount] = useState<number>(0);
	const [coversCount, setCoversCount] = useState<number>(0);
	const [recsCount, setRecsCount] = useState<number>(0);
	const [isSourceDownloadOpen, setIsSourceDownloadOpen] = useState(false);
	const [isMetadataComparisonOpen, setIsMetadataComparisonOpen] =
		useState(false);

	const {
		tasks,
		registerNewTask,
		cancelTask: cancelGlobalTask,
	} = useDownload();
	const [dismissedTaskId, setDismissedTaskId] = useState<string | null>(null);
	const [seenActiveTaskIds, setSeenActiveTaskIds] = useState<
		Record<string, boolean>
	>({});

	const activeTask = tasks.find((t) => {
		if (t.manga_id !== id) return false;
		if (t._id === dismissedTaskId) return false;
		if (["pending", "queued", "downloading"].includes(t.status)) return true;
		return Boolean(seenActiveTaskIds[t._id]);
	});

	const historyState = useMangaHistory(id, history);
	const editForm = useMangaEditForm({
		id,
		manga,
		setManga,
		setHistory,
		showAlert,
		showToast,
	});
	const altTitlesState = useAltTitlesEditor({
		id,
		manga,
		setManga,
		setHistory,
		showAlert,
		showToast,
	});
	const syncState = useMangaSync({
		id,
		manga,
		setManga,
		setHistory,
		setCoversCount,
		setRecsCount,
	});
	const dlState = useMangaLegacyDownload({
		manga,
		setManga,
		setIsSourceDownloadOpen,
		setStorageChaptersCount,
		registerNewTask,
		showAlert,
		showToast,
	});
	const actions = useMangaDetailActions({
		id,
		manga,
		setManga,
		setReviews,
		setHistory,
		navigate,
		showAlert,
		showToast,
		confirm,
		activeTask,
		cancelGlobalTask,
		onReviewCreated: (reviewId) => {
			setSearchParams(
				(prev) => {
					const next = new URLSearchParams(prev);
					next.set("tab", "reviews");
					next.set("review", reviewId);
					return next;
				},
				{ replace: true },
			);
		},
	});

	useEffect(() => {
		const relevant = tasks.filter(
			(t) =>
				t.manga_id === id &&
				["pending", "queued", "downloading"].includes(t.status),
		);
		if (relevant.length > 0) {
			setSeenActiveTaskIds((prev) => {
				const next = { ...prev };
				for (const t of relevant) next[t._id] = true;
				return next;
			});
		}
	}, [tasks, id]);

	const tabParam = searchParams.get("tab");
	const reviewParam = searchParams.get("review");
	const activeTab = useMemo<MangaDetailTabKey>(() => {
		if (tabParam && VALID_TABS.includes(tabParam as MangaDetailTabKey)) {
			return tabParam as MangaDetailTabKey;
		}
		return "details";
	}, [tabParam]);

	const [visitedTabs, setVisitedTabs] = useState<Set<MangaDetailTabKey>>(
		() => new Set<MangaDetailTabKey>(["details", activeTab]),
	);
	useEffect(() => {
		startTransition(() => {
			setVisitedTabs((prev) => {
				if (prev.has(activeTab)) return prev;
				const next = new Set(prev);
				next.add(activeTab);
				return next;
			});
		});
	}, [activeTab]);

	const setActiveTab = (newTab: MangaDetailTabKey) => {
		setSearchParams(
			(prev) => {
				const next = new URLSearchParams(prev);
				if (newTab === "details") next.delete("tab");
				else next.set("tab", newTab);
				return next;
			},
			{ replace: true },
		);
	};

	const reviewTabParam = searchParams.get("reviewTab");
	const reviewSubTab: "personal" | "external" =
		reviewTabParam === "external" ? "external" : "personal";
	const setReviewSubTab = (subTab: "personal" | "external") => {
		setSearchParams(
			(prev) => {
				const next = new URLSearchParams(prev);
				if (subTab === "personal") next.delete("reviewTab");
				else next.set("reviewTab", subTab);
				return next;
			},
			{ replace: true },
		);
	};

	const openExistingReview = (review: Review) => {
		actions.handleSelectReview(review);
		setSearchParams((prev) => {
			const next = new URLSearchParams(prev);
			next.set("tab", "reviews");
			next.set("review", review._id);
			return next;
		});
	};

	const openNewReview = () => {
		actions.handleStartCreateReview();
		setSearchParams((prev) => {
			const next = new URLSearchParams(prev);
			next.set("tab", "reviews");
			next.set("review", "new");
			return next;
		});
	};

	const closeReviewEditor = () => {
		actions.setSelectedReview(null);
		actions.setIsCreatingReview(false);
		setSearchParams(
			(prev) => {
				const next = new URLSearchParams(prev);
				next.delete("review");
				if (next.get("tab") !== "reviews") next.set("tab", "reviews");
				return next;
			},
			{ replace: true },
		);
	};

	// Keep ReviewEditor state synchronized with URL ?review= parameter so breadcrumbs and browser Back always exit cleanly
	useEffect(() => {
		if (!reviewParam) {
			if (actions.selectedReview || actions.isCreatingReview) {
				actions.setSelectedReview(null);
				actions.setIsCreatingReview(false);
			}
			return;
		}
		if (reviewParam === "new") {
			if (!actions.isCreatingReview && !actions.selectedReview) {
				actions.handleStartCreateReview();
			}
			return;
		}
		if (actions.selectedReview?._id !== reviewParam) {
			const found = reviews.find((r) => r._id === reviewParam);
			if (found) {
				actions.handleSelectReview(found);
			}
		}
	}, [reviewParam, reviews]);

	const fetchCounts = async (mangaId: string, signal?: AbortSignal) => {
		const [coversRes, recsRes] = await Promise.allSettled([
			client.get(`/api/manga/${mangaId}/covers`, { signal }),
			client.get(`/api/manga/${mangaId}/recommendations`, { signal }),
		]);
		if (signal?.aborted) return;
		if (
			coversRes.status === "fulfilled" &&
			Array.isArray(coversRes.value.data)
		) {
			setCoversCount(coversRes.value.data.length);
		}
		if (recsRes.status === "fulfilled" && Array.isArray(recsRes.value.data)) {
			setRecsCount(recsRes.value.data.length);
		}
	};

	const fetchMangaDetails = async () => {
		detailRequestRef.current?.abort();
		const controller = new AbortController();
		detailRequestRef.current = controller;
		try {
			setLoading(true);
			setDetailError("");
			dlState.setLastReadProgress(null);
			const [mangaRes, reviewsRes, historyRes, tagsRes] = await Promise.all([
				client.get(`/api/manga/${id}`, { signal: controller.signal }),
				client.get(`/api/manga/${id}/reviews`, { signal: controller.signal }),
				client.get(`/api/manga/${id}/history`, { signal: controller.signal }),
				client.get("/api/tags/", { signal: controller.signal }),
			]);
			if (controller.signal.aborted) return;
			setManga(mangaRes.data);
			setReviews(Array.isArray(reviewsRes.data) ? reviewsRes.data : []);
			setHistory(Array.isArray(historyRes.data) ? historyRes.data : []);
			setAllTags(Array.isArray(tagsRes.data) ? tagsRes.data : []);
			editForm.setEditTags(
				Array.isArray(mangaRes.data?.tag_ids) ? mangaRes.data.tag_ids : [],
			);

			client
				.get(`/api/manga/${id}/reading-progress`, { signal: controller.signal })
				.then((progressRes) => {
					if (progressRes.data?.last_read_chapter_id) {
						dlState.setLastReadProgress(progressRes.data);
					}
				})
				.catch(() => {});

			client
				.get(`/api/manga/${id}/chapters`, { signal: controller.signal })
				.then((chapRes) => {
					setStorageChaptersCount(chapRes.data?.chapters?.length || 0);
				})
				.catch(() => {});

			const localMangaId = mangaRes.data._id || id;
			if (mangaRes.data.mangadex_id && localMangaId) {
				void fetchCounts(localMangaId, controller.signal);
			}
		} catch (err) {
			if (!controller.signal.aborted) {
				setDetailError(
					"Không tải được manga. Dữ liệu có thể đã bị xóa hoặc dịch vụ chưa kết nối.",
				);
				console.error("Error loading details:", err);
			}
		} finally {
			if (!controller.signal.aborted) setLoading(false);
		}
	};

	useEffect(() => {
		setVisitedTabs(new Set<MangaDetailTabKey>(["details", activeTab]));
		actions.setSelectedReview(null);
		actions.setIsCreatingReview(false);
		editForm.setIsEditOpen(false);
		altTitlesState.setIsEditingAltTitles(false);
		syncState.setIsSyncModalOpen(false);
		setIsSourceDownloadOpen(false);
		setIsMetadataComparisonOpen(false);
		setZoomedCoverUrl(null);
		dlState.setIsDownloadOpen(false);
		dlState.setChapters([]);
		dlState.setSelectedChapters([]);
		dlState.setSelectedGroups(["all"]);
		dlState.setOnlyShowDuplicates(false);
		dlState.setOnlyShowMissing(false);
		dlState.setExistingStorageChapters([]);
		dlState.setChapterSearch("");
		void fetchMangaDetails();
		return () => detailRequestRef.current?.abort();
	}, [id]);

	const isEditingReview = Boolean(
		actions.selectedReview || actions.isCreatingReview,
	);
	const hasOpenDetailModal = Boolean(
		editForm.isEditOpen ||
			syncState.isSyncModalOpen ||
			isSourceDownloadOpen ||
			isMetadataComparisonOpen ||
			dlState.isDownloadOpen ||
			dlState.isTitleModalOpen ||
			dlState.isOverwriteConfirmOpen,
	);
	useMangaDetailShortcuts({
		manga,
		activeTab,
		setActiveTab,
		isEditingReview,
		hasOpenModal: hasOpenDetailModal,
		lastReadProgress: dlState.lastReadProgress,
		zoomedCoverUrl,
		setZoomedCoverUrl,
		navigate,
		onStartCreateReview: openNewReview,
		onOpenEdit: editForm.handleOpenEdit,
	});

	if (detailError && !loading) {
		return (
			<div role="alert" className="p-8 text-center space-y-4">
				<p className="text-sm text-destructive">{detailError}</p>
				<Button variant="outline" size="sm" onClick={fetchMangaDetails}>
					Thử lại
				</Button>
			</div>
		);
	}

	if (loading || !manga) {
		return <MangaDetailSkeleton />;
	}

	if (actions.selectedReview || actions.isCreatingReview) {
		return (
			<ReviewEditor
				mangaId={id || ""}
				reviewId={actions.selectedReview?._id}
				manga={manga}
				initialContent={actions.selectedReview?.content_json || null}
				reviewTitle={actions.reviewTitle}
				onTitleChange={actions.setReviewTitle}
				onSave={actions.handleSaveReview}
				onBack={closeReviewEditor}
				onCleanup={actions.handleCleanupTabs}
				lastUpdated={actions.selectedReview?.updated_at}
			/>
		);
	}

	const tagIds = manga.tag_ids || [];
	const links = manga.links || [];
	const genres = tagIds
		.map((tid) => allTags.find((t) => t._id === tid))
		.filter((t): t is Tag => !!t && t.group === "genre");
	const themes = tagIds
		.map((tid) => allTags.find((t) => t._id === tid))
		.filter(
			(t): t is Tag => !!t && (t.group === "theme" || t.group === "content"),
		);
	const formats = tagIds
		.map((tid) => allTags.find((t) => t._id === tid))
		.filter(
			(t): t is Tag =>
				!!t &&
				t.group !== "genre" &&
				t.group !== "theme" &&
				t.group !== "content",
		);
	const trackers = links.filter((link) =>
		TRACKER_TITLES.includes(link.title.toLowerCase()),
	);
	const providers = links.filter(
		(link) => !TRACKER_TITLES.includes(link.title.toLowerCase()),
	);

	const vm = {
		id,
		manga,
		reviews,
		history,
		allTags,
		navigate,
		rules,
		settings,
		shouldBlur,
		isRatingHidden,
		zoomedCoverUrl,
		setZoomedCoverUrl,
		storageChaptersCount,
		setStorageChaptersCount,
		coversCount,
		recsCount,
		isSourceDownloadOpen,
		setIsSourceDownloadOpen,
		isMetadataComparisonOpen,
		setIsMetadataComparisonOpen,
		activeTask,
		setDismissedTaskId,
		activeTab,
		setActiveTab,
		reviewSubTab,
		setReviewSubTab,
		genres,
		themes,
		formats,
		trackers,
		providers,
		fetchMangaDetails,
		...actions,
		handleSelectReview: openExistingReview,
		handleStartCreateReview: openNewReview,
		...historyState,
		...editForm,
		...altTitlesState,
		...syncState,
		...dlState,
	};

	return (
		<MangaDetailProvider value={vm}>
			<div className="w-full space-y-6 pb-20">
				<button
					type="button"
					onClick={() => navigate("/")}
					className="flex items-center space-x-2 text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition"
				>
					<ArrowLeft size={16} />
					<span>Về thư viện</span>
				</button>

				<MangaHeroHeader />
				<MangaMetadataShowcase />
				<ActiveDownloadBanner />

				<Tabs
					key={manga._id}
					value={activeTab}
					onValueChange={(v) => setActiveTab(v as MangaDetailTabKey)}
					className="w-full"
				>
					<div className="flex w-full flex-col xl:flex-row items-start gap-6">
						<div className="min-w-0 flex-1 w-full min-h-[420px] space-y-6">
							<TabsContent
								value="details"
								forceMount
								hidden={activeTab !== "details"}
								inert={activeTab !== "details" ? true : undefined}
								className="mt-0 data-[state=inactive]:hidden"
							>
								<DetailsOverviewTab />
							</TabsContent>
							<TabsContent
								value="chapters"
								forceMount
								hidden={activeTab !== "chapters"}
								inert={activeTab !== "chapters" ? true : undefined}
								className="mt-0 data-[state=inactive]:hidden"
							>
								{visitedTabs.has("chapters") ? (
									<ChapterStorageManager
										mangaId={manga._id}
										mangaTitle={manga.title}
										onOpenReader={(chapId, page) => {
											navigate(
												`/manga/${manga._id}/read/${chapId}${page ? `?page=${page}` : ""}`,
											);
										}}
										onRefreshChapters={() => {
											client
												.get(`/api/manga/${manga._id}/reading-progress`)
												.then((res) => {
													dlState.setLastReadProgress(res.data);
												})
												.catch(() => {});
										}}
										onChaptersCountChange={setStorageChaptersCount}
									/>
								) : activeTab === "chapters" ? (
									<TableRowsSkeleton rows={5} cols={4} />
								) : null}
							</TabsContent>
							<TabsContent
								value="panels"
								forceMount
								hidden={activeTab !== "panels"}
								inert={activeTab !== "panels" ? true : undefined}
								className="mt-0 data-[state=inactive]:hidden"
							>
								{visitedTabs.has("panels") ? (
									<div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-6 shadow-sm">
										<PanelLexisTab
											mangaId={manga._id}
											mangaTitle={manga.title}
											isActive={activeTab === "panels"}
										/>
									</div>
								) : activeTab === "panels" ? (
									<TableRowsSkeleton rows={5} cols={4} />
								) : null}
							</TabsContent>
							<TabsContent
								value="reviews"
								forceMount
								hidden={activeTab !== "reviews"}
								inert={activeTab !== "reviews" ? true : undefined}
								className="mt-0 data-[state=inactive]:hidden"
							>
								<ReviewsTabPanel />
							</TabsContent>
							{manga.mangadex_id && id && (
								<TabsContent
									value="art"
									forceMount
									hidden={activeTab !== "art"}
									inert={activeTab !== "art" ? true : undefined}
									className="mt-0 data-[state=inactive]:hidden"
								>
									{visitedTabs.has("art") ? (
										<div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-6 shadow-sm">
											<CoverArtGallery
												key={`${id}-${manga.updated_at}`}
												mangaId={id}
												contentRating={manga.content_rating}
												tagIds={manga.tag_ids}
												onCoversCountChange={setCoversCount}
												onCoversSynced={(syncRes) => {
													if (
														syncRes?.primary_cover_updated &&
														syncRes?.cover_url
													) {
														setManga((prev) =>
															prev
																? {
																		...prev,
																		cover_url:
																			syncRes.cover_url || prev.cover_url,
																	}
																: prev,
														);
													} else if (syncRes?.primary_cover_updated) {
														void fetchMangaDetails();
													}
												}}
											/>
										</div>
									) : activeTab === "art" ? (
										<TableRowsSkeleton rows={5} cols={4} />
									) : null}
								</TabsContent>
							)}
							{manga.mangadex_id && id && (
								<TabsContent
									value="recommendations"
									forceMount
									hidden={activeTab !== "recommendations"}
									inert={activeTab !== "recommendations" ? true : undefined}
									className="mt-0 data-[state=inactive]:hidden"
								>
									{visitedTabs.has("recommendations") ? (
										<div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-6 shadow-sm">
											<RecommendationsPanel
												key={`${id}-${manga.updated_at}`}
												mangaId={id}
												onRecommendationsCountChange={setRecsCount}
											/>
										</div>
									) : activeTab === "recommendations" ? (
										<TableRowsSkeleton rows={5} cols={4} />
									) : null}
								</TabsContent>
							)}
							<TabsContent
								value="logs"
								forceMount
								hidden={activeTab !== "logs"}
								inert={activeTab !== "logs" ? true : undefined}
								className="mt-0 data-[state=inactive]:hidden"
							>
								<LogsActivityTab />
							</TabsContent>
						</div>

						<MangaDetailTabNav />
					</div>
				</Tabs>

				<SyncProgressModal />
				<EditMetadataModal />
				<LegacyDownloadModal />
				<DetailAuxModals />
			</div>
		</MangaDetailProvider>
	);
};

export default MangaDetailPage;
