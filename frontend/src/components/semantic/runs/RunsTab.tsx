import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Activity,
	AlertCircle,
	CheckCircle2,
	Clock,
	Pause,
	Play,
	Radio,
	RefreshCw,
	RotateCcw,
	XCircle,
} from "lucide-react";
import type React from "react";
import { semanticApi } from "@/api/semantic";
import { ModeBadge } from "@/components/semantic/ModeBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useSemanticJob } from "@/hooks/useSemanticJob";
import type { JobState } from "@/types/semantic";

interface RunsTabProps {
	selectedJobId: string | null;
	onSelectJob: (jobId: string) => void;
	onGoSelect: () => void;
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
				<Badge variant="destructive" className="gap-1">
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
}) => {
	const queryClient = useQueryClient();
	const jobsQuery = useQuery({
		queryKey: ["semantic", "jobs"],
		queryFn: () => semanticApi.listJobs({ limit: 40 }),
	});

	const jobs = jobsQuery.data?.items ?? [];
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

	if (jobsQuery.isLoading) {
		return (
			<div
				className="space-y-4"
				role="status"
				aria-label="Đang tải danh sách job"
			>
				<Skeleton className="h-24 w-full" />
				<Skeleton className="h-64 w-full" />
			</div>
		);
	}

	if (jobsQuery.isError) {
		return (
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
		);
	}

	if (jobs.length === 0) {
		return (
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
		<div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
			{/* Left column: Job list */}
			<Card className="lg:col-span-4">
				<CardHeader className="pb-3">
					<div className="flex items-center justify-between gap-2">
						<CardTitle className="text-sm">
							Danh sách Job ({jobs.length})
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
				</CardHeader>
				<CardContent className="space-y-2">
					{jobs.map((j) => {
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
					})}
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
										{detail.sseFallback ? "Polling dự phòng" : "SSE trực tiếp"}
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
									variant="destructive"
									disabled={controlMutation.isPending}
									onClick={() => controlMutation.mutate("cancel")}
								>
									<XCircle className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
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
									<th className="p-2.5 font-medium text-right">Tổng</th>
									<th className="p-2.5 font-medium text-right">Tái sử dụng</th>
									<th className="p-2.5 font-medium text-right">Cần tính</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-border">
								{activeJob.stages_planned.map((sp) => (
									<tr key={sp.key}>
										<td className="p-2.5 font-mono font-semibold">{sp.key}</td>
										<td className="p-2.5">
											<ModeBadge mode={sp.mode} />
										</td>
										<td className="p-2.5 text-right">{sp.units_total}</td>
										<td className="p-2.5 text-right">{sp.units_reused}</td>
										<td className="p-2.5 text-right">{sp.units_to_compute}</td>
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
	);
};
