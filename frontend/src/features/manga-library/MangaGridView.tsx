import React from "react";
import { BlurredCover } from "@/components/ui/BlurredCover";
import { RatingPicker } from "@/components/ui/RatingPicker";
import { getZoomableCoverUrl } from "@/lib/coverSafety";
import { ReadStatusQuickSelect } from "./ReadStatusQuickSelect";
import type { LibraryManga, MangaLibraryViewProps } from "./types";

interface MangaGridCardProps {
	manga: LibraryManga;
	idx: number;
	total: number;
	isFocused: boolean;
	shouldStagger: boolean;
	isRatingHidden: boolean;
	blurEnabled: boolean;
	shouldBlurCover: boolean;
	onFocusCard: (idx: number) => void;
	onFocusCardAt: (idx: number) => void;
	computeGridColumns: () => number;
	onOpenDetail: (mangaId: string, tab?: string) => void;
	onZoomCover: (zoomUrl: string) => void;
	onQuickUpdateStatus: (mangaId: string, status: string) => void;
	onQuickUpdateRating: (mangaId: string, rating: number | null) => void;
	renderCreatorLinks: (creatorString: string) => React.ReactNode;
}

const MangaGridCard = React.memo<MangaGridCardProps>(
	({
		manga,
		idx,
		total,
		isFocused,
		shouldStagger,
		isRatingHidden,
		blurEnabled,
		shouldBlurCover,
		onFocusCard,
		onFocusCardAt,
		computeGridColumns,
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

		const handleCardClick = (e: React.MouseEvent<HTMLElement>) => {
			if (e.button === 1) return;
			if (e.ctrlKey || e.metaKey) {
				window.open(`/manga/${manga._id}`, "_blank", "noopener");
				return;
			}
			const target = e.target as HTMLElement;
			if (
				target.closest("select") ||
				target.closest("button") ||
				target.closest("a") ||
				target.closest(".prevent-nav")
			) {
				return;
			}
			e.preventDefault();
			onOpenDetail(manga._id);
		};

		return (
			<article
				data-testid="manga-grid-card"
				data-manga-card-index={idx}
				tabIndex={isFocused ? 0 : -1}
				onFocus={() => onFocusCard(idx)}
				onKeyDown={(event) => {
					if (event.target !== event.currentTarget) return;
					if (event.key === "Enter") {
						event.preventDefault();
						if (event.ctrlKey || event.metaKey) {
							window.open(`/manga/${manga._id}`, "_blank", "noopener");
						} else {
							onOpenDetail(manga._id);
						}
					} else if (event.key === "ArrowRight") {
						event.preventDefault();
						onFocusCardAt(idx + 1);
					} else if (event.key === "ArrowLeft") {
						event.preventDefault();
						onFocusCardAt(idx - 1);
					} else if (event.key === "ArrowDown") {
						event.preventDefault();
						onFocusCardAt(idx + computeGridColumns());
					} else if (event.key === "ArrowUp") {
						event.preventDefault();
						onFocusCardAt(idx - computeGridColumns());
					} else if (event.key === "Home") {
						event.preventDefault();
						onFocusCardAt(0);
					} else if (event.key === "End") {
						event.preventDefault();
						onFocusCardAt(total - 1);
					}
				}}
				onMouseDown={(e) => {
					if (e.button === 1) e.preventDefault();
				}}
				onAuxClick={(e) => {
					if (e.button === 1) {
						const target = e.target as HTMLElement;
						if (!target.closest("select, button, a, .prevent-nav")) {
							window.open(`/manga/${manga._id}`, "_blank", "noopener");
						}
					}
				}}
				onClick={handleCardClick}
				className={`manga-card-hover group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xs outline-none transition-[background-color,border-color,color,box-shadow,border-radius,transform] duration-200 ease-out hover:border-primary/40 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring ${shouldStagger && idx < 16 ? "library-stagger-card" : ""}`}
			>
				{/* Pure Unobstructed Poster Cover Frame */}
				<div
					data-manga-cover-id={manga._id}
					className={`aspect-[2/3] overflow-hidden bg-muted ${zoomUrl ? "cursor-zoom-in" : "cursor-default"}`}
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
							className="manga-card-cover h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
							censored={manga.cover_censored}
							contentRating={manga.content_rating}
							shouldBlur={shouldBlurCover}
						/>
					) : (
						<div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
							No Cover
						</div>
					)}
				</div>

				{/* Clean Footer Outside Cover */}
				<div className="flex flex-1 flex-col justify-between gap-2.5 p-3.5">
					<div className="space-y-1">
						<div className="flex items-start justify-between gap-1.5">
							<h3
								className="flex-1 font-heading text-sm leading-snug font-bold text-foreground line-clamp-2 sm:text-base"
								title={manga.title}
							>
								<a
									href={`/manga/${manga._id}`}
									onClick={(e) => {
										if (
											e.button === 1 ||
											e.ctrlKey ||
											e.metaKey ||
											e.shiftKey
										) {
											return;
										}
										e.stopPropagation();
										e.preventDefault();
										onOpenDetail(manga._id);
									}}
									className="transition-colors hover:text-primary"
								>
									{manga.title}
								</a>
							</h3>
							{!manga.mangadex_id && (
								<span className="shrink-0 rounded border border-warning-border/60 bg-warning-subtle px-1.5 py-0.5 text-xs font-semibold text-warning-foreground">
									Manual
								</span>
							)}
						</div>
						<p className="truncate text-xs text-muted-foreground sm:text-sm">
							{renderCreatorLinks(manga.author)}
							{manga.year ? <span> · {manga.year}</span> : null}
						</p>
					</div>

					{/* Bottom Controls Row: Status & Rating cleanly separated from cover */}
					<div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-border/50 pt-2">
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
							align="end"
							testId={`library-rating-${manga._id}`}
						/>
					</div>
				</div>
			</article>
		);
	},
);

MangaGridCard.displayName = "MangaGridCard";

/**
 * Pure Cover Poster Shelf view.
 * Keeps covers 100% unobstructed and moves status/rating cleanly below the artwork.
 */
export const MangaGridView: React.FC<MangaLibraryViewProps> = ({
	mangas,
	displayLayout,
	focusedCardIndex,
	setFocusedCardIndex,
	focusCardAt,
	computeGridColumns,
	gridContainerRef,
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
	const gapClass = displayLayout === "compact" ? "gap-4" : "gap-5";

	return (
		<div
			ref={gridContainerRef}
			className={`grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 ${gapClass}`}
		>
			{mangas.map((manga, idx) => (
				<MangaGridCard
					key={manga._id}
					manga={manga}
					idx={idx}
					total={mangas.length}
					isFocused={idx === focusedCardIndex}
					shouldStagger={shouldStaggerGrid}
					isRatingHidden={isRatingHidden}
					blurEnabled={blurEnabled}
					shouldBlurCover={Boolean(manga.cover_censored) || shouldBlur(manga)}
					onFocusCard={setFocusedCardIndex}
					onFocusCardAt={focusCardAt}
					computeGridColumns={computeGridColumns}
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
