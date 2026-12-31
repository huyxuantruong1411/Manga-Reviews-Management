import {
	BookOpen,
	Calendar,
	Database,
	Download,
	Edit2,
	FilePlus2,
	ListPlus,
	Microscope,
	MoreHorizontal,
	RefreshCw,
	Sparkles,
	Star,
	Trash2,
	User,
} from "lucide-react";
import type React from "react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { HeroBackdrop } from "@/components/ui/HeroBackdrop";
import { useAppearance } from "@/hooks/useAppearance";
import { getTagBadgePresentation } from "@/lib/tagContrast";
import { BlurredCover } from "../../components/ui/BlurredCover";
import { getZoomableCoverUrl } from "../../lib/coverSafety";
import { SaveFilterToListDialog } from "../manga-lists/SaveFilterToListDialog";
import {
	getReadStatusInfo,
	renderCreatorLinks,
	renderPublicationStatusBadge,
} from "./detailHelpers";
import { useMangaDetailContext } from "./MangaDetailContext";

function getCleanFirstAltTitle(altTitles?: string[] | null): string | null {
	if (!Array.isArray(altTitles) || altTitles.length === 0) return null;
	const first = altTitles[0];
	if (typeof first !== "string" || !first.trim()) return null;
	const pipeIdx = first.indexOf("|");
	const cleaned = pipeIdx >= 0 ? first.slice(pipeIdx + 1) : first;
	return cleaned.trim() || null;
}

export const MangaHeroHeader: React.FC = () => {
	const {
		manga,
		genres = [],
		formats = [],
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
		handleStartCreateReview,
	} = useMangaDetailContext();
	const { effects, resolvedMotion, layout } = useAppearance();
	const enableCoverTilt = effects && resolvedMotion === "full";
	const [addToListOpen, setAddToListOpen] = useState(false);

	const isCoverBlurred = Boolean(manga.cover_censored) || shouldBlur(manga);
	const zoomUrl = getZoomableCoverUrl(
		manga.cover_url,
		manga.content_rating,
		isCoverBlurred,
		rules.enabled,
	);
	const firstAltTitle = getCleanFirstAltTitle(manga.alt_titles);
	const previewTags = [...formats, ...genres].slice(0, 7);

	const handleCoverPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
		if (!enableCoverTilt) return;
		const rect = e.currentTarget.getBoundingClientRect();
		if (rect.width === 0 || rect.height === 0) return;
		const relX = (e.clientX - rect.left) / rect.width;
		const relY = (e.clientY - rect.top) / rect.height;
		const tiltX = Math.max(-6, Math.min(6, (relX - 0.5) * 12));
		const tiltY = Math.max(-6, Math.min(6, (0.5 - relY) * 12));
		e.currentTarget.style.setProperty("--tilt-x", `${tiltX.toFixed(2)}deg`);
		e.currentTarget.style.setProperty("--tilt-y", `${tiltY.toFixed(2)}deg`);
		e.currentTarget.style.setProperty(
			"--glare-x",
			`${(relX * 100).toFixed(1)}%`,
		);
		e.currentTarget.style.setProperty(
			"--glare-y",
			`${(relY * 100).toFixed(1)}%`,
		);
		e.currentTarget.style.setProperty("--glare-opacity", "1");
	};

	const handleCoverPointerLeave = (e: React.PointerEvent<HTMLDivElement>) => {
		e.currentTarget.style.setProperty("--tilt-x", "0deg");
		e.currentTarget.style.setProperty("--tilt-y", "0deg");
		e.currentTarget.style.setProperty("--glare-opacity", "0");
	};

	const renderCoverTile = (wrapperClassName: string) => (
		<div
			data-vt-cover="true"
			ref={(el) => {
				if (!el) return;
				el.style.setProperty(
					"view-transition-name",
					`manga-cover-${manga._id}`,
				);
			}}
			onClick={() => {
				if (zoomUrl) setZoomedCoverUrl(zoomUrl);
			}}
			onPointerMove={handleCoverPointerMove}
			onPointerLeave={handleCoverPointerLeave}
			className={`aspect-[3/4] overflow-hidden bg-muted flex-shrink-0 ${enableCoverTilt ? "hero-cover-tilt " : ""}${zoomUrl ? "cursor-zoom-in " : ""}${wrapperClassName}`}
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

	const renderInteractiveBadges = (onBanner = false) => (
		<div
			className={
				onBanner
					? "inline-flex flex-wrap items-center gap-2 rounded-2xl bg-black/55 p-1.5 backdrop-blur-sm border border-white/15"
					: "flex flex-wrap gap-3 items-center"
			}
		>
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
						const val = e.target.value === "" ? null : Number(e.target.value);
						handleQuickUpdateRating(val);
					}}
					className={`pl-8 pr-8 py-1 border rounded-full text-xs font-bold outline-none cursor-pointer appearance-none transition bg-no-repeat bg-[right_0.5rem_center] ${
						onBanner
							? "bg-yellow-500/20 border-yellow-400/40 text-yellow-200"
							: "bg-yellow-500/10 border-yellow-500/30 text-yellow-800 dark:text-yellow-300"
					}`}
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
	);

	const renderActionBar = (compact = false) => (
		<div
			className={
				compact
					? "flex flex-wrap items-center gap-2 pt-2 border-t border-border/60"
					: "flex flex-wrap items-center gap-2.5 pt-4 border-t border-border/60"
			}
		>
			{lastReadProgress?.last_read_chapter_id ? (
				<Button
					type="button"
					size={compact ? "sm" : "default"}
					onClick={() => {
						navigate(
							`/manga/${manga._id}/read/${lastReadProgress.last_read_chapter_id}?page=${lastReadProgress.last_read_page || 1}`,
						);
					}}
					className="gap-2 rounded-xl font-bold"
					title="Tiếp tục đọc chapter gần nhất (R)"
				>
					<BookOpen className="size-4" aria-hidden="true" />
					<span>
						Đọc tiếp Ch. {lastReadProgress.last_read_chapter_number || ""}
					</span>
				</Button>
			) : (
				<Button
					type="button"
					size={compact ? "sm" : "default"}
					onClick={() => setActiveTab("chapters")}
					className="gap-2 rounded-xl font-bold"
					title="Mở tab quản lý chương & đọc truyện (R)"
				>
					<BookOpen className="size-4" aria-hidden="true" />
					<span>
						Đọc truyện &amp; Chapters{" "}
						{storageChaptersCount > 0 ? `(${storageChaptersCount})` : ""}
					</span>
				</Button>
			)}

			<Button
				type="button"
				size={compact ? "sm" : "default"}
				variant="outline"
				onClick={() => handleStartCreateReview()}
				className="gap-2 rounded-xl font-semibold"
				title="Viết bài đánh giá mới (N)"
			>
				<FilePlus2 className="size-4" aria-hidden="true" />
				<span>Viết review</span>
			</Button>

			<Button
				type="button"
				size={compact ? "sm" : "default"}
				variant="outline"
				onClick={openDownloadModal}
				className="gap-2 rounded-xl font-semibold"
				title="Tải chương từ MangaDex, MangaFire hoặc Comix"
			>
				<Download className="size-4" aria-hidden="true" />
				<span>Tải chapter</span>
			</Button>

			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						type="button"
						size={compact ? "sm" : "default"}
						variant="outline"
						className="gap-1.5 rounded-xl font-semibold"
					>
						<MoreHorizontal className="size-4" aria-hidden="true" />
						<span>Thêm</span>
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="start" className="w-60">
					<DropdownMenuLabel className="text-xs text-muted-foreground">
						Đồng bộ
					</DropdownMenuLabel>
					<DropdownMenuGroup>
						{manga.mangadex_id && (
							<DropdownMenuItem onSelect={handleSyncMetadata}>
								<RefreshCw className="size-4" aria-hidden="true" />
								<span>Sync MangaDex</span>
							</DropdownMenuItem>
						)}
						<DropdownMenuItem
							onSelect={() => setIsMetadataComparisonOpen(true)}
						>
							<Sparkles className="size-4" aria-hidden="true" />
							<span>So sánh metadata</span>
						</DropdownMenuItem>
						<DropdownMenuItem
							disabled={enrichingTrackers}
							onSelect={handleEnrichTrackers}
						>
							<Sparkles className="size-4" aria-hidden="true" />
							<span>
								{enrichingTrackers
									? "Đang lấy dữ liệu trackers…"
									: "Enrich trackers"}
							</span>
						</DropdownMenuItem>
					</DropdownMenuGroup>

					<DropdownMenuSeparator />

					<DropdownMenuLabel className="text-xs text-muted-foreground">
						Công cụ
					</DropdownMenuLabel>
					<DropdownMenuGroup>
						<DropdownMenuItem onSelect={handleOpenEdit}>
							<Edit2 className="size-4" aria-hidden="true" />
							<span>Sửa metadata</span>
						</DropdownMenuItem>
						<DropdownMenuItem onSelect={() => setAddToListOpen(true)}>
							<ListPlus className="size-4" aria-hidden="true" />
							<span>Thêm vào list…</span>
						</DropdownMenuItem>
						<DropdownMenuItem
							onSelect={() => {
								const params = new URLSearchParams({
									tab: "curation",
									manga_id: manga._id,
								});
								if (manga.title) {
									params.set("manga_title", manga.title);
								}
								navigate(`/semantic-lab?${params.toString()}`);
							}}
						>
							<Microscope className="size-4" aria-hidden="true" />
							<span>Phòng đặc trưng</span>
						</DropdownMenuItem>
						<DropdownMenuItem
							disabled={pushingToPool}
							onSelect={handlePushToPool}
						>
							<Database className="size-4" aria-hidden="true" />
							<span>
								{pushingToPool ? "Đang đẩy vào Pool…" : "Đẩy vào Storage Pool"}
							</span>
						</DropdownMenuItem>
					</DropdownMenuGroup>

					<DropdownMenuSeparator />

					<DropdownMenuItem variant="destructive" onSelect={handleDeleteManga}>
						<Trash2 className="size-4" aria-hidden="true" />
						<span>Xoá manga</span>
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
		</div>
	);

	const renderMetadataGrid = (glass = false) => {
		const cellClass = glass
			? "flex items-center space-x-2 rounded-xl border border-border/60 bg-background/65 px-3 py-2 backdrop-blur-sm"
			: "flex items-center space-x-2";
		return (
			<div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-2 text-sm text-muted-foreground">
				<div className={cellClass}>
					<User size={16} className="shrink-0 text-primary" />
					<span className="min-w-0 truncate">
						<strong className="text-foreground">Tác giả:</strong>{" "}
						{renderCreatorLinks(navigate, manga, manga.author, "author")}
					</span>
				</div>
				<div className={cellClass}>
					<User size={16} className="shrink-0 text-primary" />
					<span className="min-w-0 truncate">
						<strong className="text-foreground">Hoạ sĩ:</strong>{" "}
						{renderCreatorLinks(navigate, manga, manga.artist, "artist")}
					</span>
				</div>
				<div className={cellClass}>
					<Calendar size={16} className="shrink-0 text-muted-foreground" />
					<span>
						<strong className="text-foreground">Year:</strong> {manga.year}
					</span>
				</div>
				<div className={cellClass}>
					<BookOpen size={16} className="shrink-0 text-muted-foreground" />
					<span className="inline-flex items-center gap-1.5">
						<strong className="text-foreground">Tình trạng:</strong>{" "}
						{renderPublicationStatusBadge(manga.status)}
					</span>
				</div>
				<div className={cellClass}>
					<Calendar size={16} className="shrink-0 text-muted-foreground" />
					<span>
						<strong className="text-foreground">Start Date:</strong>{" "}
						{manga.published_start_date || "N/A"}
					</span>
				</div>
				<div className={cellClass}>
					<Calendar size={16} className="shrink-0 text-muted-foreground" />
					<span>
						<strong className="text-foreground">End Date:</strong>{" "}
						{manga.published_end_date || "N/A"}
					</span>
				</div>
				<div className={cellClass}>
					<BookOpen size={16} className="shrink-0 text-muted-foreground" />
					<span>
						<strong className="text-foreground">Volumes:</strong>{" "}
						{manga.volumes ?? "N/A"}
					</span>
				</div>
				<div className={cellClass}>
					<BookOpen size={16} className="shrink-0 text-muted-foreground" />
					<span>
						<strong className="text-foreground">Chapters:</strong>{" "}
						{manga.chapters ?? "N/A"}
					</span>
				</div>
			</div>
		);
	};

	const listDialog = (
		<SaveFilterToListDialog
			open={addToListOpen}
			onOpenChange={setAddToListOpen}
			singleMangaId={manga._id}
			singleMangaTitle={manga.title}
		/>
	);

	if (layout === "mangadex") {
		return (
			<div
				data-hero-layout="mangadex"
				className="relative overflow-hidden rounded-3xl border border-border bg-card shadow-sm"
			>
				{/* Overlapping cover across banner/body seam on md+ */}
				<div className="hidden md:block absolute top-6 left-8 z-20">
					{renderCoverTile(
						"w-48 lg:w-52 rounded-2xl shadow-2xl ring-2 ring-background/90",
					)}
				</div>

				{/* Top Blurred Cover Banner */}
				<div className="relative min-h-[212px] md:min-h-[248px] flex flex-col justify-end overflow-hidden">
					<HeroBackdrop
						src={manga.cover_url}
						contentRating={manga.content_rating}
						shouldBlur={isCoverBlurred}
						censored={manga.cover_censored}
						variant="mangadex"
					/>
					<div className="relative z-10 px-6 md:px-8 pt-6 pb-5 md:pl-[16.5rem] lg:pl-[17.5rem] space-y-2.5">
						<div className="md:hidden mb-4 flex justify-center">
							{renderCoverTile(
								"w-36 rounded-2xl shadow-2xl ring-2 ring-white/25",
							)}
						</div>

						{renderInteractiveBadges(true)}

						<h1 className="text-2xl sm:text-3xl md:text-4xl font-spartan font-extrabold tracking-tight leading-tight text-white drop-shadow-sm">
							{manga.title}
						</h1>

						{firstAltTitle && (
							<p className="text-sm font-medium text-white/80 line-clamp-1">
								{firstAltTitle}
							</p>
						)}

						<div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-white/90 [&_a]:text-white [&_a]:underline-offset-2 [&_a:hover]:text-primary">
							<span>
								<strong>Tác giả:</strong>{" "}
								{renderCreatorLinks(navigate, manga, manga.author, "author")}
							</span>
							<span>
								<strong>Hoạ sĩ:</strong>{" "}
								{renderCreatorLinks(navigate, manga, manga.artist, "artist")}
							</span>
						</div>
					</div>
				</div>

				{/* Lower Body Surface */}
				<div className="relative z-10 bg-card px-6 md:px-8 py-5 md:pl-[16.5rem] lg:pl-[17.5rem] md:min-h-[128px] space-y-3.5">
					{renderActionBar()}

					{previewTags.length > 0 && (
						<div className="flex flex-wrap items-center gap-1.5">
							{previewTags.map((tag: any) => {
								const badge = getTagBadgePresentation(tag.color);
								return (
									<span
										key={tag._id}
										className={`px-2 py-0.5 rounded text-xs font-semibold ${badge.className}`}
										style={badge.style}
									>
										{tag.name?.en ?? tag.name}
									</span>
								);
							})}
						</div>
					)}

					<div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
						<span className="inline-flex items-center gap-1.5">
							<Calendar className="size-3.5" aria-hidden="true" />
							<strong className="text-foreground">Year:</strong>{" "}
							{manga.year || "N/A"}
						</span>
						<span className="inline-flex items-center gap-1.5">
							<strong className="text-foreground">Tình trạng:</strong>{" "}
							{renderPublicationStatusBadge(manga.status)}
						</span>
						<span>
							<strong className="text-foreground">Volumes:</strong>{" "}
							{manga.volumes ?? "N/A"}
						</span>
						<span>
							<strong className="text-foreground">Chapters:</strong>{" "}
							{manga.chapters ?? "N/A"}
						</span>
						<span>
							<strong className="text-foreground">Start:</strong>{" "}
							{manga.published_start_date || "N/A"}
						</span>
						<span>
							<strong className="text-foreground">End:</strong>{" "}
							{manga.published_end_date || "N/A"}
						</span>
					</div>
				</div>
				{listDialog}
			</div>
		);
	}

	if (layout === "cinematic") {
		return (
			<div
				data-hero-layout="cinematic"
				className="relative overflow-hidden rounded-3xl border border-border bg-card shadow-sm"
			>
				<HeroBackdrop
					src={manga.cover_url}
					contentRating={manga.content_rating}
					shouldBlur={isCoverBlurred}
					censored={manga.cover_censored}
					variant="cinematic"
				/>
				<div className="relative z-10 p-6 md:p-8 flex flex-col md:flex-row gap-8">
					{renderCoverTile(
						"w-48 md:w-60 rounded-2xl shadow-2xl ring-1 ring-border/70 mx-auto md:mx-0",
					)}
					<div className="flex-1 flex flex-col justify-between space-y-4 min-w-0">
						<div className="space-y-3">
							{renderInteractiveBadges(false)}
							<h1 className="text-3xl md:text-4xl font-spartan font-extrabold tracking-tight leading-tight text-foreground">
								{manga.title}
							</h1>
							{firstAltTitle && (
								<p className="text-sm text-muted-foreground line-clamp-1">
									{firstAltTitle}
								</p>
							)}
							{renderMetadataGrid(true)}
						</div>
						{renderActionBar()}
					</div>
				</div>
				{listDialog}
			</div>
		);
	}

	if (layout === "compact") {
		return (
			<div
				data-hero-layout="compact"
				className="rounded-2xl border border-border bg-card p-4 md:p-5 flex flex-col sm:flex-row items-start gap-4 md:gap-5 shadow-xs"
			>
				{renderCoverTile("w-24 sm:w-28 rounded-xl shadow-md")}
				<div className="flex-1 min-w-0 space-y-2.5">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<h1 className="text-xl md:text-2xl font-spartan font-extrabold tracking-tight leading-snug text-foreground min-w-0">
							{manga.title}
						</h1>
						{renderInteractiveBadges(false)}
					</div>
					<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
						<span>
							<strong className="text-foreground">Tác giả:</strong>{" "}
							{renderCreatorLinks(navigate, manga, manga.author, "author")}
						</span>
						<span aria-hidden="true">•</span>
						<span>
							<strong className="text-foreground">Hoạ sĩ:</strong>{" "}
							{renderCreatorLinks(navigate, manga, manga.artist, "artist")}
						</span>
						<span aria-hidden="true">•</span>
						<span>
							<strong className="text-foreground">Year:</strong>{" "}
							{manga.year || "N/A"}
						</span>
						<span aria-hidden="true">•</span>
						<span className="inline-flex items-center gap-1">
							{renderPublicationStatusBadge(manga.status)}
						</span>
						<span aria-hidden="true">•</span>
						<span>
							Vol {manga.volumes ?? "N/A"} · Ch {manga.chapters ?? "N/A"}
						</span>
					</div>
					{renderActionBar(true)}
				</div>
				{listDialog}
			</div>
		);
	}

	return (
		<div
			data-hero-layout="classic"
			className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-6 md:p-8 flex flex-col md:flex-row gap-8 relative overflow-hidden"
		>
			{/* Glow behind */}
			<div className="absolute top-0 right-0 w-80 h-80 bg-[var(--brand-orange)]/10 rounded-full blur-[80px] pointer-events-none" />

			{renderCoverTile("w-48 md:w-56 rounded-2xl shadow-lg mx-auto md:mx-0")}

			{/* Metadata Details */}
			<div className="flex-1 flex flex-col justify-between space-y-4 min-w-0">
				<div className="space-y-3">
					{renderInteractiveBadges(false)}
					<h1 className="text-3xl md:text-4xl font-spartan font-extrabold tracking-tight leading-tight text-[var(--text-primary)]">
						{manga.title}
					</h1>
					{renderMetadataGrid(false)}
				</div>
				{renderActionBar()}
			</div>
			{listDialog}
		</div>
	);
};
