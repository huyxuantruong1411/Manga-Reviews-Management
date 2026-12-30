import { useSortable } from "@dnd-kit/react/sortable";
import type React from "react";
import { memo, useState } from "react";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { CardMenu } from "./CardMenu";
import { CardView } from "./CardView";
import type { BoardRow, ContainerId } from "./model";
import type { BoardCardItem, BoardViewSettings } from "./types";

interface SortableCardProps {
	item: BoardCardItem;
	index: number;
	group: ContainerId;
	containerItemIds: readonly string[];
	rows: readonly BoardRow[];
	settings: BoardViewSettings;
	selected: boolean;
	isSecondaryGroupDrag: boolean;
	reducedMotion: boolean;
	onCardClick: (
		id: string,
		containerItemIds: readonly string[],
		event: React.MouseEvent,
	) => void;
	onHoverChange: (id: string | null) => void;
	onFocusCard: (id: string) => void;
	onMoveTo: (mangaId: string, targetContainer: ContainerId) => void;
	onCustomize?: (item: BoardCardItem) => void;
	dragDisabled?: boolean;
}

export const SortableCard = memo<SortableCardProps>(
	({
		item,
		index,
		group,
		containerItemIds,
		rows,
		settings,
		selected,
		isSecondaryGroupDrag,
		reducedMotion,
		onCardClick,
		onHoverChange,
		onFocusCard,
		onMoveTo,
		onCustomize,
		dragDisabled = false,
	}) => {
		const [menuOpen, setMenuOpen] = useState(false);
		const { ref, isDragSource } = useSortable({
			id: item.manga_id,
			index,
			group,
			type: "card",
			accept: "card",
			disabled: dragDisabled,
			transition: reducedMotion
				? null
				: {
						duration: 200,
						easing: "cubic-bezier(0.2, 0, 0, 1)",
						idle: false,
					},
		});

		const showPlaceholder = isDragSource || isSecondaryGroupDrag;
		const tooltipMeta = [
			item.personal_rating !== null && item.personal_rating !== undefined
				? `★ ${item.personal_rating}`
				: null,
			item.year || null,
		]
			.filter(Boolean)
			.join(" · ");

		return (
			<div className="group/tbcard relative shrink-0">
				{/* biome-ignore lint/a11y/noStaticElementInteractions: @dnd-kit/react attaches keyboard drag semantics on ref */}
				<div
					ref={ref}
					data-tierboard-card-id={item.manga_id}
					data-tierboard-group={group}
					data-tierboard-index={index}
					data-selected={selected ? "true" : "false"}
					onPointerEnter={() => onHoverChange(item.manga_id)}
					onPointerLeave={() => onHoverChange(null)}
					onFocus={() => onFocusCard(item.manga_id)}
					onClick={(e) => onCardClick(item.manga_id, containerItemIds, e)}
					onContextMenu={(e) => {
						e.preventDefault();
						setMenuOpen(true);
					}}
					onKeyDown={(e) => {
						if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
							e.preventDefault();
							setMenuOpen(true);
						}
					}}
					className={cn(
						"relative shrink-0 select-none rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
						dragDisabled
							? "cursor-pointer"
							: "cursor-grab active:cursor-grabbing",
					)}
				>
					<Tooltip delayDuration={350}>
						<TooltipTrigger asChild>
							<div>
								<CardView
									item={item}
									size={settings.card_size}
									aspectRatio={settings.card_aspect}
									showTitle={settings.show_title}
									showRating={settings.show_rating}
									showRoleBadge={settings.show_role_badge}
									selected={selected}
									isPlaceholder={showPlaceholder}
								/>
							</div>
						</TooltipTrigger>
						{!showPlaceholder && (
							<TooltipContent side="top" className="max-w-xs">
								<p className="font-semibold">{item.title}</p>
								{tooltipMeta && (
									<p className="text-xs opacity-85">{tooltipMeta}</p>
								)}
							</TooltipContent>
						)}
					</Tooltip>
				</div>

				{!showPlaceholder && (
					<CardMenu
						item={item}
						currentContainer={group}
						rows={rows}
						open={menuOpen}
						onOpenChange={setMenuOpen}
						onMoveTo={onMoveTo}
						onCustomize={onCustomize}
					/>
				)}
			</div>
		);
	},
);
SortableCard.displayName = "SortableCard";
