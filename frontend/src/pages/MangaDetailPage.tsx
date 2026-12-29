import { ArrowLeft } from "lucide-react";
import type React from "react";
import { startTransition, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AnimatedTabPanel } from "@/components/motion/MotionPrimitives";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import client from "../api/client";
import { ReviewEditor } from "../components/editor/ReviewEditor";
import { MangaDetailSkeleton } from "../components/loading/PageSkeletons";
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
import { useMangaEditForm } from "../features/manga-detail/useMangaEditForm";
import { useMangaHistory } from "../features/manga-detail/useMangaHistory";
import { useMangaLegacyDownload } from "../features/manga-detail/useMangaLegacyDownload";
import { useMangaSync } from "../features/manga-detail/useMangaSync";
import { useAlert } from "../hooks/useAlert";
import { useConfirm } from "../hooks/useConfirm";
import { useDownload } from "../hooks/useDownload";
import { useMangaBlur } from "../hooks/useMangaBlur";
import { useRegisterShortcuts, useShortcutScope } from "../hooks/useShortcuts";
import { setPaletteContextCommands } from "../lib/contextCommands";
import { recordRecentManga } from "../lib/recentManga";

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
		if (t.status === "queued" || t.status === "downloading") return true;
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
	});

	useEffect(() => {
		if (!zoomedCoverUrl) return;
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.preventDefault();
				setZoomedCoverUrl(null);
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [zoomedCoverUrl]);

	useEffect(() => {
		const relevant = tasks.filter(
			(t) =>
				t.manga_id === id &&
				(t.status === "queued" || t.status === "downloading"),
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
	const activeTab = useMemo<MangaDetailTabKey>(() => {
		if (tabParam && VALID_TABS.includes(tabParam as MangaDetailTabKey)) {
			return tabParam as MangaDetailTabKey;
		}
		return "details";
	}, [tabParam]);

	const setActiveTab = (newTab: MangaDetailTabKey) => {
		startTransition(() => {
			setSearchParams(
				(prev) => {
					const next = new URLSearchParams(prev);
					if (newTab === "details") next.delete("tab");
					else next.set("tab", newTab);
					return next;
				},
				{ replace: true },
			);
		});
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

	const fetchCounts = async (mangaDexId: string) => {
		try {
			const res = await client.get(`/api/manga/${mangaDexId}/covers`);
			if (Array.isArray(res.data)) setCoversCount(res.data.length);
		} catch {
			// ignore
		}
		try {
			const res = await client.get(`/api/manga/${mangaDexId}/recommendations`);
			if (Array.isArray(res.data)) setRecsCount(res.data.length);
		} catch {
			// ignore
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
			setReviews(reviewsRes.data);
			setHistory(historyRes.data);
			setAllTags(tagsRes.data);
			editForm.setEditTags(mangaRes.data.tag_ids);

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

			if (mangaRes.data.mangadex_id) {
				void fetchCounts(mangaRes.data.mangadex_id);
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
	const detailShortcutsActive = Boolean(manga && !isEditingReview);
	useShortcutScope("detail", detailShortcutsActive);

	const detailShortcuts = useMemo(() => {
		if (!manga) return [];
		const hasDex = Boolean(manga.mangadex_id);
		const availableTabs: MangaDetailTabKey[] = hasDex
			? [
					"details",
					"chapters",
					"panels",
					"reviews",
					"art",
					"recommendations",
					"logs",
				]
			: ["details", "chapters", "panels", "reviews", "logs"];

		const stepTab = (delta: number) => {
			const idx = availableTabs.indexOf(activeTab);
			const nextIdx =
				(idx + delta + availableTabs.length) % availableTabs.length;
			setActiveTab(availableTabs[nextIdx]);
		};

		return [
			{
				id: "detail.tab.details",
				scope: "detail" as const,
				keys: "1",
				label: "Tab Chi tiết",
				group: "Trang này" as const,
				handler: () => setActiveTab("details"),
			},
			{
				id: "detail.tab.chapters",
				scope: "detail" as const,
				keys: "2",
				label: "Tab Chapters",
				group: "Trang này" as const,
				handler: () => setActiveTab("chapters"),
			},
			{
				id: "detail.tab.panels",
				scope: "detail" as const,
				keys: "3",
				label: "Tab Panel & Hội thoại",
				group: "Trang này" as const,
				handler: () => setActiveTab("panels"),
			},
			{
				id: "detail.tab.reviews",
				scope: "detail" as const,
				keys: "4",
				label: "Tab Reviews",
				group: "Trang này" as const,
				handler: () => setActiveTab("reviews"),
			},
			{
				id: "detail.tab.art",
				scope: "detail" as const,
				keys: "5",
				label: "Tab Bìa & Art",
				group: "Trang này" as const,
				enabled: hasDex,
				disabledReason: "Cần liên kết MangaDex",
				handler: () => setActiveTab("art"),
			},
			{
				id: "detail.tab.recommendations",
				scope: "detail" as const,
				keys: "6",
				label: "Tab Gợi ý",
				group: "Trang này" as const,
				enabled: hasDex,
				disabledReason: "Cần liên kết MangaDex",
				handler: () => setActiveTab("recommendations"),
			},
			{
				id: "detail.tab.logs",
				scope: "detail" as const,
				keys: "7",
				label: "Tab Nhật ký",
				group: "Trang này" as const,
				handler: () => setActiveTab("logs"),
			},
			{
				id: "detail.tab.prev",
				scope: "detail" as const,
				keys: ",",
				label: "Tab trước",
				group: "Trang này" as const,
				handler: () => stepTab(-1),
			},
			{
				id: "detail.tab.next",
				scope: "detail" as const,
				keys: ".",
				label: "Tab sau",
				group: "Trang này" as const,
				handler: () => stepTab(1),
			},
			{
				id: "detail.read",
				scope: "detail" as const,
				keys: "r",
				label: "Đọc tiếp",
				group: "Trang này" as const,
				handler: () => {
					const progress = dlState.lastReadProgress;
					if (progress?.last_read_chapter_id) {
						navigate(
							`/manga/${manga._id}/read/${progress.last_read_chapter_id}?page=${progress.last_read_page || 1}`,
						);
					} else {
						setActiveTab("chapters");
					}
				},
			},
			{
				id: "detail.new-review",
				scope: "detail" as const,
				keys: "n",
				label: "Viết review mới",
				group: "Trang này" as const,
				handler: () => {
					setActiveTab("reviews");
					actions.handleStartCreateReview();
				},
			},
			{
				id: "detail.edit-metadata",
				scope: "detail" as const,
				keys: "e",
				label: "Sửa metadata",
				group: "Trang này" as const,
				handler: () => editForm.handleOpenEdit(),
			},
			{
				id: "detail.back-library",
				scope: "detail" as const,
				keys: "u",
				label: "Về thư viện",
				group: "Điều hướng" as const,
				handler: () => navigate("/"),
			},
		];
	}, [manga, activeTab, dlState.lastReadProgress, navigate, actions, editForm]);

	useRegisterShortcuts(detailShortcuts, detailShortcutsActive);

	// Record recent manga for CommandPalette "Gần đây" list
	useEffect(() => {
		if (!manga?._id || !manga.title) return;
		recordRecentManga({
			id: manga._id,
			title: manga.title,
			author: manga.author,
			cover_url: manga.cover_url,
		});
	}, [manga?._id, manga?.title, manga?.author, manga?.cover_url]);

	// Register contextual commands for CommandPalette when viewing this manga
	useEffect(() => {
		if (!manga || isEditingReview) {
			setPaletteContextCommands([]);
			return;
		}
		const hasDex = Boolean(manga.mangadex_id);
		const progress = dlState.lastReadProgress;
		const readUrl = progress?.last_read_chapter_id
			? `/manga/${manga._id}/read/${progress.last_read_chapter_id}?page=${progress.last_read_page || 1}`
			: undefined;

		setPaletteContextCommands([
			{
				id: "ctx.read",
				label: progress?.last_read_chapter_id
					? `Đọc tiếp Ch. ${progress.last_read_chapter_number || ""}`
					: "Mở tab Chapters để đọc",
				keywords: ["doc", "read", "chapter", "continue"],
				shortcut: ["R"],
				url: readUrl,
				onSelect: () => {
					if (readUrl) navigate(readUrl);
					else setActiveTab("chapters");
				},
			},
			{
				id: "ctx.new-review",
				label: "Viết review mới",
				keywords: ["review", "viet", "danh gia", "new"],
				shortcut: ["N"],
				onSelect: () => {
					setActiveTab("reviews");
					actions.handleStartCreateReview();
				},
			},
			{
				id: "ctx.edit-metadata",
				label: "Sửa metadata manga",
				keywords: ["edit", "metadata", "sua"],
				shortcut: ["E"],
				onSelect: () => editForm.handleOpenEdit(),
			},
			{
				id: "ctx.tab.details",
				label: "Chuyển tab: Chi tiết",
				shortcut: ["1"],
				onSelect: () => setActiveTab("details"),
			},
			{
				id: "ctx.tab.chapters",
				label: "Chuyển tab: Chapters",
				shortcut: ["2"],
				onSelect: () => setActiveTab("chapters"),
			},
			{
				id: "ctx.tab.panels",
				label: "Chuyển tab: Panel & Hội thoại",
				shortcut: ["3"],
				onSelect: () => setActiveTab("panels"),
			},
			{
				id: "ctx.tab.reviews",
				label: "Chuyển tab: Reviews",
				shortcut: ["4"],
				onSelect: () => setActiveTab("reviews"),
			},
			...(hasDex
				? [
						{
							id: "ctx.tab.art",
							label: "Chuyển tab: Bìa & Art",
							shortcut: ["5"],
							onSelect: () => setActiveTab("art"),
						},
						{
							id: "ctx.tab.recommendations",
							label: "Chuyển tab: Gợi ý",
							shortcut: ["6"],
							onSelect: () => setActiveTab("recommendations"),
						},
					]
				: []),
			{
				id: "ctx.tab.logs",
				label: "Chuyển tab: Nhật ký",
				shortcut: ["7"],
				onSelect: () => setActiveTab("logs"),
			},
		]);
		return () => setPaletteContextCommands([]);
	}, [
		manga,
		isEditingReview,
		dlState.lastReadProgress,
		navigate,
		actions,
		editForm,
	]);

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
				onBack={() => {
					actions.setSelectedReview(null);
					actions.setIsCreatingReview(false);
				}}
				onCleanup={actions.handleCleanupTabs}
				lastUpdated={actions.selectedReview?.updated_at}
			/>
		);
	}

	const genres = manga.tag_ids
		.map((tid) => allTags.find((t) => t._id === tid))
		.filter((t): t is Tag => !!t && t.group === "genre");
	const themes = manga.tag_ids
		.map((tid) => allTags.find((t) => t._id === tid))
		.filter(
			(t): t is Tag => !!t && (t.group === "theme" || t.group === "content"),
		);
	const formats = manga.tag_ids
		.map((tid) => allTags.find((t) => t._id === tid))
		.filter(
			(t): t is Tag =>
				!!t &&
				t.group !== "genre" &&
				t.group !== "theme" &&
				t.group !== "content",
		);
	const trackers = manga.links.filter((link) =>
		TRACKER_TITLES.includes(link.title.toLowerCase()),
	);
	const providers = manga.links.filter(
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
		...historyState,
		...editForm,
		...altTitlesState,
		...syncState,
		...dlState,
	};

	return (
		<MangaDetailProvider value={vm}>
			<div className="max-w-[1720px] mx-auto space-y-8 px-4 sm:px-6 lg:px-8 pb-36">
				<button
					type="button"
					onClick={() => navigate("/")}
					className="flex items-center space-x-2 text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition"
				>
					<ArrowLeft size={16} />
					<span>Back to Library</span>
				</button>

				<MangaHeroHeader />
				<MangaMetadataShowcase />
				<ActiveDownloadBanner />

				<Tabs
					value={activeTab}
					onValueChange={(v) => setActiveTab(v as MangaDetailTabKey)}
					className="flex flex-col xl:flex-row items-start gap-8"
				>
					<div className="flex-1 min-w-0 w-full space-y-8">
						<AnimatedTabPanel tabKey={activeTab}>
							<TabsContent value="details" className="mt-0">
								<DetailsOverviewTab />
							</TabsContent>
							<TabsContent value="chapters" className="mt-0">
								<div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-6 shadow-sm">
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
								</div>
							</TabsContent>
							<TabsContent value="panels" className="mt-0">
								<div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-6 shadow-sm">
									<PanelLexisTab mangaId={manga._id} mangaTitle={manga.title} />
								</div>
							</TabsContent>
							<TabsContent value="reviews" className="mt-0">
								<ReviewsTabPanel />
							</TabsContent>
							{manga.mangadex_id && id && (
								<TabsContent value="art" className="mt-0">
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
								</TabsContent>
							)}
							{manga.mangadex_id && id && (
								<TabsContent value="recommendations" className="mt-0">
									<div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-6 shadow-sm">
										<RecommendationsPanel
											key={`${id}-${manga.updated_at}`}
											mangaId={id}
											onRecommendationsCountChange={setRecsCount}
										/>
									</div>
								</TabsContent>
							)}
							<TabsContent value="logs" className="mt-0">
								<LogsActivityTab />
							</TabsContent>
						</AnimatedTabPanel>
					</div>

					<MangaDetailTabNav />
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
