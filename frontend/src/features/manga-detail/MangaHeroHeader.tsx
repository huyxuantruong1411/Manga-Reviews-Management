import {
	BookOpen,
	Calendar,
	Database,
	Download,
	Edit2,
	Microscope,
	RefreshCw,
	Sparkles,
	Star,
	Trash2,
	User,
} from "lucide-react";
import type React from "react";
import { BlurredCover } from "../../components/ui/BlurredCover";
import { getZoomableCoverUrl } from "../../lib/coverSafety";
import {
	getReadStatusInfo,
	renderCreatorLinks,
	renderPublicationStatusBadge,
} from "./detailHelpers";
import { useMangaDetailContext } from "./MangaDetailContext";

export const MangaHeroHeader: React.FC = () => {
	const {
		manga,
		navigate,
		shouldBlur,
		rules,
		setZoomedCoverUrl,
		handleQuickUpdateStatus,
		isRatingHidden,
		handleQuickUpdateRating,
		lastReadProgress,
		setActiveTab,
		storageChaptersCount,
		openDownloadModal,
		handleOpenEdit,
		handleSyncMetadata,
		setIsMetadataComparisonOpen,
		handlePushToPool,
		pushingToPool,
		handleEnrichTrackers,
		enrichingTrackers,
		handleDeleteManga,
	} = useMangaDetailContext();
	return (
		<div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-6 md:p-8 flex flex-col md:flex-row gap-8 relative overflow-hidden">
			{/* Glow behind */}
			<div className="absolute top-0 right-0 w-80 h-80 bg-[var(--brand-orange)]/10 rounded-full blur-[80px] pointer-events-none" />

			{/* Cover */}
			{(() => {
				const isCoverBlurred =
					Boolean(manga.cover_censored) || shouldBlur(manga);
				const zoomUrl = getZoomableCoverUrl(
					manga.cover_url,
					manga.content_rating,
					isCoverBlurred,
					rules.enabled,
				);
				return (
					<div
						onClick={() => {
							if (zoomUrl) setZoomedCoverUrl(zoomUrl);
						}}
						className={`w-48 md:w-56 aspect-[3/4] rounded-2xl overflow-hidden bg-muted shadow-lg flex-shrink-0 mx-auto md:mx-0 ${zoomUrl ? "cursor-zoom-in" : ""}`}
					>
						{manga.cover_url ? (
							<BlurredCover
								src={manga.cover_url}
								alt={manga.title}
								className="w-full h-full object-cover"
								censored={manga.cover_censored}
								contentRating={manga.content_rating}
								shouldBlur={isCoverBlurred}
							/>
						) : (
							<div className="w-full h-full flex flex-col items-center justify-center text-muted-foreground text-xs">
								<span>No Cover Image</span>
							</div>
						)}
					</div>
				);
			})()}

			{/* Metadata Details */}
			<div className="flex-1 flex flex-col justify-between space-y-4">
				<div className="space-y-3">
					<div className="flex flex-wrap gap-3 items-center">
						{/* Read Status Interactive Select */}
						<div className="relative inline-flex items-center">
							<select
								value={manga.read_status}
								onChange={(e) => handleQuickUpdateStatus(e.target.value)}
								className={`px-3 py-1 pr-8 border rounded-full text-xs font-bold uppercase cursor-pointer outline-none transition hover:brightness-95 appearance-none bg-no-repeat bg-[right_0.5rem_center] ${getReadStatusInfo(manga.read_status).badgeClass}`}
								style={{
									backgroundImage: `url("data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 20 20'%3e%3cpath stroke='%236b7280' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.5' d='M6 8l4 4 4-4'/%3e%3c/svg%3e")`,
									backgroundSize: "1.25rem",
								}}
								title="Click to change read status"
							>
								<option
									value="unread"
									className="text-zinc-800 bg-white dark:bg-zinc-900 dark:text-zinc-200"
								>
									Unread
								</option>
								<option
									value="reading"
									className="text-zinc-800 bg-white dark:bg-zinc-900 dark:text-zinc-200"
								>
									Reading
								</option>
								<option
									value="completed"
									className="text-zinc-800 bg-white dark:bg-zinc-900 dark:text-zinc-200"
								>
									Completed
								</option>
								<option
									value="dropped"
									className="text-zinc-800 bg-white dark:bg-zinc-900 dark:text-zinc-200"
								>
									Dropped
								</option>
								<option
									value="on_hold"
									className="text-zinc-800 bg-white dark:bg-zinc-900 dark:text-zinc-200"
								>
									On Hold
								</option>
								<option
									value="plan_to_read"
									className="text-zinc-800 bg-white dark:bg-zinc-900 dark:text-zinc-200"
								>
									Plan to Read
								</option>
								<option
									value="re_reading"
									className="text-zinc-800 bg-white dark:bg-zinc-900 dark:text-zinc-200"
								>
									Re-Reading
								</option>
							</select>
						</div>

						{/* Personal Rating Interactive Select */}
						<div
							className={`relative inline-flex items-center ${isRatingHidden ? "blur-[4px] pointer-events-none select-none" : ""}`}
						>
							<Star
								size={12}
								className="absolute left-3 text-yellow-500 fill-yellow-500 pointer-events-none"
							/>
							<select
								value={manga.personal_rating ?? ""}
								onChange={(e) => {
									const val =
										e.target.value === "" ? null : Number(e.target.value);
									handleQuickUpdateRating(val);
								}}
								className="pl-8 pr-8 py-1 border rounded-full text-xs font-bold outline-none cursor-pointer appearance-none transition bg-yellow-500/10 border-yellow-500/30 text-yellow-600 dark:text-yellow-400 bg-no-repeat bg-[right_0.5rem_center]"
								style={{
									backgroundImage: `url("data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 20 20'%3e%3cpath stroke='%23eab308' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.5' d='M6 8l4 4 4-4'/%3e%3c/svg%3e")`,
									backgroundSize: "1.25rem",
								}}
								title="Click to change personal rating"
							>
								<option
									value=""
									className="text-zinc-800 bg-white dark:bg-zinc-900 dark:text-zinc-200"
								>
									No Rating
								</option>
								{Array.from({ length: 21 }, (_, i) => {
									const num = 10 - i * 0.5;
									return (
										<option
											key={num}
											value={num}
											className="text-zinc-800 bg-white dark:bg-zinc-900 dark:text-zinc-200"
										>
											{num.toFixed(1)} / 10
										</option>
									);
								})}
							</select>
						</div>
					</div>

					<h1 className="text-3xl md:text-4xl font-spartan font-extrabold tracking-tight leading-tight text-[var(--text-primary)]">
						{manga.title}
					</h1>

					{/* Author details grid */}
					<div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-2 text-sm text-[var(--text-secondary)]">
						<div className="flex items-center space-x-2">
							<User size={16} className="text-[var(--brand-orange)]" />
							<span>
								<strong>Author:</strong>{" "}
								{renderCreatorLinks(navigate, manga, manga.author, "author")}
							</span>
						</div>
						<div className="flex items-center space-x-2">
							<User size={16} className="text-[var(--brand-coral)]" />
							<span>
								<strong>Artist:</strong>{" "}
								{renderCreatorLinks(navigate, manga, manga.artist, "artist")}
							</span>
						</div>
						<div className="flex items-center space-x-2">
							<Calendar size={16} className="text-zinc-400" />
							<span>
								<strong>Year:</strong> {manga.year}
							</span>
						</div>
						<div className="flex items-center space-x-2">
							<BookOpen size={16} className="text-zinc-400" />
							<span className="inline-flex items-center gap-1.5">
								<strong>Publish Status:</strong>{" "}
								{renderPublicationStatusBadge(manga.status)}
							</span>
						</div>
						<div className="flex items-center space-x-2">
							<Calendar size={16} className="text-zinc-400" />
							<span>
								<strong>Start Date:</strong>{" "}
								{manga.published_start_date || "N/A"}
							</span>
						</div>
						<div className="flex items-center space-x-2">
							<Calendar size={16} className="text-zinc-400" />
							<span>
								<strong>End Date:</strong> {manga.published_end_date || "N/A"}
							</span>
						</div>
						<div className="flex items-center space-x-2">
							<BookOpen size={16} className="text-zinc-400" />
							<span>
								<strong>Volumes:</strong> {manga.volumes ?? "N/A"}
							</span>
						</div>
						<div className="flex items-center space-x-2">
							<BookOpen size={16} className="text-zinc-400" />
							<span>
								<strong>Chapters:</strong> {manga.chapters ?? "N/A"}
							</span>
						</div>
					</div>
				</div>

				{/* Action Buttons Bar */}
				<div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-4 border-t border-[var(--border-primary)]/60">
					{/* Primary & Reading Actions */}
					<div className="flex flex-wrap items-center gap-2.5">
						{lastReadProgress?.last_read_chapter_id ? (
							<button
								type="button"
								onClick={() => {
									navigate(
										`/manga/${manga._id}/read/${lastReadProgress.last_read_chapter_id}?page=${lastReadProgress.last_read_page || 1}`,
									);
								}}
								className="flex items-center space-x-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold text-xs transition shadow-sm whitespace-nowrap cursor-pointer"
								title="Tiếp tục đọc chapter gần nhất"
							>
								<BookOpen size={14} className="shrink-0" />
								<span>
									Đọc tiếp Ch. {lastReadProgress.last_read_chapter_number || ""}{" "}
									(Trang {lastReadProgress.last_read_page || 1})
								</span>
							</button>
						) : (
							<button
								type="button"
								onClick={() => setActiveTab("chapters")}
								className="flex items-center space-x-2 px-4 py-2 bg-[var(--brand-orange)] text-primary-foreground hover:bg-[var(--brand-coral)] rounded-xl font-bold text-xs transition shadow-sm whitespace-nowrap cursor-pointer"
								title="Mở tab quản lý chương & đọc truyện"
							>
								<BookOpen size={14} className="shrink-0" />
								<span>
									Đọc truyện & Chapters{" "}
									{storageChaptersCount > 0 ? `(${storageChaptersCount})` : ""}
								</span>
							</button>
						)}

						<button
							type="button"
							onClick={openDownloadModal}
							className="flex items-center space-x-2 px-4 py-2 border border-[var(--brand-orange)]/40 text-[var(--brand-orange)] bg-[var(--brand-orange)]/5 hover:bg-[var(--brand-orange)]/15 rounded-xl font-bold text-xs transition shadow-sm whitespace-nowrap cursor-pointer"
							title="Tải chương từ MangaDex, MangaFire hoặc Comix"
						>
							<Download size={14} className="shrink-0" />
							<span>Download Chapters</span>
						</button>

						<button
							type="button"
							onClick={handleOpenEdit}
							className="flex items-center space-x-2 px-3.5 py-2 border border-[var(--border-primary)] rounded-xl hover:bg-gray-100 dark:hover:bg-zinc-800 text-[var(--text-primary)] font-bold text-xs transition shadow-sm whitespace-nowrap cursor-pointer"
							title="Chỉnh sửa thông tin manga và metadata"
						>
							<Edit2 size={13} className="shrink-0 text-zinc-400" />
							<span>Edit Review Metadata</span>
						</button>
					</div>

					{/* Utility & Secondary Actions */}
					<div className="flex flex-wrap items-center gap-2">
						{manga.mangadex_id && (
							<button
								type="button"
								onClick={handleSyncMetadata}
								className="flex items-center space-x-1.5 px-3 py-2 border border-blue-500/30 text-blue-600 dark:text-blue-400 bg-blue-500/5 hover:bg-blue-500/15 rounded-xl font-bold text-xs transition whitespace-nowrap shadow-sm cursor-pointer"
								title="Đồng bộ metadata và cover art từ MangaDex"
							>
								<RefreshCw size={13} className="shrink-0" />
								<span>Sync MangaDex</span>
							</button>
						)}

						<button
							type="button"
							onClick={() => setIsMetadataComparisonOpen(true)}
							className="flex items-center space-x-1.5 px-3 py-2 border border-emerald-500/30 text-emerald-800 dark:text-emerald-300 bg-emerald-500/5 hover:bg-emerald-500/15 rounded-xl font-bold text-xs transition whitespace-nowrap shadow-sm cursor-pointer"
							title="So sánh và làm giàu metadata từ nguồn dữ liệu (MangaDex, MangaFire hoặc Comix)"
						>
							<Sparkles size={13} className="shrink-0" />
							<span>So sánh Metadata</span>
						</button>

						<button
							type="button"
							onClick={() => {
								const params = new URLSearchParams({
									tab: "curation",
									manga_id: manga._id,
								});
								if (manga.title) {
									params.set("manga_title", manga.title);
								}
								navigate(`/semantic-lab?${params.toString()}`);
							}}
							className="flex items-center space-x-1.5 px-3 py-2 border border-indigo-500/30 text-indigo-700 dark:text-indigo-300 bg-indigo-500/5 hover:bg-indigo-500/15 rounded-xl font-bold text-xs transition whitespace-nowrap shadow-sm cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)]"
							title="Mở bộ truyện này trong Phòng đặc trưng ngữ nghĩa (tinh tuyển & trích xuất)"
						>
							<Microscope size={13} className="shrink-0" aria-hidden="true" />
							<span>Phòng đặc trưng</span>
						</button>

						<button
							type="button"
							onClick={handlePushToPool}
							disabled={pushingToPool}
							className="flex items-center space-x-1.5 px-3 py-2 border border-orange-500/30 text-orange-800 dark:text-orange-300 bg-orange-500/5 hover:bg-orange-500/15 rounded-xl font-bold text-xs transition disabled:opacity-50 whitespace-nowrap shadow-sm cursor-pointer"
							title="Đóng gói và đẩy bộ truyện này vào Storage Pool (Data Lake)"
						>
							<Database size={13} className="shrink-0" />
							<span>
								{pushingToPool
									? "Đang đẩy vào Pool..."
									: "Đẩy vào Storage Pool"}
							</span>
						</button>

						<button
							type="button"
							onClick={handleEnrichTrackers}
							disabled={enrichingTrackers}
							className="flex items-center space-x-1.5 px-3 py-2 border border-purple-500/30 text-purple-800 dark:text-purple-300 bg-purple-500/5 hover:bg-purple-500/15 rounded-xl font-bold text-xs transition disabled:opacity-50 whitespace-nowrap shadow-sm cursor-pointer"
							title="Enrich metadata (dates, scores, status) from AniList & MyAnimeList"
						>
							<Sparkles
								size={13}
								className={`shrink-0 ${enrichingTrackers ? "animate-spin" : ""}`}
							/>
							<span>
								{enrichingTrackers ? "Fetching..." : "Enrich Trackers"}
							</span>
						</button>

						<button
							type="button"
							onClick={handleDeleteManga}
							className="flex items-center space-x-1.5 px-3 py-2 border border-red-500/30 text-red-700 dark:text-red-300 bg-red-500/5 hover:bg-red-500/15 rounded-xl font-bold text-xs transition whitespace-nowrap shadow-sm cursor-pointer"
							title="Xóa manga khỏi thư viện"
						>
							<Trash2 size={13} className="shrink-0" />
							<span>Delete</span>
						</button>
					</div>
				</div>
			</div>
		</div>
	);
};
