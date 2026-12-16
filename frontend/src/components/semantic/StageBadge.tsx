import {
	AlertTriangle,
	Ban,
	CheckCircle2,
	Clock,
	Lock,
	PauseCircle,
	XCircle,
} from "lucide-react";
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
			"border-success-border bg-success-subtle text-success-foreground",
		imageClassName:
			"border-success-border bg-foreground/90 text-background shadow-md backdrop-blur-md",
		kind: "ok",
	},
	REVIEW: {
		label: "Cần duyệt",
		className:
			"border-warning-border bg-warning-subtle text-warning-foreground",
		imageClassName:
			"border-warning-border bg-foreground/90 text-background shadow-md backdrop-blur-md",
		kind: "review",
	},
	PENDING: {
		label: "Chờ quét",
		className: "border-border bg-muted text-muted-foreground",
		imageClassName:
			"border-border bg-foreground/90 text-background shadow-md backdrop-blur-md",
		kind: "pending",
	},
	EXCLUDED_CORRUPT: {
		label: "Lỗi tệp",
		className:
			"border-destructive-border bg-destructive-subtle text-destructive-foreground",
		imageClassName:
			"border-destructive-border bg-foreground/90 text-background shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_TOO_SMALL: {
		label: "Quá nhỏ",
		className:
			"border-destructive-border bg-destructive-subtle text-destructive-foreground",
		imageClassName:
			"border-destructive-border bg-foreground/90 text-background shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_BLANK: {
		label: "Trang trắng/đen",
		className:
			"border-destructive-border bg-destructive-subtle text-destructive-foreground",
		imageClassName:
			"border-destructive-border bg-foreground/90 text-background shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_LOW_INFO: {
		label: "Ít chi tiết",
		className:
			"border-destructive-border bg-destructive-subtle text-destructive-foreground",
		imageClassName:
			"border-destructive-border bg-foreground/90 text-background shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_JUNK_CREDIT: {
		label: "Credit/tuyển dụng",
		className:
			"border-destructive-border bg-destructive-subtle text-destructive-foreground",
		imageClassName:
			"border-destructive-border bg-foreground/90 text-background shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_JUNK_TL_NOTE: {
		label: "Ghi chú dịch",
		className:
			"border-destructive-border bg-destructive-subtle text-destructive-foreground",
		imageClassName:
			"border-destructive-border bg-foreground/90 text-background shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_NON_NARRATIVE_COVER: {
		label: "Bìa/Mục lục",
		className:
			"border-destructive-border bg-destructive-subtle text-destructive-foreground",
		imageClassName:
			"border-destructive-border bg-foreground/90 text-background shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_FANART_MEME: {
		label: "Fanart/Meme",
		className:
			"border-destructive-border bg-destructive-subtle text-destructive-foreground",
		imageClassName:
			"border-destructive-border bg-foreground/90 text-background shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_DUPLICATE: {
		label: "Trùng trong chương",
		className:
			"border-destructive-border bg-destructive-subtle text-destructive-foreground",
		imageClassName:
			"border-destructive-border bg-foreground/90 text-background shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_UNSUPPORTED_FORMAT: {
		label: "Dải dọc/Banner",
		className:
			"border-destructive-border bg-destructive-subtle text-destructive-foreground",
		imageClassName:
			"border-destructive-border bg-foreground/90 text-background shadow-md backdrop-blur-md",
		kind: "blocked",
	},
	EXCLUDED_MANUAL: {
		label: "Loại thủ công",
		className:
			"border-destructive-border bg-destructive-subtle text-destructive-foreground",
		imageClassName:
			"border-destructive-border bg-foreground/90 text-background shadow-md backdrop-blur-md",
		kind: "blocked",
	},
};

export const CurationStatusBadge: React.FC<{
	status: CurationStatus;
	compact?: boolean;
	onImage?: boolean;
}> = ({ status, onImage = false }) => {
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
			<span className="text-xs">{meta.label}</span>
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
		ready: "border-success-border bg-success-subtle text-success-foreground",
		degraded: "border-warning-border bg-warning-subtle text-warning-foreground",
		unavailable:
			"border-destructive-border bg-destructive-subtle text-destructive-foreground",
		disabled_by_policy: "border-border bg-muted text-muted-foreground",
		not_implemented: "border-border bg-muted/60 text-muted-foreground",
	};
	const Icon =
		status === "ready"
			? CheckCircle2
			: status === "degraded"
				? AlertTriangle
				: status === "unavailable"
					? XCircle
					: status === "disabled_by_policy"
						? PauseCircle
						: Clock;

	return (
		<Badge variant="outline" className={`gap-1 font-medium ${clsMap[status]}`}>
			<Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
			<span>{labelMap[status]}</span>
		</Badge>
	);
};

export const ModeBadge: React.FC<{ mode: string | null }> = ({ mode }) => {
	if (!mode) return null;
	return (
		<Badge variant="secondary" className="font-mono text-xs">
			{mode}
		</Badge>
	);
};
