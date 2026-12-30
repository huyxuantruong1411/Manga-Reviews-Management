import { Check, Star } from "lucide-react";
import { memo } from "react";
import { BlurredCover } from "@/components/ui/BlurredCover";
import { Badge } from "@/components/ui/badge";
import { useMangaBlur } from "@/hooks/useMangaBlur";
import { cn } from "@/lib/utils";
import type { CardAspectRatio, CardSize } from "@/types/tierlist";
import { getCardWidthStyle } from "./boardStyles";
import type { BoardCardItem } from "./types";

export interface CardViewProps {
	item: BoardCardItem;
	size: CardSize;
	aspectRatio: CardAspectRatio;
	showTitle: boolean;
	showRating: boolean;
	showRoleBadge?: boolean;
	selected?: boolean;
	isPlaceholder?: boolean;
	isOverlay?: boolean;
	overlayCount?: number;
}

export const CardView = memo<CardViewProps>(
	({
		item,
		size,
		aspectRatio,
		showTitle,
		showRating,
		showRoleBadge = false,
		selected = false,
		isPlaceholder = false,
		isOverlay = false,
		overlayCount = 0,
	}) => {
		const { shouldBlur } = useMangaBlur();
		const isCoverBlurred =
			Boolean(item.cover_censored) ||
			shouldBlur({
				content_rating: item.content_rating,
				tag_ids: item.tag_ids,
				cover_censored: item.cover_censored,
			});

		const widthStyle = getCardWidthStyle(size);
		const hasCaption = showTitle || showRoleBadge;
		const roleLabel =
			item.creator_role === "author"
				? "Tác giả"
				: item.creator_role === "artist"
					? "Họa sĩ"
					: "Cả hai";

		return (
			<div
				style={widthStyle}
				data-tierboard-card-view={item.manga_id}
				className={cn(
					"relative shrink-0 select-none overflow-hidden rounded-lg border bg-card transition-colors",
					isPlaceholder
						? "border-dashed border-primary/60 bg-primary/10 opacity-30"
						: "border-border",
					selected && !isPlaceholder && "ring-2 ring-primary ring-offset-1",
					isOverlay && "shadow-2xl ring-2 ring-primary",
				)}
			>
				<div
					className={cn(
						"relative w-full overflow-hidden bg-muted",
						aspectRatio === "square" ? "aspect-square" : "aspect-[2/3]",
					)}
				>
					{!isPlaceholder && (
						<BlurredCover
							src={item.cover_url || item.default_cover_url}
							alt={item.title}
							shouldBlur={isCoverBlurred}
							censored={item.cover_censored}
							contentRating={item.content_rating}
							className="h-full w-full object-cover"
						/>
					)}

					{!isPlaceholder && item.note && (
						<div className="pointer-events-none absolute top-1 left-1 max-w-[85%]">
							<Badge
								variant="secondary"
								title={item.note}
								className="block max-w-full truncate bg-black/80 px-1.5 py-0 text-xs font-semibold text-white"
							>
								{item.note}
							</Badge>
						</div>
					)}

					{!isPlaceholder &&
						showRating &&
						item.personal_rating !== null &&
						item.personal_rating !== undefined && (
							<div className="pointer-events-none absolute right-1 bottom-1">
								<span className="inline-flex items-center gap-0.5 rounded bg-black/80 px-1 py-0.5 text-xs font-bold text-amber-300">
									<Star className="size-3 fill-amber-300" aria-hidden="true" />
									{item.personal_rating}
								</span>
							</div>
						)}

					{!isPlaceholder && item.is_newly_discovered && (
						<div className="pointer-events-none absolute bottom-1 left-1">
							<Badge className="bg-emerald-600 px-1 py-0 text-xs text-white">
								Mới
							</Badge>
						</div>
					)}

					{selected && !isPlaceholder && !isOverlay && (
						<div className="pointer-events-none absolute top-1 left-1 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow">
							<Check className="size-3.5" aria-hidden="true" />
						</div>
					)}

					{isOverlay && overlayCount > 1 && (
						<Badge className="pointer-events-none absolute top-1 right-1 bg-primary text-primary-foreground shadow-md">
							×{overlayCount}
						</Badge>
					)}
				</div>

				{hasCaption && !isPlaceholder && (
					<div className="bg-card px-1.5 py-1">
						{showTitle && (
							<p className="truncate text-xs font-medium leading-tight text-foreground">
								{item.title}
							</p>
						)}
						{showRoleBadge && (
							<p className="truncate text-xs text-muted-foreground">
								{roleLabel}
								{item.year ? ` · ${item.year}` : ""}
							</p>
						)}
					</div>
				)}
			</div>
		);
	},
);
CardView.displayName = "CardView";
