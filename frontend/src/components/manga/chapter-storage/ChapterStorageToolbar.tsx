import {
	ArrowDownWideNarrow,
	ArrowUpNarrowWide,
	CheckSquare,
	Copy,
	Download,
	Folder,
	Globe,
	Info,
	Layers,
	LayoutGrid,
	List,
	RefreshCw,
	Rows3,
	Search,
	Square,
	Trash2,
	Upload,
	X,
} from "lucide-react";
import { LayoutGroup } from "motion/react";
import type React from "react";
import { AnimatedTabPill } from "@/components/motion/MotionPrimitives";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import type { Chapter } from "@/types/chapter";

export type ChapterViewMode = "grid" | "list" | "compact";

const SOURCE_LABELS: Record<string, string> = {
	comix: "Comix",
	mangafire: "MangaFire",
	mangadex: "MangaDex",
	local_import: "Local Import",
};

const formatSourceLabel = (source: string): string =>
	SOURCE_LABELS[source] ?? source;

export interface ChapterStorageToolbarProps {
	mangaTitle: string;
	activeChapter: Chapter | null;
	activeChapterPageCount: number;
	totalChaptersCount: number;
	totalPagesInStorage: number;
	totalFilteredCount: number;
	distinctLogicalCount: number;
	startIndex: number;
	endIndex: number;
	loading: boolean;
	syncingMetadata: boolean;
	searchQuery: string;
	selectedLanguage: string;
	selectedGroup: string;
	selectedSource: string;
	availableLanguages: string[];
	availableGroups: string[];
	availableSources: string[];
	languageCounts: Record<string, number>;
	formatLanguageLabel: (code: string) => string;
	hasAnyVolume: boolean;
	groupByVolume: boolean;
	sortOrder: "asc" | "desc";
	viewMode: ChapterViewMode;
	selectedChapterCount: number;
	selectedOnPageCount: number;
	paginatedCount: number;
	isCurrentPageAllSelected: boolean;
	isCurrentPageSomeSelected: boolean;
	onBackToChapters: () => void;
	onRefresh: () => void;
	onSyncMetadata: () => void;
	onOpenDuplicateScanner: () => void;
	onOpenImportModal: () => void;
	onOpenExportModal: () => void;
	onSearchChange: (value: string) => void;
	onLanguageChange: (value: string) => void;
	onGroupChange: (value: string) => void;
	onSourceChange: (value: string) => void;
	onToggleGroupByVolume: () => void;
	onToggleSortOrder: () => void;
	onViewModeChange: (mode: ChapterViewMode) => void;
	onToggleCurrentPage: () => void;
	onSelectAllFiltered: () => void;
	onDeselectAll: () => void;
	onOpenBatchEdit: () => void;
	onOpenDeleteModal: () => void;
}

export const ChapterStorageToolbar: React.FC<ChapterStorageToolbarProps> = ({
	mangaTitle,
	activeChapter,
	activeChapterPageCount,
	totalChaptersCount,
	totalPagesInStorage,
	totalFilteredCount,
	distinctLogicalCount,
	startIndex,
	endIndex,
	loading,
	syncingMetadata,
	searchQuery,
	selectedLanguage,
	selectedGroup,
	selectedSource,
	availableLanguages,
	availableGroups,
	availableSources,
	languageCounts,
	formatLanguageLabel,
	hasAnyVolume,
	groupByVolume,
	sortOrder,
	viewMode,
	selectedChapterCount,
	selectedOnPageCount,
	paginatedCount,
	isCurrentPageAllSelected,
	isCurrentPageSomeSelected,
	onBackToChapters,
	onRefresh,
	onSyncMetadata,
	onOpenDuplicateScanner,
	onOpenImportModal,
	onOpenExportModal,
	onSearchChange,
	onLanguageChange,
	onGroupChange,
	onSourceChange,
	onToggleGroupByVolume,
	onToggleSortOrder,
	onViewModeChange,
	onToggleCurrentPage,
	onSelectAllFiltered,
	onDeselectAll,
	onOpenBatchEdit,
	onOpenDeleteModal,
}) => {
	const countSummary =
		totalFilteredCount === 0
			? "0 chương"
			: totalFilteredCount <= paginatedCount
				? `${totalFilteredCount} chương`
				: `${startIndex + 1}–${endIndex} / ${totalFilteredCount} chương`;

	return (
		<div className="space-y-4">
			{/* Header Row — stacked vertically so title never wraps inside narrow side-rail panels */}
			<div className="flex flex-col gap-3 border-b border-border pb-4">
				<div className="flex min-w-0 flex-col gap-1.5">
					<div className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-muted-foreground">
						<Button
							type="button"
							variant="link"
							size="xs"
							onClick={onBackToChapters}
							className={`h-auto px-0 py-0 text-xs font-semibold ${
								!activeChapter
									? "text-primary"
									: "text-muted-foreground hover:text-primary"
							}`}
						>
							<Folder className="size-3.5 shrink-0" aria-hidden="true" />
							<span>Storage</span>
						</Button>
						<span aria-hidden="true">/</span>
						<span className="truncate max-w-xs sm:max-w-md">{mangaTitle}</span>
						{activeChapter && (
							<>
								<span aria-hidden="true">/</span>
								<span className="truncate max-w-xs font-semibold text-primary">
									Ch. {activeChapter.chapter_number}
									{activeChapter.title ? ` — ${activeChapter.title}` : ""}
								</span>
							</>
						)}
					</div>

					<div className="flex flex-wrap items-center gap-2.5">
						<Layers
							className="size-5 shrink-0 text-primary"
							aria-hidden="true"
						/>
						<h3 className="font-heading text-lg font-bold tracking-tight text-foreground sm:text-xl">
							{activeChapter
								? `Chapter ${activeChapter.chapter_number}`
								: "Storage & Chapter Manager"}
						</h3>
						<Badge variant="secondary" className="font-semibold">
							{activeChapter
								? `${activeChapterPageCount} trang`
								: `${totalChaptersCount} chương`}
						</Badge>
						{!activeChapter && totalPagesInStorage > 0 && (
							<span className="whitespace-nowrap text-xs font-medium text-muted-foreground">
								• {totalPagesInStorage} trang
							</span>
						)}
					</div>
				</div>

				{/* Cohesive Action Bar */}
				<div className="flex flex-wrap items-center gap-2">
					<Button
						type="button"
						variant="outline"
						size="icon-sm"
						onClick={onRefresh}
						aria-label="Làm mới Storage"
						title="Làm mới danh sách Storage"
					>
						<RefreshCw
							className={`size-4 ${loading ? "animate-spin" : ""}`}
							aria-hidden="true"
						/>
					</Button>

					{!activeChapter && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={syncingMetadata}
							onClick={onSyncMetadata}
							className="whitespace-nowrap"
							title="Đồng bộ lại Volume, Tiêu đề, Số chapter và Nhóm dịch từ MangaDex / MangaFire"
						>
							<RefreshCw
								className={`size-3.5 ${syncingMetadata ? "animate-spin text-primary" : ""}`}
								aria-hidden="true"
							/>
							<span>
								{syncingMetadata ? "Đang đồng bộ..." : "Đồng bộ Metadata"}
							</span>
						</Button>
					)}

					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={onOpenDuplicateScanner}
						className="whitespace-nowrap"
						title="Quét ảnh trùng lặp (MD5) trong Storage"
					>
						<Copy className="size-3.5 text-warning" aria-hidden="true" />
						<span>Quét ảnh trùng</span>
					</Button>

					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={onOpenImportModal}
						className="whitespace-nowrap"
						title="Nhập chapter từ thư mục trên máy tính"
					>
						<Upload className="size-3.5 text-info" aria-hidden="true" />
						<span>Import Folder</span>
					</Button>

					<Button
						type="button"
						variant="secondary"
						size="sm"
						onClick={onOpenExportModal}
						className="whitespace-nowrap"
						title="Xuất dữ liệu truyện (PDF, ZIP, CBZ, Thư mục ảnh)"
					>
						<Download className="size-3.5 text-success" aria-hidden="true" />
						<span>Xuất dữ liệu</span>
					</Button>
				</div>
			</div>

			{/* Overview-only Sync Banner & Unified Filter/View Bar */}
			{!activeChapter && (
				<>
					{syncingMetadata && (
						<div className="flex flex-col gap-3 rounded-xl border border-info-border/70 bg-info-subtle px-4 py-3 text-info-foreground sm:flex-row sm:items-center sm:justify-between">
							<div className="flex items-center gap-3 min-w-0">
								<RefreshCw
									className="size-4 shrink-0 animate-spin text-info"
									aria-hidden="true"
								/>
								<div className="min-w-0">
									<p className="text-xs font-bold">
										Đang đồng bộ Metadata từ MangaDex &amp; MangaFire...
									</p>
									<p className="text-xs opacity-90">
										Đang đối chiếu Volume, tiêu đề và số thứ tự cho{" "}
										{totalChaptersCount} chương trong thư viện.
									</p>
								</div>
							</div>
							<div className="h-2 w-full shrink-0 overflow-hidden rounded-full bg-info/20 sm:w-36">
								<div className="h-full w-3/4 animate-pulse rounded-full bg-info" />
							</div>
						</div>
					)}

					{/* Unified Filter, Selection & View Bar (2 balanced intentional rows) */}
					<div className="space-y-2.5 rounded-xl border border-border bg-muted/30 p-2.5">
						{/* Row 1: Search & Filter Selects */}
						<div className="flex flex-wrap items-center gap-2">
							<div className="relative min-w-44 flex-1">
								<Search
									className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
									aria-hidden="true"
								/>
								<Input
									type="text"
									aria-label="Tìm theo số chương hoặc tiêu đề"
									placeholder="Tìm số chap, tiêu đề..."
									value={searchQuery}
									onChange={(e) => onSearchChange(e.target.value)}
									className="h-8 bg-background pr-7 pl-8 text-xs"
								/>
								{searchQuery && (
									<Button
										type="button"
										variant="ghost"
										size="icon-xs"
										aria-label="Xóa tìm kiếm"
										onClick={() => onSearchChange("")}
										className="absolute top-1/2 right-1 size-6 -translate-y-1/2 text-muted-foreground hover:text-foreground"
									>
										<X className="size-3.5" aria-hidden="true" />
									</Button>
								)}
							</div>

							{/* Language Filter (single Globe icon, no duplicate emoji) */}
							{availableLanguages.length > 0 && (
								<Select
									value={selectedLanguage}
									onValueChange={onLanguageChange}
								>
									<SelectTrigger
										size="sm"
										aria-label="Lọc theo ngôn ngữ"
										className="h-8 bg-background text-xs font-medium"
									>
										<Globe
											className="size-3.5 shrink-0 text-muted-foreground"
											aria-hidden="true"
										/>
										<SelectValue placeholder="Ngôn ngữ" />
									</SelectTrigger>
									<SelectContent position="popper">
										<SelectItem value="all">
											Tất cả ngôn ngữ ({totalChaptersCount})
										</SelectItem>
										{availableLanguages.map((lang) => (
											<SelectItem key={lang} value={lang.toLowerCase()}>
												{formatLanguageLabel(lang)} (
												{languageCounts[lang.toLowerCase()] ?? 0})
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							)}

							{/* Scanlation Group Filter */}
							{availableGroups.length > 1 && (
								<Select value={selectedGroup} onValueChange={onGroupChange}>
									<SelectTrigger
										size="sm"
										aria-label="Lọc theo nhóm dịch"
										className="h-8 bg-background text-xs font-medium"
									>
										<SelectValue placeholder="Nhóm dịch" />
									</SelectTrigger>
									<SelectContent position="popper">
										<SelectItem value="all">Tất cả nhóm dịch</SelectItem>
										{availableGroups.map((group) => (
											<SelectItem key={group} value={group}>
												{group}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							)}

							{/* Source Filter */}
							{availableSources.length > 1 && (
								<Select value={selectedSource} onValueChange={onSourceChange}>
									<SelectTrigger
										size="sm"
										aria-label="Lọc theo nguồn dữ liệu"
										className="h-8 bg-background text-xs font-medium"
									>
										<SelectValue placeholder="Nguồn" />
									</SelectTrigger>
									<SelectContent position="popper">
										<SelectItem value="all">
											Tất cả nguồn ({totalChaptersCount})
										</SelectItem>
										{availableSources.map((src) => (
											<SelectItem key={src} value={src}>
												{formatSourceLabel(src)}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							)}
						</div>

						{/* Row 2: Selection / Sort / Group (left) & Count / View Switcher (right) */}
						<div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
							<div className="flex flex-wrap items-center gap-2">
								{paginatedCount > 0 && (
									<div className="flex shrink-0 items-center gap-1">
										<Button
											type="button"
											variant="outline"
											size="sm"
											onClick={onToggleCurrentPage}
											className="whitespace-nowrap bg-background"
											title="Chọn hoặc bỏ chọn toàn bộ chương trên trang này"
										>
											{isCurrentPageAllSelected ? (
												<CheckSquare
													className="size-3.5 text-primary"
													aria-hidden="true"
												/>
											) : isCurrentPageSomeSelected ? (
												<CheckSquare
													className="size-3.5 text-muted-foreground"
													aria-hidden="true"
												/>
											) : (
												<Square className="size-3.5" aria-hidden="true" />
											)}
											<span>
												Chọn ({selectedOnPageCount}/{paginatedCount})
											</span>
										</Button>

										<Tooltip>
											<TooltipTrigger asChild>
												<Button
													type="button"
													variant="ghost"
													size="icon-xs"
													aria-label="Mẹo thao tác nhanh"
													className="text-muted-foreground hover:text-foreground"
												>
													<Info className="size-3.5" aria-hidden="true" />
												</Button>
											</TooltipTrigger>
											<TooltipContent
												side="bottom"
												className="max-w-xs text-xs"
											>
												Mẹo: Giữ Ctrl để chọn nhiều, Shift để chọn theo khoảng,
												nhấn đúp vào chương để xem trang ảnh.
											</TooltipContent>
										</Tooltip>
									</div>
								)}

								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={onToggleSortOrder}
									className="whitespace-nowrap bg-background"
									title="Đảo thứ tự sắp xếp chương"
								>
									{sortOrder === "asc" ? (
										<ArrowUpNarrowWide
											className="size-3.5 text-muted-foreground"
											aria-hidden="true"
										/>
									) : (
										<ArrowDownWideNarrow
											className="size-3.5 text-muted-foreground"
											aria-hidden="true"
										/>
									)}
									<span>{sortOrder === "asc" ? "Cũ → Mới" : "Mới → Cũ"}</span>
								</Button>

								{hasAnyVolume && (
									<Button
										type="button"
										variant={groupByVolume ? "secondary" : "outline"}
										size="sm"
										onClick={onToggleGroupByVolume}
										className="whitespace-nowrap"
										title="Bật/Tắt phân nhóm theo Volume"
									>
										<Layers className="size-3.5" aria-hidden="true" />
										<span>Nhóm Vol</span>
									</Button>
								)}
							</div>

							<div className="flex shrink-0 flex-wrap items-center gap-2">
								<span className="whitespace-nowrap px-1 text-xs font-medium text-muted-foreground">
									{countSummary}
									{distinctLogicalCount !== totalFilteredCount && (
										<span className="ml-1">
											({distinctLogicalCount} chap logic)
										</span>
									)}
								</span>

								{/* Segmented Grid / List / Compact Switcher */}
								<LayoutGroup id="chapter-storage-view-mode">
									<div
										role="group"
										aria-label="Chế độ hiển thị chương"
										className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-background p-0.5"
									>
										<Button
											type="button"
											variant="ghost"
											size="xs"
											aria-pressed={viewMode === "grid"}
											title="Dạng thẻ trực quan"
											onClick={() => onViewModeChange("grid")}
											className={`relative overflow-hidden whitespace-nowrap transition-none hover:bg-transparent ${
												viewMode === "grid"
													? "text-foreground"
													: "text-muted-foreground hover:text-foreground"
											}`}
										>
											{viewMode === "grid" && (
												<AnimatedTabPill
													layoutId="chapter-storage-view-pill"
													className="rounded-md bg-primary/14 ring-1 ring-inset ring-primary/40 shadow-xs"
												/>
											)}
											<LayoutGrid
												className="relative z-10 size-3.5"
												aria-hidden="true"
											/>
											<span className="relative z-10">Grid</span>
										</Button>
										<Button
											type="button"
											variant="ghost"
											size="xs"
											aria-pressed={viewMode === "list"}
											title="Dạng danh sách cột cân đối"
											onClick={() => onViewModeChange("list")}
											className={`relative overflow-hidden whitespace-nowrap transition-none hover:bg-transparent ${
												viewMode === "list"
													? "text-foreground"
													: "text-muted-foreground hover:text-foreground"
											}`}
										>
											{viewMode === "list" && (
												<AnimatedTabPill
													layoutId="chapter-storage-view-pill"
													className="rounded-md bg-primary/14 ring-1 ring-inset ring-primary/40 shadow-xs"
												/>
											)}
											<List
												className="relative z-10 size-3.5"
												aria-hidden="true"
											/>
											<span className="relative z-10">List</span>
										</Button>
										<Button
											type="button"
											variant="ghost"
											size="xs"
											aria-pressed={viewMode === "compact"}
											title="Dạng gọn mật độ cao"
											onClick={() => onViewModeChange("compact")}
											className={`relative overflow-hidden whitespace-nowrap transition-none hover:bg-transparent ${
												viewMode === "compact"
													? "text-foreground"
													: "text-muted-foreground hover:text-foreground"
											}`}
										>
											{viewMode === "compact" && (
												<AnimatedTabPill
													layoutId="chapter-storage-view-pill"
													className="rounded-md bg-primary/14 ring-1 ring-inset ring-primary/40 shadow-xs"
												/>
											)}
											<Rows3
												className="relative z-10 size-3.5"
												aria-hidden="true"
											/>
											<span className="relative z-10">Gọn</span>
										</Button>
									</div>
								</LayoutGroup>
							</div>
						</div>
					</div>

					{/* Contextual Selection Batch Bar (only when >= 1 chapter selected) */}
					{selectedChapterCount > 0 && (
						<div
							data-testid="chapter-batch-bar"
							className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-warning-border/70 bg-warning-subtle/60 px-3.5 py-2.5"
						>
							<div className="flex flex-wrap items-center gap-2">
								<span className="inline-flex items-center gap-1.5 text-xs font-bold text-warning-foreground">
									<CheckSquare className="size-4" aria-hidden="true" />
									<span>
										Đã chọn {selectedChapterCount} / {totalFilteredCount} chương
									</span>
								</span>

								<Button
									type="button"
									variant="outline"
									size="xs"
									onClick={onToggleCurrentPage}
									className="bg-background whitespace-nowrap"
								>
									{isCurrentPageAllSelected
										? "Bỏ chọn trang này"
										: "Chọn hết trang này"}
								</Button>

								{totalFilteredCount > paginatedCount &&
									selectedChapterCount < totalFilteredCount && (
										<Button
											type="button"
											variant="default"
											size="xs"
											onClick={onSelectAllFiltered}
											className="whitespace-nowrap"
										>
											Chọn toàn bộ ({totalFilteredCount})
										</Button>
									)}

								<Button
									type="button"
									variant="ghost"
									size="xs"
									onClick={onDeselectAll}
									className="whitespace-nowrap"
								>
									<X className="size-3.5" aria-hidden="true" />
									<span>Bỏ chọn</span>
								</Button>
							</div>

							<div className="flex flex-wrap items-center gap-2">
								<Button
									type="button"
									variant="secondary"
									size="sm"
									onClick={onOpenBatchEdit}
									className="whitespace-nowrap"
									title="Gán Volume và sửa metadata hàng loạt"
								>
									<Layers className="size-3.5" aria-hidden="true" />
									<span>Gán Vol / Sửa</span>
								</Button>

								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={onOpenExportModal}
									className="bg-background whitespace-nowrap"
									title="Xuất các chapter đã chọn"
								>
									<Download
										className="size-3.5 text-success"
										aria-hidden="true"
									/>
									<span>Xuất đã chọn</span>
								</Button>

								<Button
									type="button"
									variant="destructive"
									size="sm"
									onClick={onOpenDeleteModal}
									className="whitespace-nowrap"
									title="Xóa các chapter đã chọn"
								>
									<Trash2 className="size-3.5" aria-hidden="true" />
									<span>Xóa đã chọn</span>
								</Button>
							</div>
						</div>
					)}
				</>
			)}
		</div>
	);
};
