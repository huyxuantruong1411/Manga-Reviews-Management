import { AlertTriangle, Ban, CheckCircle2, Clock, Lock } from "lucide-react";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import type { CurationStatus, ReadinessStatus } from "@/types/semantic";

const CURATION_META: Record<
	CurationStatus,
	{
		label: string;
		className: string;
		imageClassName: string;
		kind: "ok" | "review" | "pending" | "blocked";
	}
> = {
	ELIGIBLE: {
		label: "Hợp lệ",
		className:
			"border-emerald-500/50 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200",
		imageClassName:
			"border-emerald-400/60 bg-emerald-950/90 text-emerald-100 shadow-md backdrop-blur-md",
		kind: "ok",
	},
	REVIEW: {
		label: "Cần duyệt",
		className:
			"border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-300",
		imageClassName:
			"border-amber-400/60 bg-amber-950/90 text-amber-100 shadow-md backdrop-blur-md",
		kind: "review",
	},
	PENDING: {
		label: "Chờ quét",
		className: "border-muted-foreground/30 bg-muted text-muted-foreground",
		imageClassName:
			"border-zinc-400/50 bg-zinc-900/90 text-zinc-100 shadow-md backdrop-blur-md",
		kind: "pending",
	},
	EXCLUDED_CORRUPT: {
		label: "Lỗi tệp",
		className:
			"border-destructive/50 bg-destructive/15 text-red-700 dark:text-red-300",
		imageClassName:
			"border-red-400/60 bg-red-950/90 text-red-100 shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_TOO_SMALL: {
		label: "Quá nhỏ",
		className:
			"border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300",
		imageClassName:
			"border-red-400/60 bg-red-950/90 text-red-100 shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_BLANK: {
		label: "Trang trắng/đen",
		className:
			"border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300",
		imageClassName:
			"border-red-400/60 bg-red-950/90 text-red-100 shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_LOW_INFO: {
		label: "Ít chi tiết",
		className:
			"border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300",
		imageClassName:
			"border-red-400/60 bg-red-950/90 text-red-100 shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_JUNK_CREDIT: {
		label: "Credit/tuyển dụng",
		className:
			"border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300",
		imageClassName:
			"border-red-400/60 bg-red-950/90 text-red-100 shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_JUNK_TL_NOTE: {
		label: "Ghi chú dịch",
		className:
			"border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300",
		imageClassName:
			"border-red-400/60 bg-red-950/90 text-red-100 shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_NON_NARRATIVE_COVER: {
		label: "Bìa/Mục lục",
		className:
			"border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300",
		imageClassName:
			"border-red-400/60 bg-red-950/90 text-red-100 shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_FANART_MEME: {
		label: "Fanart/Meme",
		className:
			"border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300",
		imageClassName:
			"border-red-400/60 bg-red-950/90 text-red-100 shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_DUPLICATE: {
		label: "Trùng trong chương",
		className:
			"border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300",
		imageClassName:
			"border-red-400/60 bg-red-950/90 text-red-100 shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_UNSUPPORTED_FORMAT: {
		label: "Dải dọc/Banner",
		className:
			"border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300",
		imageClassName:
			"border-red-400/60 bg-red-950/90 text-red-100 shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_MANUAL: {
		label: "Loại thủ công",
		className:
			"border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300",
		imageClassName:
			"border-red-400/60 bg-red-950/90 text-red-100 shadow-md backdrop-blur-md",
		kind: "blocked",
	},
};

export const CurationStatusBadge: React.FC<{
	status: CurationStatus;
	compact?: boolean;
	onImage?: boolean;
}> = ({ status, compact = false, onImage = false }) => {
	const meta = CURATION_META[status] ?? CURATION_META.PENDING;
	const Icon =
		meta.kind === "ok"
			? CheckCircle2
			: meta.kind === "review"
				? AlertTriangle
				: meta.kind === "pending"
					? Clock
					: status === "EXCLUDED_CORRUPT"
						? Lock
						: Ban;

	return (
		<Badge
			variant="outline"
			className={`gap-1 font-medium ${onImage ? meta.imageClassName : meta.className}`}
		>
			<Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
			<span className={compact ? "text-[11px]" : "text-xs"}>{meta.label}</span>
		</Badge>
	);
};

export const StageBadge: React.FC<{ status: ReadinessStatus }> = ({
	status,
}) => {
	const labelMap: Record<ReadinessStatus, string> = {
		ready: "Sẵn sàng",
		degraded: "Suy giảm",
		unavailable: "Không khả dụng",
		disabled_by_policy: "Chính sách tắt",
		not_implemented: "Chưa cài",
	};
	const clsMap: Record<ReadinessStatus, string> = {
		ready:
			"border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
		degraded:
			"border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
		unavailable:
			"border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300",
		disabled_by_policy: "border-border bg-muted text-muted-foreground",
		not_implemented: "border-border bg-muted/60 text-muted-foreground",
	};
	return (
		<Badge variant="outline" className={clsMap[status]}>
			{labelMap[status]}
		</Badge>
	);
};

export const ModeBadge: React.FC<{ mode: string | null }> = ({ mode }) => {
	if (!mode) return null;
	return (
		<Badge variant="secondary" className="font-mono text-[11px]">
			{mode}
		</Badge>
	);
};
