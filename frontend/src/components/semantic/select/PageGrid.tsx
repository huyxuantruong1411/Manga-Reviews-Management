import { useVirtualizer } from "@tanstack/react-virtual";
import { AlertCircle, BookOpen, RefreshCw } from "lucide-react";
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
import { Skeleton } from "@/components/ui/skeleton";
import { isPageSelectable } from "@/lib/semanticSpec";
import type { CurationPageDTO, SelectionGridPageItem } from "@/types/semantic";
import { PageCell } from "./PageCell";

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
}) => {
	const scrollParentRef = useRef<HTMLDivElement>(null);
	const topSpacerRef = useRef<HTMLDivElement>(null);
	const bottomSpacerRef = useRef<HTMLDivElement>(null);

	const [columns, setColumns] = useState(3);
	const [focusedUid, setFocusedUid] = useState<string | null>(null);
	const [zoomItem, setZoomItem] = useState<SelectionGridPageItem | null>(null);

	useEffect(() => {
		const el = scrollParentRef.current;
		if (!el) return;
		const updateColumns = () => {
			const w = el.clientWidth;
			if (w < 540) setColumns(2);
			else if (w < 900) setColumns(3);
			else setColumns(4);
		};
		updateColumns();
		if (typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(updateColumns);
		ro.observe(el);
		return () => ro.disconnect();
	}, []);

	const rows = useMemo(() => {
		const chunked: SelectionGridPageItem[][] = [];
		for (let i = 0; i < items.length; i += columns) {
			chunked.push(items.slice(i, i + columns));
		}
		return chunked;
	}, [items, columns]);

	const rowVirtualizer = useVirtualizer({
		count: rows.length,
		getScrollElement: () => scrollParentRef.current,
		estimateSize: () => 360,
		overscan: 3,
	});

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
		if (items.length === 0) return;
		const tag = (e.target as HTMLElement | null)?.tagName;
		if (tag === "INPUT" || tag === "TEXTAREA") return;

		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
			e.preventDefault();
			const unlocked = items
				.filter((item) => isPageSelectable(item, includeReview))
				.map((item) => item.page_uid);
			onSelectAllUnlocked(unlocked);
			return;
		}

		const currentIdx = focusedUid
			? items.findIndex((it) => it.page_uid === focusedUid)
			: 0;
		const safeIdx = currentIdx >= 0 ? currentIdx : 0;
		const currentItem = items[safeIdx];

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
			nextIdx = Math.min(items.length - 1, safeIdx + 1);
		else if (e.key === "ArrowLeft") nextIdx = Math.max(0, safeIdx - 1);
		else if (e.key === "ArrowDown")
			nextIdx = Math.min(items.length - 1, safeIdx + columns);
		else if (e.key === "ArrowUp") nextIdx = Math.max(0, safeIdx - columns);
		else return;

		e.preventDefault();
		const target = items[nextIdx];
		if (target) {
			setFocusedUid(target.page_uid);
			rowVirtualizer.scrollToIndex(Math.floor(nextIdx / columns));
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

	return (
		<div className="space-y-3">
			<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
				<span>
					Lưới trang:{" "}
					<strong className="text-foreground">
						{focusedMangaTitle || focusedMangaId}
					</strong>{" "}
					({items.length} / {total.toLocaleString()} trang)
				</span>
				<span>
					Phím tắt: Mũi tên di chuyển · Space chọn · Shift+Click theo dải ·
					Ctrl+A chọn hợp lệ
				</span>
			</div>

			<div
				ref={scrollParentRef}
				role="listbox"
				aria-multiselectable="true"
				aria-label="Lưới chọn trang theo bộ manga"
				tabIndex={0}
				onKeyDown={handleGridKeyDown}
				className="max-h-[680px] overflow-y-auto rounded-lg border border-border bg-muted/20 p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
			>
				<div ref={topSpacerRef} aria-hidden="true" />
				<div className="space-y-3">
					{virtualRows.map((virtualRow) => {
						const rowItems = rows[virtualRow.index] ?? [];
						return (
							<div
								key={virtualRow.key}
								className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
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
				<DialogContent className="max-w-2xl">
					{zoomItem && (
						<>
							<DialogHeader>
								<DialogTitle>
									Chương {zoomItem.chapter_number} — Trang{" "}
									{zoomItem.page_number}
								</DialogTitle>
								<DialogDescription className="font-mono text-xs">
									{zoomItem.page_uid}
								</DialogDescription>
							</DialogHeader>
							<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
