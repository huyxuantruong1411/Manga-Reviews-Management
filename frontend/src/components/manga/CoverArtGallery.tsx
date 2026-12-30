import {
	Calendar,
	ChevronLeft,
	ChevronRight,
	Filter,
	Globe,
	Image as ImageIcon,
	RefreshCw,
	X,
	ZoomIn,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import client from "../../api/client";
import { useAlert } from "../../hooks/useAlert";
import { useMangaBlur } from "../../hooks/useMangaBlur";
import { getZoomableCoverUrl } from "../../lib/coverSafety";
import { BlurredCover } from "../ui/BlurredCover";
import { Skeleton } from "../ui/skeleton";

/** Maps ISO 639-1 / BCP-47 locale codes to human-readable labels */
const LOCALE_LABELS: Record<string, string> = {
	ja: "Japanese",
	en: "English",
	ko: "Korean",
	"zh-hk": "Chinese (HK)",
	"zh-tw": "Chinese (TW)",
	zh: "Chinese",
	th: "Thai",
	vi: "Vietnamese",
	es: "Spanish",
	"es-la": "Spanish (LA)",
	"pt-br": "Portuguese (BR)",
	pt: "Portuguese",
	fr: "French",
	de: "German",
	it: "Italian",
	ru: "Russian",
	ar: "Arabic",
	id: "Indonesian",
	ms: "Malay",
	tl: "Filipino",
	pl: "Polish",
	tr: "Turkish",
	uk: "Ukrainian",
	bn: "Bengali",
	hi: "Hindi",
	my: "Burmese",
	mn: "Mongolian",
};

interface CoverArt {
	_id: string;
	manga_id: string;
	mangadex_manga_id: string;
	mangadex_cover_id: string;
	volume: string | null;
	description: string | null;
	locale: string | null;
	file_name: string;
	minio_key: string;
	source_url: string;
	cover_url?: string;
	cover_censored?: boolean;
	created_at: string;
}

interface CoverSyncResult {
	covers_synced?: number;
	covers_failed?: number;
	primary_cover_updated?: boolean;
	minio_cover_key?: string | null;
	cover_url?: string | null;
}

interface CoverArtGalleryProps {
	mangaId: string;
	contentRating?: string | null;
	tagIds?: string[];
	onCoversCountChange?: (count: number) => void;
	onCoversSynced?: (result: CoverSyncResult) => void;
}

export const CoverArtGallery: React.FC<CoverArtGalleryProps> = ({
	mangaId,
	contentRating,
	tagIds,
	onCoversCountChange,
	onCoversSynced,
}) => {
	const { rules, shouldBlur } = useMangaBlur();
	const isGalleryBlurred = shouldBlur({
		content_rating: contentRating,
		tag_ids: tagIds,
	});
	const [covers, setCovers] = useState<CoverArt[]>([]);
	const [loading, setLoading] = useState(true);
	const [syncing, setSyncing] = useState(false);
	const [syncProgress, setSyncProgress] = useState(0);
	const [syncLogs, setSyncLogs] = useState<string[]>([]);
	const [selectedCover, setSelectedCover] = useState<CoverArt | null>(null);
	const [selectedLocale, setSelectedLocale] = useState<string | null>(null);
	const { showAlert } = useAlert();

	// Compute unique locales with counts for filter chips
	const localeStats = useMemo(() => {
		const counts = new Map<string, number>();
		for (const c of covers) {
			const key = (c.locale || "unknown").toLowerCase();
			counts.set(key, (counts.get(key) || 0) + 1);
		}
		// Sort: ja first, then en, then rest alphabetically
		const priority = ["ja", "en"];
		return Array.from(counts.entries())
			.sort((a, b) => {
				const pa = priority.indexOf(a[0]);
				const pb = priority.indexOf(b[0]);
				if (pa !== -1 && pb !== -1) return pa - pb;
				if (pa !== -1) return -1;
				if (pb !== -1) return 1;
				return a[0].localeCompare(b[0]);
			})
			.map(([locale, count]) => ({ locale, count }));
	}, [covers]);

	// Filtered covers based on selected locale
	const filteredCovers = useMemo(() => {
		if (!selectedLocale) return covers;
		return covers.filter(
			(c) => (c.locale || "unknown").toLowerCase() === selectedLocale,
		);
	}, [covers, selectedLocale]);

	const getCoverZoomUrl = useCallback(
		(cover: CoverArt) =>
			getZoomableCoverUrl(
				cover.cover_url,
				contentRating,
				Boolean(cover.cover_censored) || isGalleryBlurred,
				rules.enabled,
			),
		[contentRating, isGalleryBlurred, rules.enabled],
	);

	const zoomableCovers = useMemo(
		() => filteredCovers.filter((c) => Boolean(getCoverZoomUrl(c))),
		[filteredCovers, getCoverZoomUrl],
	);

	const selectedCoverIndex = useMemo(() => {
		if (!selectedCover) return -1;
		return zoomableCovers.findIndex((c) => c._id === selectedCover._id);
	}, [zoomableCovers, selectedCover]);

	const selectedZoomUrl = selectedCover ? getCoverZoomUrl(selectedCover) : null;

	const handleStepCover = useCallback(
		(delta: number) => {
			if (zoomableCovers.length <= 1 || selectedCoverIndex < 0) return;
			const nextIndex =
				(selectedCoverIndex + delta + zoomableCovers.length) %
				zoomableCovers.length;
			setSelectedCover(zoomableCovers[nextIndex]);
		},
		[zoomableCovers, selectedCoverIndex],
	);

	useEffect(() => {
		if (!selectedCover) return;
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.preventDefault();
				setSelectedCover(null);
			} else if (e.key === "ArrowLeft") {
				e.preventDefault();
				handleStepCover(-1);
			} else if (e.key === "ArrowRight") {
				e.preventDefault();
				handleStepCover(1);
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [selectedCover, handleStepCover]);

	const addLog = (msg: string) => {
		const timestamp = new Date().toLocaleTimeString();
		setSyncLogs((prev) => [...prev, `[${timestamp}] ${msg}`]);
	};

	const fetchCovers = async () => {
		try {
			setLoading(true);
			const res = await client.get(`/api/manga/${mangaId}/covers`);
			setCovers(res.data);
			if (onCoversCountChange) {
				onCoversCountChange(res.data.length);
			}
		} catch (err) {
			console.error("Failed to fetch cover arts:", err);
		} finally {
			setLoading(false);
		}
	};

	useEffect(() => {
		if (mangaId) {
			fetchCovers();
		}
	}, [mangaId]);

	const handleSyncCovers = async () => {
		let statusInterval: any = null;
		setSyncLogs([]);
		setSyncProgress(5);
		setSyncing(true);
		addLog("Initializing covers sync process...");

		let tick = 0;
		statusInterval = setInterval(() => {
			tick++;
			setSyncProgress((prev) => Math.min(prev + 8, 95));
			if (tick === 1) addLog("Connecting to MangaDex cover database...");
			if (tick === 2) addLog("Scanning volume list & language locales...");
			if (tick === 3) addLog("Downloading original cover art image bytes...");
			if (tick === 4) addLog("Uploading cover art assets to MinIO bucket...");
			if (tick === 5)
				addLog("Generating optimized preview thumbnails (256px/512px)...");
			if (tick === 6) addLog("Indexing new covers in MongoDB collections...");
		}, 1500);

		try {
			const res = await client.post(`/api/manga/${mangaId}/covers/sync`);
			if (statusInterval) clearInterval(statusInterval);
			setSyncProgress(100);
			addLog(
				`Covers sync complete! Successfully cached ${res.data.covers_synced} covers. (${res.data.covers_failed} failed)`,
			);

			showAlert({
				title: "Sync Completed",
				message: `Successfully synced ${res.data.covers_synced} covers. (${res.data.covers_failed} failed)`,
				type: res.data.covers_failed > 0 ? "warning" : "success",
			});
			fetchCovers();
			onCoversSynced?.(res.data);
		} catch (err: any) {
			if (statusInterval) clearInterval(statusInterval);
			setSyncProgress(100);
			addLog("Covers sync failed due to server or connection error.");
			console.error("Failed to sync covers:", err);
			showAlert({
				title: "Sync Failed",
				message:
					err.response?.data?.detail ||
					"An error occurred while syncing covers.",
				type: "error",
			});
		} finally {
			setSyncing(false);
		}
	};

	if (loading) {
		return (
			<div role="status" aria-busy="true" className="space-y-6">
				<span className="sr-only">Đang tải bộ sưu tập ảnh bìa...</span>
				<div className="flex justify-between items-center">
					<Skeleton className="h-6 w-32 rounded" />
					<Skeleton className="h-10 w-36 rounded-lg" />
				</div>
				<div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-6">
					{Array.from({ length: 6 }, (_, i) => `skel-cover-art-${i}`).map(
						(k) => (
							<Skeleton key={k} className="aspect-[2/3] w-full rounded-xl" />
						),
					)}
				</div>
			</div>
		);
	}

	return (
		<div className="space-y-6">
			{/* Header Panel */}
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--border-primary)] pb-4">
				<div>
					<h3 className="text-lg font-bold text-[var(--text-primary)]">
						Cover Art Gallery
					</h3>
					<p className="text-sm text-[var(--text-secondary)]">
						{selectedLocale ? (
							<>
								Showing{" "}
								<span className="font-semibold text-[var(--text-primary)]">
									{filteredCovers.length}
								</span>{" "}
								of {covers.length} cover art{covers.length !== 1 ? "s" : ""}
								{" · "}
								Locale:{" "}
								<span className="font-semibold uppercase text-[var(--text-primary)]">
									{LOCALE_LABELS[selectedLocale] ||
										selectedLocale.toUpperCase()}
								</span>
							</>
						) : (
							<>
								Total of {covers.length} cover art
								{covers.length !== 1 ? "s" : ""} synced for this title.
							</>
						)}
					</p>
				</div>
				<button
					onClick={handleSyncCovers}
					disabled={syncing}
					className="flex items-center justify-center gap-2 px-4 py-2.5 bg-[var(--brand-orange)] text-primary-foreground hover:bg-[var(--brand-coral)] disabled:opacity-50 disabled:cursor-not-allowed font-medium rounded-xl transition-all cursor-pointer shadow-sm shadow-[var(--brand-orange)]/10"
				>
					<RefreshCw size={18} className={syncing ? "animate-spin" : ""} />
					{syncing ? "Syncing..." : "Sync Cover Arts"}
				</button>
			</div>

			{/* Sync progress banner */}
			{(syncing || syncProgress > 0) && (
				<div className="p-5 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 rounded-2xl space-y-4 animate-in fade-in duration-200">
					<div className="flex items-center justify-between">
						<div className="flex items-center gap-3">
							<RefreshCw
								className={`text-[var(--brand-orange)] shrink-0 ${syncing ? "animate-spin" : ""}`}
								size={20}
							/>
							<div>
								<span className="font-bold text-sm text-[var(--text-primary)] block">
									Syncing Cover Arts
								</span>
								<span className="text-xs text-[var(--text-secondary)]">
									{syncing
										? "Synchronizing with MangaDex servers..."
										: "Sync finished."}
								</span>
							</div>
						</div>
						{syncProgress > 0 && (
							<span className="text-sm font-extrabold text-[var(--brand-orange)]">
								{syncProgress}%
							</span>
						)}
					</div>

					{/* Progress bar */}
					<div className="w-full bg-zinc-200 dark:bg-zinc-800 h-2 rounded-full overflow-hidden border border-zinc-200/20 dark:border-zinc-700">
						<div
							className="bg-gradient-to-r from-orange-500 to-amber-500 h-full transition-all duration-300 rounded-full"
							style={{ width: `${syncProgress}%` }}
						/>
					</div>

					{/* Console logs */}
					<div className="h-28 bg-zinc-950 text-green-400 font-mono text-[10px] p-3 rounded-xl overflow-y-auto border border-zinc-900 space-y-0.5 scrollbar-thin scrollbar-thumb-zinc-700">
						{syncLogs.map((log, idx) => (
							<div key={idx} className="leading-normal whitespace-pre-wrap">
								{log}
							</div>
						))}
					</div>

					{!syncing && (
						<div className="flex justify-end pt-1">
							<button
								type="button"
								onClick={() => {
									setSyncProgress(0);
									setSyncLogs([]);
								}}
								className="px-4 py-1.5 border border-[var(--border-primary)] hover:bg-gray-50 dark:hover:bg-zinc-800 text-[var(--text-primary)] text-xs font-bold rounded-lg transition cursor-pointer"
							>
								Close Progress Console
							</button>
						</div>
					)}
				</div>
			)}

			{/* Empty State */}
			{covers.length === 0 ? (
				<div className="flex flex-col items-center justify-center py-16 px-4 bg-[var(--bg-card)] border border-dashed border-[var(--border-primary)] rounded-2xl text-center">
					<div className="w-16 h-16 rounded-2xl bg-orange-50 dark:bg-zinc-800 flex items-center justify-center text-[var(--brand-orange)] mb-4">
						<ImageIcon size={32} />
					</div>
					<h4 className="text-lg font-bold text-[var(--text-primary)] mb-1">
						No Covers Synced
					</h4>
					<p className="text-sm text-[var(--text-secondary)] max-w-sm mb-6">
						We haven't synced all cover arts from MangaDex for this manga yet.
						Click below to download them all.
					</p>
					<button
						onClick={handleSyncCovers}
						disabled={syncing}
						className="flex items-center gap-2 px-5 py-2.5 bg-[var(--brand-orange)] text-primary-foreground hover:bg-[var(--brand-coral)] font-medium rounded-xl transition-all cursor-pointer shadow-sm"
					>
						<RefreshCw size={18} className={syncing ? "animate-spin" : ""} />
						{syncing ? "Syncing..." : "Sync Now"}
					</button>
				</div>
			) : (
				<div className="space-y-5">
					{/* Locale Filter Bar */}
					{localeStats.length > 1 && (
						<div className="flex flex-wrap items-center gap-2">
							<div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] mr-1 select-none">
								<Filter size={13} />
								<span>Cover Locale</span>
							</div>

							{/* All chip */}
							<button
								type="button"
								onClick={() => setSelectedLocale(null)}
								className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-bold border transition-all cursor-pointer ${
									selectedLocale === null
										? "bg-[var(--brand-orange)] text-primary-foreground border-[var(--brand-orange)] shadow-sm shadow-[var(--brand-orange)]/20"
										: "bg-[var(--bg-card)] text-[var(--text-secondary)] border-[var(--border-primary)] hover:border-[var(--brand-orange)]/50 hover:text-[var(--text-primary)]"
								}`}
							>
								<Globe size={12} />
								All
								<span
									className={`ml-0.5 text-[10px] ${
										selectedLocale === null
											? "text-white/80"
											: "text-[var(--text-secondary)]"
									}`}
								>
									{covers.length}
								</span>
							</button>

							{/* Locale chips */}
							{localeStats.map(({ locale, count }) => (
								<button
									key={locale}
									type="button"
									onClick={() =>
										setSelectedLocale(selectedLocale === locale ? null : locale)
									}
									title={LOCALE_LABELS[locale] || locale.toUpperCase()}
									className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-bold border transition-all cursor-pointer ${
										selectedLocale === locale
											? "bg-[var(--brand-orange)] text-primary-foreground border-[var(--brand-orange)] shadow-sm shadow-[var(--brand-orange)]/20"
											: "bg-[var(--bg-card)] text-[var(--text-secondary)] border-[var(--border-primary)] hover:border-[var(--brand-orange)]/50 hover:text-[var(--text-primary)]"
									}`}
								>
									<span className="uppercase">{locale}</span>
									<span
										className={`ml-0.5 text-[10px] ${
											selectedLocale === locale
												? "text-white/80"
												: "text-[var(--text-secondary)]"
										}`}
									>
										{count}
									</span>
								</button>
							))}
						</div>
					)}

					{/* Grid Display */}
					{filteredCovers.length === 0 ? (
						<div className="flex flex-col items-center justify-center py-12 px-4 bg-[var(--bg-card)] border border-dashed border-[var(--border-primary)] rounded-2xl text-center">
							<Globe size={28} className="text-[var(--text-secondary)] mb-3" />
							<p className="text-sm font-medium text-[var(--text-secondary)]">
								No covers found for locale{" "}
								<strong className="uppercase text-[var(--text-primary)]">
									{LOCALE_LABELS[selectedLocale || ""] ||
										selectedLocale?.toUpperCase()}
								</strong>
							</p>
							<button
								type="button"
								onClick={() => setSelectedLocale(null)}
								className="mt-3 text-xs font-semibold text-[var(--brand-orange)] hover:underline cursor-pointer"
							>
								Clear filter
							</button>
						</div>
					) : (
						<div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 sm:gap-5">
							{filteredCovers.map((cover) => {
								const isCoverHidden =
									Boolean(cover.cover_censored) || isGalleryBlurred;
								const zoomUrl = getCoverZoomUrl(cover);
								return (
									<div
										key={cover._id}
										role="button"
										tabIndex={0}
										onClick={() => {
											if (!zoomUrl) return;
											setSelectedCover(cover);
										}}
										onKeyDown={(e) => {
											if (e.key === "Enter" || e.key === " ") {
												e.preventDefault();
												if (!zoomUrl) return;
												setSelectedCover(cover);
											}
										}}
										className={`group relative flex flex-col bg-[var(--bg-card)] border border-[var(--border-primary)] hover:border-[var(--brand-orange)] rounded-2xl overflow-hidden transition-all duration-300 hover:shadow-xl hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)] ${
											zoomUrl ? "cursor-pointer" : "cursor-default"
										}`}
									>
										{/* Cover Image */}
										<div className="relative aspect-[2/3] w-full bg-zinc-100 dark:bg-zinc-900 overflow-hidden">
											{cover.cover_url ? (
												<BlurredCover
													src={cover.cover_url}
													alt={
														cover.volume
															? `Volume ${cover.volume}`
															: "Cover Art"
													}
													censored={cover.cover_censored}
													contentRating={contentRating}
													shouldBlur={isCoverHidden}
													showCensoredTitle={false}
													className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
												/>
											) : (
												<div className="w-full h-full flex items-center justify-center text-[var(--text-secondary)]">
													<ImageIcon size={32} />
												</div>
											)}

											{/* Overlay with Zoom Icon */}
											{zoomUrl && (
												<div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
													<div className="p-3 bg-white/20 backdrop-blur-md text-white rounded-full scale-75 group-hover:scale-100 transition-all duration-300">
														<ZoomIn size={20} />
													</div>
												</div>
											)}

											{/* Volume Badge */}
											<div className="absolute top-3 left-3 px-2.5 py-1 bg-black/60 backdrop-blur-md text-white text-xs font-semibold rounded-full shadow-sm">
												{cover.volume
													? `Vol. ${cover.volume}`
													: "Oneshot / Special"}
											</div>
										</div>

										{/* Cover Details */}
										<div className="p-3.5 flex-1 flex flex-col justify-between">
											<div className="space-y-1">
												<div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
													<Globe size={12} />
													<span className="uppercase">
														{cover.locale || "unknown"}
													</span>
												</div>
												{cover.description && (
													<p className="text-xs text-[var(--text-secondary)] line-clamp-2 italic">
														"{cover.description}"
													</p>
												)}
											</div>
											{cover.created_at && (
												<div className="mt-2.5 flex items-center gap-1 text-[10px] text-[var(--text-secondary)]">
													<Calendar size={10} />
													<span>
														{new Date(cover.created_at).toLocaleDateString(
															undefined,
															{
																year: "numeric",
																month: "short",
															},
														)}
													</span>
												</div>
											)}
										</div>
									</div>
								);
							})}
						</div>
					)}
				</div>
			)}

			{/* Lightbox Modal (MangaDex-style: large cover display, click backdrop or press Esc to close) */}
			{selectedCover &&
				selectedZoomUrl &&
				typeof document !== "undefined" &&
				createPortal(
					<div
						role="dialog"
						aria-modal="true"
						aria-label={
							selectedCover.volume
								? `Volume ${selectedCover.volume} cover art`
								: "Cover art preview"
						}
						data-testid="cover-art-lightbox"
						onClick={() => setSelectedCover(null)}
						className="fixed inset-0 z-50 flex flex-col items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-sm cursor-zoom-out animate-fade-in"
					>
						{/* Subtle Close Button */}
						<button
							type="button"
							aria-label="Close cover preview"
							onClick={(e) => {
								e.stopPropagation();
								setSelectedCover(null);
							}}
							className="absolute top-3 right-3 sm:top-5 sm:right-5 p-2.5 text-white/70 hover:text-white bg-black/40 hover:bg-white/15 rounded-full transition-all cursor-pointer z-20"
						>
							<X size={22} />
						</button>

						{/* Previous Cover Button */}
						{zoomableCovers.length > 1 && (
							<button
								type="button"
								aria-label="Previous cover art"
								onClick={(e) => {
									e.stopPropagation();
									handleStepCover(-1);
								}}
								className="hidden sm:flex items-center justify-center absolute left-4 lg:left-8 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/50 hover:bg-black/80 text-white/80 hover:text-white border border-white/10 transition-all cursor-pointer z-20"
							>
								<ChevronLeft size={24} />
							</button>
						)}

						{/* Next Cover Button */}
						{zoomableCovers.length > 1 && (
							<button
								type="button"
								aria-label="Next cover art"
								onClick={(e) => {
									e.stopPropagation();
									handleStepCover(1);
								}}
								className="hidden sm:flex items-center justify-center absolute right-4 lg:right-8 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/50 hover:bg-black/80 text-white/80 hover:text-white border border-white/10 transition-all cursor-pointer z-20"
							>
								<ChevronRight size={24} />
							</button>
						)}

						{/* Image (shrink-wrapped so empty space around it stays clickable to close) */}
						<img
							src={selectedZoomUrl}
							alt={
								selectedCover.volume
									? `Volume ${selectedCover.volume}`
									: "Cover Art Detail"
							}
							onClick={(e) => e.stopPropagation()}
							className="max-h-[85vh] sm:max-h-[90vh] max-w-[94vw] w-auto h-auto object-contain rounded-lg shadow-2xl select-none cursor-default"
						/>

						{/* Compact Metadata Pill */}
						<div
							onClick={(e) => e.stopPropagation()}
							className="mt-2.5 px-4 py-1.5 rounded-full bg-zinc-900/85 border border-white/10 backdrop-blur-md text-xs text-zinc-300 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 max-w-[92vw] cursor-default shadow-lg"
						>
							<span className="font-bold text-white">
								{selectedCover.volume
									? `Volume ${selectedCover.volume}`
									: "Oneshot / Special Cover"}
							</span>
							<span className="text-zinc-500">•</span>
							<span className="flex items-center gap-1">
								<Globe size={12} />
								<strong className="uppercase text-zinc-100">
									{selectedCover.locale || "N/A"}
								</strong>
							</span>
							<span className="hidden sm:inline text-zinc-500">•</span>
							<span className="hidden sm:inline font-mono text-[11px] text-zinc-400 truncate max-w-[240px]">
								{selectedCover.file_name}
							</span>
							{selectedCover.description && (
								<>
									<span className="text-zinc-500">•</span>
									<span className="italic text-zinc-200 truncate max-w-[260px]">
										"{selectedCover.description}"
									</span>
								</>
							)}
						</div>
					</div>,
					document.body,
				)}
		</div>
	);
};
