import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Activity,
	AlertCircle,
	AlertTriangle,
	CheckCircle2,
	Clock,
	Cpu,
	Pause,
	Play,
	Radio,
	RefreshCw,
	RotateCcw,
	Search,
	XCircle,
} from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
import { semanticApi } from "@/api/semantic";
import { ModeBadge } from "@/components/semantic/ModeBadge";
import { PipelineRunsPanel } from "@/components/semantic/pipeline/PipelineRunsPanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useSemanticJob } from "@/hooks/useSemanticJob";
import type { JobState, OperationalAlertDTO } from "@/types/semantic";

interface RunsTabProps {
	selectedJobId: string | null;
	onSelectJob: (jobId: string) => void;
	onGoSelect: () => void;
	selectedPipelineId?: string | null;
	initialView?: "jobs" | "pipelines";
	onSelectPipeline?: (pipelineId: string | null) => void;
	onOpenAutoPipeline?: () => void;
	onNavigateTab?: (tab: string, extra?: Record<string, string | null>) => void;
}

function renderJobStateBadge(state: JobState) {
	switch (state) {
		case "completed":
			return (
				<Badge variant="secondary" className="gap-1">
					<CheckCircle2
						className="h-3.5 w-3.5 text-emerald-500"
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
					<Clock className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
					<span>Tạm dừng</span>
				</Badge>
			);
		default:
			return (
				<Badge
					variant="destructive"
					className="gap-1 text-red-700 dark:text-red-300"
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
				if (j.state !== "failed" && j.state !== "cancelled") return false;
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

	const controlMutation = useMutation({
		mutationFn: async (action: "pause" | "resume" | "cancel" | "retry") => {
			if (!effectiveJobId) throw new Error("Chưa chọn job");
			if (action === "pause") return semanticApi.pauseJob(effectiveJobId);
			if (action === "resume") return semanticApi.resumeJob(effectiveJobId);
			if (action === "cancel") return semanticApi.cancelJob(effectiveJobId);
			return semanticApi.retryJob(effectiveJobId);
		},
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["semantic", "jobs"] });
			if (effectiveJobId) {
				void queryClient.invalidateQueries({
					queryKey: ["semantic", "job", effectiveJobId],
				});
			}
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

	const renderAlertsStrip = () => {
		const alerts: OperationalAlertDTO[] = metricsQuery.data?.alerts ?? [];
		const gpuBusy = Boolean(metricsQuery.data?.gpu_status?.busy);
		if (alerts.length === 0 && !gpuBusy) return null;
		return (
			<div className="space-y-2">
				{alerts.map((al) => {
					const isCrit = al.severity === "critical";
					const isWarn = al.severity === "warning";
					return (
						<Card
							key={al.code}
							role={isCrit ? "alert" : "status"}
							className={
								isCrit
									? "border-destructive/50 bg-destructive/5"
									: isWarn
										? "border-amber-500/40 bg-amber-500/10"
										: "border-border bg-muted/30"
							}
						>
							<CardContent className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
								<div className="flex items-center gap-2 min-w-0">
									{al.code === "gpu_busy" ? (
										<Cpu className="h-4 w-4 shrink-0" aria-hidden="true" />
									) : (
										<AlertTriangle
											className={`h-4 w-4 shrink-0 ${
												isCrit ? "text-destructive" : "text-amber-600"
											}`}
											aria-hidden="true"
										/>
									)}
									<span className="font-semibold">{al.title}:</span>
									<span className="text-foreground/85">{al.message}</span>
								</div>
								<Badge
									variant="outline"
									className={`font-mono text-[10px] ${
										isCrit
											? "border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300"
											: ""
									}`}
								>
									{al.code}
								</Badge>
							</CardContent>
						</Card>
					);
				})}
			</div>
		);
	};

	const renderStageMetricsCard = () => {
		const entries = Object.entries(metricsQuery.data?.stages ?? {});
		return (
			<Card>
				<CardHeader className="pb-2">
					<div className="flex items-center justify-between gap-2">
						<CardTitle className="text-sm">
							Chỉ số vận hành Stage (/metrics/stages)
						</CardTitle>
						<Button
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => void metricsQuery.refetch()}
						>
							<RefreshCw className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
							Làm mới
						</Button>
					</div>
				</CardHeader>
				<CardContent>
					{metricsQuery.isLoading ? (
						<Skeleton className="h-24 w-full" />
					) : metricsQuery.isError ? (
						<div className="flex items-center justify-between gap-2 text-xs text-destructive">
							<span>Không tải được chỉ số hiệu năng stage.</span>
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => void metricsQuery.refetch()}
							>
								Thử lại
							</Button>
						</div>
					) : entries.length === 0 ? (
						<p className="text-xs text-muted-foreground">
							Chưa có dữ liệu chạy stage để thống kê tái sử dụng / p50 / p95.
						</p>
					) : (
						<div className="overflow-x-auto rounded-lg border border-border">
							<table className="w-full text-left text-xs">
								<thead className="bg-muted/50 text-muted-foreground">
									<tr>
										<th className="p-2 font-medium">Stage</th>
										<th className="hidden sm:table-cell p-2 font-medium text-right">
											Runs
										</th>
										<th className="p-2 font-medium text-right">Tái sử dụng</th>
										<th className="p-2 font-medium text-right">Tỷ lệ lỗi</th>
										<th className="hidden sm:table-cell p-2 font-medium text-right">
											Leo thang QA
										</th>
										<th className="hidden sm:table-cell p-2 font-medium text-right">
											p50 / p95 ms
										</th>
									</tr>
								</thead>
								<tbody className="divide-y divide-border font-mono">
									{entries.map(([sk, m]) => (
										<tr key={sk}>
											<td className="p-2 font-semibold">{sk}</td>
											<td className="hidden sm:table-cell p-2 text-right">
												{m.total_runs}
											</td>
											<td className="p-2 text-right">
												{m.reused ?? 0} ({Math.round((m.reuse_rate ?? 0) * 100)}
												%)
											</td>
											<td className="p-2 text-right">
												{(m.failure_rate * 100).toFixed(1)}%
											</td>
											<td className="hidden sm:table-cell p-2 text-right">
												{((m.escalation_rate ?? 0) * 100).toFixed(1)}%
											</td>
											<td className="hidden sm:table-cell p-2 text-right">
												{m.p50_ms != null ? m.p50_ms.toFixed(0) : "—"} /{" "}
												{m.p95_ms != null ? m.p95_ms.toFixed(0) : "—"}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
				</CardContent>
			</Card>
		);
	};

	if (jobs.length === 0) {
		return (
			<div className="space-y-4">
				{subViewHeader}
				{renderAlertsStrip()}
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
				{renderStageMetricsCard()}
			</div>
		);
	}

	const activeJob =
		detail.job ?? jobs.find((j) => j.job_id === effectiveJobId) ?? jobs[0];
	const totalUnits = Math.max(1, activeJob.totals.units_total || 1);
	const doneUnits =
		(activeJob.progress?.done ?? 0) +
		(activeJob.progress?.reused ?? activeJob.totals.units_reused ?? 0);
	const pct = Math.min(100, Math.round((doneUnits / totalUnits) * 100));

	return (
		<div className="space-y-4">
			{subViewHeader}
			{renderAlertsStrip()}
			<div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
				{/* Left column: Job list */}
				<Card className="lg:col-span-4">
					<CardHeader className="pb-3 space-y-2.5">
						<div className="flex items-center justify-between gap-2">
							<CardTitle className="text-sm">
								Danh sách Job ({filteredJobs.length} / {jobs.length})
							</CardTitle>
							<Button
								type="button"
								variant="ghost"
								size="icon"
								className="h-8 w-8"
								onClick={() => void jobsQuery.refetch()}
								aria-label="Làm mới danh sách job"
							>
								<RefreshCw className="h-4 w-4" aria-hidden="true" />
							</Button>
						</div>
						<div className="relative">
							<Search
								className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground"
								aria-hidden="true"
							/>
							<Input
								value={jobQuery}
								onChange={(e) => setJobQuery(e.target.value)}
								placeholder="Tìm tên hoặc ID job…"
								aria-label="Tìm job trích xuất"
								className="h-8 pl-8 text-xs"
							/>
						</div>
						<div className="flex flex-wrap gap-1">
							{(
								[
									{ key: "all", label: "Tất cả" },
									{ key: "active", label: "Đang chạy" },
									{ key: "completed", label: "Hoàn tất" },
									{ key: "failed", label: "Lỗi/Hủy" },
								] as const
							).map((f) => (
								<button
									key={f.key}
									type="button"
									aria-pressed={jobStateFilter === f.key}
									onClick={() => setJobStateFilter(f.key)}
									className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
										jobStateFilter === f.key
											? "border-brand-orange bg-brand-orange/15 text-foreground font-semibold"
											: "border-border text-muted-foreground hover:text-foreground"
									}`}
								>
									{f.label}
								</button>
							))}
						</div>
					</CardHeader>
					<CardContent className="space-y-2 max-h-[65dvh] overflow-y-auto pr-2">
						{filteredJobs.length === 0 ? (
							<p className="py-6 text-center text-xs text-muted-foreground">
								Không có job nào khớp bộ lọc.
							</p>
						) : (
							filteredJobs.map((j) => {
								const isSelected = j.job_id === activeJob.job_id;
								return (
									<button
										key={j.job_id}
										type="button"
										onClick={() => onSelectJob(j.job_id)}
										className={`w-full text-left rounded-lg border p-3 transition-colors space-y-1.5 ${
											isSelected
												? "border-brand-orange bg-brand-orange/5"
												: "border-border hover:bg-muted/40"
										}`}
									>
										<div className="flex items-center justify-between gap-2">
											<span className="font-medium text-sm truncate">
												{j.name || j.job_id}
											</span>
											{renderJobStateBadge(j.state)}
										</div>
										<div className="flex flex-wrap gap-2 text-xs text-muted-foreground font-mono">
											<span>{j.job_id}</span>
											<span>• {j.totals.pages_selected} trang</span>
										</div>
									</button>
								);
							})
						)}
					</CardContent>
				</Card>

				{/* Right column: Active Job Detail */}
				<Card className="lg:col-span-8">
					<CardHeader className="pb-3">
						<div className="flex flex-wrap items-center justify-between gap-3">
							<div className="space-y-1">
								<div className="flex flex-wrap items-center gap-2">
									<CardTitle className="text-base">
										{activeJob.name || activeJob.job_id}
									</CardTitle>
									{renderJobStateBadge(activeJob.state)}
									<Badge variant="outline" className="gap-1 text-xs">
										<Radio className="h-3 w-3" aria-hidden="true" />
										<span>
											{detail.sseFallback
												? "Polling dự phòng"
												: "SSE trực tiếp"}
										</span>
									</Badge>
								</div>
								<p className="text-xs font-mono text-muted-foreground">
									ID: {activeJob.job_id}
								</p>
							</div>

							<div className="flex flex-wrap gap-2">
								{(activeJob.state === "running" ||
									activeJob.state === "queued") && (
									<Button
										type="button"
										size="sm"
										variant="outline"
										disabled={controlMutation.isPending}
										onClick={() => controlMutation.mutate("pause")}
									>
										<Pause className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
										Tạm dừng
									</Button>
								)}
								{activeJob.state === "paused" && (
									<Button
										type="button"
										size="sm"
										variant="outline"
										disabled={controlMutation.isPending}
										onClick={() => controlMutation.mutate("resume")}
									>
										<Play className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
										Tiếp tục
									</Button>
								)}
								{(activeJob.state === "running" ||
									activeJob.state === "queued" ||
									activeJob.state === "paused") && (
									<Button
										type="button"
										size="sm"
										variant="outline"
										className="border-destructive/40 bg-destructive/10 text-red-700 hover:bg-destructive/15 dark:text-red-300"
										disabled={controlMutation.isPending}
										onClick={() => controlMutation.mutate("cancel")}
									>
										<XCircle
											className="mr-1.5 h-3.5 w-3.5"
											aria-hidden="true"
										/>
										Hủy job
									</Button>
								)}
								{(activeJob.state === "failed" ||
									activeJob.state === "partial") && (
									<Button
										type="button"
										size="sm"
										variant="outline"
										disabled={controlMutation.isPending}
										onClick={() => controlMutation.mutate("retry")}
									>
										<RotateCcw
											className="mr-1.5 h-3.5 w-3.5"
											aria-hidden="true"
										/>
										Thử lại lỗi
									</Button>
								)}
							</div>
						</div>
					</CardHeader>

					<CardContent className="space-y-4">
						{detail.sseFallback && (
							<div
								className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-foreground"
								role="status"
							>
								Luồng SSE tạm gián đoạn — đã tự động chuyển sang chế độ hỏi vòng
								(polling) mỗi 2.5 giây.
							</div>
						)}

						<div className="space-y-2" aria-live="polite">
							<div className="flex items-center justify-between text-xs">
								<span>
									Tiến độ tổng thể: {doneUnits} / {activeJob.totals.units_total}{" "}
									đơn vị ({pct}%)
								</span>
								{activeJob.progress?.current_stage && (
									<span className="font-mono text-muted-foreground">
										Stage hiện tại: {activeJob.progress.current_stage}
									</span>
								)}
							</div>
							<Progress value={pct} aria-label="Tiến độ thực thi job" />
							<div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
								<span>Hoàn thành mới: {activeJob.progress?.done ?? 0}</span>
								<span>
									Tái sử dụng:{" "}
									{activeJob.progress?.reused ?? activeJob.totals.units_reused}
								</span>
								<span>Lỗi: {activeJob.progress?.failed ?? 0}</span>
								<span>Bỏ qua: {activeJob.progress?.skipped ?? 0}</span>
							</div>
						</div>

						<div className="overflow-x-auto rounded-lg border border-border">
							<table className="w-full text-left text-xs">
								<thead className="bg-muted/50 text-muted-foreground">
									<tr>
										<th className="p-2.5 font-medium">Stage</th>
										<th className="p-2.5 font-medium">Chế độ</th>
										<th className="hidden sm:table-cell p-2.5 font-medium text-right">
											Tổng
										</th>
										<th className="hidden sm:table-cell p-2.5 font-medium text-right">
											Tái sử dụng
										</th>
										<th className="p-2.5 font-medium text-right">Cần tính</th>
									</tr>
								</thead>
								<tbody className="divide-y divide-border">
									{activeJob.stages_planned.map((sp) => (
										<tr key={sp.key}>
											<td className="p-2.5 font-mono font-semibold">
												{sp.key}
											</td>
											<td className="p-2.5">
												<ModeBadge mode={sp.mode} />
											</td>
											<td className="hidden sm:table-cell p-2.5 text-right">
												{sp.units_total}
											</td>
											<td className="hidden sm:table-cell p-2.5 text-right">
												{sp.units_reused}
											</td>
											<td className="p-2.5 text-right">
												{sp.units_to_compute}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>

						{detail.events.length > 0 && (
							<div className="space-y-1.5">
								<h4 className="text-xs font-semibold text-muted-foreground">
									Nhật ký sự kiện gần nhất
								</h4>
								<div
									className="max-h-40 overflow-y-auto rounded-lg border border-border bg-muted/20 p-2.5 space-y-1 font-mono text-xs"
									aria-live="polite"
								>
									{detail.events.map((ev, i) => (
										<div
											key={`${ev.type}-${ev.ts ?? ""}-${ev.stage_key ?? ""}-${ev.page_uid ?? String(i)}`}
										>
											[{ev.type}] {ev.stage_key ? `${ev.stage_key} ` : ""}
											{ev.message ?? ev.state ?? ""}
										</div>
									))}
								</div>
							</div>
						)}
					</CardContent>
				</Card>
			</div>
			{renderStageMetricsCard()}
		</div>
	);
};
