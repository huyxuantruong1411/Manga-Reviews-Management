import { Download, FileText, Package, RotateCcw } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { ExportLiveProgressCard } from "@/components/semantic/exports/ExportLiveProgressCard";
import { ModeBadge } from "@/components/semantic/ModeBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useOptionalActivityTracker } from "@/hooks/useActivityTracker";
import { useAlert } from "@/hooks/useAlert";
import {
	createExportOperationId,
	useExportOperationProgress,
} from "@/hooks/useExportOperationProgress";
import {
	type DownloadProgressSnapshot,
	downloadFileWithProgress,
} from "@/lib/downloadWithProgress";
import { formatBytes } from "@/lib/semanticFormat";
import type { SemanticPageRecord } from "@/types/semantic";

interface LibraryPageInspectorProps {
	isLoading: boolean;
	displayRec: SemanticPageRecord | null;
	bundle: SemanticPageRecord["bundle"];
	extractedStageKeys: string[];
	invalidatePending: boolean;
	onInvalidate: (stageKeys: string[]) => void;
	onDownloadJson: () => void;
	pageAuditPdfUrl?: string | null;
	pageAuditBundleUrl?: string | null;
}

export const LibraryPageInspector: React.FC<LibraryPageInspectorProps> = ({
	isLoading,
	displayRec,
	bundle,
	extractedStageKeys,
	invalidatePending,
	onInvalidate,
	onDownloadJson,
	pageAuditPdfUrl,
	pageAuditBundleUrl,
}) => {
	const { showToast } = useAlert();
	const activity = useOptionalActivityTracker();
	const [activeDownloadKind, setActiveDownloadKind] = useState<
		"pdf" | "zip" | null
	>(null);
	const [activeOpId, setActiveOpId] = useState<string | null>(null);
	const [dlProgress, setDlProgress] = useState<DownloadProgressSnapshot | null>(
		null,
	);
	const [dlError, setDlError] = useState<string | null>(null);

	const opProgress = useExportOperationProgress(
		activeOpId,
		activeDownloadKind !== null,
		activeDownloadKind === "zip"
			? "Đang dựng PDF & đóng gói gói AI (.zip)…"
			: "Đang dựng báo cáo PDF kiểm định trang…",
	);

	const handleTrackedPageDownload = async (
		kind: "pdf" | "zip",
		url: string,
	) => {
		const uidShort = (displayRec?.page.page_uid ?? "page").slice(0, 12);
		const filename =
			kind === "pdf"
				? `audit-page-${uidShort}.pdf`
				: `audit-page-${uidShort}.zip`;
		const opId = createExportOperationId(`pg${kind}`);
		setDlError(null);
		setActiveDownloadKind(kind);
		setActiveOpId(opId);
		setDlProgress({
			phase: "preparing",
			phaseLabel: "Đang tổng hợp & kết xuất trên máy chủ…",
			loadedBytes: 0,
			totalBytes: null,
			progressPct: 4,
			speedBps: null,
			elapsedSec: 0,
		});
		showToast(
			kind === "pdf"
				? `Đang tạo PDF kiểm định cho trang ${uidShort}…`
				: `Đang tạo gói AI (.zip) cho trang ${uidShort}…`,
			"info",
		);
		try {
			const res = await downloadFileWithProgress({
				url,
				filename,
				label:
					kind === "pdf"
						? `PDF kiểm định trang ${uidShort}`
						: `Gói AI (.zip) trang ${uidShort}`,
				operationId: opId,
				onProgress: (snap) => setDlProgress(snap),
			});
			showToast(
				`Đã tải xong ${res.filename} (${formatBytes(res.bytes)}).`,
				"success",
			);
		} catch (err) {
			const msg =
				err instanceof Error ? err.message : `Không thể tải ${filename}.`;
			setDlError(msg);
			showToast(msg, "error");
		} finally {
			setActiveDownloadKind(null);
			setActiveOpId(null);
			setDlProgress(null);
		}
	};

	const isBusy = activeDownloadKind !== null;
	const combinedPhase =
		dlProgress?.phase === "downloading" || dlProgress?.phase === "saving"
			? dlProgress.phase
			: opProgress.phase;
	const combinedPct =
		dlProgress?.phase === "downloading" || dlProgress?.phase === "saving"
			? dlProgress.progressPct
			: Math.max(opProgress.progressPct, dlProgress?.progressPct ?? 0);
	const combinedLabel =
		dlProgress?.phase === "downloading" || dlProgress?.phase === "saving"
			? dlProgress.phaseLabel
			: opProgress.stepLabel;

	return (
		<Card className="lg:col-span-4">
			<CardHeader className="pb-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<CardTitle className="text-sm">Hồ sơ Page Record</CardTitle>
					<div className="flex flex-wrap gap-1.5">
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={extractedStageKeys.length === 0 || invalidatePending}
							onClick={() => onInvalidate(extractedStageKeys)}
						>
							<RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							Đánh dấu cũ
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={!displayRec}
							onClick={onDownloadJson}
						>
							<Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							JSON
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={!displayRec || !pageAuditPdfUrl || isBusy}
							onClick={() => {
								if (pageAuditPdfUrl) {
									void handleTrackedPageDownload("pdf", pageAuditPdfUrl);
								}
							}}
						>
							<FileText className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							{activeDownloadKind === "pdf"
								? `Đang tạo… ${combinedPct}%`
								: "PDF kiểm định"}
						</Button>
						<Button
							type="button"
							size="sm"
							variant="secondary"
							disabled={!displayRec || !pageAuditBundleUrl || isBusy}
							onClick={() => {
								if (pageAuditBundleUrl) {
									void handleTrackedPageDownload("zip", pageAuditBundleUrl);
								}
							}}
						>
							<Package className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							{activeDownloadKind === "zip"
								? `Đang đóng gói… ${combinedPct}%`
								: "Gói AI (.zip)"}
						</Button>
					</div>
				</div>
			</CardHeader>

			<CardContent className="space-y-3 max-h-[600px] overflow-y-auto">
				{isBusy ? (
					<ExportLiveProgressCard
						testId="page-inspector-export-progress"
						title={
							activeDownloadKind === "zip"
								? "Đang tạo & tải Gói AI kiểm định trang (.zip)"
								: "Đang tạo & tải PDF kiểm định trang"
						}
						variant="single_page"
						phase={combinedPhase}
						stepLabel={combinedLabel}
						progressPct={combinedPct}
						detail={
							dlProgress?.speedBps != null && dlProgress.speedBps > 0
								? `${formatBytes(dlProgress.speedBps)}/s`
								: opProgress.detail
						}
						elapsedSec={opProgress.elapsedSec}
						logs={opProgress.logs}
						onOpenLiveDrawer={
							activity ? () => activity.openDrawerAt("live") : undefined
						}
					/>
				) : null}

				{dlError ? (
					<div
						role="alert"
						className="rounded-md border border-destructive-border bg-destructive-subtle p-2.5 text-xs text-destructive-foreground flex items-center justify-between gap-2"
					>
						<span className="break-words">{dlError}</span>
						<Button
							type="button"
							size="sm"
							variant="ghost"
							className="h-7 px-2 text-xs shrink-0"
							onClick={() => setDlError(null)}
						>
							Đóng
						</Button>
					</div>
				) : null}

				{isLoading ? (
					<div className="space-y-2">
						<Skeleton className="h-16 w-full" />
						<Skeleton className="h-28 w-full" />
					</div>
				) : displayRec ? (
					<>
						{bundle && bundle.missing_components.length > 0 && (
							<div className="rounded-lg border border-border bg-muted/30 p-2.5 text-xs space-y-1">
								<p className="font-medium">Thành phần chưa cài đặt:</p>
								<p className="text-muted-foreground font-mono">
									{bundle.missing_components.join(", ")}
								</p>
							</div>
						)}

						{Object.entries(displayRec.features).map(([stageKey, feat]) => {
							const isExperimentalUncal =
								(stageKey === "chr.emotion_manpu" ||
									feat.payload?.experimental === true) &&
								(feat.q_summary?.qa_gate_tier === "T0_UNCALIBRATED" ||
									!feat.q_summary?.qa_gate_tier);

							return (
								<div
									key={stageKey}
									className="rounded-lg border border-border p-3 space-y-2 text-xs"
								>
									<div className="flex flex-wrap items-center justify-between gap-1.5">
										<span className="font-mono font-semibold">{stageKey}</span>
										<div className="flex flex-wrap items-center gap-1">
											{feat.mode && <ModeBadge mode={feat.mode} />}
											{isExperimentalUncal && (
												<Badge
													variant="outline"
													className="text-xs bg-warning-subtle text-warning-foreground border-warning-border"
												>
													Thử nghiệm (chưa hiệu chuẩn)
												</Badge>
											)}
											{feat.is_stale && (
												<Badge
													variant="outline"
													className="text-xs border-destructive/40 bg-destructive/10 text-destructive-foreground"
												>
													Cũ ({feat.stale_reason ?? "stale"})
												</Badge>
											)}
											{feat.q_summary?.qa_gate_tier && (
												<Badge variant="outline" className="text-xs">
													{feat.q_summary.qa_gate_tier}
												</Badge>
											)}
										</div>
									</div>

									{feat.payload && isExperimentalUncal ? (
										<details className="rounded bg-muted/40 p-2">
											<summary className="cursor-pointer select-none text-muted-foreground hover:text-foreground">
												Chi tiết kỹ thuật (thử nghiệm — chưa kiểm định bộ vàng)
											</summary>
											<pre className="mt-2 whitespace-pre-wrap break-words font-mono text-xs">
												{JSON.stringify(feat.payload, null, 2)}
											</pre>
										</details>
									) : feat.payload ? (
										<pre className="whitespace-pre-wrap break-words rounded bg-muted/50 p-2 font-mono text-xs">
											{JSON.stringify(feat.payload, null, 2)}
										</pre>
									) : null}
								</div>
							);
						})}
					</>
				) : (
					<p className="text-xs text-muted-foreground">
						Chọn một trang bên trái để xem chi tiết đặc trưng.
					</p>
				)}
			</CardContent>
		</Card>
	);
};
