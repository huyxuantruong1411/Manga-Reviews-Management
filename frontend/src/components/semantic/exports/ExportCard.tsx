import {
	AlertTriangle,
	Archive,
	BookOpen,
	CalendarClock,
	Check,
	CheckCircle2,
	ClipboardCheck,
	Clock,
	Copy,
	Download,
	FileText,
	FolderKanban,
	Loader2,
	Pencil,
	Save,
	Sparkles,
	StickyNote,
	X,
	XCircle,
} from "lucide-react";
import type React from "react";
import { memo, useEffect, useState } from "react";
import { semanticApi } from "@/api/semantic";
import { ExportDqReportPanel } from "@/components/semantic/exports/ExportDqReportPanel";
import { ExportLiveProgressCard } from "@/components/semantic/exports/ExportLiveProgressCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAlert } from "@/hooks/useAlert";
import type { ExportOperationProgressState } from "@/hooks/useExportOperationProgress";
import {
	type DownloadProgressSnapshot,
	downloadFileWithProgress,
} from "@/lib/downloadWithProgress";
import {
	formatBytes,
	formatExpiryVi,
	formatRelativeVi,
	formatViDateTime,
	formatViNumber,
} from "@/lib/semanticFormat";
import type { SemanticExportItem, SemanticExportState } from "@/types/semantic";

interface ExportCardProps {
	exp: SemanticExportItem;
	isLatest: boolean;
	isCopied: boolean;
	isSavingNote: boolean;
	isRunningDq: boolean;
	isGeneratingPdf: boolean;
	generatingPdfProgress?: ExportOperationProgressState | null;
	onOpenLiveDrawer?: () => void;
	onCopyManifest: (exportId: string, manifest: Record<string, unknown>) => void;
	onSaveNote: (exportId: string, note: string | null) => Promise<void>;
	onRunDqReport: (exportId: string) => Promise<void>;
	onGenerateAuditPdf: (exportId: string, force: boolean) => Promise<void>;
}

const FORMAT_LABELS: Record<string, string> = {
	jsonl: "JSONL",
	"jsonl+npy": "JSONL + NPY",
	parquet: "PARQUET",
	audit_pdf: "PDF KIỂM ĐỊNH AI",
};

function getEffectiveState(exp: SemanticExportItem): SemanticExportState {
	if (exp.effective_state) return exp.effective_state;
	if (exp.is_expired) return "expired";
	const expMs = Date.parse(exp.expires_at);
	if (
		!Number.isNaN(expMs) &&
		expMs < Date.now() &&
		(exp.state === "completed" || exp.state === "partial")
	) {
		return "expired";
	}
	return exp.state;
}

function getSourceLabel(exp: SemanticExportItem): {
	prefix: string;
	label: string;
} | null {
	const src = exp.source ?? {};
	const srcType = typeof src.type === "string" ? src.type : "";
	const rawName =
		(typeof exp.source_label === "string" && exp.source_label.trim()) ||
		(typeof src.name === "string" && src.name.trim()) ||
		(typeof src.set_id === "string" && src.set_id.trim()) ||
		(typeof src.job_id === "string" && src.job_id.trim()) ||
		(typeof src.manga_id === "string" && src.manga_id.trim()) ||
		"";
	if (!rawName) return null;
	const prefix =
		srcType === "job"
			? "Job"
			: srcType === "manga"
				? "Manga"
				: srcType === "pages"
					? "Trang chọn"
					: "Tập trang";
	return { prefix, label: rawName };
}

const STATUS_META: Record<
	SemanticExportState,
	{
		label: string;
		className: string;
		Icon: React.FC<{ className?: string; "aria-hidden"?: boolean }>;
		spin?: boolean;
	}
> = {
	completed: {
		label: "Thành công",
		className:
			"bg-success-subtle text-success-foreground border-success-border",
		Icon: CheckCircle2,
	},
	partial: {
		label: "Một phần",
		className:
			"bg-warning-subtle text-warning-foreground border-warning-border",
		Icon: AlertTriangle,
	},
	failed: {
		label: "Thất bại",
		className:
			"bg-destructive-subtle text-destructive-foreground border-destructive-border",
		Icon: XCircle,
	},
	expired: {
		label: "Đã hết hạn",
		className: "bg-muted text-muted-foreground border-border",
		Icon: Clock,
	},
	running: {
		label: "Đang xử lý",
		className: "bg-info-subtle text-info-foreground border-info-border",
		Icon: Loader2,
		spin: true,
	},
	queued: {
		label: "Đang chờ",
		className: "bg-info-subtle text-info-foreground border-info-border",
		Icon: Loader2,
		spin: true,
	},
};

export const ExportCard: React.FC<ExportCardProps> = memo(
	({
		exp,
		isLatest,
		isCopied,
		isSavingNote,
		isRunningDq,
		isGeneratingPdf,
		generatingPdfProgress = null,
		onOpenLiveDrawer,
		onCopyManifest,
		onSaveNote,
		onRunDqReport,
		onGenerateAuditPdf,
	}) => {
		const { showToast } = useAlert();
		const [editingNote, setEditingNote] = useState(false);
		const [noteDraft, setNoteDraft] = useState(exp.note ?? "");
		const [showDqReport, setShowDqReport] = useState(false);
		const [downloadingFile, setDownloadingFile] = useState<string | null>(null);
		const [dlProgress, setDlProgress] =
			useState<DownloadProgressSnapshot | null>(null);
		const [dlError, setDlError] = useState<string | null>(null);

		const handleDownloadFile = async (fileName: string) => {
			setDlError(null);
			setDownloadingFile(fileName);
			setDlProgress({
				phase: "preparing",
				phaseLabel: `Đang chuẩn bị tải ${fileName}…`,
				loadedBytes: 0,
				totalBytes: null,
				progressPct: 4,
				speedBps: null,
				elapsedSec: 0,
			});
			showToast(`Đang bắt đầu tải ${fileName}…`, "info");
			try {
				const result = await downloadFileWithProgress({
					url: semanticApi.getExportDownloadUrl(exp.export_id, fileName),
					filename: fileName,
					label: `Tải ${fileName} (${exp.export_id})`,
					onProgress: (snap) => setDlProgress(snap),
				});
				showToast(
					`Đã tải xong ${result.filename} (${formatBytes(result.bytes)}).`,
					"success",
				);
			} catch (err) {
				const msg =
					err instanceof Error ? err.message : `Không thể tải ${fileName}.`;
				setDlError(msg);
				showToast(msg, "error");
			} finally {
				setDownloadingFile(null);
				setDlProgress(null);
			}
		};

		useEffect(() => {
			if (!editingNote) {
				setNoteDraft(exp.note ?? "");
			}
		}, [exp.note, editingNote]);

		const effectiveState = getEffectiveState(exp);
		const statusMeta = STATUS_META[effectiveState] ?? STATUS_META.completed;
		const StatusIcon = statusMeta.Icon;
		const expiry = formatExpiryVi(exp.expires_at);
		const sourceInfo = getSourceLabel(exp);
		const mangaTitles = exp.manga_titles ?? [];
		const totalBytes =
			typeof exp.total_bytes === "number" && exp.total_bytes >= 0
				? exp.total_bytes
				: exp.files.reduce((sum, f) => sum + (f.bytes || 0), 0);
		const hasMissing =
			(exp.missing_count ?? 0) > 0 && (exp.requested_count ?? 0) > 0;
		const recordBadgeText = hasMissing
			? `${formatViNumber(exp.record_count)}/${formatViNumber(exp.requested_count)} bản ghi`
			: `${formatViNumber(exp.record_count)} bản ghi`;
		const canHighlightPrimary =
			isLatest && effectiveState !== "expired" && effectiveState !== "failed";
		const hasAuditPdf = exp.files.some((f) => f.name === "audit_report.pdf");
		const canGenerateAuditPdf =
			effectiveState !== "expired" &&
			effectiveState !== "failed" &&
			exp.files.some(
				(f) => f.name === "records.jsonl" || f.name === "records.parquet",
			);

		const handleConfirmSave = async () => {
			const normalized = noteDraft.trim() || null;
			try {
				await onSaveNote(exp.export_id, normalized);
				setEditingNote(false);
			} catch {
				// Error surfaced by parent ActionFeedbackBanner; keep editor open
			}
		};

		const handleCancelEdit = () => {
			setNoteDraft(exp.note ?? "");
			setEditingNote(false);
		};

		return (
			<Card className={isLatest ? "border-primary/40" : undefined}>
				<CardContent className="py-4 space-y-3">
					{/* Top row: identity, status, key stats, manifest copy */}
					<div className="flex flex-wrap items-start justify-between gap-2">
						<div className="flex flex-wrap items-center gap-2 min-w-0">
							{isLatest ? (
								<Badge
									variant="outline"
									className="bg-info-subtle text-info-foreground border-info-border"
								>
									<Sparkles className="mr-1 h-3 w-3" aria-hidden={true} />
									Mới nhất
								</Badge>
							) : null}
							<span className="font-mono text-xs font-semibold text-foreground break-all">
								{exp.export_id}
							</span>
							<Badge variant="outline" className={statusMeta.className}>
								<StatusIcon
									className={
										statusMeta.spin
											? "mr-1 h-3 w-3 animate-spin"
											: "mr-1 h-3 w-3"
									}
									aria-hidden={true}
								/>
								{statusMeta.label}
							</Badge>
							<Badge variant="secondary">
								{FORMAT_LABELS[exp.format] ?? exp.format.toUpperCase()}
							</Badge>
							<Badge variant="secondary">{recordBadgeText}</Badge>
							<Badge variant="outline">Tọa độ: {exp.coords}</Badge>
							{exp.compact ? <Badge variant="outline">Gọn</Badge> : null}
							<Badge variant="outline">{formatBytes(totalBytes)}</Badge>
						</div>

						<div className="flex flex-wrap items-center gap-2 shrink-0">
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={isRunningDq || effectiveState === "expired"}
								className="cursor-pointer disabled:cursor-not-allowed shrink-0"
								onClick={() => {
									if (exp.dq_report && showDqReport) {
										setShowDqReport(false);
										return;
									}
									setShowDqReport(true);
									if (!exp.dq_report) {
										void onRunDqReport(exp.export_id);
									}
								}}
							>
								{isRunningDq ? (
									<>
										<ClipboardCheck
											className="mr-1.5 h-3.5 w-3.5"
											aria-hidden={true}
										/>
										Đang kiểm định...
									</>
								) : (
									<>
										<ClipboardCheck
											className="mr-1.5 h-3.5 w-3.5"
											aria-hidden={true}
										/>
										{exp.dq_report
											? showDqReport
												? "Ẩn báo cáo DQ"
												: `Báo cáo chất lượng (${exp.dq_report.summary.fail} FAIL)`
											: "Báo cáo chất lượng dữ liệu"}
									</>
								)}
							</Button>
							{exp.dq_report && showDqReport ? (
								<Button
									type="button"
									size="sm"
									variant="ghost"
									disabled={isRunningDq}
									className="cursor-pointer disabled:cursor-not-allowed shrink-0"
									onClick={() => void onRunDqReport(exp.export_id)}
								>
									Chạy lại DQ
								</Button>
							) : null}
							{canGenerateAuditPdf ? (
								<Button
									type="button"
									size="sm"
									variant={hasAuditPdf ? "ghost" : "outline"}
									disabled={isGeneratingPdf}
									className="cursor-pointer disabled:cursor-not-allowed shrink-0"
									onClick={() =>
										void onGenerateAuditPdf(exp.export_id, hasAuditPdf)
									}
								>
									<FileText className="mr-1.5 h-3.5 w-3.5" aria-hidden={true} />
									{isGeneratingPdf
										? "Đang tạo PDF..."
										: hasAuditPdf
											? "Tạo lại PDF"
											: "Tạo PDF kiểm định"}
								</Button>
							) : null}
							<Button
								type="button"
								size="sm"
								variant="outline"
								className="cursor-pointer shrink-0"
								onClick={() => onCopyManifest(exp.export_id, exp.manifest)}
							>
								{isCopied ? (
									<>
										<Check
											className="mr-1.5 h-3.5 w-3.5 text-success"
											aria-hidden={true}
										/>
										Đã sao chép
									</>
								) : (
									<>
										<Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden={true} />
										Sao chép manifest.json
									</>
								)}
							</Button>
						</div>
					</div>

					{/* Metadata row: timestamps, expiry, source, manga titles */}
					<div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
						<span className="inline-flex items-center gap-1">
							<CalendarClock
								className="h-3.5 w-3.5 shrink-0"
								aria-hidden={true}
							/>
							<span>
								Tạo lúc: {formatViDateTime(exp.created_at)} (
								{formatRelativeVi(exp.created_at)})
							</span>
						</span>
						<span
							className={
								expiry.expired
									? "inline-flex items-center gap-1 text-destructive-foreground"
									: "inline-flex items-center gap-1"
							}
							title={formatViDateTime(exp.expires_at)}
						>
							<Clock className="h-3.5 w-3.5 shrink-0" aria-hidden={true} />
							<span>Hạn lưu: {expiry.label}</span>
						</span>
						{sourceInfo ? (
							<span className="inline-flex items-center gap-1 min-w-0">
								<FolderKanban
									className="h-3.5 w-3.5 shrink-0"
									aria-hidden={true}
								/>
								<span className="truncate">
									{sourceInfo.prefix}:{" "}
									<span className="text-foreground font-medium">
										{sourceInfo.label}
									</span>
								</span>
							</span>
						) : null}
						{mangaTitles.length > 0 ? (
							<span className="inline-flex items-center gap-1 min-w-0">
								<BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden={true} />
								<span className="truncate">
									Truyện:{" "}
									<span className="text-foreground font-medium">
										{mangaTitles.join(", ")}
									</span>
								</span>
							</span>
						) : null}
					</div>

					{/* Error / Partial Warning */}
					{exp.error ? (
						<div
							role="alert"
							className={
								effectiveState === "partial"
									? "rounded-md border border-warning-border bg-warning-subtle px-3 py-2 text-xs text-warning-foreground flex items-start gap-2"
									: "rounded-md border border-destructive-border bg-destructive-subtle px-3 py-2 text-xs text-destructive-foreground flex items-start gap-2"
							}
						>
							{effectiveState === "partial" ? (
								<AlertTriangle
									className="h-3.5 w-3.5 mt-0.5 shrink-0"
									aria-hidden={true}
								/>
							) : (
								<XCircle
									className="h-3.5 w-3.5 mt-0.5 shrink-0"
									aria-hidden={true}
								/>
							)}
							<span>{exp.error}</span>
						</div>
					) : null}

					{/* Note row: view / inline edit */}
					<div className="rounded-md border border-border/60 bg-muted/30 px-3 py-2">
						{editingNote ? (
							<div className="flex flex-col gap-2 sm:flex-row sm:items-center">
								<Input
									value={noteDraft}
									onChange={(e) => setNoteDraft(e.target.value)}
									maxLength={500}
									disabled={isSavingNote}
									aria-label="Chỉnh sửa ghi chú gói xuất"
									placeholder="Nhập ghi chú để phân biệt các đợt xuất..."
									className="h-8 text-xs flex-1 min-w-0"
									onKeyDown={(e) => {
										if (e.key === "Enter") {
											e.preventDefault();
											void handleConfirmSave();
										} else if (e.key === "Escape") {
											e.preventDefault();
											handleCancelEdit();
										}
									}}
								/>
								<div className="flex items-center gap-1.5 shrink-0">
									<Button
										type="button"
										size="sm"
										disabled={isSavingNote}
										className="h-8 cursor-pointer disabled:cursor-not-allowed"
										onClick={() => void handleConfirmSave()}
									>
										{isSavingNote ? (
											<Loader2
												className="mr-1 h-3.5 w-3.5 animate-spin"
												aria-hidden={true}
											/>
										) : (
											<Save className="mr-1 h-3.5 w-3.5" aria-hidden={true} />
										)}
										Lưu
									</Button>
									<Button
										type="button"
										size="sm"
										variant="ghost"
										disabled={isSavingNote}
										className="h-8 cursor-pointer disabled:cursor-not-allowed"
										onClick={handleCancelEdit}
									>
										<X className="mr-1 h-3.5 w-3.5" aria-hidden={true} />
										Hủy
									</Button>
								</div>
							</div>
						) : (
							<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
								<div className="flex items-start gap-1.5 min-w-0 flex-1">
									<StickyNote
										className="h-3.5 w-3.5 mt-0.5 shrink-0 text-muted-foreground"
										aria-hidden={true}
									/>
									{exp.note ? (
										<span className="text-foreground break-words">
											<span className="text-muted-foreground font-medium">
												Ghi chú:{" "}
											</span>
											{exp.note}
										</span>
									) : (
										<span className="text-muted-foreground italic">
											Chưa có ghi chú
										</span>
									)}
								</div>
								<Button
									type="button"
									size="sm"
									variant="ghost"
									className="h-7 px-2 text-xs cursor-pointer shrink-0"
									aria-label={
										exp.note
											? `Sửa ghi chú cho ${exp.export_id}`
											: `Thêm ghi chú cho ${exp.export_id}`
									}
									onClick={() => {
										setNoteDraft(exp.note ?? "");
										setEditingNote(true);
									}}
								>
									<Pencil className="mr-1 h-3 w-3" aria-hidden={true} />
									{exp.note ? "Sửa ghi chú" : "Thêm ghi chú"}
								</Button>
							</div>
						)}
					</div>

					{/* DQ Report Panel */}
					{showDqReport && isRunningDq && !exp.dq_report ? (
						<div className="rounded-md border border-border/70 bg-muted/20 p-3 space-y-2">
							<Skeleton className="h-5 w-56" />
							<Skeleton className="h-24 w-full" />
						</div>
					) : showDqReport && exp.dq_report ? (
						<ExportDqReportPanel report={exp.dq_report} />
					) : null}

					{/* Live PDF generation / Download progress */}
					{isGeneratingPdf && generatingPdfProgress ? (
						<ExportLiveProgressCard
							title={`Đang tạo gói kiểm định AI cho ${exp.export_id}`}
							variant="audit_bulk"
							phase={generatingPdfProgress.phase}
							stepLabel={generatingPdfProgress.stepLabel}
							progressPct={generatingPdfProgress.progressPct}
							current={generatingPdfProgress.current}
							total={generatingPdfProgress.total}
							unit={generatingPdfProgress.unit}
							detail={generatingPdfProgress.detail}
							elapsedSec={generatingPdfProgress.elapsedSec}
							logs={generatingPdfProgress.logs}
							onOpenLiveDrawer={onOpenLiveDrawer}
						/>
					) : null}

					{downloadingFile && dlProgress ? (
						<ExportLiveProgressCard
							title={`Đang tải ${downloadingFile}`}
							variant="download"
							phase={dlProgress.phase}
							stepLabel={dlProgress.phaseLabel}
							progressPct={dlProgress.progressPct}
							detail={
								dlProgress.speedBps != null && dlProgress.speedBps > 0
									? `${formatBytes(dlProgress.speedBps)}/s`
									: null
							}
							elapsedSec={dlProgress.elapsedSec}
							compact
						/>
					) : null}

					{dlError ? (
						<div
							role="alert"
							className="rounded-md border border-destructive-border bg-destructive-subtle px-3 py-2 text-xs text-destructive-foreground flex items-center justify-between gap-2"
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

					{/* Files row */}
					<div className="flex flex-wrap gap-2">
						{exp.files.map((file) => {
							const isPrimaryDataFile =
								file.name === "records.jsonl" ||
								file.name === "records.parquet" ||
								file.name === "audit_report.pdf" ||
								file.name === "audit_bundle.zip";
							const FileIcon = file.name.endsWith(".pdf")
								? FileText
								: file.name.endsWith(".zip")
									? Archive
									: Download;
							const isDownloadingThis = downloadingFile === file.name;
							const buttonClass =
								canHighlightPrimary && isPrimaryDataFile
									? "bg-primary text-primary-foreground hover:bg-primary/90 cursor-pointer"
									: "bg-secondary text-secondary-foreground hover:bg-accent cursor-pointer";
							return (
								<Button
									key={file.name}
									type="button"
									size="sm"
									disabled={downloadingFile !== null}
									variant={
										canHighlightPrimary && isPrimaryDataFile
											? "default"
											: "secondary"
									}
									className={buttonClass}
									onClick={() => void handleDownloadFile(file.name)}
								>
									<FileIcon
										className="mr-1.5 h-3.5 w-3.5 shrink-0"
										aria-hidden={true}
									/>
									<span>
										{isDownloadingThis
											? `Đang tải ${file.name}… ${dlProgress?.progressPct ?? 0}%`
											: `${file.name} (${formatBytes(file.bytes)} • ${file.sha256.slice(0, 8)}…)`}
									</span>
								</Button>
							);
						})}
					</div>
				</CardContent>
			</Card>
		);
	},
);

ExportCard.displayName = "ExportCard";
