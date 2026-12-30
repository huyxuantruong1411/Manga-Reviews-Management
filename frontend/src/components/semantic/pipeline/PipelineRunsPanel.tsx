import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Activity,
	AlertCircle,
	AlertTriangle,
	CheckCircle2,
	Clock,
	Pause,
	Play,
	RefreshCw,
	RotateCcw,
	Sparkles,
	XCircle,
} from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
import { semanticApi } from "@/api/semantic";
import { ActionFeedbackBanner } from "@/components/semantic/ActionFeedbackBanner";
import { ConfirmActionDialog } from "@/components/semantic/ConfirmActionDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useActionFeedback } from "@/hooks/useActionFeedback";
import {
	formatHeartbeatAge,
	parseUtcDate,
	useOptionalActivityTracker,
} from "@/hooks/useActivityTracker";
import { useAlert } from "@/hooks/useAlert";
import {
	createExportOperationId,
	useExportOperationProgress,
} from "@/hooks/useExportOperationProgress";
import type {
	PipelinePhaseDTO,
	PipelinePhaseKey,
	PipelineRunDTO,
	PipelineState,
} from "@/types/semantic";
import { PipelineLogsCard } from "./PipelineLogsCard";
import { PipelinePhaseInspector } from "./PipelinePhaseInspector";

interface PipelineRunsPanelProps {
	selectedPipelineId: string | null;
	onSelectPipeline: (pipelineId: string) => void;
	onOpenLaunchDialog: () => void;
	onInspectJob: (jobId: string) => void;
	onNavigateTab: (tab: string, extra?: Record<string, string | null>) => void;
}

const PHASE_ORDER: Array<{ key: PipelinePhaseKey; label: string }> = [
	{ key: "curation", label: "1. Tinh tuyển" },
	{ key: "page_set", label: "2. Tập trang" },
	{ key: "extract", label: "3. Trích xuất" },
	{ key: "export", label: "4. Xuất dữ liệu" },
];

function formatTimeShort(iso: string | null | undefined): string {
	if (!iso) return "—";
	const d = parseUtcDate(iso);
	if (!d) return iso;
	return d.toLocaleTimeString([], {
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
	});
}

function formatDuration(ms: number | null | undefined): string {
	if (ms == null || ms < 0) return "—";
	if (ms < 1000) return `${ms}ms`;
	const s = ms / 1000;
	if (s < 60) return `${s.toFixed(1)}s`;
	return `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
}

function renderPipelineStateBadge(state: PipelineState | string) {
	switch (state) {
		case "completed":
			return (
				<Badge variant="secondary" className="gap-1">
					<CheckCircle2
						className="h-3.5 w-3.5 text-success-foreground"
						aria-hidden="true"
					/>
					<span>Hoàn tất</span>
				</Badge>
			);
		case "running":
		case "queued":
			return (
				<Badge variant="default" className="gap-1">
					<Activity className="h-3.5 w-3.5" aria-hidden="true" />
					<span>{state === "running" ? "Đang chạy" : "Đang chờ"}</span>
				</Badge>
			);
		case "waiting_review":
			return (
				<Badge
					variant="outline"
					className="gap-1 border-warning-border bg-warning-subtle text-warning-foreground"
				>
					<AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
					<span>Chờ duyệt REVIEW</span>
				</Badge>
			);
		case "paused":
			return (
				<Badge variant="outline" className="gap-1">
					<Clock
						className="h-3.5 w-3.5 text-warning-foreground"
						aria-hidden="true"
					/>
					<span>Tạm dừng</span>
				</Badge>
			);
		case "skipped":
			return <Badge variant="outline">Bỏ qua</Badge>;
		case "pending":
			return <Badge variant="outline">Chờ</Badge>;
		default:
			return (
				<Badge
					variant="destructive"
					className="gap-1 text-destructive-foreground"
				>
					<XCircle className="h-3.5 w-3.5" aria-hidden="true" />
					<span>{state}</span>
				</Badge>
			);
	}
}

export const PipelineRunsPanel: React.FC<PipelineRunsPanelProps> = ({
	selectedPipelineId,
	onSelectPipeline,
	onOpenLaunchDialog,
	onInspectJob,
	onNavigateTab,
}) => {
	const queryClient = useQueryClient();
	const activity = useOptionalActivityTracker();
	const [selectedPhase, setSelectedPhase] =
		useState<PipelinePhaseKey>("curation");
	const [logPhaseFilter, setLogPhaseFilter] = useState<string>("all");
	const [logLevelFilter, setLogLevelFilter] = useState<string>("all");
	const [includeReviewOnResume, setIncludeReviewOnResume] = useState(false);

	useEffect(() => {
		const onChanged = () => {
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "pipelines"],
			});
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "pipeline"],
			});
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "worker-status"],
			});
		};
		window.addEventListener("semantic:pipelines-changed", onChanged);
		return () => {
			window.removeEventListener("semantic:pipelines-changed", onChanged);
		};
	}, [queryClient]);

	const listQuery = useQuery({
		queryKey: ["semantic", "pipelines"],
		queryFn: () => semanticApi.listPipelines({ limit: 30 }),
		refetchInterval: (query) => {
			const items = query.state.data?.items ?? [];
			const anyActive = items.some(
				(it) => it.state === "running" || it.state === "queued",
			);
			return anyActive ? 5000 : false;
		},
	});

	const pipelines = listQuery.data?.items ?? [];
	const effectiveId = selectedPipelineId ?? pipelines[0]?.pipeline_id ?? null;

	const detailQuery = useQuery({
		queryKey: ["semantic", "pipeline", effectiveId],
		enabled: Boolean(effectiveId),
		queryFn: () => semanticApi.getPipeline(effectiveId ?? ""),
		refetchInterval: (query) => {
			const st = query.state.data?.state;
			return st === "running" || st === "queued" ? 2500 : false;
		},
	});

	const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
	const [auditResultsByPipeline, setAuditResultsByPipeline] = useState<
		Record<string, { export_id: string; files: string[] }>
	>({});
	const [auditOpId, setAuditOpId] = useState<string | null>(null);
	const feedback = useActionFeedback();
	const { showToast } = useAlert();

	const controlMutation = useMutation({
		mutationFn: async (
			action: "pause" | "resume" | "cancel" | "retry" | "recover",
		) => {
			if (!effectiveId) throw new Error("Chưa chọn pipeline.");
			if (action === "pause") return semanticApi.pausePipeline(effectiveId);
			if (action === "resume") {
				return semanticApi.resumePipeline(effectiveId, {
					include_review: includeReviewOnResume,
				});
			}
			if (action === "cancel") return semanticApi.cancelPipeline(effectiveId);
			if (action === "recover") {
				return semanticApi.recoverPipeline(effectiveId, { restart: true });
			}
			return semanticApi.retryPipeline(effectiveId);
		},
		onSuccess: (_data, action) => {
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "pipelines"],
			});
			if (effectiveId) {
				void queryClient.invalidateQueries({
					queryKey: ["semantic", "pipeline", effectiveId],
				});
			}
			void activity?.refreshSnapshot();
			const labels: Record<
				"pause" | "resume" | "cancel" | "retry" | "recover",
				string
			> = {
				pause: "Đã tạm dừng Auto-Pipeline.",
				resume: "Đã tiếp tục Auto-Pipeline.",
				cancel: "Đã hủy Auto-Pipeline.",
				retry: "Đã chạy lại Auto-Pipeline từ pha lỗi.",
				recover: "Đã gửi yêu cầu khôi phục Auto-Pipeline.",
			};
			feedback.notifySuccess(labels[action]);
			setConfirmCancelOpen(false);
		},
		onError: (err, action) => {
			setConfirmCancelOpen(false);
			feedback.notifyError(
				err,
				`Thao tác "${action}" với Auto-Pipeline thất bại.`,
				() => controlMutation.mutateAsync(action),
			);
		},
	});

	const activeRun: PipelineRunDTO | undefined =
		detailQuery.data ??
		pipelines.find((p) => p.pipeline_id === effectiveId) ??
		pipelines[0];

	const auditExportMutation = useMutation({
		mutationFn: async (vars: { run: PipelineRunDTO; opId: string }) => {
			const { run, opId } = vars;
			const existingExpId = run.refs.export_id;
			const hasPdf = (run.refs.export_files ?? []).includes("audit_report.pdf");
			showToast(
				`Đang tạo gói kiểm định AI (PDF + ảnh + ZIP) cho ${run.name}…`,
				"info",
			);
			if (existingExpId && !hasPdf) {
				return semanticApi.generateExportAuditPdf(existingExpId, {
					include_layers: true,
					include_original: true,
					force: false,
					operation_id: opId,
				});
			}
			const setId = run.refs.page_set_id ?? undefined;
			const jobId = setId ? undefined : (run.refs.job_ids?.[0] ?? undefined);
			if (!setId && !jobId) {
				throw new Error("Pipeline này không có PageSet hoặc Job để xuất.");
			}
			return semanticApi.createExport({
				set_id: setId,
				job_id: jobId,
				format: "audit_pdf",
				coords: "normalized",
				compact: true,
				include_layers: true,
				include_original: true,
				operation_id: opId,
				note: `Gói kiểm định AI từ Auto-Pipeline ${run.pipeline_id} (${run.name})`,
			});
		},
		onSuccess: (exp, vars) => {
			setAuditResultsByPipeline((prev) => ({
				...prev,
				[vars.run.pipeline_id]: {
					export_id: exp.export_id,
					files: exp.files.map((f) => f.name),
				},
			}));
			void queryClient.invalidateQueries({ queryKey: ["semantic", "exports"] });
			feedback.notifySuccess(
				`Đã tạo gói kiểm định AI ${exp.export_id} (PDF + JSONL + DQ + ZIP).`,
			);
		},
		onError: (err, vars) => {
			feedback.notifyError(
				err,
				"Không thể tạo gói kiểm định AI từ lượt chạy pipeline.",
				() => {
					const retryOp = createExportOperationId("pipe");
					setAuditOpId(retryOp);
					return auditExportMutation.mutateAsync({
						run: vars.run,
						opId: retryOp,
					});
				},
			);
		},
		onSettled: () => {
			setAuditOpId(null);
		},
	});

	const auditProgress = useExportOperationProgress(
		auditOpId,
		auditExportMutation.isPending,
		"Đang khởi tạo gói kiểm định AI từ Auto-Pipeline…",
	);

	const filteredLogs = useMemo(() => {
		const logs = activeRun?.logs ?? [];
		return logs.filter((entry) => {
			if (logPhaseFilter !== "all" && entry.phase !== logPhaseFilter) {
				return false;
			}
			if (logLevelFilter !== "all" && entry.level !== logLevelFilter) {
				return false;
			}
			return true;
		});
	}, [activeRun?.logs, logPhaseFilter, logLevelFilter]);

	if (listQuery.isLoading) {
		return (
			<div
				className="space-y-4"
				role="status"
				aria-label="Đang tải danh sách Auto-Pipeline"
			>
				<Skeleton className="h-24 w-full" />
				<Skeleton className="h-64 w-full" />
			</div>
		);
	}

	if (listQuery.isError) {
		return (
			<Card className="border-destructive/40">
				<CardContent className="py-8 flex flex-col items-center gap-3 text-center">
					<AlertCircle
						className="h-8 w-8 text-destructive"
						aria-hidden="true"
					/>
					<p className="text-sm text-foreground/85">
						Không tải được danh sách lượt chạy Auto-Pipeline.
					</p>
					<Button type="button" onClick={() => void listQuery.refetch()}>
						<RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
						Thử lại
					</Button>
				</CardContent>
			</Card>
		);
	}

	if (!activeRun) {
		return (
			<Card>
				<CardContent className="py-12 text-center space-y-3">
					<Sparkles
						className="mx-auto h-10 w-10 text-brand-orange"
						aria-hidden="true"
					/>
					<p className="text-base font-semibold">
						Chưa có lượt chạy Auto-Pipeline nào
					</p>
					<p className="text-xs text-foreground/80 max-w-md mx-auto">
						Bấm nút bên dưới để cấu hình và chạy tự động từ Tinh tuyển → Tập
						trang → Trích xuất → Xuất dữ liệu trong một lần bấm.
					</p>
					<Button type="button" onClick={onOpenLaunchDialog}>
						<Play className="mr-1.5 h-4 w-4" aria-hidden="true" />
						Chạy trọn gói đầu tiên
					</Button>
				</CardContent>
			</Card>
		);
	}

	const curPhaseData: PipelinePhaseDTO | undefined =
		activeRun.phases?.[selectedPhase];
	const reviewCount = Number(activeRun.phases?.curation?.metrics?.review ?? 0);
	const canPause =
		activeRun.state === "running" || activeRun.state === "queued";
	const canResume =
		activeRun.state === "paused" || activeRun.state === "waiting_review";
	const canCancel =
		activeRun.state === "running" ||
		activeRun.state === "queued" ||
		activeRun.state === "paused" ||
		activeRun.state === "waiting_review";
	const canRetry =
		activeRun.state === "failed" ||
		activeRun.state === "partial" ||
		activeRun.state === "cancelled";

	return (
		<div className="space-y-4">
			<ActionFeedbackBanner
				inlineError={feedback.inlineError}
				undoState={feedback.undoState}
				onRetry={() => void feedback.retryLast()}
				onDismissError={feedback.clearError}
				onTriggerUndo={() => void feedback.triggerUndo()}
				onDismissUndo={feedback.dismissUndo}
			/>
			<div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
				{/* Left: Pipeline Run List */}
				<Card className="lg:col-span-4">
					<CardHeader className="pb-3">
						<div className="flex items-center justify-between gap-2">
							<CardTitle className="text-sm">
								Lịch sử Auto-Pipeline ({pipelines.length})
							</CardTitle>
							<Button
								type="button"
								variant="ghost"
								size="icon"
								className="h-8 w-8"
								aria-label="Làm mới danh sách pipeline"
								onClick={() => {
									void listQuery.refetch();
									void detailQuery.refetch();
								}}
							>
								<RefreshCw className="h-4 w-4" aria-hidden="true" />
							</Button>
						</div>
					</CardHeader>
					<CardContent className="space-y-2">
						{pipelines.map((p) => {
							const isActive = p.pipeline_id === activeRun.pipeline_id;
							return (
								<button
									key={p.pipeline_id}
									type="button"
									onClick={() => onSelectPipeline(p.pipeline_id)}
									className={`w-full text-left rounded-lg border p-3 transition-colors space-y-1.5 cursor-pointer ${
										isActive
											? "border-primary bg-primary/5"
											: "border-border hover:bg-muted/40"
									}`}
								>
									<div className="flex items-center justify-between gap-2">
										<span className="text-xs font-semibold truncate">
											{p.name}
										</span>
										{renderPipelineStateBadge(p.state)}
									</div>
									<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-foreground/80">
										<span className="truncate font-mono">{p.pipeline_id}</span>
										<span>{p.overall_progress_pct}%</span>
									</div>
									<Progress
										value={p.overall_progress_pct}
										aria-label={`Tiến độ ${p.name}`}
										className="h-1.5"
									/>
								</button>
							);
						})}
					</CardContent>
				</Card>

				{/* Right: Active Pipeline Inspector */}
				<div className="lg:col-span-8 space-y-4">
					<Card>
						<CardHeader className="pb-3">
							<div className="flex flex-wrap items-start justify-between gap-3">
								<div className="space-y-1 min-w-0">
									<div className="flex flex-wrap items-center gap-2">
										<CardTitle className="text-base truncate">
											{activeRun.name}
										</CardTitle>
										{renderPipelineStateBadge(activeRun.state)}
									</div>
									<div className="flex flex-wrap items-center gap-2 text-xs text-foreground/80">
										{activeRun.manga_title && (
											<Badge variant="outline">{activeRun.manga_title}</Badge>
										)}
										<Badge variant="outline" className="font-mono">
											preset: {activeRun.preset}
										</Badge>
										<span>{activeRun.resolved_stages.length} stage</span>
										<span>
											· Bắt đầu: {formatTimeShort(activeRun.started_at)}
										</span>
									</div>
								</div>

								<div className="flex flex-wrap gap-1.5">
									{canPause && (
										<Button
											type="button"
											size="sm"
											variant="outline"
											disabled={controlMutation.isPending}
											onClick={() => controlMutation.mutate("pause")}
										>
											<Pause className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
											Tạm dừng
										</Button>
									)}
									{canResume && activeRun.state === "paused" && (
										<Button
											type="button"
											size="sm"
											disabled={controlMutation.isPending}
											onClick={() => controlMutation.mutate("resume")}
										>
											<Play className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
											Tiếp tục
										</Button>
									)}
									{canCancel && (
										<Button
											type="button"
											size="sm"
											variant="outline"
											className="border-destructive-border bg-destructive-subtle text-destructive-foreground hover:bg-destructive/15"
											disabled={controlMutation.isPending}
											onClick={() => setConfirmCancelOpen(true)}
										>
											<XCircle
												className="mr-1 h-3.5 w-3.5"
												aria-hidden="true"
											/>
											Hủy
										</Button>
									)}
									{canRetry && (
										<Button
											type="button"
											size="sm"
											disabled={controlMutation.isPending}
											onClick={() => controlMutation.mutate("retry")}
										>
											<RotateCcw
												className="mr-1 h-3.5 w-3.5"
												aria-hidden="true"
											/>
											Chạy lại từ pha lỗi
										</Button>
									)}
								</div>
							</div>
						</CardHeader>
						<CardContent className="space-y-4">
							<div className="space-y-1.5">
								<div className="flex items-center justify-between text-xs">
									<span className="font-medium text-foreground/85">
										Tiến độ toàn quy trình
										{activeRun.current_step_label
											? ` · ${activeRun.current_step_label}`
											: ""}
									</span>
									<span className="font-mono font-semibold">
										{activeRun.overall_progress_pct}%
									</span>
								</div>
								<Progress
									value={activeRun.overall_progress_pct}
									aria-label="Tiến độ tổng thể Auto-Pipeline"
								/>
								{(activeRun.state === "running" ||
									activeRun.state === "queued" ||
									activeRun.heartbeat_at) && (
									<div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5 text-xs text-foreground/80">
										<span>
											Nhịp tim:{" "}
											<strong className="font-mono text-foreground">
												{formatHeartbeatAge(
													activeRun.seconds_since_heartbeat,
													activeRun.heartbeat_at,
												)}
											</strong>
										</span>
										{activeRun.worker_pid != null && (
											<span>
												Worker PID:{" "}
												<strong className="font-mono text-foreground">
													{activeRun.worker_pid}
												</strong>
											</span>
										)}
										{curPhaseData?.metrics?.ms_per_page != null && (
											<span>
												Tốc độ:{" "}
												<strong className="font-mono text-foreground">
													{Number(
														curPhaseData.metrics.ms_per_page,
													).toLocaleString()}
													ms/trang
												</strong>
											</span>
										)}
										{curPhaseData?.metrics?.eta_seconds != null && (
											<span>
												Còn lại:{" "}
												<strong className="font-mono text-foreground">
													~{Number(curPhaseData.metrics.eta_seconds)}s
												</strong>
											</span>
										)}
									</div>
								)}
							</div>

							<PipelinePhaseInspector
								activeRun={activeRun}
								curPhaseData={curPhaseData}
								selectedPhase={selectedPhase}
								onSelectPhase={setSelectedPhase}
								phaseOrder={PHASE_ORDER}
								reviewCount={reviewCount}
								includeReviewOnResume={includeReviewOnResume}
								onIncludeReviewOnResumeChange={setIncludeReviewOnResume}
								controlPending={controlMutation.isPending}
								onControl={(action) => controlMutation.mutate(action)}
								onOpenDrawerLogs={
									activity ? () => activity.openDrawerAt("logs") : undefined
								}
								onInspectJob={onInspectJob}
								onNavigateTab={onNavigateTab}
								onExportAuditPdf={() => {
									const opId = createExportOperationId("pipe");
									setAuditOpId(opId);
									auditExportMutation.mutate({ run: activeRun, opId });
								}}
								exportAuditPending={
									auditExportMutation.isPending &&
									auditExportMutation.variables?.run.pipeline_id ===
										activeRun.pipeline_id
								}
								exportAuditProgress={
									auditExportMutation.isPending &&
									auditExportMutation.variables?.run.pipeline_id ===
										activeRun.pipeline_id
										? auditProgress
										: null
								}
								auditExportResult={
									auditResultsByPipeline[activeRun.pipeline_id] ?? null
								}
								renderPipelineStateBadge={renderPipelineStateBadge}
								formatDuration={formatDuration}
							/>
						</CardContent>
					</Card>

					<PipelineLogsCard
						logs={filteredLogs}
						logPhaseFilter={logPhaseFilter}
						onLogPhaseFilterChange={setLogPhaseFilter}
						logLevelFilter={logLevelFilter}
						onLogLevelFilterChange={setLogLevelFilter}
						formatTimeShort={formatTimeShort}
						onOpenLiveLogs={
							activity ? () => activity.openDrawerAt("logs") : undefined
						}
					/>
				</div>
			</div>
			<ConfirmActionDialog
				open={confirmCancelOpen}
				onOpenChange={setConfirmCancelOpen}
				title="Hủy Auto-Pipeline?"
				description="Các pha chưa chạy sẽ bị bỏ qua. Dữ liệu của các pha đã hoàn tất vẫn được giữ nguyên."
				consequence={`Pipeline "${activeRun.name}" (trạng thái: ${activeRun.state}).`}
				confirmLabel="Xác nhận hủy"
				destructive
				isPending={controlMutation.isPending}
				onConfirm={() => controlMutation.mutate("cancel")}
			/>
		</div>
	);
};
