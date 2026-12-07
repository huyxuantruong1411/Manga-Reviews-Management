import { useVirtualizer } from "@tanstack/react-virtual";
import {
	AlertCircle,
	BookOpen,
	CheckSquare,
	ChevronLeft,
	ChevronRight,
	FilterX,
	Keyboard,
	Play,
	RefreshCw,
} from "lucide-react";
import type React from "react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { OverrideMenu } from "@/components/semantic/curation/OverrideMenu";
import { MangaThumb } from "@/components/semantic/MangaThumb";
import { ReasonPopover } from "@/components/semantic/ReasonPopover";
import { CurationStatusBadge } from "@/components/semantic/StageBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { isPageSelectable } from "@/lib/semanticSpec";
import type { CurationPageDTO, SelectionGridPageItem } from "@/types/semantic";
import { PageCell } from "./PageCell";

type GridDensity = "comfortable" | "balanced" | "compact";
type PageStatusFilter =
	| "all"
	| "ELIGIBLE"
	| "REVIEW"
	| "PENDING"
	| "EXCLUDED"
	| "SELECTED";

const DENSITY_MIN_WIDTH: Record<GridDensity, number> = {
	comfortable: 265,
	balanced: 205,
	compact: 165,
};

const DENSITY_ESTIMATE_HEIGHT: Record<GridDensity, number> = {
	comfortable: 430,
	balanced: 360,
	compact: 310,
};

const GRID_COLS_CLASS: Record<number, string> = {
	1: "grid-cols-1",
	2: "grid-cols-2",
	3: "grid-cols-3",
	4: "grid-cols-4",
	5: "grid-cols-5",
	6: "grid-cols-6",
};

interface PageGridProps {
	focusedMangaId: string | null;
	focusedMangaTitle?: string;
	items: SelectionGridPageItem[];
	total: number;
	nextCursor: string | null;
	isLoading: boolean;
	isError: boolean;
	includeReview: boolean;
	selectedChecker: (item: SelectionGridPageItem) => boolean;
	onTogglePage: (item: SelectionGridPageItem, shiftKey: boolean) => void;
	onSelectAllUnlocked: (unlockedUids: string[]) => void;
	onLoadMore: () => void;
	onRetry: () => void;
	onOverridden: () => void;
	onQuickScanManga?: (mangaId: string) => Promise<void> | void;
	onGoCuration?: (mangaId: string, mangaTitle?: string) => void;
}

function toCurationPageDto(item: SelectionGridPageItem): CurationPageDTO {
	return {
		page_uid: item.page_uid,
		manga_id: item.manga_id,
		chapter_id: item.chapter_id,
		page_number: item.page_number,
		status: item.effective_status,
		effective_status: item.effective_status,
		effective_eligible: item.effective_eligible,
		eligibility_source: item.eligibility_source,
		flags: item.flags,
		reasons: item.reasons,
		override: null,
		thumb_url: item.thumb_url,
		is_stale: item.is_stale,
	};
}

export const PageGrid: React.FC<PageGridProps> = ({
	focusedMangaId,
	focusedMangaTitle,
	items,
	total,
	nextCursor,
	isLoading,
	isError,
	includeReview,
	selectedChecker,
	onTogglePage,
	onSelectAllUnlocked,
	onLoadMore,
	onRetry,
	onOverridden,
	onQuickScanManga,
	onGoCuration,
}) => {
	const scrollParentRef = useRef<HTMLDivElement>(null);
	const topSpacerRef = useRef<HTMLDivElement>(null);
	const bottomSpacerRef = useRef<HTMLDivElement>(null);

	const [density, setDensity] = useState<GridDensity>("balanced");
	const [statusFilter, setStatusFilter] = useState<PageStatusFilter>("all");
	const [columns, setColumns] = useState(3);
	const [focusedUid, setFocusedUid] = useState<string | null>(null);
	const [zoomItem, setZoomItem] = useState<SelectionGridPageItem | null>(null);
	const [quickScanning, setQuickScanning] = useState(false);

	// Reset local status filter when switching focused manga
	// biome-ignore lint/correctness/useExhaustiveDependencies: intentional reset when manga changes
	useEffect(() => {
		setStatusFilter("all");
	}, [focusedMangaId]);

	const statusCounts = useMemo(() => {
		let eligible = 0;
		let review = 0;
		let pending = 0;
		let excluded = 0;
		let selected = 0;
		for (const item of items) {
			if (item.effective_status === "ELIGIBLE") eligible += 1;
			else if (item.effective_status === "REVIEW") review += 1;
			else if (item.effective_status === "PENDING") pending += 1;
			else excluded += 1;
			if (selectedChecker(item)) selected += 1;
		}
		return {
			all: items.length,
			eligible,
			review,
			pending,
			excluded,
			selected,
		};
	}, [items, selectedChecker]);

	const filteredItems = useMemo(() => {
		if (statusFilter === "all") return items;
		return items.filter((item) => {
			if (statusFilter === "ELIGIBLE") {
				return item.effective_status === "ELIGIBLE";
			}
			if (statusFilter === "REVIEW") {
				return item.effective_status === "REVIEW";
			}
			if (statusFilter === "PENDING") {
				return item.effective_status === "PENDING";
			}
			if (statusFilter === "SELECTED") {
				return selectedChecker(item);
			}
			return (
				item.effective_status !== "ELIGIBLE" &&
				item.effective_status !== "REVIEW" &&
				item.effective_status !== "PENDING"
			);
		});
	}, [items, statusFilter, selectedChecker]);

	const unlockedVisibleUids = useMemo(
		() =>
			filteredItems
				.filter((item) => isPageSelectable(item, includeReview))
				.map((item) => item.page_uid),
		[filteredItems, includeReview],
	);

	// biome-ignore lint/correctness/useExhaustiveDependencies: filteredItems.length ensures ResizeObserver attaches once grid exits empty/loading branch
	useEffect(() => {
		const el = scrollParentRef.current;
		if (!el) return;
		const updateColumns = () => {
			const w = el.clientWidth;
			const minCardW = DENSITY_MIN_WIDTH[density];
			if (w < 340) setColumns(1);
			else {
				setColumns(
					Math.max(2, Math.min(6, Math.floor((w + 12) / (minCardW + 12)))),
				);
			}
		};
		updateColumns();
		if (typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(updateColumns);
		ro.observe(el);
		return () => ro.disconnect();
	}, [density, focusedMangaId, filteredItems.length]);

	const rows = useMemo(() => {
		const chunked: SelectionGridPageItem[][] = [];
		for (let i = 0; i < filteredItems.length; i += columns) {
			chunked.push(filteredItems.slice(i, i + columns));
		}
		return chunked;
	}, [filteredItems, columns]);

	const rowVirtualizer = useVirtualizer({
		count: rows.length,
		getScrollElement: () => scrollParentRef.current,
		estimateSize: () => DENSITY_ESTIMATE_HEIGHT[density],
		overscan: 3,
	});

	// Re-measure virtual rows when columns or density changes
	// biome-ignore lint/correctness/useExhaustiveDependencies: explicit re-measure trigger
	useEffect(() => {
		rowVirtualizer.measure();
	}, [columns, density, statusFilter, rowVirtualizer]);

	const virtualRows = rowVirtualizer.getVirtualItems();
	const totalVirtualHeight = rowVirtualizer.getTotalSize();
	const topHeight = virtualRows.length > 0 ? virtualRows[0].start : 0;
	const bottomHeight =
		virtualRows.length > 0
			? Math.max(
					0,
					totalVirtualHeight - virtualRows[virtualRows.length - 1].end,
				)
			: 0;

	useLayoutEffect(() => {
		if (topSpacerRef.current) {
			topSpacerRef.current.style.height = `${topHeight}px`;
		}
		if (bottomSpacerRef.current) {
			bottomSpacerRef.current.style.height = `${bottomHeight}px`;
		}
	}, [topHeight, bottomHeight]);

	const handleGridKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
		if (filteredItems.length === 0) return;
		const tag = (e.target as HTMLElement | null)?.tagName;
		if (tag === "INPUT" || tag === "TEXTAREA") return;

		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
			e.preventDefault();
			const unlocked = filteredItems
				.filter((item) => isPageSelectable(item, includeReview))
				.map((item) => item.page_uid);
			onSelectAllUnlocked(unlocked);
			return;
		}

		const currentIdx = focusedUid
			? filteredItems.findIndex((it) => it.page_uid === focusedUid)
			: 0;
		const safeIdx = currentIdx >= 0 ? currentIdx : 0;
		const currentItem = filteredItems[safeIdx];

		if (e.key === " " || e.key === "Spacebar") {
			e.preventDefault();
			if (currentItem && isPageSelectable(currentItem, includeReview)) {
				onTogglePage(currentItem, e.shiftKey);
			}
			return;
		}

		if (e.key === "Enter" && currentItem) {
			e.preventDefault();
			setZoomItem(currentItem);
			return;
		}

		let nextIdx = safeIdx;
		if (e.key === "ArrowRight")
			nextIdx = Math.min(filteredItems.length - 1, safeIdx + 1);
		else if (e.key === "ArrowLeft") nextIdx = Math.max(0, safeIdx - 1);
		else if (e.key === "ArrowDown")
			nextIdx = Math.min(filteredItems.length - 1, safeIdx + columns);
		else if (e.key === "ArrowUp") nextIdx = Math.max(0, safeIdx - columns);
		else return;

		e.preventDefault();
		const target = filteredItems[nextIdx];
		if (target) {
			setFocusedUid(target.page_uid);
			rowVirtualizer.scrollToIndex(Math.floor(nextIdx / columns));
		}
	};

	const zoomList = filteredItems.length > 0 ? filteredItems : items;
	const zoomIndex = zoomItem
		? zoomList.findIndex((it) => it.page_uid === zoomItem.page_uid)
		: -1;
	const canZoomPrev = zoomIndex > 0;
	const canZoomNext = zoomIndex >= 0 && zoomIndex < zoomList.length - 1;

	const handleQuickScan = async () => {
		if (!focusedMangaId || !onQuickScanManga || quickScanning) return;
		setQuickScanning(true);
		try {
			await onQuickScanManga(focusedMangaId);
		} finally {
			setQuickScanning(false);
		}
	};

	if (!focusedMangaId) {
		return (
			<Card>
				<CardContent className="flex flex-col items-center justify-center gap-3 py-16 text-center">
					<BookOpen
						className="h-10 w-10 text-muted-foreground"
						aria-hidden="true"
					/>
					<div className="space-y-1">
						<p className="text-sm font-semibold">
							Chọn bộ manga để duyệt lưới trang
						</p>
						<p className="text-xs text-muted-foreground">
							Bấm vào một bộ truyện ở cây nguồn bên trái để xem từng trang và
							trạng thái khóa/hợp lệ.
						</p>
					</div>
				</CardContent>
			</Card>
		);
	}

	if (isLoading && items.length === 0) {
		return (
			<div
				className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
				role="status"
				aria-label="Đang tải lưới trang"
			>
				{["g1", "g2", "g3", "g4", "g5", "g6"].map((slot) => (
					<Skeleton
						key={`grid-skel-${slot}`}
						className="h-64 w-full rounded-xl"
					/>
				))}
			</div>
		);
	}

	if (isError) {
		return (
			<Card className="border-destructive/40">
				<CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
					<AlertCircle
						className="h-8 w-8 text-destructive"
						aria-hidden="true"
					/>
					<p className="text-sm font-medium text-destructive">
						Không thể tải lưới trang từ máy chủ
					</p>
					<Button type="button" variant="outline" onClick={onRetry}>
						<RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
						Thử lại
					</Button>
				</CardContent>
			</Card>
		);
	}

	if (items.length === 0) {
		return (
			<Card>
				<CardContent className="py-12 text-center text-sm text-muted-foreground">
					Bộ truyện hoặc chương đang chọn chưa có trang nào.
				</CardContent>
			</Card>
		);
	}

	const filterPills: Array<{
		key: PageStatusFilter;
		label: string;
		count: number;
	}> = [
		{ key: "all", label: "Tất cả", count: statusCounts.all },
		{ key: "ELIGIBLE", label: "Hợp lệ", count: statusCounts.eligible },
		{ key: "REVIEW", label: "Cần duyệt", count: statusCounts.review },
		{ key: "PENDING", label: "Chờ quét", count: statusCounts.pending },
		{ key: "EXCLUDED", label: "Đã loại", count: statusCounts.excluded },
		{ key: "SELECTED", label: "Đã chọn", count: statusCounts.selected },
	];

	return (
		<div className="space-y-3 min-w-0">
			{/* Top summary & utility bar */}
			<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
				<span className="text-muted-foreground">
					Lưới trang:{" "}
					<strong className="text-foreground">
						{focusedMangaTitle || focusedMangaId}
					</strong>{" "}
					({filteredItems.length} / {total.toLocaleString()} trang)
				</span>

				<div className="flex flex-wrap items-center gap-1.5">
					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={unlockedVisibleUids.length === 0}
						onClick={() => onSelectAllUnlocked(unlockedVisibleUids)}
						className="h-7 px-2 text-[11px]"
					>
						<CheckSquare className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
						Chọn hợp lệ ({unlockedVisibleUids.length})
					</Button>

					<div
						className="inline-flex items-center rounded-lg border border-border bg-muted/40 p-0.5"
						role="group"
						aria-label="Mật độ lưới trang"
					>
						{(
							[
								{ key: "comfortable", label: "To" },
								{ key: "balanced", label: "Vừa" },
								{ key: "compact", label: "Gọn" },
							] as const
						).map((opt) => (
							<button
								key={opt.key}
								type="button"
								aria-pressed={density === opt.key}
								onClick={() => setDensity(opt.key)}
								className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
									density === opt.key
										? "bg-background text-foreground shadow-2xs"
										: "text-muted-foreground hover:text-foreground"
								}`}
							>
								{opt.label}
							</button>
						))}
					</div>

					<Popover>
						<PopoverTrigger asChild>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								className="h-7 px-2 text-[11px]"
								aria-label="Xem phím tắt điều hướng lưới"
							>
								<Keyboard className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
								<span className="hidden sm:inline">Phím tắt</span>
							</Button>
						</PopoverTrigger>
						<PopoverContent align="end" className="w-72 space-y-1.5 text-xs">
							<div className="font-semibold">Phím tắt trong lưới trang</div>
							<ul className="space-y-1 text-muted-foreground">
								<li>
									<strong className="text-foreground">Mũi tên</strong>: di
									chuyển ô tiêu điểm
								</li>
								<li>
									<strong className="text-foreground">Space</strong>: chọn / bỏ
									chọn trang đang chọn
								</li>
								<li>
									<strong className="text-foreground">Shift + Click</strong>:
									chọn nhanh theo dải
								</li>
								<li>
									<strong className="text-foreground">Ctrl + A</strong>: chọn
									tất cả trang hợp lệ đang hiển thị
								</li>
								<li>
									<strong className="text-foreground">Enter</strong>: phóng to
									trang đang chọn
								</li>
							</ul>
						</PopoverContent>
					</Popover>
				</div>
			</div>

			{/* Status filter pills */}
			<div className="flex flex-wrap items-center gap-1.5">
				{filterPills.map((pill) => {
					const active = statusFilter === pill.key;
					return (
						<button
							key={pill.key}
							type="button"
							aria-pressed={active}
							onClick={() => setStatusFilter(pill.key)}
							className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
								active
									? "border-brand-orange bg-brand-orange/15 text-foreground font-semibold"
									: "border-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground"
							}`}
						>
							<span>{pill.label}</span>
							<span className="tabular-nums opacity-80">({pill.count})</span>
						</button>
					);
				})}
			</div>

			{/* Contextual quick-scan CTA when pages are still PENDING curation */}
			{statusCounts.pending > 0 && (onQuickScanManga || onGoCuration) && (
				<div
					role="note"
					className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs"
				>
					<span className="text-foreground/90">
						Còn{" "}
						<strong className="font-semibold">
							{statusCounts.pending.toLocaleString()}
						</strong>{" "}
						trang chưa quét curation nên đang tạm khóa chọn.
					</span>
					<div className="flex flex-wrap items-center gap-1.5">
						{onQuickScanManga && (
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={quickScanning}
								onClick={() => void handleQuickScan()}
								className="h-7 px-2.5 text-[11px]"
							>
								<Play className="mr-1 h-3 w-3" aria-hidden="true" />
								{quickScanning ? "Đang xếp hàng…" : "Quét tinh tuyển bộ này"}
							</Button>
						)}
						{onGoCuration && (
							<Button
								type="button"
								size="sm"
								variant="ghost"
								onClick={() => onGoCuration(focusedMangaId, focusedMangaTitle)}
								className="h-7 px-2 text-[11px]"
							>
								Mở Tab Tinh tuyển
							</Button>
						)}
					</div>
				</div>
			)}

			{filteredItems.length === 0 ? (
				<Card>
					<CardContent className="flex flex-col items-center justify-center gap-2.5 py-10 text-center text-xs">
						<p className="text-muted-foreground">
							Không có trang nào khớp bộ lọc trạng thái hiện tại.
						</p>
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={() => setStatusFilter("all")}
						>
							<FilterX className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							Xóa bộ lọc
						</Button>
					</CardContent>
				</Card>
			) : (
				<div
					ref={scrollParentRef}
					role="listbox"
					aria-multiselectable="true"
					aria-label="Lưới chọn trang theo bộ manga"
					tabIndex={0}
					onKeyDown={handleGridKeyDown}
					className="max-h-[min(74dvh,860px)] overflow-y-auto rounded-lg border border-border bg-muted/20 p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
				>
					<div ref={topSpacerRef} aria-hidden="true" />
					<div className="space-y-3">
						{virtualRows.map((virtualRow) => {
							const rowItems = rows[virtualRow.index] ?? [];
							return (
								<div
									key={virtualRow.key}
									ref={rowVirtualizer.measureElement}
									data-index={virtualRow.index}
									data-ux-grid-row="true"
									className={`grid gap-3 ${GRID_COLS_CLASS[columns] ?? "grid-cols-3"}`}
								>
									{rowItems.map((item) => (
										<PageCell
											key={item.page_uid}
											item={item}
											selected={selectedChecker(item)}
											focused={focusedUid === item.page_uid}
											includeReview={includeReview}
											onToggle={onTogglePage}
											onFocus={setFocusedUid}
											onZoom={setZoomItem}
											onOverridden={onOverridden}
										/>
									))}
								</div>
							);
						})}
					</div>
					<div ref={bottomSpacerRef} aria-hidden="true" />
				</div>
			)}

			{nextCursor && (
				<div className="flex justify-center">
					<Button type="button" variant="outline" onClick={onLoadMore}>
						Tải thêm trang trong lưới
					</Button>
				</div>
			)}

			<Dialog
				open={Boolean(zoomItem)}
				onOpenChange={(open) => {
					if (!open) setZoomItem(null);
				}}
			>
				<DialogContent
					className="max-w-4xl"
					onKeyDown={(e) => {
						if (e.key === "ArrowLeft" && canZoomPrev) {
							e.preventDefault();
							setZoomItem(zoomList[zoomIndex - 1]);
						} else if (e.key === "ArrowRight" && canZoomNext) {
							e.preventDefault();
							setZoomItem(zoomList[zoomIndex + 1]);
						}
					}}
				>
					{zoomItem && (
						<>
							<DialogHeader>
								<div className="flex flex-wrap items-center justify-between gap-2 pr-8">
									<div>
										<DialogTitle>
											Chương {zoomItem.chapter_number} — Trang{" "}
											{zoomItem.page_number}
										</DialogTitle>
										<DialogDescription className="font-mono text-xs">
											{zoomItem.page_uid}
										</DialogDescription>
									</div>
									<div className="flex items-center gap-1.5">
										<Button
											type="button"
											size="sm"
											variant="outline"
											disabled={!canZoomPrev}
											onClick={() =>
												canZoomPrev && setZoomItem(zoomList[zoomIndex - 1])
											}
										>
											<ChevronLeft
												className="mr-1 h-4 w-4"
												aria-hidden="true"
											/>
											Trang trước
										</Button>
										<Button
											type="button"
											size="sm"
											variant="outline"
											disabled={!canZoomNext}
											onClick={() =>
												canZoomNext && setZoomItem(zoomList[zoomIndex + 1])
											}
										>
											Trang sau
											<ChevronRight
												className="ml-1 h-4 w-4"
												aria-hidden="true"
											/>
										</Button>
									</div>
								</div>
							</DialogHeader>
							<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 items-start">
								<MangaThumb
									src={zoomItem.thumb_url}
									alt={`Phóng to trang ${zoomItem.page_number}`}
									priority="high"
								/>
								<div className="space-y-3 text-xs">
									<div className="flex flex-wrap items-center gap-2">
										<CurationStatusBadge status={zoomItem.effective_status} />
										<ReasonPopover
											reasons={zoomItem.reasons}
											flags={zoomItem.flags}
										/>
									</div>
									<p className="text-muted-foreground">
										Nguồn trạng thái:{" "}
										<strong>
											{zoomItem.eligibility_source === "override"
												? "Ghi đè thủ công"
												: "Tính tự động"}
										</strong>
									</p>
									<OverrideMenu
										page={toCurationPageDto(zoomItem)}
										onUpdated={() => {
											onOverridden();
											setZoomItem(null);
										}}
									/>
								</div>
							</div>
						</>
					)}
				</DialogContent>
			</Dialog>
		</div>
	);
};
