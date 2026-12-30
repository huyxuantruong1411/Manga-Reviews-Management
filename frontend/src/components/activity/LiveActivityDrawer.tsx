import {
	Activity,
	AlertTriangle,
	Check,
	CheckCircle2,
	Clock,
	Copy,
	Cpu,
	Maximize2,
	Minimize2,
	MousePointerClick,
	Radio,
	RefreshCw,
	RotateCcw,
	Search,
	Server,
	Terminal,
	Trash2,
	X,
	XCircle,
} from "lucide-react";
import { LayoutGroup } from "motion/react";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { semanticApi } from "@/api/semantic";
import {
	AnimatedTabPanel,
	AnimatedTabPill,
} from "@/components/motion/MotionPrimitives";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
	type ActivityDrawerHeight,
	type ActivityDrawerTab,
	formatHeartbeatAge,
	parseUtcDate,
	useActivityTracker,
} from "@/hooks/useActivityTracker";
import { formatBytes } from "@/lib/semanticFormat";

interface LiveActivityDrawerProps {
	sidebarCollapsed: boolean;
}

const HEIGHT_CLASSES: Record<ActivityDrawerHeight, string> = {
	sm: "h-[300px]",
	md: "h-[46dvh] min-h-[300px]",
	lg: "h-[74dvh] min-h-[340px]",
};

function formatTime(iso: string | null | undefined): string {
	const d = parseUtcDate(iso);
	if (!d) return "—";
	return d.toLocaleTimeString([], {
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
	});
}

function formatDurationMs(ms: number | null | undefined): string {
	if (ms == null) return "—";
	if (ms < 1000) return `${Math.round(ms)}ms`;
	return `${(ms / 1000).toFixed(1)}s`;
}

export const LiveActivityDrawer: React.FC<LiveActivityDrawerProps> = ({
	sidebarCollapsed,
}) => {
	const {
		drawerOpen,
		setDrawerOpen,
		activeTab,
		setActiveTab,
		drawerHeight,
		setDrawerHeight,
		snapshot,
		semanticAvailable,
		unifiedEvents,
		actions,
		transfers,
		sseConnected,
		summary,
		latestUnseenError,
		dismissError,
		refreshSnapshot,
		clearAllLogs,
	} = useActivityTracker();

	const [logSourceFilter, setLogSourceFilter] = useState<string>("all");
	const [logLevelFilter, setLogLevelFilter] = useState<string>("all");
	const [logSearch, setLogSearch] = useState("");
	const [autoScroll, setAutoScroll] = useState(true);
	const [copied, setCopied] = useState(false);
	const [recoveringId, setRecoveringId] = useState<string | null>(null);
	const [jobActingId, setJobActingId] = useState<string | null>(null);
	const [workerActing, setWorkerActing] = useState(false);
	const logBottomRef = useRef<HTMLDivElement | null>(null);

	const handleRecoverPipeline = async (pipelineId: string) => {
		setRecoveringId(pipelineId);
		try {
			await semanticApi.recoverPipeline(pipelineId, { restart: true });
			await refreshSnapshot();
			window.dispatchEvent(new CustomEvent("semantic:pipelines-changed"));
		} finally {
			setRecoveringId(null);
		}
	};

	const handleRecoverJob = async (jobId: string) => {
		setJobActingId(jobId);
		try {
			await semanticApi.retryJob(jobId);
			await refreshSnapshot();
			window.dispatchEvent(new CustomEvent("semantic:pipelines-changed"));
		} finally {
			setJobActingId(null);
		}
	};

	const handleCancelJob = async (jobId: string) => {
		setJobActingId(jobId);
		try {
			await semanticApi.cancelJob(jobId);
			await refreshSnapshot();
			window.dispatchEvent(new CustomEvent("semantic:pipelines-changed"));
		} finally {
			setJobActingId(null);
		}
	};

	const handleWorkerAction = async (mode: "start" | "restart") => {
		setWorkerActing(true);
		try {
			if (mode === "start") {
				await semanticApi.startWorker();
			} else {
				await semanticApi.restartWorker();
			}
			await refreshSnapshot();
			window.dispatchEvent(new CustomEvent("semantic:pipelines-changed"));
		} finally {
			setWorkerActing(false);
		}
	};

	const filteredLogs = useMemo(() => {
		const q = logSearch.trim().toLowerCase();
		return unifiedEvents.filter((ev) => {
			if (logSourceFilter !== "all" && ev.source !== logSourceFilter) {
				return false;
			}
			if (logLevelFilter !== "all" && ev.level !== logLevelFilter) {
				return false;
			}
			if (!q) return true;
			return (
				ev.message.toLowerCase().includes(q) ||
				ev.source.toLowerCase().includes(q) ||
				(ev.pipeline_id ?? "").toLowerCase().includes(q) ||
				(ev.stage_key ?? "").toLowerCase().includes(q)
			);
		});
	}, [unifiedEvents, logSourceFilter, logLevelFilter, logSearch]);

	const logCount = filteredLogs.length;
	useEffect(() => {
		if (drawerOpen && activeTab === "logs" && autoScroll && logCount >= 0) {
			logBottomRef.current?.scrollIntoView({ block: "end" });
		}
	}, [drawerOpen, activeTab, autoScroll, logCount]);

	// Single-layer Escape closes the activity drawer only when no modal/dialog is above it
	useEffect(() => {
		if (!drawerOpen) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || e.defaultPrevented) return;
			if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
				return;
			}
			e.preventDefault();
			e.stopPropagation();
			setDrawerOpen(false);
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [drawerOpen, setDrawerOpen]);

	const errorActionCount = useMemo(
		() => actions.filter((a) => a.status === "error").length,
		[actions],
	);

	if (!drawerOpen) {
		return null;
	}

	const handleCopyLogs = async () => {
		const lines = filteredLogs.map(
			(ev) =>
				`[${formatTime(ev.ts)}] [${ev.source.toUpperCase()}] [${ev.level.toUpperCase()}] ${ev.message}`,
		);
		try {
			await navigator.clipboard.writeText(lines.join("\n"));
			setCopied(true);
			window.setTimeout(() => setCopied(false), 1800);
		} catch {
			// Ignore clipboard permission errors cleanly
		}
	};

	const activePipelines = snapshot?.active_pipelines ?? [];
	const activeCurations = snapshot?.active_curations ?? [];
	const activeJobs = snapshot?.active_jobs ?? [];
	const activeOps = snapshot?.active_ops ?? [];
	const activeExports = snapshot?.active_exports ?? [];
	const worker = snapshot?.worker;
	const totalLiveCount =
		activePipelines.length +
		activeCurations.length +
		activeJobs.length +
		activeOps.length +
		activeExports.length +
		transfers.length;

	return (
		<aside
			id="live-activity-drawer"
			data-testid="live-activity-drawer"
			aria-label="Bảng theo dõi tiến trình và nhật ký trực tiếp"
			className={`fixed bottom-0 right-0 z-40 left-0 transition-all duration-200 ${
				sidebarCollapsed ? "md:left-[72px]" : "md:left-64"
			} ${HEIGHT_CLASSES[drawerHeight]}`}
		>
			<div className="flex h-full flex-col overflow-hidden border-t-2 border-border bg-card/95 backdrop-blur-md shadow-2xl">
				{/* Drawer Header */}
				<div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 bg-muted/40">
					<div className="flex flex-wrap items-center gap-2 min-w-0">
						<div className="flex items-center gap-1.5 font-semibold text-xs text-foreground">
							<Terminal
								className="h-4 w-4 text-brand-orange shrink-0"
								aria-hidden="true"
							/>
							<span>Bảng theo dõi trực tiếp</span>
						</div>

						<Badge
							variant={sseConnected ? "secondary" : "outline"}
							className="gap-1 text-[10px]"
						>
							<Radio
								className={`h-3 w-3 ${sseConnected ? "text-emerald-600 dark:text-emerald-400" : ""}`}
								aria-hidden="true"
							/>
							<span>{sseConnected ? "SSE trực tiếp" : "Polling"}</span>
						</Badge>

						{summary.stalledCount > 0 && (
							<Badge
								variant="outline"
								className="gap-1 border-amber-500/60 bg-amber-500/15 text-amber-900 dark:text-amber-200 text-[10px]"
							>
								<AlertTriangle className="h-3 w-3" aria-hidden="true" />
								<span>{summary.stalledCount} tiến trình đang treo</span>
							</Badge>
						)}
					</div>

					<div className="flex flex-wrap items-center gap-1">
						{/* Height Presets */}
						<div className="hidden sm:flex items-center rounded-md border border-border bg-background p-0.5">
							{(
								[
									{ k: "sm", label: "Nhỏ" },
									{ k: "md", label: "Vừa" },
									{ k: "lg", label: "Lớn" },
								] as const
							).map((opt) => (
								<button
									key={opt.k}
									type="button"
									onClick={() => setDrawerHeight(opt.k)}
									className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
										drawerHeight === opt.k
											? "bg-primary text-primary-foreground"
											: "text-muted-foreground hover:text-foreground"
									}`}
								>
									{opt.label}
								</button>
							))}
						</div>

						<Button
							type="button"
							size="sm"
							variant="ghost"
							className="h-7 px-2 text-xs sm:hidden"
							onClick={() =>
								setDrawerHeight(drawerHeight === "lg" ? "sm" : "lg")
							}
							aria-label="Thay đổi chiều cao"
						>
							{drawerHeight === "lg" ? (
								<Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
							) : (
								<Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
							)}
						</Button>

						<Button
							type="button"
							size="sm"
							variant="ghost"
							className="h-7 px-2 text-xs"
							onClick={() => void refreshSnapshot()}
							aria-label="Làm mới dữ liệu"
						>
							<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
						</Button>

						<Button
							type="button"
							size="sm"
							variant="ghost"
							className="h-7 px-2 text-xs"
							onClick={clearAllLogs}
						>
							<Trash2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
							Xóa log
						</Button>

						<Button
							type="button"
							size="sm"
							variant="ghost"
							className="h-7 w-7 p-0"
							onClick={() => setDrawerOpen(false)}
							aria-label="Đóng bảng nhật ký trực tiếp"
						>
							<X className="h-4 w-4" aria-hidden="true" />
						</Button>
					</div>
				</div>

				{/* Tab Bar */}
				<LayoutGroup id="live-activity-tabs">
					<div className="shrink-0 flex flex-wrap items-center gap-1 border-b border-border px-3 py-1.5 bg-background/60">
						{(
							[
								{
									id: "live",
									label: `Tiến trình sống (${totalLiveCount})`,
									icon: Activity,
								},
								{
									id: "logs",
									label: `Luồng Log hợp nhất (${unifiedEvents.length})`,
									icon: Terminal,
								},
								{
									id: "runtime",
									label: "Hạ tầng & GPU",
									icon: Cpu,
								},
								{
									id: "actions",
									label:
										errorActionCount > 0
											? `Nút vừa bấm (${actions.length} · ${errorActionCount} lỗi)`
											: `Nút vừa bấm (${actions.length})`,
									icon: MousePointerClick,
								},
							] satisfies Array<{
								id: ActivityDrawerTab;
								label: string;
								icon: React.ComponentType<{ className?: string }>;
							}>
						).map(({ id, label, icon: Icon }) => {
							const active = activeTab === id;
							return (
								<button
									key={id}
									type="button"
									onClick={() => setActiveTab(id)}
									aria-pressed={active}
									className={`relative inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
										active
											? "text-primary-foreground"
											: "text-muted-foreground hover:bg-muted hover:text-foreground"
									}`}
								>
									{active && (
										<AnimatedTabPill
											layoutId="live-activity-tab-pill"
											className="rounded-lg bg-primary shadow-xs"
										/>
									)}
									<Icon
										className="relative z-10 h-3.5 w-3.5 shrink-0"
										aria-hidden="true"
									/>
									<span className="relative z-10">{label}</span>
								</button>
							);
						})}
					</div>
				</LayoutGroup>

				{/* Body */}
				<ScrollArea className="flex-1 min-h-0">
					<AnimatedTabPanel
						tabKey={activeTab}
						className="p-3 space-y-3 text-xs"
					>
						{/* TAB 1: LIVE STEPS */}
						{activeTab === "live" && (
							<div className="space-y-3">
								{latestUnseenError && (
									<div
										data-testid="drawer-live-error-callout"
										className="rounded-xl border border-destructive/50 bg-destructive/10 p-3 flex flex-wrap items-center justify-between gap-2"
									>
										<div className="space-y-0.5 min-w-0">
											<div className="flex flex-wrap items-center gap-1.5 font-semibold text-red-700 dark:text-red-300">
												<XCircle
													className="h-3.5 w-3.5 shrink-0"
													aria-hidden="true"
												/>
												<span className="truncate">
													{latestUnseenError.httpStatus != null
														? `Lỗi HTTP ${latestUnseenError.httpStatus}`
														: "Mất kết nối API"}
													: {latestUnseenError.label}
												</span>
											</div>
											{latestUnseenError.errorDetail && (
												<p className="text-[11px] text-red-700 dark:text-red-300 break-words">
													{latestUnseenError.errorDetail}
												</p>
											)}
										</div>
										<div className="flex flex-wrap items-center gap-1.5 shrink-0">
											<Button
												type="button"
												size="sm"
												variant="outline"
												className="h-7 px-2 text-[11px]"
												onClick={() => setActiveTab("actions")}
											>
												Xem chi tiết lỗi
											</Button>
											<Button
												type="button"
												size="sm"
												variant="ghost"
												className="h-7 px-2 text-[11px]"
												onClick={dismissError}
											>
												Đánh dấu đã xem
											</Button>
										</div>
									</div>
								)}

								{totalLiveCount === 0 ? (
									<div className="rounded-xl border border-dashed border-border p-6 text-center space-y-2">
										<CheckCircle2
											className="mx-auto h-7 w-7 text-emerald-600 dark:text-emerald-400"
											aria-hidden="true"
										/>
										<p className="font-semibold text-foreground">
											Hiện không có tiến trình nền nào đang chạy
										</p>
										<p className="text-muted-foreground max-w-lg mx-auto">
											{semanticAvailable
												? "Khi bạn bấm Khởi chạy Auto-Pipeline, Quét tinh tuyển hoặc Trích xuất, tiến độ từng trang, nhịp tim Worker và log sẽ hiện trực tiếp tại đây."
												: "Phòng đặc trưng hiện đang tắt hoặc API Semantic chưa bật. Tab 'Nút vừa bấm' vẫn ghi nhận mọi thao tác toàn hệ thống."}
										</p>
									</div>
								) : null}

								{activePipelines.map((p) => {
									const curPhase = p.phases?.curation;
									const msPerPage = curPhase?.metrics?.ms_per_page as
										| number
										| undefined;
									const etaSec = curPhase?.metrics?.eta_seconds as
										| number
										| undefined;
									return (
										<div
											key={p.pipeline_id}
											className={`rounded-xl border p-3 space-y-2.5 ${
												p.is_stalled
													? "border-amber-500/60 bg-amber-500/10"
													: "border-border bg-background/70"
											}`}
										>
											<div className="flex flex-wrap items-center justify-between gap-2">
												<div className="flex flex-wrap items-center gap-2 min-w-0">
													<span className="font-semibold text-sm truncate">
														{p.name}
													</span>
													<Badge
														variant="outline"
														className="font-mono text-[10px]"
													>
														{p.pipeline_id}
													</Badge>
													{p.is_stalled ? (
														<Badge
															variant="outline"
															className="border-amber-500/60 bg-amber-500/20 text-amber-900 dark:text-amber-200 gap-1"
														>
															<AlertTriangle
																className="h-3 w-3"
																aria-hidden="true"
															/>
															Đang treo
														</Badge>
													) : (
														<Badge variant="default" className="gap-1">
															<Activity
																className="h-3 w-3"
																aria-hidden="true"
															/>
															{p.state} · {p.overall_progress_pct}%
														</Badge>
													)}
												</div>

												{p.is_stalled && (
													<Button
														type="button"
														size="sm"
														disabled={recoveringId === p.pipeline_id}
														onClick={() =>
															void handleRecoverPipeline(p.pipeline_id)
														}
													>
														<RotateCcw
															className="mr-1.5 h-3.5 w-3.5"
															aria-hidden="true"
														/>
														Khôi phục &amp; Chạy lại
													</Button>
												)}
											</div>

											{p.stall_reason && (
												<p className="text-amber-900 dark:text-amber-200 font-medium">
													{p.stall_reason}
												</p>
											)}

											<Progress
												value={p.overall_progress_pct}
												aria-label={`Tiến độ ${p.name}`}
											/>

											<div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
												<span>
													Bước hiện tại:{" "}
													<strong className="text-foreground">
														{p.current_step_label || "Đang khởi tạo…"}
													</strong>
												</span>
												<span>
													Nhịp tim:{" "}
													<strong className="text-foreground font-mono">
														{formatHeartbeatAge(
															p.seconds_since_heartbeat,
															p.heartbeat_at,
														)}
													</strong>
												</span>
												{p.worker_pid != null && (
													<span>
														PID:{" "}
														<strong className="text-foreground font-mono">
															{p.worker_pid}
														</strong>
													</span>
												)}
												{msPerPage != null && (
													<span>
														Tốc độ:{" "}
														<strong className="text-foreground font-mono">
															{formatDurationMs(msPerPage)}/trang
														</strong>
													</span>
												)}
												{etaSec != null && (
													<span>
														Còn lại:{" "}
														<strong className="text-foreground font-mono">
															~{etaSec}s
														</strong>
													</span>
												)}
											</div>
										</div>
									);
								})}

								{activeCurations
									.filter(
										(c) =>
											!activePipelines.some(
												(p) => p.refs?.curation_run_id === c.run_id,
											),
									)
									.map((c) => (
										<div
											key={c.run_id}
											className="rounded-xl border border-border bg-background/70 p-3 space-y-2"
										>
											<div className="flex flex-wrap items-center justify-between gap-2">
												<span className="font-semibold">
													Quét tinh tuyển {c.run_id}
												</span>
												<Badge variant="default">
													{c.progress_pct ?? 0}% · {c.counts?.processed ?? 0}/
													{c.counts?.total ?? 0}
												</Badge>
											</div>
											<Progress
												value={c.progress_pct ?? 0}
												aria-label={`Tiến độ ${c.run_id}`}
											/>
											<div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground">
												<span>{c.current_step_label || "Đang quét…"}</span>
												<span>
													Nhịp tim:{" "}
													{formatHeartbeatAge(undefined, c.heartbeat_at)}
												</span>
											</div>
										</div>
									))}

								{activeJobs.map((j) => {
									const done =
										(j.progress?.done ?? 0) + (j.progress?.reused ?? 0);
									const total = Math.max(1, j.totals?.units_total ?? 1);
									const pct = Math.min(100, Math.round((done / total) * 100));
									const busy = jobActingId === j.job_id;
									return (
										<div
											key={j.job_id}
											className={`rounded-xl border p-3 space-y-2 ${
												j.is_stalled
													? "border-warning-border bg-warning-subtle"
													: "border-border bg-background/70"
											}`}
										>
											<div className="flex flex-wrap items-center justify-between gap-2">
												<div className="flex flex-wrap items-center gap-2 min-w-0">
													<span className="font-semibold truncate">
														{j.name || j.job_id}
													</span>
													<Badge variant="outline">
														{j.state} · {done}/{total} đơn vị ({pct}%)
													</Badge>
													{j.is_stalled && (
														<Badge
															variant="outline"
															className="border-warning-border bg-warning-subtle text-warning-foreground gap-1"
														>
															<AlertTriangle
																className="h-3 w-3"
																aria-hidden="true"
															/>
															Đang treo
														</Badge>
													)}
												</div>
												<div className="flex flex-wrap items-center gap-1.5">
													{j.is_stalled && (
														<Button
															type="button"
															size="sm"
															disabled={busy}
															onClick={() => void handleRecoverJob(j.job_id)}
														>
															<RotateCcw
																className="mr-1.5 h-3.5 w-3.5"
																aria-hidden="true"
															/>
															Khôi phục &amp; Chạy lại
														</Button>
													)}
													<Button
														type="button"
														size="sm"
														variant="outline"
														disabled={busy}
														onClick={() => void handleCancelJob(j.job_id)}
													>
														<XCircle
															className="mr-1.5 h-3.5 w-3.5"
															aria-hidden="true"
														/>
														Hủy job
													</Button>
												</div>
											</div>
											{j.stall_reason && (
												<p className="text-xs font-medium text-warning-foreground">
													{j.stall_reason}
												</p>
											)}
											<Progress
												value={pct}
												aria-label={`Tiến độ ${j.job_id}`}
											/>
											<div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
												<span>
													Stage hiện tại:{" "}
													<strong className="font-mono text-foreground">
														{j.active_stage || "—"}
													</strong>
												</span>
												{j.active_page_uid && (
													<span>
														Trang:{" "}
														<strong className="font-mono text-foreground">
															{j.active_page_uid}
														</strong>
													</span>
												)}
												{(j.seconds_since_heartbeat != null ||
													j.heartbeat_at) && (
													<span>
														Nhịp tim:{" "}
														<strong className="font-mono text-foreground">
															{formatHeartbeatAge(
																j.seconds_since_heartbeat,
																j.heartbeat_at,
															)}
														</strong>
													</span>
												)}
											</div>
										</div>
									);
								})}

								{activeExports.map((ex) => (
									<div
										key={ex.operation_id}
										data-testid={`drawer-export-${ex.operation_id}`}
										className="rounded-xl border border-info-border bg-info-subtle p-3 space-y-2"
									>
										<div className="flex flex-wrap items-center justify-between gap-2">
											<div className="flex flex-wrap items-center gap-2 min-w-0">
												<span className="font-semibold text-foreground truncate">
													{ex.title}
												</span>
												<Badge variant="outline" className="font-mono text-xs">
													{ex.phase}
												</Badge>
											</div>
											<Badge variant="default" className="font-mono text-xs">
												{ex.progress_pct}%
											</Badge>
										</div>
										<Progress
											value={ex.progress_pct}
											aria-label={`Tiến độ ${ex.title}`}
										/>
										<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
											<span>
												{ex.step_label}
												{ex.detail ? ` · ${ex.detail}` : ""}
											</span>
											<span className="font-mono">
												{ex.total > 0
													? `${ex.current}/${ex.total} ${ex.unit} · `
													: ""}
												{formatDurationMs(ex.elapsed_ms)}
											</span>
										</div>
									</div>
								))}

								{transfers.map((tr) => (
									<div
										key={tr.id}
										data-testid="drawer-active-transfer"
										className="rounded-xl border border-success-border bg-success-subtle p-3 space-y-2"
									>
										<div className="flex flex-wrap items-center justify-between gap-2">
											<span className="font-semibold text-foreground truncate">
												{tr.filename}
											</span>
											<Badge variant="outline" className="font-mono text-xs">
												{tr.phase === "preparing"
													? "Chuẩn bị"
													: tr.phase === "saving"
														? "Đang lưu"
														: `${tr.progressPct}%`}
											</Badge>
										</div>
										<Progress
											value={tr.progressPct}
											aria-label={`Tiến độ tải ${tr.filename}`}
										/>
										<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
											<span>{tr.phaseLabel}</span>
											<span className="font-mono">
												{tr.speedBps != null && tr.speedBps > 0
													? `${formatBytes(tr.speedBps)}/s`
													: formatBytes(tr.loadedBytes)}
											</span>
										</div>
									</div>
								))}

								{activeOps.map((o) => (
									<div
										key={o.task_id}
										className="rounded-xl border border-border bg-background/70 p-3 flex items-center justify-between gap-2"
									>
										<div>
											<div className="font-semibold">
												Ops: {o.kind} ({o.task_id})
											</div>
											<div className="text-[11px] text-muted-foreground">
												Bắt đầu: {formatTime(o.started_at ?? o.created_at)}
											</div>
										</div>
										<Badge variant="default">{o.state}</Badge>
									</div>
								))}
							</div>
						)}

						{/* TAB 2: UNIFIED LIVE LOGS */}
						{activeTab === "logs" && (
							<div className="space-y-2.5">
								<div className="flex flex-wrap items-center gap-1.5">
									{(
										[
											{ k: "all", label: "Tất cả" },
											{ k: "ui", label: "UI/API" },
											{ k: "pipeline", label: "Pipeline" },
											{ k: "curation", label: "Tinh tuyển" },
											{ k: "extract", label: "Trích xuất" },
											{ k: "export", label: "Xuất & Tải" },
											{ k: "worker", label: "Worker" },
										] as const
									).map((src) => (
										<Button
											key={src.k}
											type="button"
											size="sm"
											variant={
												logSourceFilter === src.k ? "default" : "outline"
											}
											className="h-7 px-2 text-[11px]"
											onClick={() => setLogSourceFilter(src.k)}
										>
											{src.label}
										</Button>
									))}

									{(["all", "info", "warn", "error"] as const).map((lv) => (
										<Button
											key={lv}
											type="button"
											size="sm"
											variant={logLevelFilter === lv ? "default" : "ghost"}
											className="h-7 px-2 text-[11px]"
											onClick={() => setLogLevelFilter(lv)}
										>
											{lv === "all" ? "Mọi mức" : lv.toUpperCase()}
										</Button>
									))}

									<div className="relative flex-1 min-w-[160px]">
										<Search
											className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground"
											aria-hidden="true"
										/>
										<Input
											value={logSearch}
											onChange={(e) => setLogSearch(e.target.value)}
											placeholder="Lọc nội dung log..."
											className="h-7 pl-7 text-xs"
										/>
									</div>

									<Button
										type="button"
										size="sm"
										variant={autoScroll ? "secondary" : "outline"}
										className="h-7 px-2 text-[11px]"
										onClick={() => setAutoScroll((prev) => !prev)}
									>
										Tự cuộn: {autoScroll ? "Bật" : "Tắt"}
									</Button>

									<Button
										type="button"
										size="sm"
										variant="outline"
										className="h-7 px-2 text-[11px]"
										onClick={() => void handleCopyLogs()}
									>
										{copied ? (
											<Check className="mr-1 h-3 w-3" aria-hidden="true" />
										) : (
											<Copy className="mr-1 h-3 w-3" aria-hidden="true" />
										)}
										{copied ? "Đã chép" : "Copy log"}
									</Button>
								</div>

								{filteredLogs.length === 0 ? (
									<p className="py-6 text-center text-muted-foreground">
										Chưa có dòng log nào khớp bộ lọc.
									</p>
								) : (
									<ul className="space-y-1 font-mono text-[11px]">
										{filteredLogs.map((ev) => (
											<li
												key={ev.id}
												className="flex flex-wrap items-start gap-2 rounded-lg border border-border/70 bg-background/70 px-2.5 py-1.5"
											>
												<span className="text-muted-foreground shrink-0">
													{formatTime(ev.ts)}
												</span>
												<Badge
													variant="outline"
													className="text-[10px] px-1.5 py-0 shrink-0 uppercase"
												>
													{ev.source}
												</Badge>
												<Badge
													variant="outline"
													className={`text-[10px] px-1.5 py-0 shrink-0 ${
														ev.level === "error"
															? "border-destructive/50 bg-destructive/10 text-red-700 dark:text-red-300"
															: ev.level === "warn"
																? "border-amber-500/50 bg-amber-500/15 text-amber-900 dark:text-amber-200"
																: "bg-secondary text-secondary-foreground"
													}`}
												>
													{ev.level.toUpperCase()}
												</Badge>
												{ev.step && (
													<Badge
														variant="outline"
														className="text-[10px] px-1.5 py-0 shrink-0"
													>
														{ev.step}
													</Badge>
												)}
												<span className="flex-1 min-w-0 break-words text-foreground font-sans text-xs">
													{ev.message}
												</span>
											</li>
										))}
									</ul>
								)}
								<div ref={logBottomRef} />
							</div>
						)}

						{/* TAB 3: RUNTIME TELEMETRY */}
						{activeTab === "runtime" && (
							<div className="space-y-3">
								{!worker ? (
									<p className="text-muted-foreground py-4 text-center">
										Chưa lấy được thông số hạ tầng (Module Semantic đang tắt
										hoặc backend chưa phản hồi).
									</p>
								) : (
									<>
										<div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
											{[
												{
													label: "ARQ Worker",
													val: worker.effective_running
														? `Đang chạy${worker.pid ? ` (PID ${worker.pid})` : ""}`
														: "Đã dừng",
													ok: worker.effective_running,
												},
												{
													label: "MongoDB / MinIO",
													val: `${worker.services.mongodb ? "Mongo OK" : "Mongo Lỗi"} · ${worker.services.minio ? "MinIO OK" : "MinIO Lỗi"}`,
													ok: worker.services.mongodb && worker.services.minio,
												},
												{
													label: "Redis Queue",
													val: `${worker.services.redis ? "Online" : "Offline"} · queue=${worker.queues.redis_queued ?? 0} · lock=${worker.queues.redis_in_progress ?? 0}`,
													ok: worker.services.redis,
												},
												{
													label: "GPU / Lock",
													val: `${worker.services.gpu_name || (worker.services.cuda ? "CUDA OK" : "CPU")}${worker.services.gpu_lock?.busy ? " (Đang bận)" : " (Rảnh)"}`,
													ok: worker.services.cuda,
												},
											].map((card) => (
												<div
													key={card.label}
													className="rounded-lg border border-border bg-background/70 p-2.5 space-y-1"
												>
													<div className="text-[10px] uppercase tracking-wider text-muted-foreground">
														{card.label}
													</div>
													<div className="font-semibold flex items-center gap-1.5">
														<span
															className={`h-2 w-2 rounded-full shrink-0 ${card.ok ? "bg-emerald-500" : "bg-amber-500"}`}
															aria-hidden="true"
														/>
														<span className="truncate">{card.val}</span>
													</div>
												</div>
											))}
										</div>

										<div className="flex flex-wrap items-center justify-between gap-2">
											<div className="flex items-center gap-2 text-muted-foreground">
												<Server className="h-3.5 w-3.5" aria-hidden="true" />
												<span>
													Hồ sơ:{" "}
													<strong className="font-mono text-foreground">
														{worker.services.profile}
													</strong>{" "}
													· Curation đang chạy:{" "}
													<strong className="font-mono text-foreground">
														{worker.queues.curation_active}
													</strong>{" "}
													· Jobs:{" "}
													<strong className="font-mono text-foreground">
														{worker.queues.jobs_running}/
														{worker.queues.jobs_queued}
													</strong>
												</span>
											</div>
											<div className="flex gap-1.5">
												<Button
													type="button"
													size="sm"
													variant="outline"
													disabled={workerActing}
													onClick={() => void handleWorkerAction("start")}
												>
													Bật Worker
												</Button>
												<Button
													type="button"
													size="sm"
													variant="outline"
													disabled={workerActing}
													onClick={() => void handleWorkerAction("restart")}
												>
													<RotateCcw
														className="mr-1 h-3.5 w-3.5"
														aria-hidden="true"
													/>
													Khởi động lại Worker
												</Button>
											</div>
										</div>

										{worker.log_tail && worker.log_tail.length > 0 && (
											<div className="rounded-lg border border-border bg-background p-2.5 space-y-1">
												<div className="text-[11px] font-semibold text-muted-foreground">
													Stdout Worker gần nhất ({worker.log_tail.length} dòng)
												</div>
												<ScrollArea className="h-36">
													<pre className="whitespace-pre-wrap break-all font-mono text-[11px] text-foreground/90 pr-2">
														{worker.log_tail.slice(-30).join("\n")}
													</pre>
												</ScrollArea>
											</div>
										)}
									</>
								)}
							</div>
						)}

						{/* TAB 4: RECENT BUTTON / API ACTIONS */}
						{activeTab === "actions" && (
							<div className="space-y-1.5">
								{latestUnseenError && (
									<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/50 bg-destructive/10 px-2.5 py-2">
										<span className="font-medium text-red-700 dark:text-red-300 truncate">
											Có lỗi mới nhất chưa xem:{" "}
											{latestUnseenError.httpStatus != null
												? `HTTP ${latestUnseenError.httpStatus}`
												: "Mất kết nối API"}{" "}
											· {latestUnseenError.label}
										</span>
										<Button
											type="button"
											size="sm"
											variant="outline"
											className="h-7 px-2 text-[11px] shrink-0"
											onClick={dismissError}
										>
											Đánh dấu đã xem lỗi
										</Button>
									</div>
								)}
								{actions.length === 0 ? (
									<p className="py-6 text-center text-muted-foreground">
										Mỗi khi bạn bấm nút gọi API (lưu cài đặt, quét, khởi chạy
										pipeline, đồng bộ...), chi tiết request/response &amp; thời
										gian phản hồi sẽ hiển thị tại đây.
									</p>
								) : (
									actions.map((act) => (
										<div
											key={act.id}
											className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/70 px-2.5 py-2"
										>
											<div className="flex flex-wrap items-center gap-2 min-w-0">
												{act.status === "pending" ? (
													<Clock
														className="h-3.5 w-3.5 text-amber-500 shrink-0"
														aria-hidden="true"
													/>
												) : act.status === "error" ? (
													<XCircle
														className="h-3.5 w-3.5 text-red-500 shrink-0"
														aria-hidden="true"
													/>
												) : (
													<CheckCircle2
														className="h-3.5 w-3.5 text-emerald-500 shrink-0"
														aria-hidden="true"
													/>
												)}
												<span className="font-mono text-[11px] text-muted-foreground shrink-0">
													{formatTime(act.ts)}
												</span>
												<span className="font-semibold truncate">
													{act.label}
												</span>
												{act.payloadSummary && (
													<span className="font-mono text-[11px] text-muted-foreground truncate max-w-[260px]">
														{act.payloadSummary}
													</span>
												)}
												{act.errorDetail && (
													<span className="text-red-700 dark:text-red-300 truncate max-w-[300px]">
														{act.errorDetail}
													</span>
												)}
											</div>
											<div className="flex items-center gap-1.5 font-mono text-[11px] shrink-0">
												{act.httpStatus != null ? (
													<Badge
														variant="outline"
														className={
															act.status === "error"
																? "border-destructive/50 bg-destructive/10 text-red-700 dark:text-red-300"
																: "bg-secondary text-secondary-foreground"
														}
													>
														HTTP {act.httpStatus}
													</Badge>
												) : (
													act.status === "error" && (
														<Badge
															variant="outline"
															className="border-destructive/50 bg-destructive/10 text-red-700 dark:text-red-300"
														>
															Lỗi mạng
														</Badge>
													)
												)}
												{act.durationMs != null && (
													<span className="text-muted-foreground">
														{act.durationMs}ms
													</span>
												)}
											</div>
										</div>
									))
								)}
							</div>
						)}
					</AnimatedTabPanel>
				</ScrollArea>
			</div>
		</aside>
	);
};
