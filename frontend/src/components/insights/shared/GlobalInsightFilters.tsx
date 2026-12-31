import {
	ChevronDown,
	ChevronUp,
	Filter,
	RotateCcw,
	SlidersHorizontal,
} from "lucide-react";
import type React from "react";
import { useState } from "react";
import { CollapsiblePanel } from "@/components/motion/MotionPrimitives";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
	SheetTrigger,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import {
	countPopulationFilters,
	DEFAULT_POPULATION_FILTER,
	type PopulationFilter,
} from "@/lib/dynamicChartEngine";
import type { CohortScope, MinReliability } from "@/types/insights";

export interface GlobalInsightFiltersProps {
	scope: CohortScope;
	minRel: MinReliability;
	fdrOnly: boolean;
	onScopeChange: (scope: CohortScope) => void;
	onMinRelChange: (minRel: MinReliability) => void;
	onFdrOnlyChange: (fdrOnly: boolean) => void;
	visibleCount?: number;
	populationFilter?: PopulationFilter;
	onPopulationFilterChange?: (next: PopulationFilter) => void;
	filteredMangaCount?: number;
	totalMangaCount?: number;
	languageOptions?: string[];
	tagOptions?: Array<{ id: string; label: string }>;
}

export const GlobalInsightFilters: React.FC<GlobalInsightFiltersProps> = ({
	scope,
	minRel,
	fdrOnly,
	onScopeChange,
	onMinRelChange,
	onFdrOnlyChange,
	visibleCount,
	populationFilter,
	onPopulationFilterChange,
	filteredMangaCount,
	totalMangaCount,
	languageOptions = [],
	tagOptions = [],
}) => {
	const [mobileOpen, setMobileOpen] = useState(false);
	const [cohortOpen, setCohortOpen] = useState(false);

	const activePopCount = populationFilter
		? countPopulationFilters(populationFilter)
		: 0;

	const patchPop = (partial: Partial<PopulationFilter>) => {
		if (!populationFilter || !onPopulationFilterChange) return;
		onPopulationFilterChange({ ...populationFilter, ...partial });
	};

	const baseControls = (
		<>
			<div className="flex items-center gap-2">
				<Label
					htmlFor="insight-scope-select"
					className="shrink-0 text-xs font-medium text-muted-foreground"
				>
					Nhóm dữ liệu
				</Label>
				<Select
					value={scope}
					onValueChange={(v) => onScopeChange(v as CohortScope)}
				>
					<SelectTrigger id="insight-scope-select" className="h-8 w-44 text-xs">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="all_library">Toàn thư viện</SelectItem>
						<SelectItem value="completed_only">Chỉ đã hoàn thành</SelectItem>
					</SelectContent>
				</Select>
			</div>

			<div className="flex items-center gap-2">
				<Label
					htmlFor="insight-rel-select"
					className="shrink-0 text-xs font-medium text-muted-foreground"
				>
					Tin cậy tối thiểu
				</Label>
				<Select
					value={minRel}
					onValueChange={(v) => onMinRelChange(v as MinReliability)}
				>
					<SelectTrigger id="insight-rel-select" className="h-8 w-40 text-xs">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="high">Cao</SelectItem>
						<SelectItem value="medium">Trung bình</SelectItem>
						<SelectItem value="low">Thấp (tín hiệu yếu)</SelectItem>
					</SelectContent>
				</Select>
			</div>

			<div className="flex items-center gap-2">
				<Switch
					id="insight-fdr-switch"
					checked={fdrOnly}
					onCheckedChange={onFdrOnlyChange}
				/>
				<Label
					htmlFor="insight-fdr-switch"
					className="text-xs font-medium text-foreground"
				>
					Chỉ tín hiệu vượt FDR
				</Label>
			</div>
		</>
	);

	const cohortControls = populationFilter && onPopulationFilterChange && (
		<div className="space-y-3 border-t border-border/60 pt-3">
			<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
				<div className="space-y-1">
					<Label
						htmlFor="pop-pub-status"
						className="text-xs text-muted-foreground"
					>
						Trạng thái phát hành
					</Label>
					<Select
						value={populationFilter.publicationStatus}
						onValueChange={(v) => patchPop({ publicationStatus: v })}
					>
						<SelectTrigger
							id="pop-pub-status"
							aria-label="Lọc trạng thái phát hành"
							className="h-8 text-xs"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="all">Tất cả phát hành</SelectItem>
							<SelectItem value="completed">Đã kết thúc (completed)</SelectItem>
							<SelectItem value="ongoing">Đang xuất bản (ongoing)</SelectItem>
							<SelectItem value="hiatus">Tạm ngưng (hiatus)</SelectItem>
							<SelectItem value="cancelled">Đã hủy (cancelled)</SelectItem>
						</SelectContent>
					</Select>
				</div>

				<div className="space-y-1">
					<Label htmlFor="pop-demo" className="text-xs text-muted-foreground">
						Đối tượng (Demographic)
					</Label>
					<Select
						value={populationFilter.demographic}
						onValueChange={(v) => patchPop({ demographic: v })}
					>
						<SelectTrigger
							id="pop-demo"
							aria-label="Lọc đối tượng Demographic"
							className="h-8 text-xs"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="all">Tất cả</SelectItem>
							<SelectItem value="seinen">Seinen</SelectItem>
							<SelectItem value="shounen">Shounen</SelectItem>
							<SelectItem value="shoujo">Shoujo</SelectItem>
							<SelectItem value="josei">Josei</SelectItem>
							<SelectItem value="unspecified">Chưa rõ</SelectItem>
						</SelectContent>
					</Select>
				</div>

				<div className="space-y-1">
					<Label htmlFor="pop-lang" className="text-xs text-muted-foreground">
						Ngôn ngữ gốc
					</Label>
					<Select
						value={populationFilter.language}
						onValueChange={(v) => patchPop({ language: v })}
					>
						<SelectTrigger
							id="pop-lang"
							aria-label="Lọc ngôn ngữ gốc"
							className="h-8 text-xs"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="all">Mọi ngôn ngữ</SelectItem>
							{languageOptions.map((lang) => (
								<SelectItem key={lang} value={lang}>
									{lang}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>

				<div className="space-y-1">
					<Label
						htmlFor="pop-read-status"
						className="text-xs text-muted-foreground"
					>
						Trạng thái đọc
					</Label>
					<Select
						value={populationFilter.readStatus}
						onValueChange={(v) => patchPop({ readStatus: v })}
					>
						<SelectTrigger
							id="pop-read-status"
							aria-label="Lọc trạng thái đọc"
							className="h-8 text-xs"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="all">Tất cả trạng thái</SelectItem>
							<SelectItem value="completed">Đã đọc xong</SelectItem>
							<SelectItem value="unread">Chưa đọc</SelectItem>
							<SelectItem value="plan_to_read">Kế hoạch đọc</SelectItem>
							<SelectItem value="on_hold">Tạm dừng</SelectItem>
							<SelectItem value="dropped">Đã bỏ</SelectItem>
							<SelectItem value="reading">Đang đọc</SelectItem>
						</SelectContent>
					</Select>
				</div>

				<div className="space-y-1">
					<Label
						htmlFor="pop-content-rating"
						className="text-xs text-muted-foreground"
					>
						Phân loại nội dung
					</Label>
					<Select
						value={populationFilter.contentRating}
						onValueChange={(v) => patchPop({ contentRating: v })}
					>
						<SelectTrigger
							id="pop-content-rating"
							aria-label="Lọc phân loại nội dung"
							className="h-8 text-xs"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="all">Tất cả mức</SelectItem>
							<SelectItem value="safe">Safe</SelectItem>
							<SelectItem value="suggestive">Suggestive</SelectItem>
							<SelectItem value="erotica">Erotica</SelectItem>
							<SelectItem value="pornographic">Pornographic</SelectItem>
						</SelectContent>
					</Select>
				</div>

				<div className="space-y-1">
					<Label
						htmlFor="pop-oneshot"
						className="text-xs text-muted-foreground"
					>
						Oneshot
					</Label>
					<Select
						value={populationFilter.oneshotMode}
						onValueChange={(v) =>
							patchPop({
								oneshotMode: v as PopulationFilter["oneshotMode"],
							})
						}
					>
						<SelectTrigger
							id="pop-oneshot"
							aria-label="Lọc Oneshot"
							className="h-8 text-xs"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="all">Gồm cả Oneshot & Series</SelectItem>
							<SelectItem value="exclude_oneshot">
								Bỏ Oneshot (chỉ Series)
							</SelectItem>
							<SelectItem value="only_oneshot">Chỉ xem Oneshot</SelectItem>
						</SelectContent>
					</Select>
				</div>

				<div className="space-y-1">
					<Label htmlFor="pop-tag" className="text-xs text-muted-foreground">
						Chứa thẻ (Tag)
					</Label>
					<Select
						value={populationFilter.requiredTagId ?? "all"}
						onValueChange={(v) =>
							patchPop({ requiredTagId: v === "all" ? null : v })
						}
					>
						<SelectTrigger
							id="pop-tag"
							aria-label="Lọc theo thẻ Tag"
							className="h-8 text-xs"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="all">Mọi thẻ</SelectItem>
							{tagOptions.slice(0, 60).map((tag) => (
								<SelectItem key={tag.id} value={tag.id}>
									{tag.label}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>

				<div className="grid grid-cols-2 gap-2">
					<div className="space-y-1">
						<Label
							htmlFor="pop-year-min"
							className="text-xs text-muted-foreground"
						>
							Từ năm
						</Label>
						<Input
							id="pop-year-min"
							type="number"
							value={populationFilter.yearMin ?? ""}
							onChange={(e) => {
								const v = Number.parseInt(e.target.value, 10);
								patchPop({ yearMin: Number.isFinite(v) ? v : null });
							}}
							placeholder="1980"
							aria-label="Từ năm phát hành"
							className="h-8 text-xs tabular-nums"
						/>
					</div>
					<div className="space-y-1">
						<Label
							htmlFor="pop-year-max"
							className="text-xs text-muted-foreground"
						>
							Đến năm
						</Label>
						<Input
							id="pop-year-max"
							type="number"
							value={populationFilter.yearMax ?? ""}
							onChange={(e) => {
								const v = Number.parseInt(e.target.value, 10);
								patchPop({ yearMax: Number.isFinite(v) ? v : null });
							}}
							placeholder="2026"
							aria-label="Đến năm phát hành"
							className="h-8 text-xs tabular-nums"
						/>
					</div>
				</div>
			</div>

			<div className="flex flex-wrap items-center gap-4">
				<div className="flex items-center gap-2">
					<Switch
						id="pop-award-only"
						checked={populationFilter.awardOnly}
						onCheckedChange={(v) => patchPop({ awardOnly: v })}
					/>
					<Label htmlFor="pop-award-only" className="text-xs">
						Chỉ đạt giải thưởng
					</Label>
				</div>
				<div className="flex items-center gap-2">
					<Switch
						id="pop-official-en"
						checked={populationFilter.officialEnOnly}
						onCheckedChange={(v) => patchPop({ officialEnOnly: v })}
					/>
					<Label htmlFor="pop-official-en" className="text-xs">
						Chỉ có Official English
					</Label>
				</div>
				<div className="flex items-center gap-2">
					<Switch
						id="pop-rated-only"
						checked={populationFilter.ratedOnly}
						onCheckedChange={(v) => patchPop({ ratedOnly: v })}
					/>
					<Label htmlFor="pop-rated-only" className="text-xs">
						Chỉ đã chấm điểm
					</Label>
				</div>
				{activePopCount > 0 && (
					<Button
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onPopulationFilterChange(DEFAULT_POPULATION_FILTER)}
						className="ml-auto h-7 text-xs"
					>
						<RotateCcw className="size-3.5" />
						<span>Xóa lọc đối tượng</span>
					</Button>
				)}
			</div>
		</div>
	);

	return (
		<div className="space-y-2.5 rounded-2xl border border-border bg-card px-3.5 py-2.5">
			<div className="flex flex-wrap items-center justify-between gap-2.5">
				<div className="hidden flex-wrap items-center gap-4 md:flex">
					{baseControls}
				</div>

				<div className="flex items-center gap-2 md:hidden">
					<Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
						<SheetTrigger asChild>
							<Button type="button" variant="outline" size="sm" className="h-8">
								<SlidersHorizontal className="size-3.5" />
								<span>Bộ lọc</span>
								{activePopCount > 0 && (
									<Badge variant="secondary" className="ml-0.5 px-1.5 text-2xs">
										{activePopCount}
									</Badge>
								)}
							</Button>
						</SheetTrigger>
						<SheetContent
							side="bottom"
							className="max-h-[85dvh] space-y-4 overflow-y-auto pb-8"
						>
							<SheetHeader>
								<SheetTitle>Bộ lọc phân tích</SheetTitle>
								<SheetDescription>
									Điều chỉnh nhóm đối tượng, độ tin cậy và kiểm định FDR.
								</SheetDescription>
							</SheetHeader>
							<div className="flex flex-col gap-4 px-4">
								{baseControls}
								{cohortControls}
							</div>
						</SheetContent>
					</Sheet>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					{typeof filteredMangaCount === "number" &&
						typeof totalMangaCount === "number" &&
						totalMangaCount > 0 && (
							<Badge variant="outline" className="text-xs tabular-nums">
								Đang xét: {filteredMangaCount} / {totalMangaCount} manga
							</Badge>
						)}

					{populationFilter && onPopulationFilterChange && (
						<Button
							type="button"
							variant={activePopCount > 0 ? "secondary" : "outline"}
							size="sm"
							onClick={() => setCohortOpen((v) => !v)}
							aria-expanded={cohortOpen}
							className="hidden h-8 text-xs md:inline-flex"
						>
							<Filter className="size-3.5" />
							<span>Nhóm đối tượng đang xét</span>
							{activePopCount > 0 && (
								<Badge variant="outline" className="px-1.5 text-2xs">
									{activePopCount}
								</Badge>
							)}
							{cohortOpen ? (
								<ChevronUp className="size-3.5" />
							) : (
								<ChevronDown className="size-3.5" />
							)}
						</Button>
					)}

					{typeof visibleCount === "number" && (
						<span
							aria-live="polite"
							className="text-xs font-medium text-muted-foreground tabular-nums"
						>
							{visibleCount} kết quả
						</span>
					)}
				</div>
			</div>

			<div className="hidden md:block">
				<CollapsiblePanel isOpen={cohortOpen}>
					{cohortControls}
				</CollapsiblePanel>
			</div>
		</div>
	);
};
