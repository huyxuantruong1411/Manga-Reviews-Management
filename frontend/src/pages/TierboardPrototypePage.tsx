import { CollisionPriority } from "@dnd-kit/abstract";
import {
	Accessibility,
	type DragEndEvent,
	type DragOverEvent,
	type DragStartEvent,
	KeyboardSensor,
	PointerActivationConstraints,
	PointerSensor,
} from "@dnd-kit/dom";
import { arrayMove } from "@dnd-kit/helpers";
import { DragDropProvider, DragOverlay, useDroppable } from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import { Layers, Redo2, RotateCcw, Undo2 } from "lucide-react";
import type React from "react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BlurredCover } from "@/components/ui/BlurredCover";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	areContainersEqual,
	buildProtoContainers,
	buildSyntheticItems,
	collapseGroupAtAnchor,
	findContainerId,
	getVisualOrder,
	loadProtoItems,
	PROTO_POOL_ID,
	PROTO_ROWS,
	type ProtoCardItem,
	type ProtoContainers,
	type ProtoRowConfig,
} from "@/features/tierboard/prototype/protoData";
import {
	getProtoCardSizeStyle,
	getProtoOverlayStyle,
} from "@/features/tierboard/prototype/protoStyles";
import { useAppearance } from "@/hooks/useAppearance";
import { useMangaBlur } from "@/hooks/useMangaBlur";
import { cn } from "@/lib/utils";
import { TIER_COLOR_THEMES } from "@/types/tierlist";

interface DragOperationSnapshot {
	operation: {
		canceled: boolean;
		source: {
			id: string | number;
			group?: string | number;
			index?: number;
		} | null;
		target: {
			id: string | number;
			shape?: {
				center: { x: number; y: number };
				boundingRectangle: {
					top: number;
					bottom: number;
					left: number;
					right: number;
				};
			} | null;
		} | null;
		shape?: {
			current: { center: { x: number; y: number } };
		} | null;
		position: {
			current: { x: number; y: number };
		};
	};
}

function moveInFlexWrap(
	containers: ProtoContainers,
	event: DragOperationSnapshot,
): ProtoContainers {
	const { source, target, canceled } = event.operation;
	if (!source || !target || canceled) return containers;

	const sourceId = String(source.id);
	const targetId = String(target.id);
	if (sourceId === targetId) return containers;

	const sourceContainer = findContainerId(containers, sourceId);
	if (!sourceContainer) return containers;

	const isContainerTarget = Object.hasOwn(containers, targetId);
	if (isContainerTarget) {
		const targetList = containers[targetId] ?? [];
		if (
			sourceContainer === targetId &&
			targetList[targetList.length - 1] === sourceId
		) {
			return containers;
		}
		if (sourceContainer === targetId) {
			const fromIdx = targetList.indexOf(sourceId);
			return {
				...containers,
				[targetId]: arrayMove(targetList, fromIdx, targetList.length - 1),
			};
		}
		return {
			...containers,
			[sourceContainer]: containers[sourceContainer].filter(
				(id) => id !== sourceId,
			),
			[targetId]: [...targetList, sourceId],
		};
	}

	const targetContainer = findContainerId(containers, targetId);
	if (!targetContainer) return containers;

	const sourceList = containers[sourceContainer] ?? [];
	const targetList = containers[targetContainer] ?? [];
	const sourceIdx = sourceList.indexOf(sourceId);
	const targetIdx = targetList.indexOf(targetId);
	if (sourceIdx === -1 || targetIdx === -1) return containers;

	if (sourceContainer === targetContainer) {
		const nextList = arrayMove(sourceList, sourceIdx, targetIdx);
		if (nextList === sourceList) return containers;
		return { ...containers, [sourceContainer]: nextList };
	}

	const pos =
		event.operation.shape?.current.center ?? event.operation.position.current;
	let insertAfter = false;
	if (target.shape) {
		const rect = target.shape.boundingRectangle;
		if (pos.y > rect.bottom) {
			insertAfter = true;
		} else if (pos.y < rect.top) {
			insertAfter = false;
		} else {
			insertAfter = Math.round(pos.x) > Math.round(target.shape.center.x);
		}
	}

	const insertIdx = Math.min(
		targetList.length,
		targetIdx + (insertAfter ? 1 : 0),
	);

	return {
		...containers,
		[sourceContainer]: sourceList.filter((id) => id !== sourceId),
		[targetContainer]: [
			...targetList.slice(0, insertIdx),
			sourceId,
			...targetList.slice(insertIdx),
		],
	};
}

interface ProtoCardViewProps {
	item: ProtoCardItem;
	size: "S" | "M" | "L";
	selected?: boolean;
	isPlaceholder?: boolean;
	overlayCount?: number;
	isOverlay?: boolean;
}

const ProtoCardView = memo<ProtoCardViewProps>(
	({ item, size, selected, isPlaceholder, overlayCount, isOverlay }) => {
		const { shouldBlur } = useMangaBlur();
		const blur =
			item.coverCensored ||
			shouldBlur({
				content_rating: item.contentRating,
				tag_ids: item.tagIds,
				cover_censored: item.coverCensored,
			});
		const sizeStyle = getProtoCardSizeStyle(size);

		return (
			<div
				style={sizeStyle}
				data-proto-card-view={item.id}
				title={item.title}
				className={cn(
					"relative aspect-[2/3] shrink-0 select-none overflow-hidden rounded-lg border bg-card",
					isPlaceholder
						? "border-dashed border-primary/60 bg-primary/10 opacity-30"
						: "border-border",
					selected && !isPlaceholder && "ring-2 ring-primary ring-offset-1",
					isOverlay && "shadow-2xl ring-2 ring-primary",
				)}
			>
				{!isPlaceholder && (
					<BlurredCover
						src={item.coverUrl}
						alt={item.title}
						shouldBlur={blur}
						censored={item.coverCensored}
						contentRating={item.contentRating}
						className="h-full w-full object-cover"
					/>
				)}
				{selected && !isPlaceholder && !isOverlay && (
					<div className="pointer-events-none absolute top-1 left-1 flex size-5 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground shadow">
						✓
					</div>
				)}
				{isOverlay && overlayCount && overlayCount > 1 && (
					<Badge className="pointer-events-none absolute -top-1.5 -right-1.5 bg-primary text-primary-foreground shadow-md">
						×{overlayCount}
					</Badge>
				)}
			</div>
		);
	},
);
ProtoCardView.displayName = "ProtoCardView";

interface ProtoSortableCardProps {
	item: ProtoCardItem;
	index: number;
	group: string;
	size: "S" | "M" | "L";
	selected: boolean;
	isSecondaryGroupDrag: boolean;
	reducedMotion: boolean;
	onCardClick: (id: string, group: string, e: React.MouseEvent) => void;
}

const ProtoSortableCard = memo<ProtoSortableCardProps>(
	({
		item,
		index,
		group,
		size,
		selected,
		isSecondaryGroupDrag,
		reducedMotion,
		onCardClick,
	}) => {
		const { ref, isDragSource } = useSortable({
			id: item.id,
			index,
			group,
			type: "card",
			accept: "card",
			transition: reducedMotion
				? null
				: {
						duration: 200,
						easing: "cubic-bezier(0.2, 0, 0, 1)",
						idle: false,
					},
		});

		const showPlaceholder = isDragSource || isSecondaryGroupDrag;

		return (
			// biome-ignore lint/a11y/noStaticElementInteractions: sortable card uses click for multi-selection alongside keyboard sensor
			<div
				ref={ref}
				data-proto-card={item.id}
				data-proto-group={group}
				data-proto-index={index}
				data-selected={selected ? "true" : "false"}
				onClick={(e) => onCardClick(item.id, group, e)}
				onKeyDown={(e) => {
					if (e.key === "Enter") {
						onCardClick(item.id, group, e as unknown as React.MouseEvent);
					}
				}}
				className="shrink-0 cursor-grab select-none rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary active:cursor-grabbing"
			>
				<ProtoCardView
					item={item}
					size={size}
					selected={selected}
					isPlaceholder={showPlaceholder}
				/>
			</div>
		);
	},
);
ProtoSortableCard.displayName = "ProtoSortableCard";

interface ProtoRowProps {
	row: ProtoRowConfig;
	itemIds: string[];
	itemsById: Map<string, ProtoCardItem>;
	size: "S" | "M" | "L";
	selectedIds: ReadonlySet<string>;
	activeGroupDragSet: ReadonlySet<string> | null;
	activeId: string | null;
	lockedHeight: number | undefined;
	reducedMotion: boolean;
	onCardClick: (id: string, group: string, e: React.MouseEvent) => void;
	onLabelClick: (rowId: string) => void;
}

const ProtoRow: React.FC<ProtoRowProps> = ({
	row,
	itemIds,
	itemsById,
	size,
	selectedIds,
	activeGroupDragSet,
	activeId,
	lockedHeight,
	reducedMotion,
	onCardClick,
	onLabelClick,
}) => {
	const { ref, isDropTarget } = useDroppable({
		id: row.id,
		type: "container",
		accept: "card",
		collisionPriority: CollisionPriority.Low,
	});
	const theme = TIER_COLOR_THEMES[row.colorKey];
	const lockStyle = lockedHeight ? { minHeight: lockedHeight } : undefined;

	return (
		<div
			ref={ref}
			style={lockStyle}
			data-proto-row={row.id}
			className={cn(
				"flex flex-col items-stretch rounded-xl border bg-card transition-colors sm:flex-row",
				isDropTarget
					? "border-primary bg-primary/5 ring-2 ring-primary/60"
					: "border-border",
			)}
		>
			<Button
				type="button"
				variant="ghost"
				onClick={() => onLabelClick(row.id)}
				data-proto-row-label={row.id}
				aria-label={`Hàng ${row.label} (${itemIds.length} truyện)`}
				className={cn(
					"flex h-auto w-full shrink-0 flex-row items-center justify-between rounded-t-xl rounded-b-none px-4 py-3 text-base font-extrabold hover:opacity-90 sm:w-28 sm:flex-col sm:justify-center sm:rounded-l-xl sm:rounded-tr-none",
					theme.headerBg,
				)}
			>
				<span>{row.label}</span>
				<span className="text-xs font-semibold opacity-90">
					{itemIds.length}
				</span>
			</Button>

			<div
				data-proto-row-items={row.id}
				className="flex min-h-32 flex-1 flex-wrap content-start items-start gap-2 p-2.5"
			>
				{itemIds.length === 0 ? (
					<div className="flex min-h-24 w-full items-center justify-center rounded-lg border border-dashed border-border text-xs text-muted-foreground">
						Thả bìa truyện vào hàng {row.label}
					</div>
				) : (
					itemIds.map((id, index) => {
						const item = itemsById.get(id);
						if (!item) return null;
						const isSecondary =
							Boolean(activeGroupDragSet?.has(id)) && id !== activeId;
						return (
							<ProtoSortableCard
								key={id}
								item={item}
								index={index}
								group={row.id}
								size={size}
								selected={selectedIds.has(id)}
								isSecondaryGroupDrag={isSecondary}
								reducedMotion={reducedMotion}
								onCardClick={onCardClick}
							/>
						);
					})
				)}
			</div>
		</div>
	);
};

interface ProtoPoolProps {
	itemIds: string[];
	itemsById: Map<string, ProtoCardItem>;
	size: "S" | "M" | "L";
	selectedIds: ReadonlySet<string>;
	activeGroupDragSet: ReadonlySet<string> | null;
	activeId: string | null;
	reducedMotion: boolean;
	onCardClick: (id: string, group: string, e: React.MouseEvent) => void;
}

const ProtoPool: React.FC<ProtoPoolProps> = ({
	itemIds,
	itemsById,
	size,
	selectedIds,
	activeGroupDragSet,
	activeId,
	reducedMotion,
	onCardClick,
}) => {
	const { ref, isDropTarget } = useDroppable({
		id: PROTO_POOL_ID,
		type: "container",
		accept: "card",
		collisionPriority: CollisionPriority.Low,
	});

	return (
		<section
			ref={ref}
			data-proto-row={PROTO_POOL_ID}
			aria-label="Kho thẻ chưa xếp"
			className={cn(
				"sticky bottom-2 z-20 rounded-xl border bg-card/95 shadow-xl backdrop-blur-sm transition-colors",
				isDropTarget
					? "border-primary ring-2 ring-primary/60"
					: "border-border",
			)}
		>
			<div className="flex items-center justify-between border-b border-border px-3 py-2">
				<span className="text-sm font-bold text-foreground">
					Chưa xếp ({itemIds.length})
				</span>
				<span className="text-xs text-muted-foreground">
					Click / Ctrl+Click / Shift+Click chọn nhiều · Cảm ứng nhấn giữ 200ms
				</span>
			</div>
			<div
				data-proto-row-items={PROTO_POOL_ID}
				className="flex max-h-60 min-h-28 flex-wrap content-start items-start gap-2 overflow-y-auto p-2.5"
			>
				{itemIds.map((id, index) => {
					const item = itemsById.get(id);
					if (!item) return null;
					const isSecondary =
						Boolean(activeGroupDragSet?.has(id)) && id !== activeId;
					return (
						<ProtoSortableCard
							key={id}
							item={item}
							index={index}
							group={PROTO_POOL_ID}
							size={size}
							selected={selectedIds.has(id)}
							isSecondaryGroupDrag={isSecondary}
							reducedMotion={reducedMotion}
							onCardClick={onCardClick}
						/>
					);
				})}
			</div>
		</section>
	);
};

export const TierboardPrototypePage: React.FC = () => {
	const { resolvedMotion } = useAppearance();
	const reducedMotion = resolvedMotion !== "full";

	const [targetCount, setTargetCount] = useState<200 | 300>(200);
	const [cardSize, setCardSize] = useState<"S" | "M" | "L">("M");
	const [realCount, setRealCount] = useState(0);
	const [items, setItems] = useState<ProtoCardItem[]>(() =>
		buildSyntheticItems(200),
	);
	const [committed, setCommitted] = useState<ProtoContainers>(() =>
		buildProtoContainers(buildSyntheticItems(200)),
	);
	const [preview, setPreview] = useState<ProtoContainers>(committed);
	const [history, setHistory] = useState<ProtoContainers[]>([committed]);
	const [historyIndex, setHistoryIndex] = useState(0);
	const [commitCount, setCommitCount] = useState(0);
	const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
	const [activeId, setActiveId] = useState<string | null>(null);
	const [dragGroupIds, setDragGroupIds] = useState<string[]>([]);
	const [lockedRowHeights, setLockedRowHeights] = useState<
		Record<string, number>
	>({});

	const anchorRef = useRef<string | null>(null);
	const snapshotRef = useRef<ProtoContainers>(committed);
	const previewRef = useRef<ProtoContainers>(committed);
	previewRef.current = preview;
	const dragGroupRef = useRef<string[]>([]);

	useEffect(() => {
		let cancelled = false;
		loadProtoItems(targetCount).then(({ items: loaded, realCount: rc }) => {
			if (cancelled) return;
			const nextContainers = buildProtoContainers(loaded);
			setItems(loaded);
			setRealCount(rc);
			setCommitted(nextContainers);
			setPreview(nextContainers);
			setHistory([nextContainers]);
			setHistoryIndex(0);
			setCommitCount(0);
			setSelectedIds(new Set());
		});
		return () => {
			cancelled = true;
		};
	}, [targetCount]);

	const itemsById = useMemo(() => {
		const map = new Map<string, ProtoCardItem>();
		for (const item of items) map.set(item.id, item);
		return map;
	}, [items]);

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
		() => (defaults: Array<any>) => [
			...defaults.filter(
				(plugin) =>
					plugin !== Accessibility &&
					(typeof plugin !== "object" || plugin.plugin !== Accessibility),
			),
			Accessibility.configure({
				announcements: {
					dragstart(event: DragStartEvent) {
						const title =
							itemsById.get(String(event.operation.source?.id ?? ""))?.title ??
							"thẻ";
						return `Đã nhặt ${title}`;
					},
					dragover(event: DragOverEvent) {
						const srcTitle =
							itemsById.get(String(event.operation.source?.id ?? ""))?.title ??
							"thẻ";
						const targetId = String(event.operation.target?.id ?? "");
						const row = PROTO_ROWS.find((r) => r.id === targetId);
						const where =
							row?.label ??
							(targetId === PROTO_POOL_ID
								? "Chưa xếp"
								: (itemsById.get(targetId)?.title ?? targetId));
						return `Đang kéo ${srcTitle} qua ${where}`;
					},
					dragend(event: DragEndEvent) {
						if (event.canceled) return "Đã hủy kéo thả";
						const srcTitle =
							itemsById.get(String(event.operation.source?.id ?? ""))?.title ??
							"thẻ";
						return `Đã thả ${srcTitle}`;
					},
				},
			}),
		],
		[itemsById],
	);

	const commitState = useCallback(
		(next: ProtoContainers) => {
			setCommitted(next);
			setPreview(next);
			setHistory((prev) => {
				const trimmed = prev.slice(0, historyIndex + 1);
				return [...trimmed, next].slice(-100);
			});
			setHistoryIndex((idx) => Math.min(idx + 1, 99));
			setCommitCount((c) => c + 1);
		},
		[historyIndex],
	);

	const handleCardClick = useCallback(
		(id: string, group: string, e: React.MouseEvent) => {
			if (e.shiftKey && anchorRef.current) {
				const list = previewRef.current[group] ?? [];
				const from = list.indexOf(anchorRef.current);
				const to = list.indexOf(id);
				if (from !== -1 && to !== -1) {
					const [start, end] = from < to ? [from, to] : [to, from];
					setSelectedIds(new Set(list.slice(start, end + 1)));
					return;
				}
			}
			if (e.ctrlKey || e.metaKey) {
				setSelectedIds((prev) => {
					const next = new Set(prev);
					if (next.has(id)) next.delete(id);
					else next.add(id);
					return next;
				});
				anchorRef.current = id;
				return;
			}
			anchorRef.current = id;
			setSelectedIds((prev) =>
				prev.size === 1 && prev.has(id) ? new Set() : new Set([id]),
			);
		},
		[],
	);

	const handleLabelClick = useCallback(
		(rowId: string) => {
			if (selectedIds.size === 0) return;
			const order = getVisualOrder(committed);
			const moving = order.filter((id) => selectedIds.has(id));
			if (moving.length === 0) return;
			const movingSet = new Set(moving);
			const next: ProtoContainers = {};
			for (const key of [...PROTO_ROWS.map((r) => r.id), PROTO_POOL_ID]) {
				const remaining = (committed[key] ?? []).filter(
					(id) => !movingSet.has(id),
				);
				next[key] = key === rowId ? [...remaining, ...moving] : remaining;
			}
			if (!areContainersEqual(next, committed)) {
				commitState(next);
			}
			setSelectedIds(new Set());
		},
		[committed, commitState, selectedIds],
	);

	const handleUndo = useCallback(() => {
		setHistoryIndex((idx) => {
			if (idx <= 0) return idx;
			const target = history[idx - 1];
			setCommitted(target);
			setPreview(target);
			return idx - 1;
		});
	}, [history]);

	const handleRedo = useCallback(() => {
		setHistoryIndex((idx) => {
			if (idx >= history.length - 1) return idx;
			const target = history[idx + 1];
			setCommitted(target);
			setPreview(target);
			return idx + 1;
		});
	}, [history]);

	const handleReset = useCallback(() => {
		const initial = buildProtoContainers(items);
		setCommitted(initial);
		setPreview(initial);
		setHistory([initial]);
		setHistoryIndex(0);
		setCommitCount(0);
		setSelectedIds(new Set());
	}, [items]);

	const activeGroupDragSet = useMemo(
		() => (dragGroupIds.length > 1 ? new Set(dragGroupIds) : null),
		[dragGroupIds],
	);

	const overlayStyle = useMemo(
		() => getProtoOverlayStyle(reducedMotion),
		[reducedMotion],
	);

	return (
		<div className="mx-auto max-w-7xl space-y-4 px-3 py-4 sm:px-6">
			<header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
				<div className="flex items-center gap-2.5">
					<Layers className="size-5 text-primary" aria-hidden="true" />
					<div>
						<h1 className="text-lg font-bold text-foreground">
							Prototype kéo thả Tierlist (WP0)
						</h1>
						<p className="text-xs text-muted-foreground">
							@dnd-kit/react 0.5.4 · {items.length} thẻ ({realCount} bìa thật) ·
							Đã chọn: {selectedIds.size}
						</p>
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<Badge variant="secondary" data-testid="proto-commits">
						Commits: {commitCount}
					</Badge>
					<div className="flex items-center gap-1 rounded-lg border border-border p-0.5">
						<Button
							type="button"
							size="sm"
							variant={targetCount === 200 ? "default" : "ghost"}
							onClick={() => setTargetCount(200)}
						>
							200
						</Button>
						<Button
							type="button"
							size="sm"
							variant={targetCount === 300 ? "default" : "ghost"}
							onClick={() => setTargetCount(300)}
						>
							300
						</Button>
					</div>
					<div className="flex items-center gap-1 rounded-lg border border-border p-0.5">
						{(["S", "M", "L"] as const).map((sz) => (
							<Button
								key={sz}
								type="button"
								size="sm"
								variant={cardSize === sz ? "default" : "ghost"}
								onClick={() => setCardSize(sz)}
							>
								{sz}
							</Button>
						))}
					</div>
					<Button
						type="button"
						size="icon-sm"
						variant="outline"
						aria-label="Hoàn tác"
						disabled={historyIndex <= 0}
						onClick={handleUndo}
					>
						<Undo2 className="size-4" />
					</Button>
					<Button
						type="button"
						size="icon-sm"
						variant="outline"
						aria-label="Làm lại"
						disabled={historyIndex >= history.length - 1}
						onClick={handleRedo}
					>
						<Redo2 className="size-4" />
					</Button>
					<Button
						type="button"
						size="sm"
						variant="outline"
						onClick={handleReset}
					>
						<RotateCcw className="mr-1.5 size-3.5" />
						Đặt lại
					</Button>
				</div>
			</header>

			<DragDropProvider
				sensors={sensors}
				plugins={plugins}
				onDragStart={(event) => {
					const srcId = String(event.operation.source?.id ?? "");
					snapshotRef.current = committed;
					const heights: Record<string, number> = {};
					for (const row of PROTO_ROWS) {
						const el = document.querySelector(`[data-proto-row="${row.id}"]`);
						if (el) heights[row.id] = el.getBoundingClientRect().height;
					}
					setLockedRowHeights(heights);
					setActiveId(srcId);
					if (selectedIds.has(srcId) && selectedIds.size > 1) {
						const ordered = getVisualOrder(committed).filter((id) =>
							selectedIds.has(id),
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
						const next = moveInFlexWrap(
							prev,
							event as unknown as DragOperationSnapshot,
						);
						return areContainersEqual(prev, next) ? prev : next;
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

					const finalState =
						groupIds.length > 1
							? collapseGroupAtAnchor(currentPreview, snapshot, srcId, groupIds)
							: currentPreview;

					if (!areContainersEqual(finalState, snapshot)) {
						commitState(finalState);
						if (groupIds.length > 1) setSelectedIds(new Set());
					} else {
						setPreview(snapshot);
					}
				}}
			>
				<div className="space-y-2.5 select-none">
					{PROTO_ROWS.map((row) => (
						<ProtoRow
							key={row.id}
							row={row}
							itemIds={preview[row.id] ?? []}
							itemsById={itemsById}
							size={cardSize}
							selectedIds={selectedIds}
							activeGroupDragSet={activeGroupDragSet}
							activeId={activeId}
							lockedHeight={lockedRowHeights[row.id]}
							reducedMotion={reducedMotion}
							onCardClick={handleCardClick}
							onLabelClick={handleLabelClick}
						/>
					))}
				</div>

				<ProtoPool
					itemIds={preview[PROTO_POOL_ID] ?? []}
					itemsById={itemsById}
					size={cardSize}
					selectedIds={selectedIds}
					activeGroupDragSet={activeGroupDragSet}
					activeId={activeId}
					reducedMotion={reducedMotion}
					onCardClick={handleCardClick}
				/>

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
							<ProtoCardView
								item={item}
								size={cardSize}
								isOverlay
								overlayCount={dragGroupIds.length}
							/>
						);
					}}
				</DragOverlay>
			</DragDropProvider>
		</div>
	);
};

export default TierboardPrototypePage;
