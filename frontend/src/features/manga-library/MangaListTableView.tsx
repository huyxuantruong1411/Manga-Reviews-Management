import React from "react";
import { BlurredCover } from "@/components/ui/BlurredCover";
import { Button } from "@/components/ui/button";
import { RatingPicker } from "@/components/ui/RatingPicker";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { getZoomableCoverUrl } from "@/lib/coverSafety";
import { ReadStatusQuickSelect } from "./ReadStatusQuickSelect";
import {
	getCreatorDisplay,
	getPublicationStatusMeta,
	type LibraryManga,
	type MangaLibraryViewProps,
} from "./types";

interface MangaListRowProps {
	manga: LibraryManga;
	idx: number;
	shouldStagger: boolean;
	isRatingHidden: boolean;
	blurEnabled: boolean;
	shouldBlurCover: boolean;
	onOpenDetail: (mangaId: string, tab?: string) => void;
	onZoomCover: (zoomUrl: string) => void;
	onQuickUpdateStatus: (mangaId: string, status: string) => void;
	onQuickUpdateRating: (mangaId: string, rating: number | null) => void;
	renderCreatorLinks: (creatorString: string) => React.ReactNode;
}

const isInteractiveTarget = (target: EventTarget | null) => {
	const el = target as HTMLElement | null;
	if (!el) return false;
	return Boolean(el.closest("select, button, a, .prevent-nav"));
};

const MangaDesktopTableRow = React.memo<MangaListRowProps>(
	({
		manga,
		idx,
		shouldStagger,
		isRatingHidden,
		blurEnabled,
		shouldBlurCover,
		onOpenDetail,
		onZoomCover,
		onQuickUpdateStatus,
		onQuickUpdateRating,
		renderCreatorLinks,
	}) => {
		const zoomUrl = getZoomableCoverUrl(
			manga.cover_url,
			manga.content_rating,
			shouldBlurCover,
			blurEnabled,
		);
		const pubMeta = getPublicationStatusMeta(manga.status);
		const creators = getCreatorDisplay(manga.author, manga.artist);

		return (
			<tr
				data-testid="manga-list-row"
				onClick={(e) => {
					if (e.button === 1 || isInteractiveTarget(e.target)) return;
					onOpenDetail(manga._id);
				}}
				onMouseDown={(e) => {
					if (e.button === 1) e.preventDefault();
				}}
				onAuxClick={(e) => {
					if (e.button === 1 && !isInteractiveTarget(e.target)) {
						window.open(`/manga/${manga._id}`, "_blank", "noopener");
					}
				}}
				className={`cursor-pointer border-b border-border transition-[background-color,border-color,color] duration-200 ease-out last:border-b-0 hover:bg-muted/35 ${shouldStagger && idx < 16 ? "library-stagger-row" : ""}`}
			>
				{/* 1. Bìa (pure unobstructed thumbnail) */}
				<td className="w-24 px-4 py-3.5 text-center align-middle">
					<div
						data-manga-cover-id={manga._id}
						className={`mx-auto h-20 w-14 overflow-hidden rounded-lg border border-border bg-muted shadow-xs ${zoomUrl ? "cursor-zoom-in" : "cursor-default"}`}
						onClick={(e) => {
							if (!zoomUrl) return;
							e.stopPropagation();
							e.preventDefault();
							onZoomCover(zoomUrl);
						}}
					>
						{manga.cover_url ? (
							<BlurredCover
								src={manga.cover_url}
								alt={manga.title}
								className="h-full w-full object-cover"
								censored={manga.cover_censored}
								contentRating={manga.content_rating}
								showCensoredTitle={false}
								shouldBlur={shouldBlurCover}
							/>
						) : (
							<span className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
								—
							</span>
						)}
					</div>
				</td>

				{/* 2. Tên truyện */}
				<td className="min-w-[200px] px-4 py-3.5 text-left align-middle">
					<div className="flex flex-wrap items-center gap-2">
						<a
							href={`/manga/${manga._id}`}
							onClick={(e) => {
								if (e.button === 1 || e.ctrlKey || e.metaKey || e.shiftKey) {
									return;
								}
								e.stopPropagation();
								e.preventDefault();
								onOpenDetail(manga._id);
							}}
							title={manga.title}
							className="font-heading text-base leading-snug font-bold text-foreground line-clamp-2 transition-colors hover:text-primary hover:underline"
						>
							{manga.title}
						</a>
						{!manga.mangadex_id && (
							<span className="shrink-0 rounded border border-warning-border/60 bg-warning-subtle px-1.5 py-0.5 text-xs font-semibold text-warning-foreground">
								Manual
							</span>
						)}
					</div>
				</td>

				{/* 3. Tác giả / Họa sĩ */}
				<td className="min-w-[200px] px-4 py-3.5 text-left align-middle text-sm text-muted-foreground">
					{creators.unified ? (
						<div className="line-clamp-1">
							{renderCreatorLinks(creators.author)}
						</div>
					) : (
						<div className="space-y-0.5">
							<div className="line-clamp-1">
								<span className="font-semibold text-foreground">Tác giả:</span>{" "}
								{renderCreatorLinks(creators.author)}
							</div>
							{creators.artist && (
								<div className="line-clamp-1">
									<span className="font-semibold text-foreground">Họa sĩ:</span>{" "}
									{renderCreatorLinks(creators.artist)}
								</div>
							)}
						</div>
					)}
				</td>

				{/* 4. Năm */}
				<td className="w-20 whitespace-nowrap px-3 py-3.5 text-center align-middle text-sm font-semibold text-foreground tabular-nums">
					{manga.year || "—"}
				</td>

				{/* 5. Xuất bản */}
				<td className="w-32 whitespace-nowrap px-3 py-3.5 text-center align-middle">
					{pubMeta ? (
						<span
							className={`inline-flex items-center rounded-md border px-2.5 py-1 text-xs sm:text-sm font-semibold ${pubMeta.className}`}
						>
							{pubMeta.label}
						</span>
					) : (
						<span className="text-sm text-muted-foreground">—</span>
					)}
				</td>

				{/* 6. Đối tượng */}
				<td className="w-32 whitespace-nowrap px-3 py-3.5 text-center align-middle">
					{manga.publication_demographic ? (
						<span className="inline-flex items-center rounded-md border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs sm:text-sm font-semibold uppercase text-foreground">
							{manga.publication_demographic}
						</span>
					) : (
						<span className="text-sm text-muted-foreground">—</span>
					)}
				</td>

				{/* 7. Điểm */}
				<td className="w-32 whitespace-nowrap px-3 py-3.5 text-center align-middle">
					<div className="inline-flex justify-center">
						<RatingPicker
							value={manga.personal_rating ?? null}
							onChange={(val) => onQuickUpdateRating(manga._id, val)}
							variant="table-cell"
							hidden={isRatingHidden}
							align="end"
							testId={`library-rating-${manga._id}`}
						/>
					</div>
				</td>

				{/* 8. Trạng thái đọc */}
				<td className="w-44 whitespace-nowrap px-3 py-3.5 text-center align-middle">
					<div className="inline-flex justify-center">
						<ReadStatusQuickSelect
							value={manga.read_status}
							onChange={(val) => onQuickUpdateStatus(manga._id, val)}
							mangaTitle={manga.title}
						/>
					</div>
				</td>

				{/* 9. Thao tác */}
				<td className="w-28 whitespace-nowrap px-4 py-3.5 text-right align-middle">
					<Button
						asChild
						variant="outline"
						size="sm"
						className="whitespace-nowrap border-primary/35 bg-primary/10 px-3.5 text-sm font-semibold text-primary hover:border-primary hover:bg-primary hover:text-primary-foreground"
					>
						<a
							href={`/manga/${manga._id}`}
							onClick={(e) => {
								if (e.button === 1 || e.ctrlKey || e.metaKey || e.shiftKey) {
									return;
								}
								e.stopPropagation();
								e.preventDefault();
								onOpenDetail(manga._id);
							}}
						>
							Chi tiết
						</a>
					</Button>
				</td>
			</tr>
		);
	},
);

MangaDesktopTableRow.displayName = "MangaDesktopTableRow";

const MangaMobileListRow = React.memo<MangaListRowProps>(
	({
		manga,
		idx,
		shouldStagger,
		isRatingHidden,
		blurEnabled,
		shouldBlurCover,
		onOpenDetail,
		onZoomCover,
		onQuickUpdateStatus,
		onQuickUpdateRating,
		renderCreatorLinks,
	}) => {
		const zoomUrl = getZoomableCoverUrl(
			manga.cover_url,
			manga.content_rating,
			shouldBlurCover,
			blurEnabled,
		);
		const pubMeta = getPublicationStatusMeta(manga.status);
		const creators = getCreatorDisplay(manga.author, manga.artist);

		return (
			<div
				data-testid="manga-list-row-mobile"
				onClick={(e) => {
					if (isInteractiveTarget(e.target)) return;
					onOpenDetail(manga._id);
				}}
				className={`flex flex-col gap-3 px-4 py-3 transition-[background-color,border-color,color] duration-200 ease-out hover:bg-muted/35 ${shouldStagger && idx < 16 ? "library-stagger-row" : ""}`}
			>
				<div className="flex min-w-0 items-start gap-3">
					<div
						className={`h-24 w-16 shrink-0 overflow-hidden rounded-lg border border-border bg-muted shadow-xs ${zoomUrl ? "cursor-zoom-in" : "cursor-default"}`}
						onClick={(e) => {
							if (!zoomUrl) return;
							e.stopPropagation();
							e.preventDefault();
							onZoomCover(zoomUrl);
						}}
					>
						{manga.cover_url ? (
							<BlurredCover
								src={manga.cover_url}
								alt={manga.title}
								className="h-full w-full object-cover"
								censored={manga.cover_censored}
								contentRating={manga.content_rating}
								showCensoredTitle={false}
								shouldBlur={shouldBlurCover}
							/>
						) : (
							<span className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
								—
							</span>
						)}
					</div>
					<div className="min-w-0 flex-1 space-y-1">
						<a
							href={`/manga/${manga._id}`}
							onClick={(e) => {
								if (e.button === 1 || e.ctrlKey || e.metaKey || e.shiftKey) {
									return;
								}
								e.stopPropagation();
								e.preventDefault();
								onOpenDetail(manga._id);
							}}
							className="block font-heading text-base font-bold text-foreground line-clamp-2 hover:text-primary"
						>
							{manga.title}
						</a>
						<p className="truncate text-sm text-muted-foreground">
							{renderCreatorLinks(creators.author)}
						</p>
						<div className="flex flex-wrap items-center gap-1.5 text-xs">
							{manga.year && (
								<span className="font-semibold text-foreground tabular-nums">
									{manga.year}
								</span>
							)}
							{pubMeta && (
								<span
									className={`rounded-md border px-1.5 py-0.5 text-xs font-semibold ${pubMeta.className}`}
								>
									{pubMeta.label}
								</span>
							)}
							{manga.publication_demographic && (
								<span className="rounded-md border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-xs font-semibold uppercase text-foreground">
									{manga.publication_demographic}
								</span>
							)}
						</div>
					</div>
				</div>

				<div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2">
					<div className="flex flex-wrap items-center gap-2">
						<ReadStatusQuickSelect
							value={manga.read_status}
							onChange={(val) => onQuickUpdateStatus(manga._id, val)}
							compact
							mangaTitle={manga.title}
						/>
						<RatingPicker
							value={manga.personal_rating ?? null}
							onChange={(val) => onQuickUpdateRating(manga._id, val)}
							variant="table-cell"
							hidden={isRatingHidden}
							align="start"
							testId={`library-rating-mobile-${manga._id}`}
						/>
					</div>
					<Button
						asChild
						variant="outline"
						size="sm"
						className="whitespace-nowrap border-primary/35 bg-primary/10 px-3 text-sm font-semibold text-primary hover:border-primary hover:bg-primary hover:text-primary-foreground"
					>
						<a
							href={`/manga/${manga._id}`}
							onClick={(e) => {
								if (e.button === 1 || e.ctrlKey || e.metaKey || e.shiftKey) {
									return;
								}
								e.stopPropagation();
								e.preventDefault();
								onOpenDetail(manga._id);
							}}
						>
							Chi tiết
						</a>
					</Button>
				</div>
			</div>
		);
	},
);

MangaMobileListRow.displayName = "MangaMobileListRow";

/**
 * Classic Independent-Column Catalog Table.
 * Separates every core attribute into its own aligned column without cramming
 * tags, alt titles, flags, or MAL scores.
 */
export const MangaListTableView: React.FC<MangaLibraryViewProps> = ({
	mangas,
	shouldStaggerGrid,
	isRatingHidden,
	blurEnabled,
	shouldBlur,
	onOpenDetail,
	onZoomCover,
	onQuickUpdateStatus,
	onQuickUpdateRating,
	renderCreatorLinks,
}) => {
	const isDesktop = useMediaQuery("(min-width: 768px)", true);

	if (isDesktop) {
		return (
			<div className="overflow-x-auto rounded-2xl border border-border bg-card shadow-xs">
				<table
					data-testid="manga-list-table"
					className="w-full border-collapse text-left"
				>
					<thead>
						<tr className="border-b border-border bg-muted/45 text-xs font-semibold text-muted-foreground sm:text-sm">
							<th className="w-24 px-4 py-3.5 text-center whitespace-nowrap">
								Bìa
							</th>
							<th className="min-w-[200px] px-4 py-3.5 text-left whitespace-nowrap">
								Tên truyện
							</th>
							<th className="min-w-[200px] px-4 py-3.5 text-left whitespace-nowrap">
								Tác giả / Họa sĩ
							</th>
							<th className="w-20 px-3 py-3.5 text-center whitespace-nowrap">
								Năm
							</th>
							<th className="w-32 px-3 py-3.5 text-center whitespace-nowrap">
								Xuất bản
							</th>
							<th className="w-32 px-3 py-3.5 text-center whitespace-nowrap">
								Đối tượng
							</th>
							<th className="w-32 px-3 py-3.5 text-center whitespace-nowrap">
								Điểm
							</th>
							<th className="w-44 px-3 py-3.5 text-center whitespace-nowrap">
								Trạng thái đọc
							</th>
							<th className="w-28 px-4 py-3.5 text-right whitespace-nowrap">
								Thao tác
							</th>
						</tr>
					</thead>
					<tbody>
						{mangas.map((manga, idx) => (
							<MangaDesktopTableRow
								key={manga._id}
								manga={manga}
								idx={idx}
								shouldStagger={shouldStaggerGrid}
								isRatingHidden={isRatingHidden}
								blurEnabled={blurEnabled}
								shouldBlurCover={
									Boolean(manga.cover_censored) || shouldBlur(manga)
								}
								onOpenDetail={onOpenDetail}
								onZoomCover={onZoomCover}
								onQuickUpdateStatus={onQuickUpdateStatus}
								onQuickUpdateRating={onQuickUpdateRating}
								renderCreatorLinks={renderCreatorLinks}
							/>
						))}
					</tbody>
				</table>
			</div>
		);
	}

	return (
		<div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
			{mangas.map((manga, idx) => (
				<MangaMobileListRow
					key={manga._id}
					manga={manga}
					idx={idx}
					shouldStagger={shouldStaggerGrid}
					isRatingHidden={isRatingHidden}
					blurEnabled={blurEnabled}
					shouldBlurCover={Boolean(manga.cover_censored) || shouldBlur(manga)}
					onOpenDetail={onOpenDetail}
					onZoomCover={onZoomCover}
					onQuickUpdateStatus={onQuickUpdateStatus}
					onQuickUpdateRating={onQuickUpdateRating}
					renderCreatorLinks={renderCreatorLinks}
				/>
			))}
		</div>
	);
};
