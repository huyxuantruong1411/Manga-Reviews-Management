import { ExternalLink, Layers, RefreshCw, Sparkles } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiErrorMessage } from "../../../api/client";
import { semanticApi } from "../../../api/semantic";
import type { SemanticPageRecord } from "../../../types/semantic";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Skeleton } from "../../ui/skeleton";

interface ReaderSemanticOverlayProps {
	currentPageUid?: string;
	currentPage: number;
}

export const ReaderSemanticOverlay: React.FC<ReaderSemanticOverlayProps> = ({
	currentPageUid,
	currentPage,
}) => {
	// Strictly default OFF so normal reading triggers 0 semantic API requests
	const [enabled, setEnabled] = useState(false);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");
	const [notFound, setNotFound] = useState(false);
	const [record, setRecord] = useState<SemanticPageRecord | null>(null);

	const loadPageSemantic = useCallback(async () => {
		if (!enabled || !currentPageUid) return;
		setLoading(true);
		setError("");
		setNotFound(false);
		try {
			const data = await semanticApi.getPageRecord(currentPageUid, {
				include_payload: true,
			});
			setRecord(data);
		} catch (err: unknown) {
			const status = (err as { response?: { status?: number } })?.response
				?.status;
			if (status === 404) {
				setNotFound(true);
				setRecord(null);
			} else {
				setError(apiErrorMessage(err, "Không thể tải lớp phủ ngữ nghĩa."));
			}
		} finally {
			setLoading(false);
		}
	}, [enabled, currentPageUid]);

	useEffect(() => {
		if (!enabled) {
			setRecord(null);
			setError("");
			setNotFound(false);
			return;
		}
		void loadPageSemantic();
	}, [enabled, loadPageSemantic]);

	const panelCount = record?.bundle?.panels?.length ?? 0;
	const featureEntries = Object.entries(record?.features ?? {});
	const ctxTagsPayload = (
		record?.features?.["ctx.tags"] as
			| {
					payload?: {
						panels?: Array<{
							general?: Array<{ tag?: string; p?: number }>;
						}>;
					};
			  }
			| undefined
	)?.payload;
	const topTags = Array.from(
		new Set(
			(ctxTagsPayload?.panels ?? [])
				.flatMap((p) => p.general ?? [])
				.map((t) => (typeof t.tag === "string" ? t.tag.trim() : ""))
				.filter((tag) => tag.length > 0),
		),
	).slice(0, 6);

	return (
		<section
			aria-label="Lớp phủ ngữ nghĩa thử nghiệm"
			className="rounded-xl border border-border bg-card/80 p-3 text-card-foreground space-y-2"
			data-testid="reader-semantic-overlay"
		>
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-1.5 min-w-0">
					<Sparkles className="h-3.5 w-3.5 shrink-0 text-primary" />
					<span className="text-xs font-semibold truncate">
						Lớp phủ ngữ nghĩa (Tùy chọn)
					</span>
				</div>
				<Button
					type="button"
					size="sm"
					variant={enabled ? "default" : "outline"}
					role="switch"
					aria-checked={enabled}
					data-testid="semantic-overlay-toggle"
					onClick={() => setEnabled((prev) => !prev)}
					className="h-7 px-2.5 text-xs shrink-0"
				>
					{enabled ? "Đang bật" : "Tắt"}
				</Button>
			</div>

			{!enabled ? (
				<p className="text-[11px] text-muted-foreground">
					Mặc định tắt. Bật công tắc để xem thẻ ngữ nghĩa, panel & OCR trang{" "}
					{currentPage}.
				</p>
			) : loading ? (
				<div className="space-y-1.5" data-testid="semantic-overlay-loading">
					<Skeleton className="h-3.5 w-3/4" />
					<Skeleton className="h-3.5 w-1/2" />
				</div>
			) : error ? (
				<div className="space-y-2 text-xs text-destructive">
					<p>{error}</p>
					<Button
						type="button"
						size="sm"
						variant="outline"
						onClick={() => void loadPageSemantic()}
						className="h-7 text-xs"
					>
						<RefreshCw className="mr-1 h-3 w-3" /> Thử lại
					</Button>
				</div>
			) : notFound || (!record && enabled) || featureEntries.length === 0 ? (
				<div className="space-y-1.5 text-[11px] text-muted-foreground">
					<p>Trang này chưa có bản ghi đặc trưng ngữ nghĩa.</p>
					<Link
						to="/semantic-lab"
						className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
					>
						Mở Semantic Lab <ExternalLink className="h-3 w-3" />
					</Link>
				</div>
			) : (
				<div className="space-y-2 text-xs" data-testid="semantic-overlay-body">
					<div className="flex flex-wrap items-center gap-1.5">
						<Badge variant="secondary" className="text-[10px]">
							<Layers className="mr-1 h-2.5 w-2.5" />
							{panelCount} panel
						</Badge>
						<Badge variant="outline" className="text-[10px]">
							{featureEntries.length} stage
						</Badge>
					</div>
					{topTags.length > 0 && (
						<div className="flex flex-wrap gap-1">
							{topTags.map((tag) => (
								<Badge key={tag} variant="outline" className="text-[10px]">
									{tag}
								</Badge>
							))}
						</div>
					)}
					<Link
						to="/semantic-lab"
						className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
					>
						Xem chi tiết tại Semantic Lab <ExternalLink className="h-3 w-3" />
					</Link>
				</div>
			)}
		</section>
	);
};
