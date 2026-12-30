import { CollisionPriority } from "@dnd-kit/abstract";
import { useDroppable } from "@dnd-kit/react";
import {
	ChevronDown,
	ChevronUp,
	GripHorizontal,
	Search,
	Undo2,
} from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { CardSize } from "@/types/tierlist";
import { getPoolBodyHeightStyle } from "./boardStyles";
import {
	type BoardRow,
	type ContainerId,
	EXCLUDED_CONTAINER_ID,
	POOL_CONTAINER_ID,
} from "./model";
import { SortableCard } from "./SortableCard";
import type { BoardCardItem, BoardViewSettings, PoolSortMode } from "./types";

const BATCH_SIZE = 500;
const MIN_POOL_HEIGHT = 140;
const MAX_POOL_HEIGHT = 520;
const DEFAULT_POOL_HEIGHT = 230;

interface PoolDockProps {
	poolIds: readonly string[];
	excludedIds: readonly string[];
	rows: readonly BoardRow[];
	itemsById: ReadonlyMap<string, BoardCardItem>;
	settings: BoardViewSettings;
	selectedIds: ReadonlySet<string>;
	activeGroupDragSet: ReadonlySet<string> | null;
	activeId: string | null;
	reducedMotion: boolean;
	hasLastRead?: boolean;
	extraFilters?: React.ReactNode;
	itemPredicate?: (item: BoardCardItem) => boolean;
	onCardSizeChange?: (size: CardSize) => void;
	onCardClick: (
		id: string,
		containerItemIds: readonly string[],
		event: React.MouseEvent,
	) => void;
	onHoverChange: (id: string | null) => void;
	onFocusCard: (id: string) => void;
	onMoveTo: (mangaId: string, targetContainer: ContainerId) => void;
	onCustomizeItem?: (item: BoardCardItem) => void;
}

export const PoolDock: React.FC<PoolDockProps> = ({
	poolIds,
	excludedIds,
	rows,
	itemsById,
	settings,
	selectedIds,
	activeGroupDragSet,
	activeId,
	reducedMotion,
	hasLastRead = false,
	extraFilters,
	itemPredicate,
	onCardSizeChange,
	onCardClick,
	onHoverChange,
	onFocusCard,
	onMoveTo,
	onCustomizeItem,
}) => {
	const [activeTab, setActiveTab] = useState<"pool" | "excluded">("pool");
	const [searchQuery, setSearchQuery] = useState("");
	const [sortMode, setSortMode] = useState<PoolSortMode>(
		hasLastRead ? "last_read" : "rating",
	);
	const [collapsed, setCollapsed] = useState(false);
	const [dockHeight, setDockHeight] = useState(DEFAULT_POOL_HEIGHT);
	const [visibleLimit, setVisibleLimit] = useState(BATCH_SIZE);
	const resizingRef = useRef<{ startY: number; startHeight: number } | null>(
		null,
	);

	const activeContainerId =
		activeTab === "pool" ? POOL_CONTAINER_ID : EXCLUDED_CONTAINER_ID;

	const { ref: poolDropRef, isDropTarget } = useDroppable({
		id: activeContainerId,
		type: "container",
		accept: "card",
		collisionPriority: CollisionPriority.Low,
	});

	useEffect(() => {
		const onMove = (e: PointerEvent) => {
			if (!resizingRef.current) return;
			const delta = resizingRef.current.startY - e.clientY;
			const next = Math.min(
				MAX_POOL_HEIGHT,
				Math.max(MIN_POOL_HEIGHT, resizingRef.current.startHeight + delta),
			);
			setDockHeight(next);
		};
		const onUp = () => {
			resizingRef.current = null;
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
		return () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
		};
	}, []);

	const filteredIds = useMemo(() => {
		const base = activeTab === "pool" ? poolIds : excludedIds;
		const q = searchQuery.trim().toLowerCase();
		const filtered = base.filter((id) => {
			const item = itemsById.get(id);
			if (!item) return false;
			if (q && !item.title.toLowerCase().includes(q)) return false;
			if (activeTab === "pool" && itemPredicate && !itemPredicate(item)) {
				return false;
			}
			return true;
		});

		return [...filtered].sort((a, b) => {
			const ia = itemsById.get(a);
			const ib = itemsById.get(b);
			if (!ia || !ib) return 0;
			if (sortMode === "last_read") {
				const ta = ia.last_read_at ? Date.parse(ia.last_read_at) : 0;
				const tb = ib.last_read_at ? Date.parse(ib.last_read_at) : 0;
				return tb - ta;
			}
			if (sortMode === "rating") {
				return (ib.personal_rating ?? -1) - (ia.personal_rating ?? -1);
			}
			if (sortMode === "year") {
				const ya = Number.parseInt(String(ia.year || 0), 10) || 0;
				const yb = Number.parseInt(String(ib.year || 0), 10) || 0;
				return yb - ya;
			}
			return ia.title.localeCompare(ib.title, "vi");
		});
	}, [
		activeTab,
		poolIds,
		excludedIds,
		searchQuery,
		itemsById,
		itemPredicate,
		sortMode,
	]);

	const visibleIds = filteredIds.slice(0, visibleLimit);
	const remainingCount = filteredIds.length - visibleIds.length;
	const bodyStyle = getPoolBodyHeightStyle(dockHeight);

	return (
		<section
			ref={poolDropRef}
			data-tierboard-row={activeContainerId}
			aria-label={
				activeTab === "pool" ? "Kho truyện chưa xếp" : "Danh sách đã ẩn"
			}
			className={cn(
				"sticky bottom-2 z-30 rounded-xl border bg-card/95 shadow-xl backdrop-blur-sm transition-colors",
				isDropTarget
					? "border-primary ring-2 ring-primary/60"
					: "border-border",
			)}
		>
			{/* Resize handle */}
			{!collapsed && (
				<div
					role="separator"
					aria-orientation="horizontal"
					aria-label="Kéo để đổi chiều cao kho truyện"
					aria-valuemin={MIN_POOL_HEIGHT}
					aria-valuemax={MAX_POOL_HEIGHT}
					aria-valuenow={Math.round(dockHeight)}
					tabIndex={0}
					onPointerDown={(e) => {
						resizingRef.current = {
							startY: e.clientY,
							startHeight: dockHeight,
						};
					}}
					onKeyDown={(e) => {
						if (e.key === "ArrowUp") {
							e.preventDefault();
							setDockHeight((h) => Math.min(MAX_POOL_HEIGHT, h + 24));
						} else if (e.key === "ArrowDown") {
							e.preventDefault();
							setDockHeight((h) => Math.max(MIN_POOL_HEIGHT, h - 24));
						}
					}}
					className="flex h-4 cursor-row-resize items-center justify-center rounded-t-xl border-b border-border/60 text-muted-foreground hover:bg-muted/60"
				>
					<GripHorizontal className="size-4" aria-hidden="true" />
				</div>
			)}

			<div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
				<div className="flex items-center gap-1 rounded-lg bg-muted p-0.5">
					<Button
						type="button"
						size="sm"
						variant={activeTab === "pool" ? "secondary" : "ghost"}
						onClick={() => {
							setActiveTab("pool");
							setVisibleLimit(BATCH_SIZE);
						}}
						className={cn(
							"h-7 px-2.5 text-xs font-bold",
							activeTab === "pool" && "bg-card shadow-xs",
						)}
					>
						Chưa xếp ({poolIds.length})
					</Button>
					<Button
						type="button"
						size="sm"
						variant={activeTab === "excluded" ? "secondary" : "ghost"}
						onClick={() => {
							setActiveTab("excluded");
							setVisibleLimit(BATCH_SIZE);
						}}
						className={cn(
							"h-7 px-2.5 text-xs font-bold",
							activeTab === "excluded" && "bg-card shadow-xs",
						)}
					>
						Đã ẩn ({excludedIds.length})
					</Button>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<div className="relative w-36 sm:w-44">
						<Search
							className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
							aria-hidden="true"
						/>
						<Input
							value={searchQuery}
							onChange={(e) => setSearchQuery(e.target.value)}
							placeholder="Tìm trong kho…"
							aria-label="Tìm trong kho truyện"
							className="h-8 pl-8 text-xs"
						/>
					</div>

					<Select
						value={sortMode}
						onValueChange={(v) => setSortMode(v as PoolSortMode)}
					>
						<SelectTrigger
							className="h-8 w-36 text-xs"
							aria-label="Sắp xếp kho truyện"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{hasLastRead && (
								<SelectItem value="last_read">Đọc mới nhất</SelectItem>
							)}
							<SelectItem value="rating">Điểm cá nhân</SelectItem>
							<SelectItem value="title">Tên A–Z</SelectItem>
							<SelectItem value="year">Năm mới nhất</SelectItem>
						</SelectContent>
					</Select>

					{extraFilters}

					{onCardSizeChange && (
						<div className="hidden items-center gap-0.5 rounded-lg border border-border p-0.5 sm:flex">
							{(
								[
									["compact", "S"],
									["normal", "M"],
									["large", "L"],
								] as const
							).map(([val, label]) => (
								<Button
									key={val}
									type="button"
									size="sm"
									variant={settings.card_size === val ? "default" : "ghost"}
									onClick={() => onCardSizeChange(val)}
									className="h-6 px-2 text-xs"
								>
									{label}
								</Button>
							))}
						</div>
					)}

					<Button
						type="button"
						size="icon-sm"
						variant="ghost"
						onClick={() => setCollapsed((c) => !c)}
						aria-label={collapsed ? "Mở rộng kho truyện" : "Thu gọn kho truyện"}
					>
						{collapsed ? (
							<ChevronUp className="size-4" aria-hidden="true" />
						) : (
							<ChevronDown className="size-4" aria-hidden="true" />
						)}
					</Button>
				</div>
			</div>

			{!collapsed && (
				<div
					style={bodyStyle}
					data-tierboard-row-items={activeContainerId}
					className="flex flex-wrap content-start items-start gap-2 overflow-y-auto p-2.5"
				>
					{visibleIds.length === 0 ? (
						<div className="flex h-full w-full items-center justify-center py-6 text-center text-xs text-muted-foreground">
							{activeTab === "pool"
								? poolIds.length === 0
									? "Tất cả truyện đã được xếp hạng!"
									: "Không có truyện phù hợp bộ lọc hiện tại."
								: "Chưa có truyện nào bị ẩn."}
						</div>
					) : (
						<>
							{visibleIds.map((id, index) => {
								const item = itemsById.get(id);
								if (!item) return null;
								const isSecondary =
									Boolean(activeGroupDragSet?.has(id)) && id !== activeId;
								return (
									<div key={id} className="relative">
										<SortableCard
											item={item}
											index={index}
											group={activeContainerId}
											containerItemIds={filteredIds}
											rows={rows}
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
										{activeTab === "excluded" && (
											<Button
												type="button"
												size="sm"
												variant="secondary"
												onClick={() => onMoveTo(id, POOL_CONTAINER_ID)}
												className="mt-1 h-6 w-full px-1 text-xs"
											>
												<Undo2 className="mr-1 size-3" aria-hidden="true" />
												Khôi phục
											</Button>
										)}
									</div>
								);
							})}
							{remainingCount > 0 && (
								<div className="flex w-full justify-center py-2">
									<Button
										type="button"
										size="sm"
										variant="outline"
										onClick={() => setVisibleLimit((v) => v + BATCH_SIZE)}
									>
										Hiện thêm ({remainingCount} truyện)
									</Button>
								</div>
							)}
						</>
					)}
				</div>
			)}
		</section>
	);
};
