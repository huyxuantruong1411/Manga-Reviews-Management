import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Activity,
	AlertCircle,
	AlertTriangle,
	BookOpen,
	CheckCircle2,
	Clock,
	Download,
	Filter,
	FolderHeart,
	Layers,
	Pause,
	Play,
	RefreshCw,
	RotateCcw,
	Sparkles,
	XCircle,
} from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import { semanticApi } from "@/api/semantic";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import type {
	PipelinePhaseDTO,
	PipelinePhaseKey,
	PipelineRunDTO,
	PipelineState,
} from "@/types/semantic";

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
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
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
						className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400"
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
					className="gap-1 border-amber-500/60 bg-amber-500/10 text-amber-900 dark:text-amber-200"
				>
					<AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
					<span>Chờ duyệt REVIEW</span>
				</Badge>
			);
		case "paused":
			return (
				<Badge variant="outline" className="gap-1">
					<Clock
						className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400"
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
					className="gap-1 text-red-700 dark:text-red-300"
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
	const [selectedPhase, setSelectedPhase] =
		useState<PipelinePhaseKey>("curation");
	const [logPhaseFilter, setLogPhaseFilter] = useState<string>("all");
	const [logLevelFilter, setLogLevelFilter] = useState<string>("all");
	const [includeReviewOnResume, setIncludeReviewOnResume] = useState(false);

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

	const controlMutation = useMutation({
		mutationFn: async (action: "pause" | "resume" | "cancel" | "retry") => {
			if (!effectiveId) throw new Error("Chưa chọn pipeline.");
			if (action === "pause") return semanticApi.pausePipeline(effectiveId);
			if (action === "resume") {
				return semanticApi.resumePipeline(effectiveId, {
					include_review: includeReviewOnResume,
				});
			}
			if (action === "cancel") return semanticApi.cancelPipeline(effectiveId);
			return semanticApi.retryPipeline(effectiveId);
		},
		onSuccess: () => {
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "pipelines"],
			});
			if (effectiveId) {
				void queryClient.invalidateQueries({
					queryKey: ["semantic", "pipeline", effectiveId],
				});
			}
		},
	});

	const activeRun: PipelineRunDTO | undefined =
		detailQuery.data ??
		pipelines.find((p) => p.pipeline_id === effectiveId) ??
		pipelines[0];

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
								<div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-foreground/80">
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
										disabled={controlMutation.isPending}
										onClick={() => controlMutation.mutate("cancel")}
									>
										<XCircle className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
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
								</span>
								<span className="font-mono font-semibold">
									{activeRun.overall_progress_pct}%
								</span>
							</div>
							<Progress
								value={activeRun.overall_progress_pct}
								aria-label="Tiến độ tổng thể Auto-Pipeline"
							/>
						</div>

						{activeRun.error && (
							<div
								role="alert"
								className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-red-700 dark:text-red-300"
							>
								{activeRun.error}
							</div>
						)}

						{activeRun.state === "waiting_review" && (
							<div
								role="status"
								className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 space-y-3 text-xs text-foreground"
							>
								<div className="flex flex-wrap items-center justify-between gap-2">
									<div className="flex items-center gap-2 font-semibold">
										<AlertTriangle
											className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0"
											aria-hidden="true"
										/>
										<span>
											Phát hiện {reviewCount} trang REVIEW — đang chờ bạn quyết
											định trước khi trích xuất.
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
												setIncludeReviewOnResume(c === true)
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
										disabled={controlMutation.isPending}
										onClick={() => controlMutation.mutate("resume")}
									>
										<Play className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
										Tiếp tục chạy các pha sau
									</Button>
								</div>
							</div>
						)}

						{/* 4-Phase Interactive Stepper */}
						<div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
							{PHASE_ORDER.map(({ key, label }) => {
								const ph = activeRun.phases?.[key];
								const isSelected = selectedPhase === key;
								return (
									<button
										key={key}
										type="button"
										onClick={() => setSelectedPhase(key)}
										aria-pressed={isSelected}
										className={`text-left rounded-lg border p-2.5 space-y-1.5 transition-colors cursor-pointer ${
											isSelected
												? "border-primary bg-primary/5 ring-1 ring-primary/40"
												: "border-border hover:bg-muted/40"
										}`}
									>
										<div className="flex items-center justify-between gap-1.5">
											<span className="text-xs font-semibold truncate">
												{label}
											</span>
											{renderPipelineStateBadge(ph?.state ?? "pending")}
										</div>
										<Progress
											value={ph?.progress_pct ?? 0}
											aria-label={`Tiến độ ${label}`}
											className="h-1"
										/>
										<div className="flex items-center justify-between text-[11px] text-foreground/80">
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
										Chi tiết:{" "}
										{PHASE_ORDER.find((x) => x.key === selectedPhase)?.label}
									</div>
									{curPhaseData.message && (
										<span className="text-foreground/85">
											{curPhaseData.message}
										</span>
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
												[
													"Tái sử dụng",
													curPhaseData.metrics?.skipped_unchanged ?? 0,
												],
											].map(([k, v]) => (
												<div
													key={String(k)}
													className="rounded-md border border-border bg-card p-2"
												>
													<div className="text-[11px] text-foreground/80">
														{String(k)}
													</div>
													<div className="text-sm font-bold font-mono">
														{Number(v ?? 0).toLocaleString()}
													</div>
												</div>
											))}
										</div>
										<div className="flex flex-wrap items-center justify-between gap-2">
											<span className="font-mono text-[11px] text-foreground/80">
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
													{activeRun.refs.page_set_name ||
														"Không lưu tập riêng"}
												</strong>
											</div>
											<div className="font-mono text-[11px] text-foreground/80">
												set_id: {activeRun.refs.page_set_id ?? "—"} · Trang hợp
												lệ:{" "}
												{Number(
													curPhaseData.metrics?.selected_count ?? 0,
												).toLocaleString()}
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
															<th className="p-2 font-medium text-right">
																Lỗi
															</th>
															<th className="p-2 font-medium text-right">
																Chi tiết
															</th>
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
												<BookOpen
													className="mr-1.5 h-3.5 w-3.5"
													aria-hidden="true"
												/>
												Mở Thư viện đặc trưng (Tab 5)
											</Button>
										</div>
									</div>
								)}

								{selectedPhase === "export" && (
									<div className="space-y-2.5">
										{activeRun.refs.export_id ? (
											<>
												<div className="flex flex-wrap items-center justify-between gap-2">
													<span className="font-mono text-[11px]">
														export_id: {activeRun.refs.export_id}
													</span>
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
												<div className="flex flex-wrap gap-2">
													{(activeRun.refs.export_files ?? []).map((fn) => (
														<a
															key={fn}
															href={semanticApi.getExportDownloadUrl(
																activeRun.refs.export_id ?? "",
																fn,
															)}
															download={fn}
															className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1.5 font-mono text-[11px] font-medium hover:bg-muted"
														>
															<Download
																className="h-3.5 w-3.5"
																aria-hidden="true"
															/>
															{fn}
														</a>
													))}
												</div>
											</>
										) : (
											<p className="text-foreground/80">
												{curPhaseData.state === "skipped"
													? "Pha xuất tự động đang tắt."
													: "Chưa có gói export nào được tạo."}
											</p>
										)}
									</div>
								)}
							</div>
						)}
					</CardContent>
				</Card>

				{/* Unified Timeline Logs */}
				<Card>
					<CardHeader className="pb-2">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<CardTitle className="text-sm">
								Nhật ký tiến trình hợp nhất ({filteredLogs.length})
							</CardTitle>
							<div className="flex flex-wrap gap-1.5">
								{(
									[
										"all",
										"system",
										"curation",
										"page_set",
										"extract",
										"export",
									] as const
								).map((ph) => (
									<Button
										key={ph}
										type="button"
										size="sm"
										variant={logPhaseFilter === ph ? "default" : "outline"}
										onClick={() => setLogPhaseFilter(ph)}
									>
										{ph === "all" ? "Tất cả pha" : ph}
									</Button>
								))}
								{(["all", "info", "warn", "error"] as const).map((lv) => (
									<Button
										key={lv}
										type="button"
										size="sm"
										variant={logLevelFilter === lv ? "default" : "ghost"}
										onClick={() => setLogLevelFilter(lv)}
									>
										{lv === "all" ? "Mọi mức" : lv.toUpperCase()}
									</Button>
								))}
							</div>
						</div>
					</CardHeader>
					<CardContent>
						{filteredLogs.length === 0 ? (
							<p className="text-xs text-foreground/80 py-3">
								Không có dòng nhật ký nào khớp bộ lọc.
							</p>
						) : (
							<ScrollArea className="max-h-72 pr-2">
								<ul className="space-y-1.5 text-xs">
									{filteredLogs.map((entry) => (
										<li
											key={entry.seq}
											className="flex flex-wrap items-start gap-2 rounded-lg border border-border bg-card px-2.5 py-2"
										>
											<span className="font-mono text-[11px] text-foreground/75 shrink-0">
												{formatTimeShort(entry.ts)}
											</span>
											<Badge
												variant="outline"
												className="font-mono text-[10px] shrink-0"
											>
												{entry.phase}
											</Badge>
											<Badge
												variant={
													entry.level === "error" ? "destructive" : "secondary"
												}
												className={`font-mono text-[10px] shrink-0 ${
													entry.level === "error"
														? "text-red-700 dark:text-red-300"
														: entry.level === "warn"
															? "border-amber-500/50 bg-amber-500/15 text-amber-900 dark:text-amber-200"
															: ""
												}`}
											>
												{entry.level.toUpperCase()}
											</Badge>
											<span className="flex-1 min-w-0 text-foreground">
												{entry.message}
											</span>
										</li>
									))}
								</ul>
							</ScrollArea>
						)}
					</CardContent>
				</Card>
			</div>
		</div>
	);
};
