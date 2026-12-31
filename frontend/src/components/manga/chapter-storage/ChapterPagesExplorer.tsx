import {
	AlertTriangle,
	ArrowLeft,
	BookOpen,
	CheckSquare,
	ChevronLeft,
	ChevronRight,
	Grid3X3,
	Image as ImageIcon,
	LayoutGrid,
	List,
	Maximize2,
	RefreshCw,
	Square,
	Trash2,
	X,
} from "lucide-react";
import { LayoutGroup } from "motion/react";
import type React from "react";
import { useEffect, useState } from "react";
import {
	AnimatedTabPill,
	AnimatedViewSwitcher,
} from "@/components/motion/MotionPrimitives";
import { Button } from "@/components/ui/button";
import { MediaImage } from "@/components/ui/MediaImage";
import { Skeleton } from "@/components/ui/skeleton";
import type { Chapter, PageItem } from "@/types/chapter";

export type PagesViewMode = "compact" | "grid" | "list";

interface ChapterNavState {
	prevChapter: Chapter | null;
	nextChapter: Chapter | null;
	activeLanguage: string;
	currentIndex: number;
	totalInStream: number;
}

export interface ChapterPagesExplorerProps {
	activeChapter: Chapter;
	pages: PageItem[];
	loadingPages: boolean;
	error: string | null;
	chapterNav: ChapterNavState;
	selectedPageNumbers: number[];
	onBack: () => void;
	onOpenChapter: (chap: Chapter) => void;
	onOpenReader: (chapterId: string, pageNumber?: number) => void;
	onSelectAllPages: () => void;
	onDeselectAllPages: () => void;
	onTogglePageSelect: (pageNumber: number, e: React.MouseEvent) => void;
	onOpenDeleteModal: () => void;
	onPreviewPage: (index: number) => void;
}

export const ChapterPagesExplorer: React.FC<ChapterPagesExplorerProps> = ({
	activeChapter,
	pages,
	loadingPages,
	error,
	chapterNav,
	selectedPageNumbers,
	onBack,
	onOpenChapter,
	onOpenReader,
	onSelectAllPages,
	onDeselectAllPages,
	onTogglePageSelect,
	onOpenDeleteModal,
	onPreviewPage,
}) => {
	const [pageViewMode, setPageViewMode] = useState<PagesViewMode>(() => {
		const saved = localStorage.getItem("chapter_pages_view_mode");
		return saved === "compact" || saved === "list" ? saved : "grid";
	});

	useEffect(() => {
		localStorage.setItem("chapter_pages_view_mode", pageViewMode);
	}, [pageViewMode]);

	const allSelected =
		pages.length > 0 && selectedPageNumbers.length === pages.length;

	return (
		<div
			data-testid="chapter-pages-explorer"
			className="space-y-4 animate-in fade-in duration-200"
		>
			{/* Sub Header for Chapter Pages */}
			<div className="flex flex-col gap-3 rounded-xl border border-border bg-muted/30 p-3.5 lg:flex-row lg:items-center lg:justify-between">
				<div className="flex flex-wrap items-center gap-2">
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={onBack}
						className="bg-background whitespace-nowrap"
					>
						<ArrowLeft className="size-3.5" aria-hidden="true" />
						<span>Danh sách chương</span>
					</Button>

					{/* Prev / Next Chapter Folder Navigation */}
					<div className="flex items-center gap-1 rounded-lg border border-border bg-background p-0.5">
						<Button
							type="button"
							variant="ghost"
							size="xs"
							disabled={!chapterNav.prevChapter || loadingPages}
							onClick={() =>
								chapterNav.prevChapter && onOpenChapter(chapterNav.prevChapter)
							}
							title={
								chapterNav.prevChapter
									? `Chuyển tới Ch. ${chapterNav.prevChapter.chapter_number}`
									: "Đã ở chapter đầu tiên trong ngôn ngữ này"
							}
							aria-label="Chapter trước"
							className="whitespace-nowrap"
						>
							<ChevronLeft className="size-3.5" aria-hidden="true" />
							<span className="hidden sm:inline">Chương trước</span>
						</Button>
						<span
							className="whitespace-nowrap border-x border-border px-2 font-mono text-xs font-semibold text-muted-foreground"
							title={`Ngôn ngữ đang lọc điều hướng: ${chapterNav.activeLanguage.toUpperCase()}`}
						>
							{chapterNav.activeLanguage.toUpperCase()} •{" "}
							{chapterNav.currentIndex >= 0
								? `${chapterNav.currentIndex + 1}/${chapterNav.totalInStream}`
								: "—"}
						</span>
						<Button
							type="button"
							variant="ghost"
							size="xs"
							disabled={!chapterNav.nextChapter || loadingPages}
							onClick={() =>
								chapterNav.nextChapter && onOpenChapter(chapterNav.nextChapter)
							}
							title={
								chapterNav.nextChapter
									? `Chuyển tới Ch. ${chapterNav.nextChapter.chapter_number}`
									: "Đã ở chapter cuối cùng trong ngôn ngữ này"
							}
							aria-label="Chapter sau"
							className="whitespace-nowrap"
						>
							<span className="hidden sm:inline">Chương sau</span>
							<ChevronRight className="size-3.5" aria-hidden="true" />
						</Button>
					</div>

					<Button
						type="button"
						variant="ghost"
						size="sm"
						onClick={onSelectAllPages}
						className="whitespace-nowrap text-primary hover:text-primary"
					>
						{allSelected ? (
							<CheckSquare className="size-3.5" aria-hidden="true" />
						) : (
							<Square className="size-3.5" aria-hidden="true" />
						)}
						<span>
							Chọn ({selectedPageNumbers.length}/{pages.length})
						</span>
					</Button>

					{selectedPageNumbers.length > 0 && (
						<Button
							type="button"
							variant="ghost"
							size="xs"
							onClick={onDeselectAllPages}
							className="whitespace-nowrap text-muted-foreground"
						>
							<X className="size-3.5" aria-hidden="true" />
							<span>Bỏ chọn</span>
						</Button>
					)}
				</div>

				<div className="flex flex-wrap items-center gap-2 shrink-0">
					{/* Page View Mode Switcher */}
					<LayoutGroup id="chapter-pages-view-mode">
						<div
							role="group"
							aria-label="Chế độ xem trang ảnh"
							className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-background p-0.5"
						>
							<Button
								type="button"
								variant="ghost"
								size="xs"
								aria-pressed={pageViewMode === "compact"}
								onClick={() => setPageViewMode("compact")}
								className={`relative whitespace-nowrap transition-none hover:bg-transparent ${
									pageViewMode === "compact"
										? "text-foreground"
										: "text-muted-foreground hover:text-foreground"
								}`}
							>
								{pageViewMode === "compact" && (
									<AnimatedTabPill
										layoutId="chapter-pages-view-pill"
										className="rounded-md border border-primary/40 bg-primary/14 shadow-xs"
									/>
								)}
								<Grid3X3
									className="relative z-10 size-3.5"
									aria-hidden="true"
								/>
								<span className="relative z-10">Nhỏ</span>
							</Button>
							<Button
								type="button"
								variant="ghost"
								size="xs"
								aria-pressed={pageViewMode === "grid"}
								onClick={() => setPageViewMode("grid")}
								className={`relative whitespace-nowrap transition-none hover:bg-transparent ${
									pageViewMode === "grid"
										? "text-foreground"
										: "text-muted-foreground hover:text-foreground"
								}`}
							>
								{pageViewMode === "grid" && (
									<AnimatedTabPill
										layoutId="chapter-pages-view-pill"
										className="rounded-md border border-primary/40 bg-primary/14 shadow-xs"
									/>
								)}
								<LayoutGrid
									className="relative z-10 size-3.5"
									aria-hidden="true"
								/>
								<span className="relative z-10">Vừa</span>
							</Button>
							<Button
								type="button"
								variant="ghost"
								size="xs"
								aria-pressed={pageViewMode === "list"}
								onClick={() => setPageViewMode("list")}
								className={`relative whitespace-nowrap transition-none hover:bg-transparent ${
									pageViewMode === "list"
										? "text-foreground"
										: "text-muted-foreground hover:text-foreground"
								}`}
							>
								{pageViewMode === "list" && (
									<AnimatedTabPill
										layoutId="chapter-pages-view-pill"
										className="rounded-md border border-primary/40 bg-primary/14 shadow-xs"
									/>
								)}
								<List className="relative z-10 size-3.5" aria-hidden="true" />
								<span className="relative z-10">Chi tiết</span>
							</Button>
						</div>
					</LayoutGroup>

					{selectedPageNumbers.length > 0 && (
						<Button
							type="button"
							variant="destructive"
							size="sm"
							onClick={onOpenDeleteModal}
							className="whitespace-nowrap"
						>
							<Trash2 className="size-3.5" aria-hidden="true" />
							<span>Xóa {selectedPageNumbers.length} trang</span>
						</Button>
					)}

					<Button
						type="button"
						variant="default"
						size="sm"
						onClick={() => onOpenReader(activeChapter.id, 1)}
						className="whitespace-nowrap font-semibold"
					>
						<BookOpen className="size-3.5" aria-hidden="true" />
						<span>Đọc Chapter</span>
					</Button>
				</div>
			</div>

			{/* Body */}
			{loadingPages ? (
				<div
					role="status"
					aria-label="Đang tải các trang truyện..."
					className={
						pageViewMode === "list"
							? "divide-y divide-border overflow-hidden rounded-xl border border-border bg-card"
							: pageViewMode === "compact"
								? "grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8"
								: "grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6"
					}
				>
					{Array.from({ length: pageViewMode === "compact" ? 8 : 6 }).map(
						(_, idx) =>
							pageViewMode === "list" ? (
								<div
									key={`page-skel-${idx}`}
									className="flex items-center gap-3 px-4 py-2.5"
								>
									<Skeleton className="h-14 w-10 rounded-md" />
									<Skeleton className="h-4 flex-1 max-w-xs" />
									<Skeleton className="h-4 w-16" />
									<Skeleton className="ml-auto h-8 w-24 rounded-lg" />
								</div>
							) : (
								<Skeleton
									key={`page-skel-${idx}`}
									className="aspect-[3/4] w-full rounded-xl"
								/>
							),
					)}
				</div>
			) : error ? (
				<div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-destructive-border/70 bg-destructive-subtle px-4 py-12 text-center">
					<AlertTriangle
						className="size-7 text-destructive"
						aria-hidden="true"
					/>
					<div className="space-y-1">
						<p className="text-sm font-bold text-destructive-foreground">
							{error}
						</p>
						<p className="text-xs text-muted-foreground">
							Ch. {activeChapter.chapter_number} (
							{chapterNav.activeLanguage.toUpperCase()})
						</p>
					</div>
					<Button
						type="button"
						variant="default"
						size="sm"
						onClick={() => onOpenChapter(activeChapter)}
					>
						<RefreshCw className="size-3.5" aria-hidden="true" />
						<span>Thử lại</span>
					</Button>
				</div>
			) : pages.length === 0 ? (
				<div className="rounded-xl border border-dashed border-border py-12 text-center text-xs text-muted-foreground">
					Chapter này hiện không có trang ảnh nào.
				</div>
			) : (
				<AnimatedViewSwitcher viewKey={pageViewMode}>
					{pageViewMode === "list" ? (
						<div
							data-testid="chapter-pages-list"
							className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card"
						>
							<div className="hidden items-center gap-x-4 bg-muted/40 px-4 py-2 text-xs font-semibold text-muted-foreground md:grid md:grid-cols-[1.75rem_3rem_4rem_minmax(0,2fr)_minmax(6rem,0.7fr)_minmax(4.5rem,0.5fr)_auto]">
								<div />
								<div>Trang</div>
								<div>Ảnh</div>
								<div>Tên tệp</div>
								<div>Kích thước</div>
								<div className="text-right">Dung lượng</div>
								<div className="text-right">Thao tác</div>
							</div>
							{pages.map((page, idx) => {
								const isSelected = selectedPageNumbers.includes(
									page.page_number,
								);
								const resolution =
									page.width && page.height
										? `${page.width}×${page.height}`
										: "—";
								const sizeKb = `${(page.file_size / 1024).toFixed(0)} KB`;

								return (
									<div
										key={page.page_number}
										data-testid="chapter-page-row"
										onClick={() => onPreviewPage(idx)}
										onDoubleClick={() =>
											onOpenReader(activeChapter.id, page.page_number)
										}
										className={`cursor-pointer select-none px-4 py-2.5 transition-colors ${
											isSelected ? "bg-primary/5" : "hover:bg-muted/35"
										}`}
									>
										<div className="hidden items-center gap-x-4 md:grid md:grid-cols-[1.75rem_3rem_4rem_minmax(0,2fr)_minmax(6rem,0.7fr)_minmax(4.5rem,0.5fr)_auto]">
											<Button
												type="button"
												variant="ghost"
												size="icon-xs"
												aria-label={
													isSelected
														? `Bỏ chọn trang ${page.page_number}`
														: `Chọn trang ${page.page_number}`
												}
												onClick={(e) => {
													e.stopPropagation();
													onTogglePageSelect(page.page_number, e);
												}}
												className={
													isSelected ? "text-primary" : "text-muted-foreground"
												}
											>
												{isSelected ? (
													<CheckSquare className="size-4" aria-hidden="true" />
												) : (
													<Square className="size-4" aria-hidden="true" />
												)}
											</Button>
											<span className="text-xs font-bold text-foreground tabular-nums">
												#{page.page_number}
											</span>
											<div className="h-12 w-9 overflow-hidden rounded-md border border-border bg-muted">
												{page.url ? (
													<MediaImage
														src={page.url}
														alt={`Page ${page.page_number}`}
														loading="lazy"
													/>
												) : (
													<div className="flex h-full w-full items-center justify-center">
														<ImageIcon
															className="size-4 text-muted-foreground"
															aria-hidden="true"
														/>
													</div>
												)}
											</div>
											<span className="truncate font-mono text-xs text-foreground">
												{page.filename}
											</span>
											<span className="font-mono text-xs text-muted-foreground tabular-nums">
												{resolution}
											</span>
											<span className="whitespace-nowrap text-right text-xs text-muted-foreground tabular-nums">
												{sizeKb}
											</span>
											<div className="flex shrink-0 items-center justify-end gap-1.5">
												<Button
													type="button"
													variant="ghost"
													size="sm"
													onClick={(e) => {
														e.stopPropagation();
														onPreviewPage(idx);
													}}
													className="whitespace-nowrap border border-border/70 hover:bg-muted"
												>
													<Maximize2 className="size-3.5" aria-hidden="true" />
													<span>Xem lớn</span>
												</Button>
												<Button
													type="button"
													variant="outline"
													size="sm"
													onClick={(e) => {
														e.stopPropagation();
														onOpenReader(activeChapter.id, page.page_number);
													}}
													className="whitespace-nowrap border-primary/40 bg-primary/10 font-semibold text-primary hover:border-primary hover:bg-primary hover:text-primary-foreground"
												>
													<BookOpen className="size-3.5" aria-hidden="true" />
													<span>Đọc từ đây</span>
												</Button>
											</div>
										</div>

										{/* Mobile Page Row */}
										<div className="flex items-center gap-3 md:hidden">
											<Button
												type="button"
												variant="ghost"
												size="icon-xs"
												aria-label={
													isSelected
														? `Bỏ chọn trang ${page.page_number}`
														: `Chọn trang ${page.page_number}`
												}
												onClick={(e) => {
													e.stopPropagation();
													onTogglePageSelect(page.page_number, e);
												}}
												className={`shrink-0 ${isSelected ? "text-primary" : "text-muted-foreground"}`}
											>
												{isSelected ? (
													<CheckSquare className="size-4" aria-hidden="true" />
												) : (
													<Square className="size-4" aria-hidden="true" />
												)}
											</Button>
											<div className="h-12 w-9 shrink-0 overflow-hidden rounded-md border border-border bg-muted">
												{page.url ? (
													<MediaImage
														src={page.url}
														alt={`Page ${page.page_number}`}
														loading="lazy"
													/>
												) : (
													<div className="flex h-full w-full items-center justify-center">
														<ImageIcon
															className="size-4 text-muted-foreground"
															aria-hidden="true"
														/>
													</div>
												)}
											</div>
											<div className="min-w-0 flex-1">
												<p className="truncate font-mono text-xs font-semibold text-foreground">
													#{page.page_number} · {page.filename}
												</p>
												<p className="text-xs text-muted-foreground tabular-nums">
													{sizeKb}
													{page.width && page.height ? ` · ${resolution}` : ""}
												</p>
											</div>
											<Button
												type="button"
												variant="outline"
												size="xs"
												onClick={(e) => {
													e.stopPropagation();
													onOpenReader(activeChapter.id, page.page_number);
												}}
												className="shrink-0 whitespace-nowrap border-primary/40 bg-primary/10 font-semibold text-primary"
											>
												Đọc
											</Button>
										</div>
									</div>
								);
							})}
						</div>
					) : (
						<div
							data-testid="chapter-pages-grid"
							className={
								pageViewMode === "compact"
									? "grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8"
									: "grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6"
							}
						>
							{pages.map((page, idx) => {
								const isSelected = selectedPageNumbers.includes(
									page.page_number,
								);
								return (
									<div
										key={page.page_number}
										onClick={() => onPreviewPage(idx)}
										onDoubleClick={() =>
											onOpenReader(activeChapter.id, page.page_number)
										}
										className={`group relative cursor-pointer select-none overflow-hidden rounded-xl border transition ${
											isSelected
												? "border-primary ring-2 ring-primary/30"
												: "border-border hover:border-primary/50"
										}`}
									>
										<div className="relative flex aspect-[3/4] items-center justify-center overflow-hidden bg-ocr-surface">
											{page.url ? (
												<MediaImage
													src={page.url}
													alt={`Page ${page.page_number}`}
													loading="lazy"
													className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
												/>
											) : (
												<ImageIcon
													className="size-6 text-muted-foreground"
													aria-hidden="true"
												/>
											)}

											<span className="pointer-events-none absolute bottom-2 left-2 z-20 rounded-md bg-ocr-surface/90 px-2 py-0.5 text-xs font-bold text-ocr-foreground backdrop-blur-sm">
												#{page.page_number}
											</span>

											<Button
												type="button"
												variant="ghost"
												size="icon-xs"
												aria-label={
													isSelected
														? `Bỏ chọn trang ${page.page_number}`
														: `Chọn trang ${page.page_number}`
												}
												onClick={(e) => {
													e.stopPropagation();
													onTogglePageSelect(page.page_number, e);
												}}
												title="Chọn trang (Shift+Click để chọn nhiều trang)"
												className="absolute top-1.5 right-1.5 z-30 size-7 bg-ocr-surface/80 text-ocr-foreground backdrop-blur-sm hover:bg-ocr-surface hover:text-ocr-foreground"
											>
												{isSelected ? (
													<CheckSquare
														className="size-4 text-primary"
														aria-hidden="true"
													/>
												) : (
													<Square className="size-4" aria-hidden="true" />
												)}
											</Button>

											{pageViewMode === "grid" && (
												<Button
													type="button"
													variant="secondary"
													size="xs"
													onClick={(e) => {
														e.stopPropagation();
														onOpenReader(activeChapter.id, page.page_number);
													}}
													title="Đọc từ trang này trong trình đọc"
													className="absolute right-2 bottom-2 z-20 h-6 px-2 opacity-0 transition-opacity group-hover:opacity-100"
												>
													<BookOpen className="size-3" aria-hidden="true" />
													<span>Đọc</span>
												</Button>
											)}
										</div>

										{pageViewMode === "grid" && (
											<div className="flex items-center justify-between gap-2 bg-card px-2 py-1.5 text-xs text-muted-foreground">
												<span className="truncate font-mono">
													{page.filename}
												</span>
												<span className="shrink-0 tabular-nums">
													{(page.file_size / 1024).toFixed(0)} KB
												</span>
											</div>
										)}
									</div>
								);
							})}
						</div>
					)}
				</AnimatedViewSwitcher>
			)}
		</div>
	);
};
