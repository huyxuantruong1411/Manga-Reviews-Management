import {
	ArrowDownToLine,
	ExternalLink,
	EyeOff,
	MoreHorizontal,
	SlidersHorizontal,
	Undo2,
} from "lucide-react";
import type React from "react";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TIER_COLOR_THEMES } from "@/types/tierlist";
import {
	type BoardRow,
	type ContainerId,
	EXCLUDED_CONTAINER_ID,
	POOL_CONTAINER_ID,
} from "./model";
import type { BoardCardItem } from "./types";

interface CardMenuProps {
	item: BoardCardItem;
	currentContainer: ContainerId;
	rows: readonly BoardRow[];
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onMoveTo: (mangaId: string, targetContainer: ContainerId) => void;
	onCustomize?: (item: BoardCardItem) => void;
}

export const CardMenu: React.FC<CardMenuProps> = ({
	item,
	currentContainer,
	rows,
	open,
	onOpenChange,
	onMoveTo,
	onCustomize,
}) => {
	const isExcluded = currentContainer === EXCLUDED_CONTAINER_ID;
	const isInPool = currentContainer === POOL_CONTAINER_ID;

	return (
		<DropdownMenu open={open} onOpenChange={onOpenChange}>
			<DropdownMenuTrigger asChild>
				<Button
					type="button"
					size="icon-sm"
					variant="secondary"
					aria-label={`Thao tác cho ${item.title}`}
					data-tierboard-card-menu={item.manga_id}
					onPointerDown={(e) => e.stopPropagation()}
					onClick={(e) => e.stopPropagation()}
					className="absolute top-1 right-1 z-20 size-6 rounded-md bg-background/90 p-0 opacity-0 shadow-sm transition-opacity hover:bg-background group-focus-within/tbcard:opacity-100 group-hover/tbcard:opacity-100 data-[state=open]:opacity-100"
				>
					<MoreHorizontal className="size-3.5" aria-hidden="true" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent
				align="end"
				className="w-52"
				onClick={(e) => e.stopPropagation()}
			>
				<DropdownMenuLabel className="truncate text-xs">
					{item.title}
				</DropdownMenuLabel>
				<DropdownMenuSeparator />

				{onCustomize && (
					<DropdownMenuItem
						onSelect={() => {
							onCustomize(item);
						}}
					>
						<SlidersHorizontal className="mr-2 size-3.5" aria-hidden="true" />
						Đổi bìa / Ghi chú…
					</DropdownMenuItem>
				)}

				<DropdownMenuItem asChild>
					<a
						href={`/manga/${item.manga_id}`}
						target="_blank"
						rel="noopener noreferrer"
					>
						<ExternalLink className="mr-2 size-3.5" aria-hidden="true" />
						Mở trang truyện
					</a>
				</DropdownMenuItem>

				<DropdownMenuSeparator />
				<DropdownMenuLabel className="text-xs text-muted-foreground">
					Chuyển tới hàng
				</DropdownMenuLabel>

				{rows.map((row) => {
					const theme = TIER_COLOR_THEMES[row.colorKey];
					const disabled = currentContainer === row.id;
					return (
						<DropdownMenuItem
							key={row.id}
							disabled={disabled}
							onSelect={() => onMoveTo(item.manga_id, row.id)}
						>
							<span
								className={`mr-2 inline-block size-2.5 shrink-0 rounded-full border ${theme.badgeCls}`}
								aria-hidden="true"
							/>
							<span className="truncate">{row.label}</span>
						</DropdownMenuItem>
					);
				})}

				{!isInPool && (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuItem
							onSelect={() => onMoveTo(item.manga_id, POOL_CONTAINER_ID)}
						>
							{isExcluded ? (
								<>
									<Undo2 className="mr-2 size-3.5" aria-hidden="true" />
									Khôi phục về Chưa xếp
								</>
							) : (
								<>
									<ArrowDownToLine
										className="mr-2 size-3.5"
										aria-hidden="true"
									/>
									Đưa về Chưa xếp
								</>
							)}
						</DropdownMenuItem>
					</>
				)}

				{!isExcluded && (
					<DropdownMenuItem
						onSelect={() => onMoveTo(item.manga_id, EXCLUDED_CONTAINER_ID)}
						className="text-destructive focus:text-destructive"
					>
						<EyeOff className="mr-2 size-3.5" aria-hidden="true" />
						Ẩn khỏi bảng
					</DropdownMenuItem>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
};
