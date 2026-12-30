import { FilterX, RefreshCw, Search, Sparkles } from "lucide-react";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { formatRelativeVi, formatViNumber } from "@/lib/semanticFormat";
import type {
	CoordMode,
	ExportFormat,
	SemanticExportItem,
} from "@/types/semantic";

export type ExportSortMode = "newest" | "oldest" | "records_desc" | "size_desc";
export type ExportStatusFilter =
	| "all"
	| "completed"
	| "partial"
	| "failed"
	| "expired";
export type ExportFormatFilter = "all" | ExportFormat;
export type ExportCoordFilter = "all" | CoordMode;

interface ExportToolbarProps {
	totalCount: number;
	filteredCount: number;
	completedCount: number;
	issueCount: number;
	expiredCount: number;
	latestExport: SemanticExportItem | null;
	searchQuery: string;
	statusFilter: ExportStatusFilter;
	formatFilter: ExportFormatFilter;
	coordFilter: ExportCoordFilter;
	sortMode: ExportSortMode;
	hasActiveFilters: boolean;
	isFetching: boolean;
	onSearchChange: (value: string) => void;
	onStatusChange: (value: ExportStatusFilter) => void;
	onFormatChange: (value: ExportFormatFilter) => void;
	onCoordChange: (value: ExportCoordFilter) => void;
	onSortChange: (value: ExportSortMode) => void;
	onResetFilters: () => void;
	onRefresh: () => void;
}

export const ExportToolbar: React.FC<ExportToolbarProps> = ({
	totalCount,
	filteredCount,
	completedCount,
	issueCount,
	expiredCount,
	latestExport,
	searchQuery,
	statusFilter,
	formatFilter,
	coordFilter,
	sortMode,
	hasActiveFilters,
	isFetching,
	onSearchChange,
	onStatusChange,
	onFormatChange,
	onCoordChange,
	onSortChange,
	onResetFilters,
	onRefresh,
}) => {
	return (
		<Card>
			<CardContent className="py-3.5 space-y-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex flex-wrap items-center gap-2 text-xs">
						<Badge variant="secondary">
							Tổng: {formatViNumber(totalCount)} gói
						</Badge>
						<Badge
							variant="outline"
							className="bg-success-subtle text-success-foreground border-success-border"
						>
							Thành công: {formatViNumber(completedCount)}
						</Badge>
						{issueCount > 0 ? (
							<Badge
								variant="outline"
								className="bg-warning-subtle text-warning-foreground border-warning-border"
							>
								Cần kiểm tra: {formatViNumber(issueCount)}
							</Badge>
						) : null}
						{expiredCount > 0 ? (
							<Badge
								variant="outline"
								className="bg-muted text-muted-foreground border-border"
							>
								Hết hạn: {formatViNumber(expiredCount)}
							</Badge>
						) : null}
						{latestExport ? (
							<Badge
								variant="outline"
								className="bg-info-subtle text-info-foreground border-info-border"
							>
								<Sparkles className="mr-1 h-3 w-3" aria-hidden={true} />
								Mới nhất: {latestExport.export_id} ·{" "}
								{formatRelativeVi(latestExport.created_at)}
							</Badge>
						) : null}
					</div>
					<Button
						type="button"
						size="sm"
						variant="outline"
						className="h-8 cursor-pointer"
						disabled={isFetching}
						onClick={onRefresh}
					>
						<RefreshCw
							className={
								isFetching
									? "mr-1.5 h-3.5 w-3.5 animate-spin"
									: "mr-1.5 h-3.5 w-3.5"
							}
							aria-hidden={true}
						/>
						Làm mới
					</Button>
				</div>

				<div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-6">
					<div className="relative sm:col-span-2 lg:col-span-2 min-w-0">
						<Search
							className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground"
							aria-hidden={true}
						/>
						<Input
							value={searchQuery}
							onChange={(e) => onSearchChange(e.target.value)}
							aria-label="Tìm kiếm gói xuất"
							placeholder="Tìm mã gói, ghi chú, truyện, nguồn..."
							className="h-9 pl-8 text-xs w-full min-w-0"
						/>
					</div>

					<Select
						value={statusFilter}
						onValueChange={(v) => onStatusChange(v as ExportStatusFilter)}
					>
						<SelectTrigger
							aria-label="Lọc trạng thái gói xuất"
							className="h-9 w-full min-w-0 text-xs cursor-pointer"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="all">Tất cả trạng thái</SelectItem>
							<SelectItem value="completed">Thành công</SelectItem>
							<SelectItem value="partial">Một phần</SelectItem>
							<SelectItem value="failed">Thất bại</SelectItem>
							<SelectItem value="expired">Hết hạn</SelectItem>
						</SelectContent>
					</Select>

					<Select
						value={formatFilter}
						onValueChange={(v) => onFormatChange(v as ExportFormatFilter)}
					>
						<SelectTrigger
							aria-label="Lọc định dạng gói xuất"
							className="h-9 w-full min-w-0 text-xs cursor-pointer"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="all">Mọi định dạng</SelectItem>
							<SelectItem value="jsonl">JSONL</SelectItem>
							<SelectItem value="jsonl+npy">JSONL + NPY</SelectItem>
							<SelectItem value="parquet">Parquet</SelectItem>
							<SelectItem value="audit_pdf">PDF Kiểm định AI</SelectItem>
						</SelectContent>
					</Select>

					<Select
						value={coordFilter}
						onValueChange={(v) => onCoordChange(v as ExportCoordFilter)}
					>
						<SelectTrigger
							aria-label="Lọc hệ tọa độ gói xuất"
							className="h-9 w-full min-w-0 text-xs cursor-pointer"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="all">Mọi tọa độ</SelectItem>
							<SelectItem value="normalized">normalized</SelectItem>
							<SelectItem value="pixel">pixel</SelectItem>
							<SelectItem value="lmm_1000">lmm_1000</SelectItem>
						</SelectContent>
					</Select>

					<Select
						value={sortMode}
						onValueChange={(v) => onSortChange(v as ExportSortMode)}
					>
						<SelectTrigger
							aria-label="Sắp xếp gói xuất"
							className="h-9 w-full min-w-0 text-xs cursor-pointer"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="newest">Mới nhất trước</SelectItem>
							<SelectItem value="oldest">Cũ nhất trước</SelectItem>
							<SelectItem value="records_desc">Nhiều bản ghi nhất</SelectItem>
							<SelectItem value="size_desc">Dung lượng lớn nhất</SelectItem>
						</SelectContent>
					</Select>
				</div>

				<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
					<span>
						Hiển thị {formatViNumber(filteredCount)} /{" "}
						{formatViNumber(totalCount)} gói xuất
					</span>
					{hasActiveFilters ? (
						<Button
							type="button"
							size="sm"
							variant="ghost"
							className="h-7 px-2 text-xs cursor-pointer"
							onClick={onResetFilters}
						>
							<FilterX className="mr-1 h-3.5 w-3.5" aria-hidden={true} />
							Xóa bộ lọc
						</Button>
					) : null}
				</div>
			</CardContent>
		</Card>
	);
};
