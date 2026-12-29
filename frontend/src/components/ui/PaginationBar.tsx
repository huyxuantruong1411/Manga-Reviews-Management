import {
	ChevronLeft,
	ChevronRight,
	ChevronsLeft,
	ChevronsRight,
} from "lucide-react";
import type React from "react";
import { useMemo } from "react";

interface PaginationBarProps {
	currentPage: number;
	totalItems: number;
	pageSize: number;
	onPageChange: (page: number) => void;
	pageSizeOptions?: number[];
	onPageSizeChange?: (size: number) => void;
	itemLabel?: string;
	compact?: boolean;
	className?: string;
}

export const PaginationBar: React.FC<PaginationBarProps> = ({
	currentPage,
	totalItems,
	pageSize,
	onPageChange,
	pageSizeOptions,
	onPageSizeChange,
	itemLabel = "mục",
	compact = false,
	className = "",
}) => {
	const safePageSize = Math.max(1, pageSize);
	const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
	const safePage = Math.min(Math.max(1, currentPage), totalPages);
	const startIdx = totalItems === 0 ? 0 : (safePage - 1) * safePageSize + 1;
	const endIdx = Math.min(totalItems, safePage * safePageSize);

	const pageTokens = useMemo<
		Array<number | "ellipsis-start" | "ellipsis-end">
	>(() => {
		if (totalPages <= 7) {
			return Array.from({ length: totalPages }, (_, i) => i + 1);
		}
		const tokens: Array<number | "ellipsis-start" | "ellipsis-end"> = [1];
		const left = Math.max(2, safePage - 1);
		const right = Math.min(totalPages - 1, safePage + 1);
		if (left > 2) tokens.push("ellipsis-start");
		for (let p = left; p <= right; p += 1) {
			tokens.push(p);
		}
		if (right < totalPages - 1) tokens.push("ellipsis-end");
		tokens.push(totalPages);
		return tokens;
	}, [safePage, totalPages]);

	if (totalItems === 0) return null;
	if (totalPages <= 1 && !onPageSizeChange) return null;

	const btnSizeClass = compact
		? "min-w-[30px] h-[30px] text-xs"
		: "min-w-[34px] h-[34px] text-xs";

	return (
		<div
			className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border-primary)] bg-[var(--bg-card)] px-3.5 py-2.5 text-xs ${className}`}
		>
			<div className="flex flex-wrap items-center gap-3 text-[var(--text-secondary)]">
				<span className="tabular-nums font-medium">
					Hiển thị{" "}
					<strong className="font-bold text-[var(--text-primary)]">
						{startIdx.toLocaleString()}–{endIdx.toLocaleString()}
					</strong>{" "}
					/ {totalItems.toLocaleString()} {itemLabel}
				</span>

				{onPageSizeChange && pageSizeOptions && pageSizeOptions.length > 0 && (
					<label className="flex items-center gap-1.5 font-medium">
						<span>Hiển thị:</span>
						<select
							value={safePageSize}
							onChange={(e) => onPageSizeChange(Number(e.target.value))}
							aria-label="Số mục mỗi trang"
							className="rounded-lg border border-[var(--border-primary)] bg-[var(--bg-primary)] px-2 py-1 text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none cursor-pointer"
						>
							{pageSizeOptions.map((opt) => (
								<option key={opt} value={opt}>
									{opt} / trang
								</option>
							))}
						</select>
					</label>
				)}
			</div>

			{totalPages > 1 && (
				<nav
					aria-label="Phân trang"
					className="flex items-center gap-1 flex-wrap"
				>
					<button
						type="button"
						disabled={safePage <= 1}
						onClick={() => onPageChange(1)}
						aria-label="Trang đầu"
						title="Trang đầu"
						className={`${btnSizeClass} flex items-center justify-center rounded-xl border border-[var(--border-primary)] text-[var(--text-secondary)] not-disabled:hover:border-zinc-400 not-disabled:hover:text-[var(--text-primary)] disabled:opacity-30 disabled:cursor-not-allowed transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)]`}
					>
						<ChevronsLeft size={14} />
					</button>
					<button
						type="button"
						disabled={safePage <= 1}
						onClick={() => onPageChange(safePage - 1)}
						aria-label="Trang trước"
						title="Trang trước"
						className={`${btnSizeClass} flex items-center justify-center rounded-xl border border-[var(--border-primary)] text-[var(--text-secondary)] not-disabled:hover:border-zinc-400 not-disabled:hover:text-[var(--text-primary)] disabled:opacity-30 disabled:cursor-not-allowed transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)]`}
					>
						<ChevronLeft size={14} />
					</button>

					{pageTokens.map((token) => {
						if (token === "ellipsis-start" || token === "ellipsis-end") {
							return (
								<span
									key={token}
									className="px-1.5 text-[var(--text-secondary)] select-none"
								>
									...
								</span>
							);
						}
						const isCurrent = token === safePage;
						return (
							<button
								key={token}
								type="button"
								onClick={() => onPageChange(token)}
								aria-current={isCurrent ? "page" : undefined}
								className={`${btnSizeClass} px-2 flex items-center justify-center rounded-xl font-bold tabular-nums transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)] ${
									isCurrent
										? "cursor-default bg-[var(--brand-orange)] text-primary-foreground shadow-sm"
										: "cursor-pointer border border-[var(--border-primary)] text-[var(--text-secondary)] hover:border-zinc-400 hover:text-[var(--text-primary)] hover:bg-zinc-100 dark:hover:bg-zinc-800"
								}`}
							>
								{token}
							</button>
						);
					})}

					<button
						type="button"
						disabled={safePage >= totalPages}
						onClick={() => onPageChange(safePage + 1)}
						aria-label="Trang sau"
						title="Trang sau"
						className={`${btnSizeClass} flex items-center justify-center rounded-xl border border-[var(--border-primary)] text-[var(--text-secondary)] not-disabled:hover:border-zinc-400 not-disabled:hover:text-[var(--text-primary)] disabled:opacity-30 disabled:cursor-not-allowed transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)]`}
					>
						<ChevronRight size={14} />
					</button>
					<button
						type="button"
						disabled={safePage >= totalPages}
						onClick={() => onPageChange(totalPages)}
						aria-label="Trang cuối"
						title="Trang cuối"
						className={`${btnSizeClass} flex items-center justify-center rounded-xl border border-[var(--border-primary)] text-[var(--text-secondary)] not-disabled:hover:border-zinc-400 not-disabled:hover:text-[var(--text-primary)] disabled:opacity-30 disabled:cursor-not-allowed transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)]`}
					>
						<ChevronsRight size={14} />
					</button>
				</nav>
			)}
		</div>
	);
};

export default PaginationBar;
