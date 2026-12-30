import { CollisionPriority } from "@dnd-kit/abstract";
import { useDroppable } from "@dnd-kit/react";
import {
	ArrowDown,
	ArrowUp,
	Eraser,
	Plus,
	Settings2,
	Star,
	Trash2,
} from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { TIER_COLOR_THEMES, type TierColorKey } from "@/types/tierlist";
import { getRowLockHeightStyle } from "./boardStyles";
import type { BoardRow, ContainerId } from "./model";
import { SortableCard } from "./SortableCard";
import type { BoardCardItem, BoardViewSettings } from "./types";

interface TierRowProps {
	row: BoardRow;
	rowIndex: number;
	totalRows: number;
	allRows: readonly BoardRow[];
	itemsById: ReadonlyMap<string, BoardCardItem>;
	settings: BoardViewSettings;
	selectedIds: ReadonlySet<string>;
	selectedCount: number;
	activeGroupDragSet: ReadonlySet<string> | null;
	activeId: string | null;
	lockedHeight: number | undefined;
	reducedMotion: boolean;
	onCardClick: (
		id: string,
		containerItemIds: readonly string[],
		event: React.MouseEvent,
	) => void;
	onHoverChange: (id: string | null) => void;
	onFocusCard: (id: string) => void;
	onMoveTo: (mangaId: string, targetContainer: ContainerId) => void;
	onMoveSelectedToRow: (rowId: string) => void;
	onCustomizeItem?: (item: BoardCardItem) => void;
	onUpdateRow: (
		rowId: string,
		patch: Partial<Pick<BoardRow, "label" | "colorKey" | "description">>,
	) => void;
	onMoveRow: (rowId: string, direction: "up" | "down") => void;
	onInsertRow: (targetRowId: string, position: "above" | "below") => void;
	onClearRow: (rowId: string) => void;
	onDeleteRow: (rowId: string) => void;
}

export const TierRow: React.FC<TierRowProps> = ({
	row,
	rowIndex,
	totalRows,
	allRows,
	itemsById,
	settings,
	selectedIds,
	selectedCount,
	activeGroupDragSet,
	activeId,
	lockedHeight,
	reducedMotion,
	onCardClick,
	onHoverChange,
	onFocusCard,
	onMoveTo,
	onMoveSelectedToRow,
	onCustomizeItem,
	onUpdateRow,
	onMoveRow,
	onInsertRow,
	onClearRow,
	onDeleteRow,
}) => {
	const [isEditingLabel, setIsEditingLabel] = useState(false);
	const [tempLabel, setTempLabel] = useState(row.label);
	const [descInput, setDescInput] = useState(row.description ?? "");
	const [settingsOpen, setSettingsOpen] = useState(false);

	useEffect(() => {
		setTempLabel(row.label);
	}, [row.label]);

	useEffect(() => {
		setDescInput(row.description ?? "");
	}, [row.description]);

	const { ref, isDropTarget } = useDroppable({
		id: row.id,
		type: "container",
		accept: "card",
		collisionPriority: CollisionPriority.Low,
	});

	const theme = TIER_COLOR_THEMES[row.colorKey] || TIER_COLOR_THEMES.crimson;
	const lockStyle = getRowLockHeightStyle(lockedHeight);

	const scores = row.itemIds
		.map((id) => itemsById.get(id)?.personal_rating)
		.filter((s): s is number => s !== null && s !== undefined);
	const avgRating =
		settings.show_rating && scores.length > 0
			? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) /
				100
			: null;

	const saveLabel = () => {
		const trimmed = tempLabel.trim();
		if (trimmed && trimmed !== row.label) {
			onUpdateRow(row.id, { label: trimmed });
		} else {
			setTempLabel(row.label);
		}
		setIsEditingLabel(false);
	};

	const handleHeaderClick = () => {
		if (selectedCount > 0) {
			onMoveSelectedToRow(row.id);
			return;
		}
		setIsEditingLabel(true);
	};

	return (
		<div
			ref={ref}
			style={lockStyle}
			data-tierboard-row={row.id}
			className={cn(
				"relative flex flex-col items-stretch rounded-xl border bg-card transition-colors sm:flex-row",
				isDropTarget
					? "border-primary bg-primary/5 ring-2 ring-primary/60"
					: "border-border hover:border-primary/40",
			)}
		>
			<div
				className={cn(
					"flex w-full shrink-0 flex-row items-center justify-between gap-1 rounded-t-xl px-3 py-2.5 select-none sm:w-28 sm:flex-col sm:justify-center sm:rounded-l-xl sm:rounded-tr-none lg:w-32",
					theme.headerBg,
				)}
			>
				{isEditingLabel ? (
					<Input
						value={tempLabel}
						onChange={(e) => setTempLabel(e.target.value)}
						onBlur={saveLabel}
						onKeyDown={(e) => {
							if (e.key === "Enter") saveLabel();
							if (e.key === "Escape") {
								setTempLabel(row.label);
								setIsEditingLabel(false);
							}
						}}
						autoFocus
						maxLength={40}
						aria-label={`Đổi tên hàng ${row.label}`}
						className="h-8 w-full bg-black/30 text-center text-sm font-bold text-white placeholder:text-white/60"
					/>
				) : (
					<Button
						type="button"
						variant="ghost"
						onClick={handleHeaderClick}
						data-tierboard-row-label={row.id}
						title={
							selectedCount > 0
								? `Chuyển ${selectedCount} truyện đang chọn vào hàng ${row.label}`
								: "Nhấn để đổi tên hàng"
						}
						className="h-auto max-w-full whitespace-normal px-1.5 py-1 text-center text-base font-extrabold leading-snug text-inherit hover:bg-black/15 hover:text-inherit"
					>
						<span className="line-clamp-2 break-words">{row.label}</span>
					</Button>
				)}

				<div className="flex items-center gap-1.5 text-xs font-semibold sm:flex-col sm:gap-0.5">
					<span>{row.itemIds.length} bộ</span>
					{avgRating !== null && (
						<span className="inline-flex items-center gap-0.5 font-bold">
							<Star className="size-3 fill-current" aria-hidden="true" />
							{avgRating}
						</span>
					)}
					{selectedCount > 0 && (
						<span className="rounded bg-black/25 px-1.5 py-0.5 text-xs font-semibold text-white">
							Nhấn để chuyển
						</span>
					)}
				</div>
			</div>

			<div
				data-tierboard-row-items={row.id}
				className="flex min-h-28 flex-1 flex-wrap content-start items-start gap-2 p-2.5"
			>
				{row.itemIds.length === 0 ? (
					<div className="flex min-h-24 w-full items-center justify-center rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
						Kéo thả bìa manga vào hàng {row.label} hoặc dùng menu ⋯
					</div>
				) : (
					row.itemIds.map((id, index) => {
						const item = itemsById.get(id);
						if (!item) return null;
						const isSecondary =
							Boolean(activeGroupDragSet?.has(id)) && id !== activeId;
						return (
							<SortableCard
								key={id}
								item={item}
								index={index}
								group={row.id}
								containerItemIds={row.itemIds}
								rows={allRows}
								settings={settings}
								selected={selectedIds.has(id)}
								isSecondaryGroupDrag={isSecondary}
								reducedMotion={reducedMotion}
								onCardClick={onCardClick}
								onHoverChange={onHoverChange}
								onFocusCard={onFocusCard}
								onMoveTo={onMoveTo}
								onCustomize={onCustomizeItem}
							/>
						);
					})
				)}
			</div>

			<div className="flex w-full shrink-0 flex-row items-center justify-end gap-0.5 rounded-b-xl border-t border-border bg-muted/30 p-1 sm:w-11 sm:flex-col sm:justify-center sm:rounded-r-xl sm:rounded-bl-none sm:border-t-0 sm:border-l">
				<Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
					<PopoverTrigger asChild>
						<Button
							type="button"
							size="icon-sm"
							variant="ghost"
							title="Cài đặt hàng"
							aria-label={`Cài đặt hàng ${row.label}`}
						>
							<Settings2 className="size-4" aria-hidden="true" />
						</Button>
					</PopoverTrigger>
					<PopoverContent align="end" className="w-72 space-y-3 p-3">
						<div className="flex items-center justify-between border-b border-border pb-2">
							<span className="text-xs font-bold text-foreground">
								Cài đặt hàng: {row.label}
							</span>
						</div>

						<div className="space-y-1.5">
							<span className="block text-xs font-semibold text-muted-foreground">
								Màu nhận diện
							</span>
							<div className="grid grid-cols-5 gap-1.5">
								{(Object.keys(TIER_COLOR_THEMES) as TierColorKey[]).map(
									(colorKey) => {
										const cTheme = TIER_COLOR_THEMES[colorKey];
										const isSelected = row.colorKey === colorKey;
										return (
											<Button
												key={colorKey}
												type="button"
												size="sm"
												variant="outline"
												title={cTheme.label}
												aria-label={`Màu ${cTheme.label}`}
												onClick={() => onUpdateRow(row.id, { colorKey })}
												className={cn(
													"h-7 px-0 text-xs font-bold",
													cTheme.badgeCls,
													isSelected && "ring-2 ring-primary ring-offset-1",
												)}
											>
												{colorKey.slice(0, 2).toUpperCase()}
											</Button>
										);
									},
								)}
							</div>
						</div>

						<div className="space-y-1">
							<span className="block text-xs font-semibold text-muted-foreground">
								Mô tả tiêu chí
							</span>
							<Textarea
								value={descInput}
								onChange={(e) => setDescInput(e.target.value)}
								onBlur={() =>
									onUpdateRow(row.id, {
										description: descInput.trim() || null,
									})
								}
								rows={2}
								maxLength={250}
								placeholder="Ví dụ: Cực phẩm bắt buộc đọc…"
								className="text-xs"
							/>
						</div>

						<div className="flex flex-col gap-1 border-t border-border pt-2">
							<Button
								type="button"
								size="sm"
								variant="ghost"
								className="justify-start"
								onClick={() => {
									onInsertRow(row.id, "above");
									setSettingsOpen(false);
								}}
							>
								<Plus className="mr-1.5 size-3.5" aria-hidden="true" />
								Chèn hàng lên trên
							</Button>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								className="justify-start"
								onClick={() => {
									onInsertRow(row.id, "below");
									setSettingsOpen(false);
								}}
							>
								<Plus className="mr-1.5 size-3.5" aria-hidden="true" />
								Chèn hàng xuống dưới
							</Button>
						</div>
					</PopoverContent>
				</Popover>

				<Button
					type="button"
					size="icon-sm"
					variant="ghost"
					disabled={rowIndex === 0}
					onClick={() => onMoveRow(row.id, "up")}
					title="Đưa hàng lên"
					aria-label={`Đưa hàng ${row.label} lên`}
				>
					<ArrowUp className="size-4" aria-hidden="true" />
				</Button>
				<Button
					type="button"
					size="icon-sm"
					variant="ghost"
					disabled={rowIndex === totalRows - 1}
					onClick={() => onMoveRow(row.id, "down")}
					title="Đưa hàng xuống"
					aria-label={`Đưa hàng ${row.label} xuống`}
				>
					<ArrowDown className="size-4" aria-hidden="true" />
				</Button>
				<Button
					type="button"
					size="icon-sm"
					variant="ghost"
					disabled={row.itemIds.length === 0}
					onClick={() => onClearRow(row.id)}
					title="Làm trống hàng"
					aria-label={`Làm trống hàng ${row.label}`}
				>
					<Eraser className="size-4" aria-hidden="true" />
				</Button>
				<Button
					type="button"
					size="icon-sm"
					variant="ghost"
					disabled={totalRows <= 1}
					onClick={() => onDeleteRow(row.id)}
					title="Xóa hàng"
					aria-label={`Xóa hàng ${row.label}`}
					className="text-muted-foreground hover:text-destructive"
				>
					<Trash2 className="size-4" aria-hidden="true" />
				</Button>
			</div>
		</div>
	);
};
