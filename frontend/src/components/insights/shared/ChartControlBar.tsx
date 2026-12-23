import { cn } from "cn";
import {
	ChevronDown,
	ChevronUp,
	RotateCcw,
	SlidersHorizontal,
} from "lucide-react";
import type React from "react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export interface ChartControlBarProps {
	title?: string;
	summary?: string;
	activeCount?: number;
	isModified?: boolean;
	onReset?: () => void;
	children: React.ReactNode;
	className?: string;
}

export const ChartControlBar: React.FC<ChartControlBarProps> = ({
	title = "Bộ lọc & tùy chỉnh biểu đồ",
	summary,
	activeCount,
	isModified = false,
	onReset,
	children,
	className,
}) => {
	const [mobileExpanded, setMobileExpanded] = useState(false);

	return (
		<div
			className={cn(
				"space-y-3 rounded-2xl border border-border bg-card p-3.5 md:p-4",
				className,
			)}
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex flex-wrap items-center gap-2">
					<SlidersHorizontal className="size-4 text-primary" />
					<span className="font-heading text-xs font-bold text-foreground md:text-sm">
						{title}
					</span>
					{summary && (
						<Badge variant="outline" className="text-xs tabular-nums">
							{summary}
						</Badge>
					)}
					{typeof activeCount === "number" && activeCount > 0 && (
						<Badge variant="secondary" className="text-xs tabular-nums">
							{activeCount} đang lọc
						</Badge>
					)}
				</div>

				<div className="flex items-center gap-1.5">
					{isModified && onReset && (
						<Button
							type="button"
							variant="ghost"
							size="sm"
							onClick={onReset}
							className="h-8 text-xs"
						>
							<RotateCcw className="size-3.5" />
							<span>Khôi phục mặc định</span>
						</Button>
					)}
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => setMobileExpanded((prev) => !prev)}
						aria-expanded={mobileExpanded}
						aria-label={
							mobileExpanded
								? "Thu gọn bộ lọc biểu đồ"
								: "Mở rộng bộ lọc biểu đồ"
						}
						className="h-8 text-xs md:hidden"
					>
						{mobileExpanded ? (
							<>
								<ChevronUp className="size-3.5" />
								<span>Ẩn</span>
							</>
						) : (
							<>
								<ChevronDown className="size-3.5" />
								<span>Tùy chỉnh</span>
							</>
						)}
					</Button>
				</div>
			</div>

			<div className={cn(mobileExpanded ? "block" : "hidden", "md:block")}>
				{children}
			</div>
		</div>
	);
};
