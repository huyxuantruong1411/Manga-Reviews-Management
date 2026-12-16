import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Activity,
	AlertCircle,
	CheckCircle2,
	Clock,
	Play,
	RefreshCw,
	XCircle,
} from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
import { semanticApi } from "@/api/semantic";
import { ActionFeedbackBanner } from "@/components/semantic/ActionFeedbackBanner";
import { ConfirmActionDialog } from "@/components/semantic/ConfirmActionDialog";
import { PipelineRunsPanel } from "@/components/semantic/pipeline/PipelineRunsPanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useActionFeedback } from "@/hooks/useActionFeedback";
import { useSemanticJob } from "@/hooks/useSemanticJob";
import type { JobState } from "@/types/semantic";
import { RunsAlertsStrip, RunsStageMetricsCard } from "./RunsAlertsAndMetrics";
import { RunsJobDetailCard } from "./RunsJobDetailCard";
import { RunsJobListCard } from "./RunsJobListCard";

interface RunsTabProps {
	selectedJobId: string | null;
	onSelectJob: (jobId: string) => void;
	onGoSelect: () => void;
	selectedPipelineId?: string | null;
	initialView?: "jobs" | "pipelines";
	onSelectPipeline?: (pipelineId: string | null) => void;
	onOpenAutoPipeline?: () => void;
	onNavigateTab?: (tab: string, extra?: Record<string, string | null>) => void;
	workerRunning?: boolean;
	onStartWorker?: () => void;
}

const TERMINAL_JOB_STATES = new Set<JobState>([
	"completed",
	"partial",
	"failed",
	"cancelled",
	"failed_precondition",
]);

function renderJobStateBadge(state: JobState) {
	switch (state) {
		case "completed":
			return (
				<Badge variant="secondary" className="gap-1">
					<CheckCircle2
						className="h-3.5 w-3.5 text-success"
						aria-hidden="true"
					/>
					<span>Hoàn tất</span>
				</Badge>
			);
		case "running":
		case "queued":
		case "planning":
			return (
				<Badge variant="default" className="gap-1">
					<Activity className="h-3.5 w-3.5" aria-hidden="true" />
					<span>{state === "running" ? "Đang chạy" : "Đang chờ"}</span>
				</Badge>
			);
		case "paused":
			return (
				<Badge variant="outline" className="gap-1">
					<Clock className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
					<span>Tạm dừng</span>
				</Badge>
			);
		default:
			return (
				<Badge
					variant="outline"
					className="gap-1 border-destructive/40 bg-destructive/10 text-destructive-foreground"
				>
					<XCircle className="h-3.5 w-3.5" aria-hidden="true" />
					<span>{state}</span>
				</Badge>
			);
	}
}

export const RunsTab: React.FC<RunsTabProps> = ({
	selectedJobId,
	onSelectJob,
	onGoSelect,
	selectedPipelineId = null,
	initialView = "jobs",
	onSelectPipeline,
	onOpenAutoPipeline,
	onNavigateTab,
	workerRunning,
	onStartWorker,
}) => {
	const queryClient = useQueryClient();
	const [subView, setSubView] = useState<"jobs" | "pipelines">(() =>
		selectedPipelineId || initialView === "pipelines" ? "pipelines" : "jobs",
	);
	const [jobQuery, setJobQuery] = useState("");
	const [jobStateFilter, setJobStateFilter] = useState<
		"all" | "active" | "completed" | "failed"
	>("all");

	useEffect(() => {
		if (selectedPipelineId || initialView === "pipelines") {
			setSubView("pipelines");
		}
	}, [selectedPipelineId, initialView]);

	const jobsQuery = useQuery({
		queryKey: ["semantic", "jobs"],
		queryFn: () => semanticApi.listJobs({ limit: 40 }),
	});
	const pipelinesCountQuery = useQuery({
		queryKey: ["semantic", "pipelines"],
		queryFn: () => semanticApi.listPipelines({ limit: 30 }),
		retry: 0,
	});
	const metricsQuery = useQuery({
		queryKey: ["semantic", "metrics", "stages"],
		queryFn: () => semanticApi.getStageMetrics(),
	});

	const jobs = jobsQuery.data?.items ?? [];
	const filteredJobs = useMemo(() => {
		const q = jobQuery.trim().toLowerCase();
		return jobs.filter((j) => {
			if (jobStateFilter === "active") {
				if (
					j.state !== "running" &&
					j.state !== "queued" &&
					j.state !== "planning" &&
					j.state !== "paused"
				) {
					return false;
				}
			} else if (jobStateFilter === "completed") {
				if (j.state !== "completed") return false;
			} else if (jobStateFilter === "failed") {
				if (
					j.state !== "failed" &&
					j.state !== "cancelled" &&
					j.state !== "failed_precondition"
				) {
					return false;
				}
			}
			if (!q) return true;
			return (
				j.job_id.toLowerCase().includes(q) ||
				(j.name ?? "").toLowerCase().includes(q)
			);
		});
	}, [jobs, jobQuery, jobStateFilter]);
	const pipelinesCount = pipelinesCountQuery.data?.items?.length ?? 0;
	const effectiveJobId = selectedJobId ?? jobs[0]?.job_id ?? null;
	const detail = useSemanticJob(effectiveJobId);

	const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
	const feedback = useActionFeedback();

	const controlMutation = useMutation({
		mutationFn: async (action: "pause" | "resume" | "cancel" | "retry") => {
			if (!effectiveJobId) throw new Error("Chưa chọn job");
			if (action === "pause") return semanticApi.pauseJob(effectiveJobId);
			if (action === "resume") return semanticApi.resumeJob(effectiveJobId);
			if (action === "cancel") return semanticApi.cancelJob(effectiveJobId);
			return semanticApi.retryJob(effectiveJobId);
		},
		onSuccess: (_data, action) => {
			void queryClient.invalidateQueries({ queryKey: ["semantic", "jobs"] });
			if (effectiveJobId) {
				void queryClient.invalidateQueries({
					queryKey: ["semantic", "job", effectiveJobId],
				});
			}
			const labelMap: Record<"pause" | "resume" | "cancel" | "retry", string> =
				{
					pause: "Đã gửi yêu cầu tạm dừng job.",
					resume: "Đã tiếp tục chạy job.",
					cancel: "Đã hủy job trích xuất.",
					retry: "Đã xếp hàng chạy lại các phần lỗi.",
				};
			feedback.notifySuccess(labelMap[action]);
			setConfirmCancelOpen(false);
		},
		onError: (err, action) => {
			setConfirmCancelOpen(false);
			feedback.notifyError(err, `Thao tác "${action}" với job thất bại.`, () =>
				controlMutation.mutateAsync(action),
			);
		},
	});

	const subViewHeader = (
		<div className="flex flex-wrap items-center justify-between gap-2">
			<div className="flex flex-wrap items-center gap-2">
				<Button
					type="button"
					size="sm"
					variant={subView === "jobs" ? "default" : "outline"}
					onClick={() => setSubView("jobs")}
				>
					Job trích xuất ({jobs.length})
				</Button>
				<Button
					type="button"
					size="sm"
					variant={subView === "pipelines" ? "default" : "outline"}
					onClick={() => setSubView("pipelines")}
				>
					Pipeline trọn gói ({pipelinesCount})
				</Button>
			</div>
			{onOpenAutoPipeline && (
				<Button
					type="button"
					size="sm"
					variant="outline"
					onClick={onOpenAutoPipeline}
				>
					<Play className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
					Chạy trọn gói
				</Button>
			)}
		</div>
	);

	if (subView === "pipelines") {
		return (
			<div className="space-y-4">
				{subViewHeader}
				<PipelineRunsPanel
					selectedPipelineId={selectedPipelineId}
					onSelectPipeline={(pid) => onSelectPipeline?.(pid)}
					onOpenLaunchDialog={() => onOpenAutoPipeline?.()}
					onInspectJob={(jid) => {
						setSubView("jobs");
						onSelectJob(jid);
					}}
					onNavigateTab={(tab, extra) => onNavigateTab?.(tab, extra)}
				/>
			</div>
		);
	}

	if (jobsQuery.isLoading) {
		return (
			<div className="space-y-4">
				{subViewHeader}
				<div
					className="space-y-4"
					role="status"
					aria-label="Đang tải danh sách job"
				>
					<Skeleton className="h-24 w-full" />
					<Skeleton className="h-64 w-full" />
				</div>
			</div>
		);
	}

	if (jobsQuery.isError) {
		return (
			<div className="space-y-4">
				{subViewHeader}
				<Card className="border-destructive/40">
					<CardContent className="py-8 flex flex-col items-center gap-3 text-center">
						<AlertCircle
							className="h-8 w-8 text-destructive"
							aria-hidden="true"
						/>
						<p className="text-sm text-muted-foreground">
							Không tải được danh sách tiến trình trích xuất.
						</p>
						<Button type="button" onClick={() => void jobsQuery.refetch()}>
							<RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
							Thử lại
						</Button>
					</CardContent>
				</Card>
			</div>
		);
	}

	if (jobs.length === 0) {
		return (
			<div className="space-y-4">
				{subViewHeader}
				<RunsAlertsStrip metrics={metricsQuery.data} />
				<Card>
					<CardContent className="py-12 text-center space-y-3">
						<Activity
							className="mx-auto h-10 w-10 text-muted-foreground"
							aria-hidden="true"
						/>
						<p className="text-base font-medium">Chưa có job trích xuất nào</p>
						<p className="text-sm text-muted-foreground">
							Bắt đầu từ tab Chọn trang rồi tạo job ở tab Trích xuất để theo dõi
							tiến độ trực tiếp.
						</p>
						<Button type="button" onClick={onGoSelect}>
							Bắt đầu từ tab Chọn trang
						</Button>
					</CardContent>
				</Card>
				<RunsStageMetricsCard
					metrics={metricsQuery.data}
					isLoading={metricsQuery.isLoading}
					isError={metricsQuery.isError}
					onRefetch={() => void metricsQuery.refetch()}
				/>
			</div>
		);
	}

	const activeJob =
		detail.job ?? jobs.find((j) => j.job_id === effectiveJobId) ?? jobs[0];
	const isTerminalJob = TERMINAL_JOB_STATES.has(activeJob.state);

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
			{subViewHeader}
			{workerRunning === false && (
				<Card className="border-warning-border bg-warning-subtle">
					<CardContent className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
						<span>
							Worker nền đang tắt — các job mới tạo sẽ ở trạng thái chờ cho tới
							khi Worker hoạt động.
						</span>
						{onStartWorker && (
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={onStartWorker}
							>
								<Play className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
								Khởi động Worker
							</Button>
						)}
					</CardContent>
				</Card>
			)}
			<RunsAlertsStrip metrics={metricsQuery.data} />
			<div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
				{/* Left column: Job list */}
				<RunsJobListCard
					jobs={jobs}
					filteredJobs={filteredJobs}
					activeJobId={activeJob.job_id}
					jobQuery={jobQuery}
					onJobQueryChange={setJobQuery}
					jobStateFilter={jobStateFilter}
					onJobStateFilterChange={setJobStateFilter}
					onRefetch={() => void jobsQuery.refetch()}
					onSelectJob={onSelectJob}
					renderJobStateBadge={renderJobStateBadge}
				/>

				<RunsJobDetailCard
					activeJob={activeJob}
					isTerminalJob={isTerminalJob}
					sseFallback={detail.sseFallback}
					events={detail.events}
					controlPending={controlMutation.isPending}
					onControl={(action) => controlMutation.mutate(action)}
					onRequestCancel={() => setConfirmCancelOpen(true)}
					renderJobStateBadge={renderJobStateBadge}
				/>
			</div>
			<RunsStageMetricsCard
				metrics={metricsQuery.data}
				isLoading={metricsQuery.isLoading}
				isError={metricsQuery.isError}
				onRefetch={() => void metricsQuery.refetch()}
			/>
			<ConfirmActionDialog
				open={confirmCancelOpen}
				onOpenChange={setConfirmCancelOpen}
				title="Hủy job trích xuất?"
				description="Job đang chạy sẽ dừng lại và các đơn vị chưa hoàn tất sẽ không tiếp tục xử lý."
				consequence={
					activeJob
						? `Job "${activeJob.name || activeJob.job_id}" (${activeJob.progress?.done ?? 0}/${activeJob.totals.units_total ?? 0} đơn vị đã xong). Kết quả đã lưu sẽ được giữ lại.`
						: undefined
				}
				confirmLabel="Xác nhận hủy"
				destructive
				isPending={controlMutation.isPending}
				onConfirm={() => controlMutation.mutate("cancel")}
			/>
		</div>
	);
};
