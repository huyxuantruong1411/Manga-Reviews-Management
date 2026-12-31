import { ArrowUpRight, BookOpen } from "lucide-react";
import React, { useMemo } from "react";
import { BlurredCover } from "@/components/ui/BlurredCover";
import { Button } from "@/components/ui/button";
import { RatingPicker } from "@/components/ui/RatingPicker";
import { getZoomableCoverUrl } from "@/lib/coverSafety";
import { getTagBadgePresentation } from "@/lib/tagContrast";
import { ReadStatusQuickSelect } from "./ReadStatusQuickSelect";
import {
	formatMangaScale,
	formatOriginalLanguageLabel,
	getContentRatingMeta,
	getCreatorDisplay,
	getPrimaryTimelineMeta,
	getPublicationStatusMeta,
	type LibraryManga,
	type LibraryTag,
	type MangaLibraryViewProps,
	resolveMangaTags,
} from "./types";

interface MangaDetailedCardProps {
	manga: LibraryManga;
	idx: number;
	total: number;
	tagMap: ReadonlyMap<string, LibraryTag>;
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

interface MetadataLedgerRow {
	key: string;
	label: string;
	content: React.ReactNode;
}

const MangaDetailedCard = React.memo<MangaDetailedCardProps>(
	({
		manga,
		idx,
		total,
		tagMap,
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
		const resolvedTags = useMemo(
			() => resolveMangaTags(manga.tag_ids, tagMap),
			[manga.tag_ids, tagMap],
		);

		const synopsis = manga.description?.trim() || "";
		const maxVisibleTags = synopsis ? 5 : 8;
		const visibleTags = resolvedTags.slice(0, maxVisibleTags);
		const hiddenTagCount = Math.max(0, resolvedTags.length - maxVisibleTags);

		const pubMeta = getPublicationStatusMeta(manga.status);
		const contentMeta = getContentRatingMeta(manga.content_rating);
		const scaleLabel = formatMangaScale(manga, resolvedTags);
		const creators = getCreatorDisplay(manga.author, manga.artist);
		const languageLabel = formatOriginalLanguageLabel(manga.original_language);
		const timelineMeta = getPrimaryTimelineMeta(manga);

		const ledgerRows = useMemo<MetadataLedgerRow[]>(() => {
			const rows: MetadataLedgerRow[] = [];
			if (pubMeta) {
				rows.push({
					key: "status",
					label: "Xuất bản",
					content: (
						<span
							className={`inline-block rounded-md border px-2 py-0.5 text-xs font-semibold ${pubMeta.className}`}
						>
							{pubMeta.label}
						</span>
					),
				});
			}
			if (manga.year) {
				rows.push({
					key: "year",
					label: "Năm",
					content: (
						<span className="font-semibold text-foreground tabular-nums">
							{manga.year}
						</span>
					),
				});
			}
			if (scaleLabel) {
				rows.push({
					key: "scale",
					label: "Quy mô",
					content: (
						<span className="font-semibold text-foreground">{scaleLabel}</span>
					),
				});
			}
			if (manga.publication_demographic) {
				rows.push({
					key: "demographic",
					label: "Đối tượng",
					content: (
						<span className="inline-block rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 text-xs font-semibold uppercase text-foreground">
							{manga.publication_demographic}
						</span>
					),
				});
			}
			if (contentMeta) {
				rows.push({
					key: "content",
					label: "Nội dung",
					content: (
						<span
							className={`inline-block rounded-md border px-2 py-0.5 text-xs font-semibold ${contentMeta.className}`}
						>
							{contentMeta.label}
						</span>
					),
				});
			}
			if (languageLabel) {
				rows.push({
					key: "language",
					label: "Ngôn ngữ",
					content: (
						<span className="font-medium text-foreground">{languageLabel}</span>
					),
				});
			}
			if (timelineMeta) {
				rows.push({
					key: "timeline",
					label: timelineMeta.label,
					content: (
						<span className="font-medium text-foreground tabular-nums">
							{timelineMeta.value}
						</span>
					),
				});
			}
			return rows;
		}, [
			pubMeta,
			manga.year,
			scaleLabel,
			manga.publication_demographic,
			contentMeta,
			languageLabel,
			timelineMeta,
		]);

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
				data-testid="manga-detailed-card"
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
				className={`manga-card-hover @container group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xs outline-none transition-[background-color,border-color,color,box-shadow,border-radius,transform] duration-200 ease-out hover:border-primary/40 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring sm:flex-row ${shouldStagger && idx < 12 ? "library-stagger-card" : ""}`}
			>
				{/* Zone 1: Pure Unobstructed Desktop Cover Spine */}
				<div
					data-manga-cover-id={manga._id}
					className={`hidden min-h-[256px] w-40 shrink-0 overflow-hidden bg-muted sm:block md:w-44 @[740px]:w-48 ${zoomUrl ? "cursor-zoom-in" : "cursor-default"}`}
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

				{/* Zones 2 & 3 Wrapper */}
				<div className="flex min-w-0 flex-1 flex-col @[620px]:flex-row">
					{/* Zone 2: Center Editorial Column */}
					<div className="flex min-w-0 flex-1 flex-col justify-between gap-3 p-4 sm:p-5">
						<div className="space-y-3">
							{/* Header: compact mobile cover + Title & Creators */}
							<div className="flex items-start gap-3">
								<div
									className={`aspect-[2/3] w-24 shrink-0 overflow-hidden rounded-xl border border-border bg-muted sm:hidden ${zoomUrl ? "cursor-zoom-in" : "cursor-default"}`}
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
										<div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
											No Cover
										</div>
									)}
								</div>

								<div className="min-w-0 flex-1 space-y-1">
									<div className="flex flex-wrap items-center gap-2">
										<h3
											className="font-heading text-lg leading-snug font-extrabold text-foreground line-clamp-2 sm:text-xl"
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
									<div className="line-clamp-1 text-sm text-muted-foreground">
										{creators.unified ? (
											<span>
												<span className="font-semibold text-foreground">
													Tác giả &amp; Họa sĩ:
												</span>{" "}
												{renderCreatorLinks(creators.author)}
											</span>
										) : (
											<>
												<span>
													<span className="font-semibold text-foreground">
														Tác giả:
													</span>{" "}
													{renderCreatorLinks(creators.author)}
												</span>
												{creators.artist ? (
													<span>
														{" "}
														·{" "}
														<span className="font-semibold text-foreground">
															Họa sĩ:
														</span>{" "}
														{renderCreatorLinks(creators.artist)}
													</span>
												) : null}
											</>
										)}
									</div>
								</div>
							</div>

							{/* Synopsis */}
							{synopsis ? (
								<p className="text-sm leading-relaxed text-muted-foreground line-clamp-4 @[740px]:line-clamp-5">
									{synopsis}
								</p>
							) : (
								<p className="text-sm italic text-muted-foreground">
									Chưa có mô tả tóm tắt.
								</p>
							)}
						</div>

						{/* Tags Section */}
						{visibleTags.length > 0 && (
							<div
								className={`flex flex-wrap items-center gap-1.5 ${
									synopsis ? "border-t border-border/50 pt-2.5" : "pt-1"
								}`}
							>
								{visibleTags.map((tag) => {
									const badge = getTagBadgePresentation(tag.color);
									return (
										<span
											key={tag._id}
											onClick={(e) => e.stopPropagation()}
											className={`rounded-md px-2 py-0.5 text-xs font-semibold transition hover:brightness-95 ${badge.className}`}
											style={badge.style}
										>
											{tag.name.en}
										</span>
									);
								})}
								{hiddenTagCount > 0 && (
									<span className="rounded-md bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">
										+{hiddenTagCount}
									</span>
								)}
							</div>
						)}
					</div>

					{/* Zone 3: Right Tracking & Metadata Rail */}
					<div
						data-testid="detailed-card-rail"
						className="flex shrink-0 flex-col justify-between gap-3 border-t border-border/60 bg-muted/20 p-4 @[620px]:w-[228px] @[620px]:border-t-0 @[620px]:border-l @[740px]:w-60"
					>
						<div className="space-y-3">
							{/* Interactive Tracking Controls */}
							<div className="grid grid-cols-2 gap-2 @[620px]:grid-cols-1">
								<ReadStatusQuickSelect
									value={manga.read_status}
									onChange={(val) => onQuickUpdateStatus(manga._id, val)}
									mangaTitle={manga.title}
									fullWidth
								/>
								<RatingPicker
									value={manga.personal_rating ?? null}
									onChange={(val) => onQuickUpdateRating(manga._id, val)}
									variant="inline-badge"
									hidden={isRatingHidden}
									align="end"
									fullWidth
									testId={`library-rating-${manga._id}`}
								/>
							</div>

							{/* Structured Metadata Ledger */}
							{ledgerRows.length > 0 && (
								<dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-border/50 pt-2.5 text-xs @[620px]:grid-cols-1 @[620px]:gap-y-1.5">
									{ledgerRows.map((row) => (
										<div
											key={row.key}
											className="flex items-center justify-between gap-2"
										>
											<dt className="shrink-0 text-muted-foreground">
												{row.label}
											</dt>
											<dd className="min-w-0 truncate text-right">
												{row.content}
											</dd>
										</div>
									))}
								</dl>
							)}
						</div>

						{/* Action Footer */}
						<div className="grid grid-cols-2 gap-2 border-t border-border/60 pt-2.5">
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={(e) => {
									e.stopPropagation();
									onOpenDetail(manga._id, "chapters");
								}}
								className="w-full justify-center whitespace-nowrap text-foreground"
							>
								<BookOpen className="size-4" aria-hidden="true" />
								<span>Chapters</span>
							</Button>
							<Button
								asChild
								variant="outline"
								size="sm"
								className="w-full justify-center whitespace-nowrap border-primary/35 bg-primary/10 font-semibold text-foreground hover:border-primary hover:bg-primary hover:text-primary-foreground"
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
								>
									<span>Chi tiết</span>
									<ArrowUpRight className="size-3.5" aria-hidden="true" />
								</a>
							</Button>
						</div>
					</div>
				</div>
			</article>
		);
	},
);

MangaDetailedCard.displayName = "MangaDetailedCard";

/**
 * Container-responsive 3-Zone Editorial Dossier showcase.
 * Preserves pure unobstructed cover art, fills wide cards with a structured
 * right-hand tracking & metadata rail (zero dead void), and avoids MAL scores or flags.
 */
export const MangaDetailedCardView: React.FC<MangaLibraryViewProps> = ({
	mangas,
	allTags,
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
	const tagMap = useMemo(
		() => new Map(allTags.map((t) => [t._id, t])),
		[allTags],
	);

	return (
		<div
			ref={gridContainerRef}
			className="grid grid-cols-1 gap-5 xl:grid-cols-2"
		>
			{mangas.map((manga, idx) => (
				<MangaDetailedCard
					key={manga._id}
					manga={manga}
					idx={idx}
					total={mangas.length}
					tagMap={tagMap}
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
