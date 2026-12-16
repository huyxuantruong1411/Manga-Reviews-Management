import { CheckSquare, Keyboard } from "lucide-react";
import type React from "react";
import { Button } from "@/components/ui/button";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";

export type GridDensity = "comfortable" | "balanced" | "compact";
export type PageStatusFilter =
	| "all"
	| "ELIGIBLE"
	| "REVIEW"
	| "PENDING"
	| "EXCLUDED"
	| "SELECTED";

interface FilterPillItem {
	key: PageStatusFilter;
	label: string;
	count: number;
}

interface PageGridToolbarProps {
	focusedMangaTitle?: string;
	focusedMangaId: string;
	filteredCount: number;
	totalCount: number;
	unlockedVisibleUids: string[];
	onSelectAllUnlocked: (uids: string[]) => void;
	density: GridDensity;
	onDensityChange: (next: GridDensity) => void;
	statusFilter: PageStatusFilter;
	onStatusFilterChange: (next: PageStatusFilter) => void;
	filterPills: FilterPillItem[];
}

export const PageGridToolbar: React.FC<PageGridToolbarProps> = ({
	focusedMangaTitle,
	focusedMangaId,
	filteredCount,
	totalCount,
	unlockedVisibleUids,
	onSelectAllUnlocked,
	density,
	onDensityChange,
	statusFilter,
	onStatusFilterChange,
	filterPills,
}) => {
	return (
		<>
			<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
				<span className="text-muted-foreground">
					Lưới trang:{" "}
					<strong className="text-foreground">
						{focusedMangaTitle || focusedMangaId}
					</strong>{" "}
					({filteredCount} / {totalCount.toLocaleString("vi-VN")} trang)
				</span>

				<div className="flex flex-wrap items-center gap-1.5">
					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={unlockedVisibleUids.length === 0}
						onClick={() => onSelectAllUnlocked(unlockedVisibleUids)}
						className="h-7 px-2 text-xs"
					>
						<CheckSquare className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
						Chọn hợp lệ ({unlockedVisibleUids.length})
					</Button>

					<fieldset
						className="inline-flex items-center rounded-lg border border-border bg-muted/40 p-0.5"
						aria-label="Mật độ lưới trang"
					>
						<legend className="sr-only">Mật độ lưới trang</legend>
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
								onClick={() => onDensityChange(opt.key)}
								className={`rounded-md px-2 py-0.5 text-xs font-medium transition-colors cursor-pointer ${
									density === opt.key
										? "bg-background text-foreground shadow-2xs"
										: "text-muted-foreground hover:text-foreground"
								}`}
							>
								{opt.label}
							</button>
						))}
					</fieldset>

					<Popover>
						<PopoverTrigger asChild>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								className="h-7 px-2 text-xs"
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

			<div className="flex flex-wrap items-center gap-1.5">
				{filterPills.map((pill) => {
					const active = statusFilter === pill.key;
					return (
						<button
							key={pill.key}
							type="button"
							aria-pressed={active}
							onClick={() => onStatusFilterChange(pill.key)}
							className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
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
		</>
	);
};
