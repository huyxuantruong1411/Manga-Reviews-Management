import {
	Accessibility,
	type DragEndEvent,
	type DragOverEvent,
	type DragStartEvent,
	KeyboardSensor,
	PointerActivationConstraints,
	PointerSensor,
} from "@dnd-kit/dom";
import { DragDropProvider, DragOverlay } from "@dnd-kit/react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAppearance } from "@/hooks/useAppearance";
import { useRegisterShortcuts, useShortcutScope } from "@/hooks/useShortcuts";
import type { Shortcut } from "@/lib/shortcuts/registry";
import type { CardSize } from "@/types/tierlist";
import { getOverlayStyle } from "./boardStyles";
import { CardView } from "./CardView";
import {
	collapseDraggedGroup,
	type FlexWrapDragEvent,
	resolveFlexWrapDragMove,
} from "./dndMove";
import {
	addRow,
	areBoardStatesEqual,
	type BoardRow,
	type BoardState,
	type ContainerId,
	clearRow,
	EXCLUDED_CONTAINER_ID,
	getVisualOrderIds,
	moveItems,
	moveRow,
	POOL_CONTAINER_ID,
	removeRow,
	updateRow,
} from "./model";
import { PoolDock } from "./PoolDock";
import { TierRow } from "./TierRow";
import type { BoardCardItem, BoardViewSettings } from "./types";
import { useSelection } from "./useSelection";

export interface TierBoardProps {
	board: BoardState;
	itemsById: ReadonlyMap<string, BoardCardItem>;
	settings: BoardViewSettings;
	onCommitBoard: (nextBoard: BoardState) => void;
	onUndo?: () => void;
	onRedo?: () => void;
	canUndo?: boolean;
	canRedo?: boolean;
	onCustomizeItem?: (item: BoardCardItem) => void;
	onCardSizeChange?: (size: CardSize) => void;
	hasLastRead?: boolean;
	poolExtraFilters?: React.ReactNode;
	poolItemPredicate?: (item: BoardCardItem) => boolean;
	shortcutsActive?: boolean;
}

export const TierBoard: React.FC<TierBoardProps> = ({
	board,
	itemsById,
	settings,
	onCommitBoard,
	onUndo,
	onRedo,
	canUndo = false,
	canRedo = false,
	onCustomizeItem,
	onCardSizeChange,
	hasLastRead = false,
	poolExtraFilters,
	poolItemPredicate,
	shortcutsActive = true,
}) => {
	const { resolvedMotion } = useAppearance();
	const reducedMotion = resolvedMotion !== "full";

	const [preview, setPreview] = useState<BoardState>(board);
	const [activeId, setActiveId] = useState<string | null>(null);
	const [dragGroupIds, setDragGroupIds] = useState<string[]>([]);
	const [lockedRowHeights, setLockedRowHeights] = useState<
		Record<string, number>
	>({});

	const snapshotRef = useRef<BoardState>(board);
	const previewRef = useRef<BoardState>(board);
	previewRef.current = preview;
	const dragGroupRef = useRef<string[]>([]);
	const hoveredIdRef = useRef<string | null>(null);
	const focusedIdRef = useRef<string | null>(null);

	const selection = useSelection();

	// Keep preview synchronized with committed board when not actively dragging
	useEffect(() => {
		if (!activeId) {
			setPreview(board);
			previewRef.current = board;
		}
	}, [board, activeId]);

	const focusCardById = useCallback((mangaId: string) => {
		requestAnimationFrame(() => {
			const el = document.querySelector<HTMLElement>(
				`[data-tierboard-card-id="${CSS.escape(mangaId)}"]`,
			);
			el?.focus();
		});
	}, []);

	const getShortcutTargetIds = useCallback((): string[] => {
		if (selection.selectedIds.size > 0) {
			return getVisualOrderIds(board).filter((id) =>
				selection.selectedIds.has(id),
			);
		}
		if (hoveredIdRef.current) return [hoveredIdRef.current];
		if (focusedIdRef.current) return [focusedIdRef.current];
		return [];
	}, [board, selection.selectedIds]);

	const handleMoveTo = useCallback(
		(mangaId: string, targetContainer: ContainerId) => {
			const next = moveItems(board, [mangaId], targetContainer);
			if (next !== board) {
				onCommitBoard(next);
				focusCardById(mangaId);
			}
		},
		[board, onCommitBoard, focusCardById],
	);

	const handleMoveSelectedToRow = useCallback(
		(rowId: string) => {
			if (selection.selectedIds.size === 0) return;
			const moving = Array.from(selection.selectedIds);
			const next = moveItems(board, moving, rowId);
			if (next !== board) {
				onCommitBoard(next);
			}
			selection.clearSelection();
		},
		[board, onCommitBoard, selection],
	);

	const handleUpdateRow = useCallback(
		(
			rowId: string,
			patch: Partial<Pick<BoardRow, "label" | "colorKey" | "description">>,
		) => {
			const next = updateRow(board, rowId, patch);
			if (next !== board) onCommitBoard(next);
		},
		[board, onCommitBoard],
	);

	const handleMoveRow = useCallback(
		(rowId: string, direction: "up" | "down") => {
			const next = moveRow(board, rowId, direction);
			if (next !== board) onCommitBoard(next);
		},
		[board, onCommitBoard],
	);

	const handleInsertRow = useCallback(
		(targetRowId: string, position: "above" | "below") => {
			const next = addRow(
				board,
				{
					id: `row-${Date.now()}`,
					label: "MỚI",
					colorKey: "cyan",
					description: null,
				},
				{ targetRowId, position },
			);
			if (next !== board) onCommitBoard(next);
		},
		[board, onCommitBoard],
	);

	const handleClearRow = useCallback(
		(rowId: string) => {
			const next = clearRow(board, rowId);
			if (next !== board) onCommitBoard(next);
		},
		[board, onCommitBoard],
	);

	const handleDeleteRow = useCallback(
		(rowId: string) => {
			const next = removeRow(board, rowId);
			if (next !== board) onCommitBoard(next);
		},
		[board, onCommitBoard],
	);

	// Register tierboard keyboard shortcuts respecting singleKeyShortcuts & editable guard
	useShortcutScope("tierboard", shortcutsActive);
	const shortcutItems = useMemo<Shortcut[]>(() => {
		const list: Shortcut[] = [];
		for (let i = 1; i <= 9; i += 1) {
			const row = board.rows[i - 1];
			list.push({
				id: `tierboard-move-row-${i}`,
				scope: "tierboard",
				keys: String(i),
				label: row
					? `Chuyển thẻ tới hàng ${row.label}`
					: `Chuyển thẻ tới hàng ${i}`,
				group: "Trang này",
				writesData: true,
				enabled: Boolean(row),
				handler: (e) => {
					if (!row) return;
					const ids = getShortcutTargetIds();
					if (ids.length === 0) return;
					e.preventDefault();
					const next = moveItems(board, ids, row.id);
					if (next !== board) {
						onCommitBoard(next);
						if (selection.selectedIds.size > 0) selection.clearSelection();
						focusCardById(ids[0]);
					}
				},
			});
		}
		list.push(
			{
				id: "tierboard-move-pool",
				scope: "tierboard",
				keys: "0",
				label: "Trả thẻ về kho Chưa xếp",
				group: "Trang này",
				writesData: true,
				handler: (e) => {
					const ids = getShortcutTargetIds();
					if (ids.length === 0) return;
					e.preventDefault();
					const next = moveItems(board, ids, POOL_CONTAINER_ID);
					if (next !== board) {
						onCommitBoard(next);
						if (selection.selectedIds.size > 0) selection.clearSelection();
						focusCardById(ids[0]);
					}
				},
			},
			{
				id: "tierboard-exclude",
				scope: "tierboard",
				keys: "x",
				label: "Ẩn thẻ khỏi bảng",
				group: "Trang này",
				writesData: true,
				handler: (e) => {
					const ids = getShortcutTargetIds();
					if (ids.length === 0) return;
					e.preventDefault();
					const next = moveItems(board, ids, EXCLUDED_CONTAINER_ID);
					if (next !== board) {
						onCommitBoard(next);
						if (selection.selectedIds.size > 0) selection.clearSelection();
					}
				},
			},
			{
				id: "tierboard-clear-selection",
				scope: "tierboard",
				keys: "escape",
				label: "Bỏ chọn các thẻ đang chọn",
				group: "Trang này",
				enabled: selection.selectedIds.size > 0 && !activeId,
				handler: (e) => {
					if (selection.selectedIds.size === 0 || activeId) return;
					e.preventDefault();
					selection.clearSelection();
				},
			},
		);
		if (onUndo) {
			list.push({
				id: "tierboard-undo",
				scope: "tierboard",
				keys: "mod+z",
				label: "Hoàn tác thao tác bảng",
				group: "Trang này",
				writesData: true,
				enabled: canUndo,
				handler: (e) => {
					e.preventDefault();
					onUndo();
				},
			});
		}
		if (onRedo) {
			list.push({
				id: "tierboard-redo",
				scope: "tierboard",
				keys: "mod+shift+z",
				label: "Làm lại thao tác bảng",
				group: "Trang này",
				writesData: true,
				enabled: canRedo,
				handler: (e) => {
					e.preventDefault();
					onRedo();
				},
			});
		}
		return list;
	}, [
		activeId,
		board,
		canRedo,
		canUndo,
		focusCardById,
		getShortcutTargetIds,
		onCommitBoard,
		onRedo,
		onUndo,
		selection,
	]);
	useRegisterShortcuts(shortcutItems, shortcutsActive);

	const sensors = useMemo(
		() => [
			PointerSensor.configure({
				activationConstraints: (event) => {
					if (event.pointerType === "touch") {
						return [
							new PointerActivationConstraints.Delay({
								value: 200,
								tolerance: 8,
							}),
						];
					}
					return [new PointerActivationConstraints.Distance({ value: 4 })];
				},
			}),
			KeyboardSensor,
		],
		[],
	);

	const plugins = useMemo(
		() => (defaults: Array<typeof Accessibility | object>) => [
			...defaults.filter(
				(plugin) =>
					plugin !== Accessibility &&
					(typeof plugin !== "object" ||
						!("plugin" in plugin) ||
						(plugin as { plugin: unknown }).plugin !== Accessibility),
			),
			Accessibility.configure({
				announcements: {
					dragstart(event: DragStartEvent) {
						const title =
							itemsById.get(String(event.operation.source?.id ?? ""))?.title ??
							"truyện";
						return `Đã nhặt ${title}`;
					},
					dragover(event: DragOverEvent) {
						const srcTitle =
							itemsById.get(String(event.operation.source?.id ?? ""))?.title ??
							"truyện";
						const targetId = String(event.operation.target?.id ?? "");
						const targetRow = board.rows.find((r) => r.id === targetId);
						const destination =
							targetRow?.label ??
							(targetId === POOL_CONTAINER_ID
								? "Chưa xếp"
								: targetId === EXCLUDED_CONTAINER_ID
									? "Đã ẩn"
									: (itemsById.get(targetId)?.title ?? "vị trí mới"));
						return `Đang kéo ${srcTitle} qua ${destination}`;
					},
					dragend(event: DragEndEvent) {
						if (event.canceled) return "Đã hủy kéo thả";
						const srcTitle =
							itemsById.get(String(event.operation.source?.id ?? ""))?.title ??
							"truyện";
						const targetId = String(event.operation.target?.id ?? "");
						const targetRow = board.rows.find((r) => r.id === targetId);
						const destination =
							targetRow?.label ??
							(targetId === POOL_CONTAINER_ID
								? "Chưa xếp"
								: targetId === EXCLUDED_CONTAINER_ID
									? "Đã ẩn"
									: "vị trí mới");
						return `Đã thả ${srcTitle} vào ${destination}`;
					},
				},
			}),
		],
		[board.rows, itemsById],
	);

	const activeGroupDragSet = useMemo(
		() => (dragGroupIds.length > 1 ? new Set(dragGroupIds) : null),
		[dragGroupIds],
	);
	const overlayStyle = useMemo(
		() => getOverlayStyle(reducedMotion),
		[reducedMotion],
	);

	const handleHoverChange = useCallback((id: string | null) => {
		hoveredIdRef.current = id;
	}, []);
	const handleFocusCard = useCallback((id: string) => {
		focusedIdRef.current = id;
	}, []);

	return (
		<DragDropProvider
			sensors={sensors}
			plugins={plugins as never}
			onDragStart={(event) => {
				const srcId = String(event.operation.source?.id ?? "");
				snapshotRef.current = board;
				const heights: Record<string, number> = {};
				for (const row of board.rows) {
					const el = document.querySelector(
						`[data-tierboard-row="${CSS.escape(row.id)}"]`,
					);
					if (el) heights[row.id] = el.getBoundingClientRect().height;
				}
				setLockedRowHeights(heights);
				setActiveId(srcId);
				if (
					selection.selectedIds.has(srcId) &&
					selection.selectedIds.size > 1
				) {
					const ordered = getVisualOrderIds(board).filter((id) =>
						selection.selectedIds.has(id),
					);
					dragGroupRef.current = ordered;
					setDragGroupIds(ordered);
				} else {
					dragGroupRef.current = [];
					setDragGroupIds([]);
				}
			}}
			onDragOver={(event) => {
				setPreview((prev) => {
					const next = resolveFlexWrapDragMove(
						prev,
						event as unknown as FlexWrapDragEvent,
					);
					return areBoardStatesEqual(prev, next) ? prev : next;
				});
			}}
			onDragEnd={(event) => {
				const snapshot = snapshotRef.current;
				const currentPreview = previewRef.current;
				const srcId = String(event.operation.source?.id ?? "");
				const groupIds = dragGroupRef.current;

				setActiveId(null);
				setLockedRowHeights({});
				setDragGroupIds([]);
				dragGroupRef.current = [];

				if (event.canceled || !event.operation.target) {
					setPreview(snapshot);
					return;
				}

				const finalBoard =
					groupIds.length > 1
						? collapseDraggedGroup(currentPreview, snapshot, srcId, groupIds)
						: currentPreview;

				if (!areBoardStatesEqual(finalBoard, snapshot)) {
					setPreview(finalBoard);
					onCommitBoard(finalBoard);
					if (groupIds.length > 1) {
						selection.clearSelection();
					}
				} else {
					setPreview(snapshot);
				}
			}}
		>
			<div className="space-y-3">
				<div className="select-none space-y-2.5">
					{preview.rows.map((row, index) => (
						<TierRow
							key={row.id}
							row={row}
							rowIndex={index}
							totalRows={preview.rows.length}
							allRows={preview.rows}
							itemsById={itemsById}
							settings={settings}
							selectedIds={selection.selectedIds}
							selectedCount={selection.selectedIds.size}
							activeGroupDragSet={activeGroupDragSet}
							activeId={activeId}
							lockedHeight={lockedRowHeights[row.id]}
							reducedMotion={reducedMotion}
							onCardClick={selection.handleCardClick}
							onHoverChange={handleHoverChange}
							onFocusCard={handleFocusCard}
							onMoveTo={handleMoveTo}
							onMoveSelectedToRow={handleMoveSelectedToRow}
							onCustomizeItem={onCustomizeItem}
							onUpdateRow={handleUpdateRow}
							onMoveRow={handleMoveRow}
							onInsertRow={handleInsertRow}
							onClearRow={handleClearRow}
							onDeleteRow={handleDeleteRow}
						/>
					))}
				</div>

				<PoolDock
					poolIds={preview.poolIds}
					excludedIds={preview.excludedIds}
					rows={preview.rows}
					itemsById={itemsById}
					settings={settings}
					selectedIds={selection.selectedIds}
					activeGroupDragSet={activeGroupDragSet}
					activeId={activeId}
					reducedMotion={reducedMotion}
					hasLastRead={hasLastRead}
					extraFilters={poolExtraFilters}
					itemPredicate={poolItemPredicate}
					onCardSizeChange={onCardSizeChange}
					onCardClick={selection.handleCardClick}
					onHoverChange={handleHoverChange}
					onFocusCard={handleFocusCard}
					onMoveTo={handleMoveTo}
					onCustomizeItem={onCustomizeItem}
				/>
			</div>

			<DragOverlay
				style={overlayStyle}
				dropAnimation={
					reducedMotion
						? null
						: { duration: 180, easing: "cubic-bezier(0.2, 0, 0, 1)" }
				}
			>
				{(source) => {
					const item = itemsById.get(String(source.id));
					if (!item) return null;
					return (
						<CardView
							item={item}
							size={settings.card_size}
							aspectRatio={settings.card_aspect}
							showTitle={settings.show_title}
							showRating={settings.show_rating}
							showRoleBadge={settings.show_role_badge}
							isOverlay
							overlayCount={dragGroupIds.length}
						/>
					);
				}}
			</DragOverlay>
		</DragDropProvider>
	);
};
