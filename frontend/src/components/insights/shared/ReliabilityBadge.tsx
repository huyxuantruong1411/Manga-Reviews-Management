import type React from "react";
import { StatusBadge } from "@/components/patterns/StatusBadge";
import type { ReliabilityStatus } from "@/types/insights";

const CONFIG: Record<
	ReliabilityStatus,
	{ label: string; tone: "success" | "info" | "warning" | "destructive" }
> = {
	high: { label: "Cao", tone: "success" },
	medium: { label: "Trung bình", tone: "info" },
	low: { label: "Thấp", tone: "warning" },
	insufficient_data: { label: "Thiếu dữ liệu", tone: "destructive" },
};

export interface ReliabilityBadgeProps {
	status: ReliabilityStatus | string | null | undefined;
	n?: number;
	showCount?: boolean;
	className?: string;
}

export const ReliabilityBadge: React.FC<ReliabilityBadgeProps> = ({
	status,
	n,
	showCount = false,
	className,
}) => {
	const key = (status ?? "insufficient_data") as ReliabilityStatus;
	const cfg = CONFIG[key] ?? CONFIG.insufficient_data;
	return (
		<StatusBadge tone={cfg.tone} dot className={className}>
			{cfg.label}
			{showCount && typeof n === "number" ? ` (n=${n})` : ""}
		</StatusBadge>
	);
};
