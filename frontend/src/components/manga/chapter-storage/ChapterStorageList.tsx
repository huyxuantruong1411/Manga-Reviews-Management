import {
	BookOpen,
	Calendar,
	CheckSquare,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	ChevronsLeft,
	ChevronsRight,
	ChevronUp,
	Folder,
	FolderOpen,
	Pencil,
	Square,
	Upload,
	User,
	Users,
	X,
} from "lucide-react";
import type React from "react";
import { AnimatedViewSwitcher } from "@/components/motion/MotionPrimitives";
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
import { Skeleton } from "@/components/ui/skeleton";
import type { AppearanceLayout } from "@/hooks/useAppearance";
import { useDeferredSwitch } from "@/hooks/useDeferredSwitch";
import type { Chapter } from "@/types/chapter";
import type { ChapterViewMode } from "./ChapterStorageToolbar";

export interface ChapterVolumeGroup {
	volume: string | null;
	label: string;
	chapters: Chapter[];
	minChapter: string;
	maxChapter: string;
}

const getSourceMeta = (
	source?: string,
): { label: string; className: string } | null => {
	if (!source) return null;
	switch (source) {
		case "comix":
			return {
				label: "Comix",
				className: "border-info-border/70 bg-info-subtle text-info-foreground",
			};
		case "mangafire":
			return {
				label: "MangaFire",
				className:
					"border-warning-border/70 bg-warning-subtle text-warning-foreground",
			};
		case "mangadex":
			return {
				label: "MangaDex",
				className: "border-info-border/70 bg-info-subtle text-info-foreground",
			};
		default:
			return {
				label: "Import",
				className:
					"border-success-border/70 bg-success-subtle text-success-foreground",
			};
	}
};

const getListGridTemplate = (
	hasVol: boolean,
	hasGroupOrDate: boolean,
): string => {
	if (!hasVol && !hasGroupOrDate) {
		return "md:grid-cols-[1.75rem_minmax(5.5rem,0.55fr)_minmax(0,2.2fr)_minmax(5.5rem,0.65fr)_minmax(9.5rem,1.05fr)_auto]";
	}
	if (hasVol && !hasGroupOrDate) {
		return "md:grid-cols-[1.75rem_minmax(5.25rem,0.5fr)_minmax(4.5rem,0.45fr)_minmax(0,2.1fr)_minmax(5.5rem,0.65fr)_minmax(9.5rem,1fr)_auto]";
	}
	if (!hasVol && hasGroupOrDate) {
		return "md:grid-cols-[1.75rem_minmax(5.25rem,0.5fr)_minmax(0,1.9fr)_minmax(8rem,1fr)_minmax(5.25rem,0.6fr)_minmax(9rem,0.95fr)_auto]";
	}
	return "md:grid-cols-[1.75rem_minmax(5rem,0.45fr)_minmax(4.5rem,0.42fr)_minmax(0,1.75fr)_minmax(7.75rem,0.95fr)_minmax(5rem,0.58fr)_minmax(8.75rem,0.9fr)_auto]";
};

const getCompactGridTemplate = (
	hasVol: boolean,
	hasGroupOrDate: boolean,
): string => {
	if (!hasVol && !hasGroupOrDate) {
		return "md:grid-cols-[1.5rem_4.75rem_minmax(0,2.4fr)_3.75rem_7.5rem_auto]";
	}
	if (hasVol && !hasGroupOrDate) {
		return "md:grid-cols-[1.5rem_4.75rem_3.25rem_minmax(0,2.2fr)_3.75rem_7.5rem_auto]";
	}
	if (!hasVol && hasGroupOrDate) {
		return "md:grid-cols-[1.5rem_4.75rem_minmax(0,2fr)_minmax(7rem,0.9fr)_3.75rem_7.5rem_auto]";
	}
	return "md:grid-cols-[1.5rem_4.75rem_3.25rem_minmax(0,1.9fr)_minmax(7rem,0.85fr)_3.75rem_7.5rem_auto]";
};

export interface ChapterStorageListProps {
	loading: boolean;
	totalChaptersCount: number;
	totalFilteredCount: number;
	paginatedChapters: Chapter[];
	volumeGroups: ChapterVolumeGroup[];
	hasAnyVolume: boolean;
	groupByVolume: boolean;
	collapsedVolumes: Record<string, boolean>;
	viewMode: ChapterViewMode;
	displayLayout: AppearanceLayout;
	selectedChapterIds: string[];
	chapterPageSize: number | "all";
	chapterCurrentPage: number;
	totalPages: number;
	startIndex: number;
	endIndex: number;
	jumpPageInput: string;
	pageNumbers: Array<number | "ellipsis">;
	listTopRef: React.RefObject<HTMLDivElement | null>;
	onToggleVolumeCollapse: (label: string) => void;
	onSelectVolume: (chapters: Chapter[]) => void;
	onChapterSelect: (id: string, e: React.MouseEvent) => void;
	onOpenChapter: (chap: Chapter) => void;
	onOpenSingleEdit: (chap: Chapter) => void;
	onOpenReader: (chapterId: string, pageNumber?: number) => void;
	onClearFilters: () => void;
	onOpenImportModal: () => void;
	onPageSizeChange: (size: number | "all") => void;
	onPageChange: (page: number) => void;
	onJumpInputChange: (val: string) => void;
	onJumpSubmit: (e: React.FormEvent) => void;
}

const formatPublishDate = (value?: string | null): string | null => {
	if (!value) return null;
	const dt = new Date(value);
	if (Number.isNaN(dt.getTime())) return null;
	return dt.toLocaleDateString();
};

export const ChapterStorageList: React.FC<ChapterStorageListProps> = ({
	loading,
	totalChaptersCount,
	totalFilteredCount,
	paginatedChapters,
	volumeGroups,
	hasAnyVolume,
	groupByVolume,
	collapsedVolumes,
	viewMode,
	displayLayout,
	selectedChapterIds,
	chapterPageSize,
	chapterCurrentPage,
	totalPages,
	startIndex,
	endIndex,
	jumpPageInput,
	pageNumbers,
	listTopRef,
	onToggleVolumeCollapse,
	onSelectVolume,
	onChapterSelect,
	onOpenChapter,
	onOpenSingleEdit,
	onOpenReader,
	onClearFilters,
	onOpenImportModal,
	onPageSizeChange,
	onPageChange,
	onJumpInputChange,
	onJumpSubmit,
}) => {
	const gridLayoutClass =
		displayLayout === "compact"
			? "grid grid-cols-1 gap-2.5 sm:grid-cols-[repeat(auto-fill,minmax(265px,1fr))]"
			: displayLayout === "cinematic"
				? "grid grid-cols-1 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(285px,1fr))]"
				: "grid grid-cols-1 gap-3.5 sm:grid-cols-[repeat(auto-fill,minmax(275px,1fr))]";

	const gridCardSurfaceClass =
		displayLayout === "compact"
			? "p-3"
			: displayLayout === "cinematic"
				? "p-4 bg-card/85 shadow-sm hover:shadow-md"
				: displayLayout === "mangadex"
					? "p-4 border-l-2 border-l-transparent hover:border-l-primary"
					: "p-4";

	const renderChapterGrid = (chapList: Chapter[]) => (
		<div className={gridLayoutClass}>
			{chapList.map((chap) => {
				const isSelected = selectedChapterIds.includes(chap.id);
				const sourceMeta = getSourceMeta(chap.source);
				const pubDate = formatPublishDate(chap.publish_at);
				const hasSecondaryMeta = Boolean(
					chap.scanlation_group || chap.uploader || pubDate,
				);

				return (
					<div
						key={chap.id}
						data-testid="chapter-card"
						onClick={(e) => onChapterSelect(chap.id, e)}
						onDoubleClick={() => onOpenChapter(chap)}
						className={`group relative flex cursor-pointer select-none flex-col justify-between rounded-xl border transition-colors ${gridCardSurfaceClass} ${
							isSelected
								? "border-primary bg-primary/5 ring-1 ring-primary/30"
								: "border-border bg-background/60 hover:border-primary/40 hover:bg-card"
						}`}
					>
						<div>
							{/* Zone 1: Header */}
							<div className="flex items-start justify-between gap-2">
								<div className="flex min-w-0 flex-1 items-center gap-2.5">
									<div
										className={`inline-flex size-9 shrink-0 items-center justify-center rounded-lg ${
											isSelected
												? "bg-primary text-primary-foreground"
												: "bg-primary/10 text-primary"
										}`}
									>
										<Folder className="size-4" aria-hidden="true" />
									</div>
									<div className="min-w-0 flex-1">
										<h4 className="truncate text-sm font-bold text-foreground transition-colors group-hover:text-primary">
											Chapter {chap.chapter_number}
										</h4>
										{chap.title && (
											<p
												className="line-clamp-1 text-xs text-muted-foreground"
												title={chap.title}
											>
												{chap.title}
											</p>
										)}
									</div>
								</div>

								<div className="flex shrink-0 items-center gap-1">
									<Button
										type="button"
										variant="ghost"
										size="icon-xs"
										aria-label={`Sửa metadata Chapter ${chap.chapter_number}`}
										title="Sửa metadata chương"
										onClick={(e) => {
											e.stopPropagation();
											onOpenSingleEdit(chap);
										}}
										className="text-muted-foreground hover:text-warning"
									>
										<Pencil className="size-3.5" aria-hidden="true" />
									</Button>
									<Button
										type="button"
										variant="ghost"
										size="icon-xs"
										aria-label={
											isSelected
												? `Bỏ chọn Chapter ${chap.chapter_number}`
												: `Chọn Chapter ${chap.chapter_number}`
										}
										aria-pressed={isSelected}
										onClick={(e) => onChapterSelect(chap.id, e)}
										className={
											isSelected
												? "text-primary hover:text-primary"
												: "text-muted-foreground hover:text-foreground"
										}
									>
										{isSelected ? (
											<CheckSquare className="size-4" aria-hidden="true" />
										) : (
											<Square className="size-4" aria-hidden="true" />
										)}
									</Button>
								</div>
							</div>

							{/* Zone 2: Clean Metadata Strip */}
							<div className="mt-3 flex flex-wrap items-center gap-1.5">
								<Badge variant="secondary" className="font-semibold">
									{chap.page_count} trang
								</Badge>
								{chap.volume && (
									<Badge
										variant="outline"
										className="border-warning-border/70 bg-warning-subtle font-semibold text-warning-foreground"
									>
										Vol. {chap.volume}
									</Badge>
								)}
								{chap.language && (
									<Badge
										variant="outline"
										className="border-info-border/70 bg-info-subtle font-semibold uppercase text-info-foreground"
									>
										{chap.language}
									</Badge>
								)}
								{sourceMeta && (
									<Badge
										variant="outline"
										className={`font-medium ${sourceMeta.className}`}
									>
										{sourceMeta.label}
									</Badge>
								)}
							</div>

							{hasSecondaryMeta && (
								<div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
									{chap.scanlation_group && (
										<span
											className="inline-flex min-w-0 items-center gap-1"
											title={`Nhóm dịch: ${chap.scanlation_group}`}
										>
											<Users className="size-3 shrink-0" aria-hidden="true" />
											<span className="max-w-44 truncate">
												{chap.scanlation_group}
											</span>
										</span>
									)}
									{chap.uploader && (
										<span
											className="inline-flex min-w-0 items-center gap-1"
											title={`Người đăng: ${chap.uploader}`}
										>
											<User className="size-3 shrink-0" aria-hidden="true" />
											<span className="max-w-36 truncate">{chap.uploader}</span>
										</span>
									)}
									{pubDate && (
										<span
											className="inline-flex items-center gap-1 whitespace-nowrap"
											title={`Ngày đăng: ${new Date(chap.publish_at ?? "").toLocaleString()}`}
										>
											<Calendar
												className="size-3 shrink-0"
												aria-hidden="true"
											/>
											<span>{pubDate}</span>
										</span>
									)}
								</div>
							)}
						</div>

						{/* Zone 3: Balanced Zero-Truncation Footer */}
						<div className="mt-3.5 flex items-center gap-2 border-t border-border/60 pt-3">
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={(e) => {
									e.stopPropagation();
									onOpenChapter(chap);
								}}
								className="shrink-0 whitespace-nowrap"
								title="Xem và quản lý các trang ảnh bên trong chapter"
							>
								<FolderOpen className="size-3.5" aria-hidden="true" />
								<span>Xem ảnh</span>
							</Button>

							<Button
								type="button"
								variant="default"
								size="sm"
								onClick={(e) => {
									e.stopPropagation();
									onOpenReader(chap.id, 1);
								}}
								className="flex-1 whitespace-nowrap font-semibold"
								title="Đọc chapter này trong trình đọc toàn màn hình"
							>
								<BookOpen className="size-3.5" aria-hidden="true" />
								<span>Đọc ngay</span>
							</Button>
						</div>
					</div>
				);
			})}
		</div>
	);

	const renderChapterList = (chapList: Chapter[]) => {
		const allSelected =
			chapList.length > 0 &&
			chapList.every((c) => selectedChapterIds.includes(c.id));
		const someSelected = chapList.some((c) =>
			selectedChapterIds.includes(c.id),
		);
		const hasVol = chapList.some((c) => Boolean(c.volume));
		const hasGroupOrDate = chapList.some((c) =>
			Boolean(c.scanlation_group || c.uploader || c.publish_at),
		);
		const gridColsClass = getListGridTemplate(hasVol, hasGroupOrDate);
		const rowPaddingClass =
			displayLayout === "compact"
				? "py-2"
				: displayLayout === "cinematic"
					? "py-3.5"
					: "py-2.5";
		const rowZebraClass =
			displayLayout === "mangadex" ? "even:bg-muted/15" : "";

		const selectAllBtn = (
			<Button
				type="button"
				variant="ghost"
				size="icon-xs"
				aria-label={
					allSelected
						? "Bỏ chọn toàn bộ danh sách này"
						: "Chọn toàn bộ danh sách này"
				}
				onClick={() => onSelectVolume(chapList)}
				className={allSelected ? "text-primary" : "text-muted-foreground"}
			>
				{allSelected ? (
					<CheckSquare className="size-4" aria-hidden="true" />
				) : someSelected ? (
					<CheckSquare
						className="size-4 text-muted-foreground"
						aria-hidden="true"
					/>
				) : (
					<Square className="size-4" aria-hidden="true" />
				)}
			</Button>
		);

		return (
			<div
				data-testid="chapter-list"
				className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card"
			>
				{/* Desktop Proportional Column Header */}
				<div
					data-testid="chapter-list-header"
					className={`hidden items-center gap-x-4 bg-muted/40 px-4 py-2.5 text-xs font-semibold text-muted-foreground md:grid ${gridColsClass}`}
				>
					<div>{selectAllBtn}</div>
					<div data-col="chapter">Chương</div>
					{hasVol && <div data-col="volume">Tập</div>}
					<div data-col="title">Tiêu đề</div>
					{hasGroupOrDate && <div data-col="group">Nhóm / Ngày</div>}
					<div data-col="pages" className="text-right">
						Trang
					</div>
					<div data-col="meta">Ngôn ngữ &amp; Nguồn</div>
					<div data-col="actions" className="text-right">
						Thao tác
					</div>
				</div>

				{/* Mobile Header */}
				<div className="flex items-center gap-2.5 bg-muted/40 px-4 py-2.5 text-xs font-semibold text-muted-foreground md:hidden">
					{selectAllBtn}
					<span>Danh sách chương ({chapList.length})</span>
				</div>

				{chapList.map((chap) => {
					const isSelected = selectedChapterIds.includes(chap.id);
					const sourceMeta = getSourceMeta(chap.source);
					const pubDate = formatPublishDate(chap.publish_at);

					return (
						<div
							key={chap.id}
							data-testid="chapter-row"
							onClick={(e) => onChapterSelect(chap.id, e)}
							onDoubleClick={() => onOpenChapter(chap)}
							className={`group cursor-pointer select-none px-4 transition-colors ${rowPaddingClass} ${
								isSelected
									? "bg-primary/5"
									: `${rowZebraClass} hover:bg-muted/35`
							}`}
						>
							{/* Desktop Proportional Columnar Row */}
							<div
								className={`hidden items-center gap-x-4 md:grid ${gridColsClass}`}
							>
								<div>
									<Button
										type="button"
										variant="ghost"
										size="icon-xs"
										aria-label={
											isSelected
												? `Bỏ chọn Chapter ${chap.chapter_number}`
												: `Chọn Chapter ${chap.chapter_number}`
										}
										aria-pressed={isSelected}
										onClick={(e) => onChapterSelect(chap.id, e)}
										className={
											isSelected
												? "text-primary hover:text-primary"
												: "text-muted-foreground hover:text-foreground"
										}
									>
										{isSelected ? (
											<CheckSquare className="size-4" aria-hidden="true" />
										) : (
											<Square className="size-4" aria-hidden="true" />
										)}
									</Button>
								</div>

								<div
									data-col="chapter"
									className="whitespace-nowrap text-sm font-bold text-foreground tabular-nums"
								>
									Ch. {chap.chapter_number}
								</div>

								{hasVol && (
									<div data-col="volume" className="min-w-0">
										{chap.volume ? (
											<Badge
												variant="outline"
												className="border-warning-border/70 bg-warning-subtle font-semibold text-warning-foreground"
											>
												Vol. {chap.volume}
											</Badge>
										) : (
											<span className="text-xs text-muted-foreground">—</span>
										)}
									</div>
								)}

								<div
									data-col="title"
									className="min-w-0 truncate text-sm font-medium text-foreground/95"
									title={chap.title || undefined}
								>
									{chap.title || (
										<span className="text-xs font-normal text-muted-foreground">
											—
										</span>
									)}
								</div>

								{hasGroupOrDate && (
									<div
										data-col="group"
										className="flex min-w-0 flex-col gap-0.5 text-xs text-muted-foreground"
									>
										{chap.scanlation_group && (
											<span
												className="inline-flex min-w-0 items-center gap-1"
												title={`Nhóm dịch: ${chap.scanlation_group}`}
											>
												<Users className="size-3 shrink-0" aria-hidden="true" />
												<span className="truncate">
													{chap.scanlation_group}
												</span>
											</span>
										)}
										{!chap.scanlation_group && chap.uploader && (
											<span
												className="inline-flex min-w-0 items-center gap-1"
												title={`Người đăng: ${chap.uploader}`}
											>
												<User className="size-3 shrink-0" aria-hidden="true" />
												<span className="truncate">{chap.uploader}</span>
											</span>
										)}
										{pubDate && (
											<span
												className="inline-flex items-center gap-1 whitespace-nowrap"
												title={`Ngày đăng: ${new Date(chap.publish_at ?? "").toLocaleString()}`}
											>
												<Calendar
													className="size-3 shrink-0"
													aria-hidden="true"
												/>
												<span>{pubDate}</span>
											</span>
										)}
										{!chap.scanlation_group && !chap.uploader && !pubDate && (
											<span>—</span>
										)}
									</div>
								)}

								<div
									data-col="pages"
									className="whitespace-nowrap text-right text-xs tabular-nums"
								>
									<span className="font-semibold text-foreground">
										{chap.page_count}
									</span>{" "}
									<span className="text-muted-foreground">trang</span>
								</div>

								<div
									data-col="meta"
									className="flex min-w-0 items-center gap-2 whitespace-nowrap"
								>
									{chap.language && (
										<Badge
											variant="outline"
											className="border-info-border/70 bg-info-subtle font-semibold uppercase text-info-foreground"
										>
											{chap.language}
										</Badge>
									)}
									{sourceMeta && (
										<Badge
											variant="outline"
											className={`font-medium ${sourceMeta.className}`}
										>
											{sourceMeta.label}
										</Badge>
									)}
								</div>

								<div
									data-col="actions"
									className="flex shrink-0 items-center justify-end gap-1.5"
								>
									<Button
										type="button"
										variant="ghost"
										size="icon-sm"
										aria-label={`Sửa metadata Chapter ${chap.chapter_number}`}
										title="Sửa metadata chương"
										onClick={(e) => {
											e.stopPropagation();
											onOpenSingleEdit(chap);
										}}
										className="text-muted-foreground hover:text-warning"
									>
										<Pencil className="size-3.5" aria-hidden="true" />
									</Button>
									<Button
										type="button"
										variant="ghost"
										size="sm"
										onClick={(e) => {
											e.stopPropagation();
											onOpenChapter(chap);
										}}
										className="whitespace-nowrap border border-border/70 bg-transparent hover:bg-muted"
										title="Xem và quản lý các trang ảnh bên trong chapter"
									>
										<FolderOpen className="size-3.5" aria-hidden="true" />
										<span>Xem ảnh</span>
									</Button>
									<Button
										type="button"
										variant="outline"
										size="sm"
										onClick={(e) => {
											e.stopPropagation();
											onOpenReader(chap.id, 1);
										}}
										className="whitespace-nowrap border-primary/40 bg-primary/10 font-semibold text-foreground transition-colors hover:border-primary hover:bg-primary hover:text-primary-foreground group-hover:border-primary group-hover:bg-primary group-hover:text-primary-foreground"
										title="Đọc chapter này ngay"
									>
										<BookOpen className="size-3.5" aria-hidden="true" />
										<span>Đọc ngay</span>
									</Button>
								</div>
							</div>

							{/* Mobile Compact Stacked Row */}
							<div className="flex flex-col gap-2 md:hidden">
								<div className="flex items-start gap-2.5">
									<Button
										type="button"
										variant="ghost"
										size="icon-xs"
										aria-label={
											isSelected
												? `Bỏ chọn Chapter ${chap.chapter_number}`
												: `Chọn Chapter ${chap.chapter_number}`
										}
										aria-pressed={isSelected}
										onClick={(e) => onChapterSelect(chap.id, e)}
										className={`mt-0.5 shrink-0 ${
											isSelected
												? "text-primary hover:text-primary"
												: "text-muted-foreground hover:text-foreground"
										}`}
									>
										{isSelected ? (
											<CheckSquare className="size-4" aria-hidden="true" />
										) : (
											<Square className="size-4" aria-hidden="true" />
										)}
									</Button>

									<div className="min-w-0 flex-1 space-y-1">
										<div className="flex flex-wrap items-center gap-1.5">
											<span className="text-sm font-bold text-foreground tabular-nums">
												Ch. {chap.chapter_number}
											</span>
											{chap.volume && (
												<Badge
													variant="outline"
													className="border-warning-border/70 bg-warning-subtle font-semibold text-warning-foreground"
												>
													Vol. {chap.volume}
												</Badge>
											)}
											{chap.title && (
												<span className="max-w-full truncate text-sm text-foreground/90">
													{chap.title}
												</span>
											)}
										</div>
										<div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
											<span className="font-medium text-foreground tabular-nums">
												{chap.page_count} trang
											</span>
											{chap.language && (
												<span className="uppercase">{chap.language}</span>
											)}
											{sourceMeta && <span>{sourceMeta.label}</span>}
											{pubDate && <span>{pubDate}</span>}
										</div>
									</div>
								</div>

								<div className="flex items-center justify-end gap-1.5 pl-8">
									<Button
										type="button"
										variant="ghost"
										size="icon-sm"
										aria-label={`Sửa metadata Chapter ${chap.chapter_number}`}
										title="Sửa metadata chương"
										onClick={(e) => {
											e.stopPropagation();
											onOpenSingleEdit(chap);
										}}
										className="text-muted-foreground hover:text-warning"
									>
										<Pencil className="size-3.5" aria-hidden="true" />
									</Button>
									<Button
										type="button"
										variant="ghost"
										size="sm"
										onClick={(e) => {
											e.stopPropagation();
											onOpenChapter(chap);
										}}
										className="whitespace-nowrap border border-border/70 bg-transparent hover:bg-muted"
									>
										<FolderOpen className="size-3.5" aria-hidden="true" />
										<span>Xem ảnh</span>
									</Button>
									<Button
										type="button"
										variant="outline"
										size="sm"
										onClick={(e) => {
											e.stopPropagation();
											onOpenReader(chap.id, 1);
										}}
										className="whitespace-nowrap border-primary/40 bg-primary/10 font-semibold text-primary hover:border-primary hover:bg-primary hover:text-primary-foreground"
									>
										<BookOpen className="size-3.5" aria-hidden="true" />
										<span>Đọc ngay</span>
									</Button>
								</div>
							</div>
						</div>
					);
				})}
			</div>
		);
	};

	const renderChapterCompact = (chapList: Chapter[]) => {
		const allSelected =
			chapList.length > 0 &&
			chapList.every((c) => selectedChapterIds.includes(c.id));
		const someSelected = chapList.some((c) =>
			selectedChapterIds.includes(c.id),
		);
		const hasVol = chapList.some((c) => Boolean(c.volume));
		const hasGroupOrDate = chapList.some((c) =>
			Boolean(c.scanlation_group || c.uploader || c.publish_at),
		);
		const gridColsClass = getCompactGridTemplate(hasVol, hasGroupOrDate);

		return (
			<div
				data-testid="chapter-compact-list"
				className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card"
			>
				{/* Compact Header */}
				<div
					className={`hidden items-center gap-x-3 bg-muted/40 px-3 py-1.5 text-xs font-semibold text-muted-foreground md:grid ${gridColsClass}`}
				>
					<div>
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							aria-label={
								allSelected
									? "Bỏ chọn toàn bộ danh sách này"
									: "Chọn toàn bộ danh sách này"
							}
							onClick={() => onSelectVolume(chapList)}
							className={allSelected ? "text-primary" : "text-muted-foreground"}
						>
							{allSelected ? (
								<CheckSquare className="size-3.5" aria-hidden="true" />
							) : someSelected ? (
								<CheckSquare
									className="size-3.5 text-muted-foreground"
									aria-hidden="true"
								/>
							) : (
								<Square className="size-3.5" aria-hidden="true" />
							)}
						</Button>
					</div>
					<div>Chương</div>
					{hasVol && <div>Tập</div>}
					<div>Tiêu đề</div>
					{hasGroupOrDate && <div>Nhóm / Ngày</div>}
					<div className="text-right">Trang</div>
					<div>Ngôn ngữ</div>
					<div className="text-right">Đọc</div>
				</div>

				{chapList.map((chap) => {
					const isSelected = selectedChapterIds.includes(chap.id);
					const sourceMeta = getSourceMeta(chap.source);
					const pubDate = formatPublishDate(chap.publish_at);
					const langSource = [chap.language?.toUpperCase(), sourceMeta?.label]
						.filter(Boolean)
						.join(" · ");

					return (
						<div
							key={chap.id}
							data-testid="chapter-compact-row"
							onClick={(e) => onChapterSelect(chap.id, e)}
							onDoubleClick={() => onOpenChapter(chap)}
							className={`cursor-pointer select-none px-3 py-1.5 text-xs transition-colors ${
								isSelected
									? "bg-primary/5"
									: "even:bg-muted/15 hover:bg-muted/35"
							}`}
						>
							{/* Desktop Dense Single-Line Typography Row */}
							<div
								className={`hidden items-center gap-x-3 md:grid ${gridColsClass}`}
							>
								<div>
									<Button
										type="button"
										variant="ghost"
										size="icon-xs"
										aria-label={
											isSelected
												? `Bỏ chọn Chapter ${chap.chapter_number}`
												: `Chọn Chapter ${chap.chapter_number}`
										}
										aria-pressed={isSelected}
										onClick={(e) => onChapterSelect(chap.id, e)}
										className={`size-6 ${
											isSelected
												? "text-primary hover:text-primary"
												: "text-muted-foreground hover:text-foreground"
										}`}
									>
										{isSelected ? (
											<CheckSquare className="size-3.5" aria-hidden="true" />
										) : (
											<Square className="size-3.5" aria-hidden="true" />
										)}
									</Button>
								</div>

								<div className="whitespace-nowrap font-bold text-foreground tabular-nums">
									Ch. {chap.chapter_number}
								</div>

								{hasVol && (
									<div className="whitespace-nowrap text-muted-foreground tabular-nums">
										{chap.volume ? `V.${chap.volume}` : "—"}
									</div>
								)}

								<div
									className="min-w-0 truncate text-foreground/90"
									title={chap.title || undefined}
								>
									{chap.title || (
										<span className="text-muted-foreground">—</span>
									)}
								</div>

								{hasGroupOrDate && (
									<div className="min-w-0 truncate text-muted-foreground">
										{chap.scanlation_group || chap.uploader || pubDate || "—"}
									</div>
								)}

								<div className="whitespace-nowrap text-right text-muted-foreground tabular-nums">
									{chap.page_count}p
								</div>

								<div className="min-w-0 truncate font-mono text-muted-foreground">
									{langSource || "—"}
								</div>

								<div className="flex shrink-0 items-center justify-end gap-1">
									<Button
										type="button"
										variant="ghost"
										size="icon-xs"
										aria-label={`Sửa metadata Chapter ${chap.chapter_number}`}
										title="Sửa metadata chương"
										onClick={(e) => {
											e.stopPropagation();
											onOpenSingleEdit(chap);
										}}
										className="size-6 text-muted-foreground hover:text-warning"
									>
										<Pencil className="size-3" aria-hidden="true" />
									</Button>
									<Button
										type="button"
										variant="ghost"
										size="icon-xs"
										aria-label={`Xem ảnh Chapter ${chap.chapter_number}`}
										title="Xem trang ảnh"
										onClick={(e) => {
											e.stopPropagation();
											onOpenChapter(chap);
										}}
										className="size-6 text-muted-foreground hover:text-foreground"
									>
										<FolderOpen className="size-3" aria-hidden="true" />
									</Button>
									<Button
										type="button"
										variant="outline"
										size="xs"
										onClick={(e) => {
											e.stopPropagation();
											onOpenReader(chap.id, 1);
										}}
										className="h-6 whitespace-nowrap border-primary/40 bg-primary/10 px-2 font-semibold text-primary hover:border-primary hover:bg-primary hover:text-primary-foreground"
									>
										Đọc
									</Button>
								</div>
							</div>

							{/* Mobile Dense Single-Row */}
							<div className="flex items-center gap-2 md:hidden">
								<Button
									type="button"
									variant="ghost"
									size="icon-xs"
									aria-label={
										isSelected
											? `Bỏ chọn Chapter ${chap.chapter_number}`
											: `Chọn Chapter ${chap.chapter_number}`
									}
									aria-pressed={isSelected}
									onClick={(e) => onChapterSelect(chap.id, e)}
									className={`size-6 shrink-0 ${
										isSelected
											? "text-primary hover:text-primary"
											: "text-muted-foreground hover:text-foreground"
									}`}
								>
									{isSelected ? (
										<CheckSquare className="size-3.5" aria-hidden="true" />
									) : (
										<Square className="size-3.5" aria-hidden="true" />
									)}
								</Button>
								<span className="shrink-0 font-bold text-foreground tabular-nums">
									Ch. {chap.chapter_number}
								</span>
								<span className="min-w-0 flex-1 truncate text-muted-foreground">
									{chap.title || `${chap.page_count}p`}
								</span>
								<span className="shrink-0 text-muted-foreground tabular-nums">
									{chap.page_count}p
								</span>
								<Button
									type="button"
									variant="ghost"
									size="icon-xs"
									aria-label={`Xem ảnh Chapter ${chap.chapter_number}`}
									title="Xem trang ảnh"
									onClick={(e) => {
										e.stopPropagation();
										onOpenChapter(chap);
									}}
									className="size-6 shrink-0 text-muted-foreground hover:text-foreground"
								>
									<FolderOpen className="size-3" aria-hidden="true" />
								</Button>
								<Button
									type="button"
									variant="outline"
									size="xs"
									onClick={(e) => {
										e.stopPropagation();
										onOpenReader(chap.id, 1);
									}}
									className="h-6 shrink-0 whitespace-nowrap border-primary/40 bg-primary/10 px-2 font-semibold text-primary hover:border-primary hover:bg-primary hover:text-primary-foreground"
								>
									Đọc
								</Button>
							</div>
						</div>
					);
				})}
			</div>
		);
	};

	const { renderedKey: renderedViewMode, isSwitching: isViewSwitching } =
		useDeferredSwitch(viewMode, {
			enabled: !loading && paginatedChapters.length > 0,
			minSkeletonMs: 80,
		});

	const renderChapters = (chapList: Chapter[]) => {
		if (renderedViewMode === "list") return renderChapterList(chapList);
		if (renderedViewMode === "compact") return renderChapterCompact(chapList);
		return renderChapterGrid(chapList);
	};

	const renderViewSkeleton = (mode: ChapterViewMode) => {
		if (mode === "list") {
			return (
				<div
					role="status"
					aria-label="Đang tải danh sách chương..."
					className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card"
				>
					{Array.from({ length: 8 }).map((_, idx) => (
						<div
							key={`list-skeleton-${idx}`}
							className="flex items-center gap-4 px-4 py-3"
						>
							<Skeleton className="size-4 rounded" />
							<Skeleton className="h-4 w-16" />
							<Skeleton className="h-4 flex-1 max-w-sm" />
							<Skeleton className="hidden h-4 w-14 md:block" />
							<Skeleton className="hidden h-5 w-24 rounded-full md:block" />
							<Skeleton className="ml-auto h-8 w-20 rounded-lg" />
						</div>
					))}
				</div>
			);
		}
		if (mode === "compact") {
			return (
				<div
					role="status"
					aria-label="Đang tải danh sách chương..."
					className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card"
				>
					{Array.from({ length: 10 }).map((_, idx) => (
						<div
							key={`compact-skeleton-${idx}`}
							className="flex items-center gap-3 px-3 py-2"
						>
							<Skeleton className="size-3.5 rounded" />
							<Skeleton className="h-3.5 w-14" />
							<Skeleton className="h-3.5 flex-1 max-w-md" />
							<Skeleton className="h-3.5 w-10" />
							<Skeleton className="h-6 w-12 rounded-md" />
						</div>
					))}
				</div>
			);
		}
		return (
			<div
				role="status"
				aria-label="Đang tải danh sách chương..."
				className={gridLayoutClass}
			>
				{Array.from({ length: 6 }).map((_, idx) => (
					<div
						key={`chap-skeleton-${idx}`}
						className="space-y-3 rounded-xl border border-border bg-background/60 p-4"
					>
						<div className="flex items-center gap-2.5">
							<Skeleton className="size-9 rounded-lg" />
							<div className="flex-1 space-y-1.5">
								<Skeleton className="h-4 w-28" />
								<Skeleton className="h-3 w-40" />
							</div>
						</div>
						<div className="flex gap-1.5">
							<Skeleton className="h-5 w-16 rounded-full" />
							<Skeleton className="h-5 w-12 rounded-full" />
							<Skeleton className="h-5 w-20 rounded-full" />
						</div>
						<div className="flex gap-2 border-t border-border/60 pt-3">
							<Skeleton className="h-8 w-24 rounded-lg" />
							<Skeleton className="h-8 flex-1 rounded-lg" />
						</div>
					</div>
				))}
			</div>
		);
	};

	if (loading) {
		return renderViewSkeleton(viewMode);
	}

	if (totalFilteredCount === 0) {
		const isFiltered = totalChaptersCount > 0;
		return (
			<div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-muted/20 px-6 py-14 text-center">
				<FolderOpen
					className="size-10 text-muted-foreground/60"
					aria-hidden="true"
				/>
				<div className="space-y-1">
					<p className="text-sm font-bold text-foreground">
						{isFiltered
							? "Không tìm thấy chương phù hợp bộ lọc"
							: "Chưa có chapter nào trong Storage"}
					</p>
					<p className="mx-auto max-w-md text-xs text-muted-foreground">
						{isFiltered
							? "Thử thay đổi từ khóa tìm kiếm hoặc xóa bộ lọc hiện tại để xem lại toàn bộ danh sách."
							: "Tải xuống các chương qua MangaDex API hoặc import trực tiếp từ thư mục trên máy tính của bạn."}
					</p>
				</div>
				{isFiltered ? (
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={onClearFilters}
					>
						<X className="size-3.5" aria-hidden="true" />
						<span>Xóa bộ lọc</span>
					</Button>
				) : (
					<Button
						type="button"
						variant="default"
						size="sm"
						onClick={onOpenImportModal}
					>
						<Upload className="size-3.5" aria-hidden="true" />
						<span>Import từ Folder</span>
					</Button>
				)}
			</div>
		);
	}

	return (
		<div ref={listTopRef} className="space-y-4">
			{isViewSwitching ? (
				<AnimatedViewSwitcher viewKey={`skeleton-${viewMode}`}>
					<div data-testid="chapter-view-switch-skeleton">
						{renderViewSkeleton(viewMode)}
					</div>
				</AnimatedViewSwitcher>
			) : (
				<AnimatedViewSwitcher viewKey={`content-${renderedViewMode}`}>
					{groupByVolume && hasAnyVolume && volumeGroups.length > 1 ? (
						<div className="space-y-3.5">
							{volumeGroups.map((volGroup) => {
								const isCollapsed = Boolean(collapsedVolumes[volGroup.label]);
								const volIds = volGroup.chapters.map((c) => c.id);
								const allVolSelected =
									volIds.length > 0 &&
									volIds.every((id) => selectedChapterIds.includes(id));
								const someVolSelected = volIds.some((id) =>
									selectedChapterIds.includes(id),
								);

								return (
									<div
										key={volGroup.label}
										className="overflow-hidden rounded-xl border border-border bg-muted/20"
									>
										<div
											onClick={() => onToggleVolumeCollapse(volGroup.label)}
											className="flex cursor-pointer select-none items-center justify-between gap-3 border-b border-border bg-card px-4 py-3 transition-colors hover:bg-muted/40"
										>
											<div className="flex min-w-0 items-center gap-2.5">
												<Button
													type="button"
													variant="ghost"
													size="icon-xs"
													aria-label={
														allVolSelected
															? `Bỏ chọn ${volGroup.label}`
															: `Chọn ${volGroup.label}`
													}
													onClick={(e) => {
														e.stopPropagation();
														onSelectVolume(volGroup.chapters);
													}}
													className={
														allVolSelected
															? "text-primary"
															: "text-muted-foreground"
													}
												>
													{allVolSelected ? (
														<CheckSquare
															className="size-4"
															aria-hidden="true"
														/>
													) : someVolSelected ? (
														<CheckSquare
															className="size-4 text-muted-foreground"
															aria-hidden="true"
														/>
													) : (
														<Square className="size-4" aria-hidden="true" />
													)}
												</Button>
												<span className="truncate text-sm font-bold text-foreground">
													{volGroup.label === "No Volume"
														? "Chưa phân tập"
														: volGroup.label}
												</span>
												<Badge variant="secondary" className="font-medium">
													{volGroup.chapters.length} chương
													{volGroup.minChapter
														? ` (Ch. ${volGroup.minChapter}–${volGroup.maxChapter})`
														: ""}
												</Badge>
											</div>

											<span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground">
												<span className="hidden sm:inline">
													{isCollapsed ? "Mở rộng" : "Thu gọn"}
												</span>
												{isCollapsed ? (
													<ChevronDown className="size-4" aria-hidden="true" />
												) : (
													<ChevronUp className="size-4" aria-hidden="true" />
												)}
											</span>
										</div>

										{!isCollapsed && (
											<div className="p-3.5">
												{renderChapters(volGroup.chapters)}
											</div>
										)}
									</div>
								);
							})}
						</div>
					) : (
						renderChapters(paginatedChapters)
					)}
				</AnimatedViewSwitcher>
			)}

			{/* Single Smart Bottom Pagination Bar (hidden when <= 12 chapters) */}
			{totalFilteredCount > 12 && (
				<div
					data-testid="chapter-pagination"
					className="flex flex-col items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 px-4 py-3 lg:flex-row"
				>
					<div className="flex flex-wrap items-center justify-center gap-3 text-xs text-muted-foreground">
						<span>
							Hiển thị{" "}
							<strong className="font-bold text-foreground">
								{startIndex + 1}–{endIndex}
							</strong>{" "}
							/{" "}
							<strong className="font-bold text-foreground">
								{totalFilteredCount}
							</strong>{" "}
							chương
							{totalPages > 1 && ` (Trang ${chapterCurrentPage}/${totalPages})`}
						</span>

						<div className="flex items-center gap-2">
							<span>Cỡ trang:</span>
							<Select
								value={String(chapterPageSize)}
								onValueChange={(val) =>
									onPageSizeChange(val === "all" ? "all" : Number(val))
								}
							>
								<SelectTrigger
									size="sm"
									aria-label="Số chương mỗi trang"
									className="h-8 bg-background text-xs font-semibold"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent position="popper">
									{[12, 24, 48, 96, 120].map((size) => (
										<SelectItem key={size} value={String(size)}>
											{size} / trang
										</SelectItem>
									))}
									<SelectItem value="all">
										Tất cả ({totalFilteredCount})
									</SelectItem>
								</SelectContent>
							</Select>
						</div>
					</div>

					{totalPages > 1 && (
						<div className="flex flex-wrap items-center justify-center gap-1">
							<Button
								type="button"
								variant="outline"
								size="icon-sm"
								disabled={chapterCurrentPage <= 1}
								onClick={() => onPageChange(1)}
								aria-label="Về trang đầu"
							>
								<ChevronsLeft className="size-4" aria-hidden="true" />
							</Button>
							<Button
								type="button"
								variant="outline"
								size="icon-sm"
								disabled={chapterCurrentPage <= 1}
								onClick={() => onPageChange(chapterCurrentPage - 1)}
								aria-label="Trang trước"
							>
								<ChevronLeft className="size-4" aria-hidden="true" />
							</Button>

							{pageNumbers.map((item, idx) =>
								item === "ellipsis" ? (
									<span
										key={`ellipsis-${idx}`}
										className="select-none px-2 text-xs text-muted-foreground"
									>
										...
									</span>
								) : (
									<Button
										key={item}
										type="button"
										variant={
											item === chapterCurrentPage ? "default" : "outline"
										}
										size="icon-sm"
										aria-current={
											item === chapterCurrentPage ? "page" : undefined
										}
										onClick={() => onPageChange(item)}
										className="font-semibold"
									>
										{item}
									</Button>
								),
							)}

							<Button
								type="button"
								variant="outline"
								size="icon-sm"
								disabled={chapterCurrentPage >= totalPages}
								onClick={() => onPageChange(chapterCurrentPage + 1)}
								aria-label="Trang sau"
							>
								<ChevronRight className="size-4" aria-hidden="true" />
							</Button>
							<Button
								type="button"
								variant="outline"
								size="icon-sm"
								disabled={chapterCurrentPage >= totalPages}
								onClick={() => onPageChange(totalPages)}
								aria-label="Đến trang cuối"
							>
								<ChevronsRight className="size-4" aria-hidden="true" />
							</Button>
						</div>
					)}

					{totalPages > 1 && (
						<form
							onSubmit={onJumpSubmit}
							className="flex items-center gap-1.5 text-xs"
						>
							<span className="text-muted-foreground">Nhảy tới:</span>
							<Input
								type="number"
								min={1}
								max={totalPages}
								aria-label="Số trang muốn nhảy tới"
								placeholder={String(chapterCurrentPage)}
								value={jumpPageInput}
								onChange={(e) => onJumpInputChange(e.target.value)}
								className="h-8 w-16 bg-background text-center text-xs font-semibold"
							/>
							<Button type="submit" variant="secondary" size="sm">
								Đi
							</Button>
						</form>
					)}
				</div>
			)}
		</div>
	);
};
