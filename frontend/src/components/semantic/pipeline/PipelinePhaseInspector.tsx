import {
	AlertTriangle,
	BookOpen,
	Download,
	FileText,
	Filter,
	FolderHeart,
	Layers,
	Play,
	RotateCcw,
	Terminal,
} from "lucide-react";
import type React from "react";
import { useState } from "react";
import { semanticApi } from "@/api/semantic";
import { ExportLiveProgressCard } from "@/components/semantic/exports/ExportLiveProgressCard";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { useAlert } from "@/hooks/useAlert";
import type { ExportOperationProgressState } from "@/hooks/useExportOperationProgress";
import {
	type DownloadProgressSnapshot,
	downloadFileWithProgress,
} from "@/lib/downloadWithProgress";
import { formatBytes } from "@/lib/semanticFormat";
import type {
	PipelinePhaseDTO,
	PipelinePhaseKey,
	PipelineRunDTO,
	PipelineState,
} from "@/types/semantic";

interface PipelinePhaseInspectorProps {
	activeRun: PipelineRunDTO;
	curPhaseData?: PipelinePhaseDTO;
	selectedPhase: PipelinePhaseKey;
	onSelectPhase: (phase: PipelinePhaseKey) => void;
	phaseOrder: Array<{ key: PipelinePhaseKey; label: string }>;
	reviewCount: number;
	includeReviewOnResume: boolean;
	onIncludeReviewOnResumeChange: (checked: boolean) => void;
	controlPending: boolean;
	onControl: (
		action: "pause" | "resume" | "cancel" | "retry" | "recover",
	) => void;
	onOpenDrawerLogs?: () => void;
	onInspectJob: (jobId: string) => void;
	onNavigateTab: (tab: string, extra?: Record<string, string | null>) => void;
	onExportAuditPdf?: () => void;
	exportAuditPending?: boolean;
	exportAuditProgress?: ExportOperationProgressState | null;
	auditExportResult?: { export_id: string; files: string[] } | null;
	renderPipelineStateBadge: (state: PipelineState | string) => React.ReactNode;
	formatDuration: (ms: number | null | undefined) => string;
}

export const PipelinePhaseInspector: React.FC<PipelinePhaseInspectorProps> = ({
	activeRun,
	curPhaseData,
	selectedPhase,
	onSelectPhase,
	phaseOrder,
	reviewCount,
	includeReviewOnResume,
	onIncludeReviewOnResumeChange,
	controlPending,
	onControl,
	onOpenDrawerLogs,
	onInspectJob,
	onNavigateTab,
	onExportAuditPdf,
	exportAuditPending = false,
	exportAuditProgress = null,
	auditExportResult = null,
	renderPipelineStateBadge,
	formatDuration,
}) => {
	const { showToast } = useAlert();
	const [downloadingFile, setDownloadingFile] = useState<string | null>(null);
	const [dlProgress, setDlProgress] = useState<DownloadProgressSnapshot | null>(
		null,
	);
	const [dlError, setDlError] = useState<string | null>(null);

	const handleTrackedFileDownload = async (
		exportId: string,
		fileName: string,
	) => {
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
			const res = await downloadFileWithProgress({
				url: semanticApi.getExportDownloadUrl(exportId, fileName),
				filename: fileName,
				label: `Tải ${fileName} (${exportId})`,
				onProgress: (snap) => setDlProgress(snap),
			});
			showToast(
				`Đã tải xong ${res.filename} (${formatBytes(res.bytes)}).`,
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

	return (
		<>
			{activeRun.is_stalled && (
				<div
					role="alert"
					data-testid="pipeline-stalled-banner"
					className="rounded-xl border border-warning-border bg-warning-subtle p-3.5 space-y-2.5 text-xs text-foreground"
				>
					<div className="flex items-start gap-2">
						<AlertTriangle
							className="h-4 w-4 text-warning-foreground shrink-0 mt-0.5"
							aria-hidden="true"
						/>
						<div className="space-y-1">
							<div className="font-semibold text-warning-foreground">
								Cảnh báo tiến trình có dấu hiệu bị treo
							</div>
							<p className="text-foreground/85">
								{activeRun.stall_reason ||
									"Không nhận được nhịp tim mới từ Worker nền. Khóa Redis hoặc tiến trình worker cũ có thể đã gián đoạn."}
							</p>
						</div>
					</div>
					<div className="flex flex-wrap gap-2">
						<Button
							type="button"
							size="sm"
							disabled={controlPending}
							onClick={() => onControl("recover")}
						>
							<RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							Giải phóng khóa &amp; Khôi phục ngay
						</Button>
						{onOpenDrawerLogs && (
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={onOpenDrawerLogs}
							>
								<Terminal className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
								Mở Nhật ký trực tiếp
							</Button>
						)}
					</div>
				</div>
			)}

			{activeRun.error && (
				<div
					role="alert"
					className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive-foreground"
				>
					{activeRun.error}
				</div>
			)}

			{activeRun.state === "waiting_review" && (
				<div
					role="status"
					className="rounded-xl border border-warning-border bg-warning-subtle p-3.5 space-y-3 text-xs text-foreground"
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex items-center gap-2 font-semibold">
							<AlertTriangle
								className="h-4 w-4 text-warning-foreground shrink-0"
								aria-hidden="true"
							/>
							<span>
								Phát hiện {reviewCount} trang REVIEW — đang chờ bạn quyết định
								trước khi trích xuất.
							</span>
						</div>
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={() =>
								onNavigateTab("curation", {
									manga_id: activeRun.manga_id ?? null,
									manga_title: activeRun.manga_title || null,
								})
							}
						>
							<Filter className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							Mở Tab 1 duyệt REVIEW
						</Button>
					</div>

					<div className="flex flex-wrap items-center justify-between gap-3">
						<div className="flex items-center gap-2">
							<Checkbox
								id="pipe-resume-include-review"
								checked={includeReviewOnResume}
								onCheckedChange={(c) =>
									onIncludeReviewOnResumeChange(c === true)
								}
							/>
							<label
								htmlFor="pipe-resume-include-review"
								className="cursor-pointer font-medium"
							>
								Gộp cả trang REVIEW còn lại
							</label>
						</div>
						<Button
							type="button"
							size="sm"
							disabled={controlPending}
							onClick={() => onControl("resume")}
						>
							<Play className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							Tiếp tục chạy các pha sau
						</Button>
					</div>
				</div>
			)}

			{/* 4-Phase Interactive Stepper */}
			<div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
				{phaseOrder.map(({ key, label }) => {
					const ph = activeRun.phases?.[key];
					const isSelected = selectedPhase === key;
					return (
						<button
							key={key}
							type="button"
							onClick={() => onSelectPhase(key)}
							aria-pressed={isSelected}
							className={`text-left rounded-lg border p-2.5 space-y-1.5 transition-colors cursor-pointer ${
								isSelected
									? "border-primary bg-primary/5 ring-1 ring-primary/40"
									: "border-border hover:bg-muted/40"
							}`}
						>
							<div className="flex items-center justify-between gap-1.5">
								<span className="text-xs font-semibold truncate">{label}</span>
								{renderPipelineStateBadge(ph?.state ?? "pending")}
							</div>
							<Progress
								value={ph?.progress_pct ?? 0}
								aria-label={`Tiến độ ${label}`}
								className="h-1"
							/>
							<div className="flex items-center justify-between text-xs text-foreground/80">
								<span>{ph?.progress_pct ?? 0}%</span>
								<span>{formatDuration(ph?.duration_ms)}</span>
							</div>
						</button>
					);
				})}
			</div>

			{/* Selected Phase Inspector */}
			{curPhaseData && (
				<div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-3 text-xs">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="font-semibold">
							Chi tiết: {phaseOrder.find((x) => x.key === selectedPhase)?.label}
						</div>
						{curPhaseData.message && (
							<span className="text-foreground/85">{curPhaseData.message}</span>
						)}
					</div>

					{selectedPhase === "curation" && (
						<div className="space-y-2.5">
							<div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
								{[
									["Tổng trang", curPhaseData.metrics?.total ?? 0],
									["ELIGIBLE", curPhaseData.metrics?.eligible ?? 0],
									["REVIEW", curPhaseData.metrics?.review ?? 0],
									["Đã loại", curPhaseData.metrics?.blocked ?? 0],
									["Tái sử dụng", curPhaseData.metrics?.skipped_unchanged ?? 0],
								].map(([k, v]) => (
									<div
										key={String(k)}
										className="rounded-md border border-border bg-card p-2"
									>
										<div className="text-xs text-foreground/80">
											{String(k)}
										</div>
										<div className="text-sm font-bold font-mono">
											{Number(v ?? 0).toLocaleString("vi-VN")}
										</div>
									</div>
								))}
							</div>
							<div className="flex flex-wrap items-center justify-between gap-2">
								<span className="font-mono text-xs text-foreground/80">
									run_id: {activeRun.refs.curation_run_id ?? "—"}
								</span>
								<Button
									type="button"
									size="sm"
									variant="outline"
									onClick={() =>
										onNavigateTab("curation", {
											manga_id: activeRun.manga_id ?? null,
											manga_title: activeRun.manga_title || null,
										})
									}
								>
									Xem trang ở Tab 1
								</Button>
							</div>
						</div>
					)}

					{selectedPhase === "page_set" && (
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="space-y-1">
								<div>
									Tập trang:{" "}
									<strong className="font-semibold">
										{activeRun.refs.page_set_name || "Không lưu tập riêng"}
									</strong>
								</div>
								<div className="font-mono text-xs text-foreground/80">
									set_id: {activeRun.refs.page_set_id ?? "—"} · Trang hợp lệ:{" "}
									{Number(
										curPhaseData.metrics?.selected_count ?? 0,
									).toLocaleString("vi-VN")}
								</div>
							</div>
							{activeRun.refs.page_set_id && (
								<Button
									type="button"
									size="sm"
									variant="outline"
									onClick={() =>
										onNavigateTab("select", {
											set: activeRun.refs.page_set_id,
										})
									}
								>
									<FolderHeart
										className="mr-1.5 h-3.5 w-3.5"
										aria-hidden="true"
									/>
									Mở ở Tab 2
								</Button>
							)}
						</div>
					)}

					{selectedPhase === "extract" && (
						<div className="space-y-2.5">
							{(curPhaseData.batches ?? []).length === 0 ? (
								<p className="text-foreground/80">
									Chưa có lô job trích xuất nào được tạo.
								</p>
							) : (
								<div className="overflow-x-auto rounded-lg border border-border bg-card">
									<table className="w-full text-left text-xs">
										<thead className="bg-muted/50 text-foreground/85">
											<tr>
												<th className="p-2 font-medium">Lô Job</th>
												<th className="p-2 font-medium">Trạng thái</th>
												<th className="p-2 font-medium text-right">
													Xong / Cache / Tổng
												</th>
												<th className="p-2 font-medium text-right">Lỗi</th>
												<th className="p-2 font-medium text-right">Chi tiết</th>
											</tr>
										</thead>
										<tbody className="divide-y divide-border">
											{(curPhaseData.batches ?? []).map((b) => (
												<tr key={b.job_id}>
													<td className="p-2 font-mono">{b.job_id}</td>
													<td className="p-2">
														{renderPipelineStateBadge(b.state)}
													</td>
													<td className="p-2 text-right font-mono">
														{b.done} + {b.reused} / {b.total}
													</td>
													<td className="p-2 text-right font-mono">
														{b.failed}
													</td>
													<td className="p-2 text-right">
														<Button
															type="button"
															size="sm"
															variant="outline"
															onClick={() => onInspectJob(b.job_id)}
														>
															Xem SSE &amp; log stage
														</Button>
													</td>
												</tr>
											))}
										</tbody>
									</table>
								</div>
							)}

							<div className="flex flex-wrap justify-end gap-2">
								<Button
									type="button"
									size="sm"
									variant="outline"
									onClick={() => onNavigateTab("library")}
								>
									<BookOpen className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
									Mở Thư viện đặc trưng (Tab 5)
								</Button>
							</div>
						</div>
					)}

					{selectedPhase === "export" &&
						(() => {
							const effExportId =
								auditExportResult?.export_id ??
								activeRun.refs.export_id ??
								null;
							const effFiles =
								auditExportResult?.files ?? activeRun.refs.export_files ?? [];
							const hasAuditPdfFile = effFiles.includes("audit_report.pdf");
							const canExportAudit =
								Boolean(onExportAuditPdf) &&
								(activeRun.state === "completed" ||
									activeRun.state === "partial") &&
								(Boolean(activeRun.refs.export_id) ||
									Boolean(activeRun.refs.page_set_id) ||
									(activeRun.refs.job_ids ?? []).length > 0);
							return (
								<div className="space-y-2.5">
									{exportAuditPending && exportAuditProgress ? (
										<ExportLiveProgressCard
											title="Đang tạo gói kiểm định AI (PDF + Ảnh + ZIP)"
											variant="audit_bulk"
											phase={exportAuditProgress.phase}
											stepLabel={exportAuditProgress.stepLabel}
											progressPct={exportAuditProgress.progressPct}
											current={exportAuditProgress.current}
											total={exportAuditProgress.total}
											unit={exportAuditProgress.unit}
											detail={exportAuditProgress.detail}
											elapsedSec={exportAuditProgress.elapsedSec}
											logs={exportAuditProgress.logs}
											onOpenLiveDrawer={onOpenDrawerLogs}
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

									{effExportId ? (
										<>
											<div className="flex flex-wrap items-center justify-between gap-2">
												<span className="font-mono text-xs">
													export_id: {effExportId}
												</span>
												<div className="flex flex-wrap gap-1.5">
													{canExportAudit && !hasAuditPdfFile ? (
														<Button
															type="button"
															size="sm"
															disabled={exportAuditPending}
															onClick={onExportAuditPdf}
														>
															<FileText
																className="mr-1.5 h-3.5 w-3.5"
																aria-hidden="true"
															/>
															{exportAuditPending
																? `Đang tạo PDF… ${exportAuditProgress?.progressPct ?? 0}%`
																: "Xuất gói kiểm định AI (PDF + Đặc trưng)"}
														</Button>
													) : null}
													<Button
														type="button"
														size="sm"
														variant="outline"
														onClick={() => onNavigateTab("exports")}
													>
														<Layers
															className="mr-1.5 h-3.5 w-3.5"
															aria-hidden="true"
														/>
														Mở Tab 7
													</Button>
												</div>
											</div>
											<div className="flex flex-wrap gap-2">
												{effFiles.map((fn) => (
													<Button
														key={fn}
														type="button"
														size="sm"
														variant="outline"
														disabled={downloadingFile !== null}
														className="font-mono text-xs"
														onClick={() =>
															void handleTrackedFileDownload(effExportId, fn)
														}
													>
														<Download
															className="mr-1.5 h-3.5 w-3.5"
															aria-hidden="true"
														/>
														{downloadingFile === fn
															? `Đang tải… ${dlProgress?.progressPct ?? 0}%`
															: fn}
													</Button>
												))}
											</div>
										</>
									) : (
										<div className="flex flex-wrap items-center justify-between gap-2">
											<p className="text-foreground/80">
												{curPhaseData.state === "skipped"
													? "Pha xuất tự động đang tắt."
													: "Chưa có gói export nào được tạo."}
											</p>
											{canExportAudit ? (
												<Button
													type="button"
													size="sm"
													disabled={exportAuditPending}
													onClick={onExportAuditPdf}
												>
													<FileText
														className="mr-1.5 h-3.5 w-3.5"
														aria-hidden="true"
													/>
													{exportAuditPending
														? `Đang tạo PDF… ${exportAuditProgress?.progressPct ?? 0}%`
														: "Xuất gói kiểm định AI (PDF + Đặc trưng)"}
												</Button>
											) : null}
										</div>
									)}
								</div>
							);
						})()}
				</div>
			)}
		</>
	);
};
