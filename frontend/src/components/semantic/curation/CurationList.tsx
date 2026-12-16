import {
	AlertCircle,
	FilterX,
	Maximize2,
	Play,
	RefreshCw,
	Search,
	ShieldAlert,
} from "lucide-react";
import type React from "react";
import { useState } from "react";
import { MangaThumb } from "@/components/semantic/MangaThumb";
import { ReasonPopover } from "@/components/semantic/ReasonPopover";
import { CurationStatusBadge } from "@/components/semantic/StageBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import type { CurationPageDTO } from "@/types/semantic";
import { OverrideMenu } from "./OverrideMenu";

interface CurationListProps {
	items: CurationPageDTO[];
	total: number;
	nextCursor: string | null;
	isLoading: boolean;
	isError: boolean;
	statusFilter: string;
	flagFilter: string;
	searchText: string;
	onStatusFilterChange: (value: string) => void;
	onFlagFilterChange: (value: string) => void;
	onSearchTextChange: (value: string) => void;
	onLoadMore: () => void;
	onRetry: () => void;
	onEmptyScanCta: () => void;
	onPageUpdated: (updated: CurationPageDTO) => void;
}

const STATUS_OPTIONS: Array<{ value: string; label: string }> = [
	{ value: "all", label: "Mọi trạng thái" },
	{ value: "ELIGIBLE", label: "Hợp lệ (ELIGIBLE)" },
	{ value: "REVIEW", label: "Cần duyệt (REVIEW)" },
	{ value: "PENDING", label: "Chờ quét (PENDING)" },
	{ value: "EXCLUDED_CORRUPT", label: "Lỗi tệp" },
	{ value: "EXCLUDED_TOO_SMALL", label: "Quá nhỏ" },
	{ value: "EXCLUDED_BLANK", label: "Trang trắng/đen" },
	{ value: "EXCLUDED_LOW_INFO", label: "Ít chi tiết" },
	{ value: "EXCLUDED_JUNK_CREDIT", label: "Credit/tuyển dụng" },
	{ value: "EXCLUDED_JUNK_TL_NOTE", label: "Ghi chú dịch" },
	{ value: "EXCLUDED_NON_NARRATIVE_COVER", label: "Bìa/Mục lục" },
	{ value: "EXCLUDED_FANART_MEME", label: "Fanart/Meme" },
	{ value: "EXCLUDED_DUPLICATE", label: "Trùng trong chương" },
	{ value: "EXCLUDED_UNSUPPORTED_FORMAT", label: "Dải dọc/Banner" },
	{ value: "EXCLUDED_MANUAL", label: "Loại thủ công" },
];

const FLAG_OPTIONS: Array<{ value: string; label: string }> = [
	{ value: "all", label: "Mọi cờ hiệu" },
	{ value: "COLOR_PAGE", label: "COLOR_PAGE" },
	{ value: "NATIVE_SPREAD", label: "NATIVE_SPREAD" },
	{ value: "BLURRY", label: "BLURRY" },
	{ value: "LOW_RES", label: "LOW_RES" },
	{ value: "POSSIBLE_SPLASH", label: "POSSIBLE_SPLASH" },
	{ value: "CROSS_CHAPTER_DUP", label: "CROSS_CHAPTER_DUP" },
];

export const CurationList: React.FC<CurationListProps> = ({
	items,
	total,
	nextCursor,
	isLoading,
	isError,
	statusFilter,
	flagFilter,
	searchText,
	onStatusFilterChange,
	onFlagFilterChange,
	onSearchTextChange,
	onLoadMore,
	onRetry,
	onEmptyScanCta,
	onPageUpdated,
}) => {
	const [zoomPage, setZoomPage] = useState<CurationPageDTO | null>(null);
	const hasActiveFilters =
		statusFilter !== "all" || flagFilter !== "all" || searchText.trim() !== "";

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3">
				<div className="relative flex-1 min-w-52">
					<Search
						className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground"
						aria-hidden="true"
					/>
					<Input
						value={searchText}
						onChange={(e) => onSearchTextChange(e.target.value)}
						placeholder="Tìm theo page_uid hoặc manga_id…"
						className="pl-8"
						aria-label="Tìm trang curation"
					/>
				</div>

				<Select value={statusFilter} onValueChange={onStatusFilterChange}>
					<SelectTrigger className="w-48" aria-label="Lọc theo trạng thái">
						<SelectValue placeholder="Mọi trạng thái" />
					</SelectTrigger>
					<SelectContent>
						{STATUS_OPTIONS.map((opt) => (
							<SelectItem key={opt.value} value={opt.value}>
								{opt.label}
							</SelectItem>
						))}
					</SelectContent>
				</Select>

				<Select value={flagFilter} onValueChange={onFlagFilterChange}>
					<SelectTrigger className="w-44" aria-label="Lọc theo cờ hiệu">
						<SelectValue placeholder="Mọi cờ hiệu" />
					</SelectTrigger>
					<SelectContent>
						{FLAG_OPTIONS.map((opt) => (
							<SelectItem key={opt.value} value={opt.value}>
								{opt.label}
							</SelectItem>
						))}
					</SelectContent>
				</Select>

				{hasActiveFilters && (
					<Button
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => {
							onStatusFilterChange("all");
							onFlagFilterChange("all");
							onSearchTextChange("");
						}}
					>
						<FilterX className="mr-1.5 h-4 w-4" aria-hidden="true" />
						Xóa lọc
					</Button>
				)}

				<span className="ml-auto text-xs text-muted-foreground">
					Hiển thị {items.length} / {total.toLocaleString()} trang
				</span>
			</div>

			{isLoading && items.length === 0 ? (
				<div
					className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
					role="status"
					aria-label="Đang tải danh sách trang curation"
				>
					{["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8"].map((slot) => (
						<Skeleton
							key={`curation-card-skel-${slot}`}
							className="h-72 w-full rounded-xl"
						/>
					))}
				</div>
			) : isError ? (
				<Card className="border-destructive/40">
					<CardContent className="flex flex-col items-center justify-center gap-3 py-10 text-center">
						<AlertCircle
							className="h-8 w-8 text-destructive"
							aria-hidden="true"
						/>
						<div className="space-y-1">
							<p className="text-sm font-medium text-destructive">
								Không thể tải danh sách trang đã tinh tuyển
							</p>
							<p className="text-xs text-muted-foreground">
								Vui lòng kiểm tra kết nối máy chủ hoặc thử lại sau giây lát.
							</p>
						</div>
						<Button type="button" variant="outline" onClick={onRetry}>
							<RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
							Thử lại
						</Button>
					</CardContent>
				</Card>
			) : items.length === 0 ? (
				<Card>
					<CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
						<ShieldAlert
							className="h-10 w-10 text-muted-foreground"
							aria-hidden="true"
						/>
						<div className="space-y-1">
							<p className="text-sm font-semibold">
								Chưa có trang nào được tinh tuyển
							</p>
							<p className="text-xs text-muted-foreground">
								{hasActiveFilters
									? "Không có trang nào khớp bộ lọc hiện tại."
									: "Hãy chạy phiên quét tinh tuyển đầu tiên để phân loại hợp lệ / rác."}
							</p>
						</div>
						<Button type="button" onClick={onEmptyScanCta}>
							<Play className="mr-2 h-4 w-4" aria-hidden="true" />
							Quét ngay
						</Button>
					</CardContent>
				</Card>
			) : (
				<>
					<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
						{items.map((page) => (
							<Card
								key={page.page_uid}
								className="overflow-hidden flex flex-col justify-between"
							>
								<div className="relative aspect-[3/4] w-full bg-muted">
									<button
										type="button"
										onClick={() => setZoomPage(page)}
										aria-label={`Phóng to trang ${page.page_number}`}
										className="block h-full w-full text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
									>
										<MangaThumb
											src={page.thumb_url}
											alt={`Trang ${page.page_number} — ${page.page_uid}`}
											className="h-full w-full"
										/>
									</button>
									<div className="pointer-events-none absolute left-2 top-2 flex flex-wrap gap-1">
										<CurationStatusBadge
											status={page.effective_status}
											compact
											onImage
										/>
									</div>
									<span
										aria-hidden="true"
										className="pointer-events-none absolute bottom-2 right-2 inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-foreground/90 text-background shadow-md backdrop-blur-sm"
									>
										<Maximize2 className="h-3.5 w-3.5" />
									</span>
									{page.is_stale && (
										<Badge
											variant="outline"
											className="absolute right-2 top-2 border border-warning-border bg-warning-subtle text-warning-foreground text-xs shadow-md backdrop-blur-md"
										>
											Cũ
										</Badge>
									)}
								</div>

								<CardContent className="p-3 space-y-2.5">
									<div className="flex items-start justify-between gap-2">
										<div className="min-w-0">
											<div className="text-sm font-semibold">
												Trang {page.page_number}
											</div>
											<div className="truncate font-mono text-xs text-muted-foreground">
												{page.page_uid}
											</div>
										</div>
										<ReasonPopover reasons={page.reasons} flags={page.flags} />
									</div>

									{page.override?.mode && (
										<Badge variant="outline" className="text-xs">
											Ghi đè: {page.override.mode}
										</Badge>
									)}

									<div className="flex items-center justify-between gap-2 pt-1">
										<span className="text-xs text-muted-foreground">
											v{page.curation_version ?? "1.0.0"}
										</span>
										<OverrideMenu
											page={page}
											onUpdated={onPageUpdated}
											compact
										/>
									</div>
								</CardContent>
							</Card>
						))}
					</div>

					{nextCursor && (
						<div className="flex justify-center pt-2">
							<Button type="button" variant="outline" onClick={onLoadMore}>
								Tải thêm trang
							</Button>
						</div>
					)}
				</>
			)}

			<Dialog
				open={Boolean(zoomPage)}
				onOpenChange={(open) => {
					if (!open) setZoomPage(null);
				}}
			>
				<DialogContent className="max-w-3xl">
					{zoomPage && (
						<>
							<DialogHeader>
								<DialogTitle>Trang {zoomPage.page_number}</DialogTitle>
								<DialogDescription className="font-mono text-xs">
									{zoomPage.page_uid}
								</DialogDescription>
							</DialogHeader>
							<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 items-start">
								<MangaThumb
									src={zoomPage.thumb_url}
									alt={`Phóng to trang ${zoomPage.page_number}`}
									priority="high"
								/>
								<div className="space-y-3 text-xs">
									<div className="flex flex-wrap items-center gap-2">
										<CurationStatusBadge status={zoomPage.effective_status} />
										<ReasonPopover
											reasons={zoomPage.reasons}
											flags={zoomPage.flags}
										/>
									</div>
									<OverrideMenu
										page={zoomPage}
										onUpdated={(updated) => {
											onPageUpdated(updated);
											setZoomPage(null);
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
