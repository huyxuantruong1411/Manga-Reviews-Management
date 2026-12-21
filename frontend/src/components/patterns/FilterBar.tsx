import { cn } from "cn";
import { RotateCcw, Search, SlidersHorizontal, X } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
	SheetTrigger,
} from "@/components/ui/sheet";

export interface FilterBarProps {
	searchValue: string;
	onSearchChange: (value: string) => void;
	searchPlaceholder?: string;
	searchAriaLabel?: string;
	activeFilterCount?: number;
	onResetFilters?: () => void;
	resetLabel?: string;
	/** Inline filter controls displayed on desktop (md+) */
	inlineFilters?: React.ReactNode;
	/** Rich facet filters shown inside mobile Sheet (and optionally desktop drawer) */
	sheetFilters?: React.ReactNode;
	sheetTitle?: string;
	sheetDescription?: string;
	/** Trailing controls such as sort dropdown or view switcher */
	trailing?: React.ReactNode;
	className?: string;
}

export const FilterBar: React.FC<FilterBarProps> = ({
	searchValue,
	onSearchChange,
	searchPlaceholder = "Tìm kiếm...",
	searchAriaLabel = "Tìm kiếm",
	activeFilterCount = 0,
	onResetFilters,
	resetLabel = "Đặt lại",
	inlineFilters,
	sheetFilters,
	sheetTitle = "Bộ lọc nâng cao",
	sheetDescription = "Tinh chỉnh tiêu chí hiển thị cho danh sách hiện tại.",
	trailing,
	className,
}) => {
	const [sheetOpen, setSheetOpen] = useState(false);

	return (
		<div
			data-slot="filter-bar"
			className={cn(
				"flex flex-col gap-2.5 rounded-2xl border border-border bg-card p-3 sm:flex-row sm:flex-wrap sm:items-center",
				className,
			)}
		>
			{/* Search input */}
			<div className="relative min-w-0 flex-1 sm:min-w-[220px]">
				<Search
					className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
					aria-hidden="true"
				/>
				<Input
					type="search"
					value={searchValue}
					onChange={(e) => onSearchChange(e.target.value)}
					placeholder={searchPlaceholder}
					aria-label={searchAriaLabel}
					className="h-9 pr-8 pl-9"
				/>
				{searchValue && (
					<Button
						type="button"
						variant="ghost"
						size="icon-xs"
						onClick={() => onSearchChange("")}
						aria-label="Xóa từ khóa tìm kiếm"
						className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
					>
						<X className="size-3.5" />
					</Button>
				)}
			</div>

			{/* Inline filters on larger viewports */}
			{inlineFilters && (
				<div className="hidden flex-wrap items-center gap-2 md:flex">
					{inlineFilters}
				</div>
			)}

			{/* Facet filter sheet trigger (mobile or when sheetFilters provided) */}
			{sheetFilters && (
				<Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
					<SheetTrigger asChild>
						<Button
							type="button"
							variant="outline"
							size="default"
							className="h-9"
						>
							<SlidersHorizontal className="size-4" />
							<span>Bộ lọc</span>
							{activeFilterCount > 0 && (
								<Badge variant="default" className="ml-0.5 h-5 px-1.5">
									{activeFilterCount}
								</Badge>
							)}
						</Button>
					</SheetTrigger>
					<SheetContent side="right" className="w-full sm:max-w-md">
						<SheetHeader>
							<SheetTitle>{sheetTitle}</SheetTitle>
							<SheetDescription>{sheetDescription}</SheetDescription>
						</SheetHeader>
						<div className="flex-1 overflow-y-auto px-4 pb-6">
							{sheetFilters}
						</div>
					</SheetContent>
				</Sheet>
			)}

			{/* Reset button */}
			{onResetFilters && (activeFilterCount > 0 || searchValue.length > 0) && (
				<Button
					type="button"
					variant="ghost"
					size="default"
					onClick={onResetFilters}
					className="h-9 text-muted-foreground hover:text-foreground"
				>
					<RotateCcw className="size-3.5" />
					<span>{resetLabel}</span>
				</Button>
			)}

			{/* Trailing controls (Sort / View toggle) */}
			{trailing && (
				<div className="flex flex-wrap items-center gap-2 sm:ml-auto">
					{trailing}
				</div>
			)}
		</div>
	);
};
