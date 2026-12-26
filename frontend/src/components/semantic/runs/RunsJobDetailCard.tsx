import {
	AlertCircle,
	AlertTriangle,
	Pause,
	Play,
	RotateCcw,
	XCircle,
} from "lucide-react";
import type React from "react";
import { ModeBadge } from "@/components/semantic/ModeBadge";
import { SemanticProgressBar } from "@/components/semantic/SemanticProgressBar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatHeartbeatAge } from "@/hooks/useActivityTracker";
import type {
	JobState,
	SemanticJobDTO,
	SemanticJobEvent,
} from "@/types/semantic";

interface RunsJobDetailCardProps {
	activeJob: SemanticJobDTO;
	isTerminalJob: boolean;
	sseFallback: boolean;
	events: SemanticJobEvent[];
	controlPending: boolean;
	onControl: (action: "pause" | "resume" | "cancel" | "retry") => void;
	onRequestCancel: () => void;
	renderJobStateBadge: (state: JobState) => React.ReactNode;
}

export const RunsJobDetailCard: React.FC<RunsJobDetailCardProps> = ({
	activeJob,
	isTerminalJob,
	sseFallback,
	events,
	controlPending,
	onControl,
	onRequestCancel,
	renderJobStateBadge,
}) => {
	const totalUnitsRaw = activeJob.totals?.units_total ?? 0;
	const totalUnits = Math.max(1, totalUnitsRaw || 1);
	const doneUnits =
		(activeJob.progress?.done ?? 0) +
		(activeJob.progress?.reused ?? activeJob.totals?.units_reused ?? 0);
	const pct = Math.min(100, Math.round((doneUnits / totalUnits) * 100));
	const jobErrorObj =
		activeJob.error && typeof activeJob.error === "object"
			? activeJob.error
			: null;
	const jobErrorReasons = [
		...(jobErrorObj?.reasons ?? []),
		...(activeJob.precondition_reasons ?? []),
	].filter(Boolean);

	return (
		<Card className="lg:col-span-8">
			<CardHeader className="pb-3">
				<div className="flex flex-wrap items-start justify-between gap-2">
					<div>
						<div className="flex flex-wrap items-center gap-2">
							<CardTitle className="text-base">
								{activeJob.name || activeJob.job_id}
							</CardTitle>
							{renderJobStateBadge(activeJob.state)}
							{activeJob.is_stalled && (
								<Badge
									variant="outline"
									className="gap-1 border-warning-border bg-warning-subtle text-warning-foreground"
								>
									<AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
									<span>Đang treo</span>
								</Badge>
							)}
							{!isTerminalJob && (
								<Badge variant="outline" className="gap-1">
									<span>
										{sseFallback ? "Polling dự phòng" : "SSE trực tiếp"}
									</span>
								</Badge>
							)}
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
								disabled={controlPending}
								onClick={() => onControl("pause")}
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
								disabled={controlPending}
								onClick={() => onControl("resume")}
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
								className="border-destructive-border bg-destructive-subtle text-destructive-foreground hover:bg-destructive/15"
								disabled={controlPending}
								onClick={onRequestCancel}
							>
								<XCircle className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
								Hủy job
							</Button>
						)}
						{(activeJob.state === "failed" ||
							activeJob.state === "partial" ||
							Boolean(activeJob.is_stalled)) && (
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={controlPending}
								onClick={() => onControl("retry")}
							>
								<RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
								{activeJob.is_stalled ? "Khôi phục & Chạy lại" : "Thử lại lỗi"}
							</Button>
						)}
					</div>
				</div>
			</CardHeader>

			<CardContent className="space-y-4">
				{activeJob.is_stalled && (
					<div
						role="alert"
						data-testid="job-stalled-banner"
						className="rounded-lg border border-warning-border bg-warning-subtle p-3 text-xs text-warning-foreground space-y-1"
					>
						<div className="flex flex-wrap items-center gap-2 font-semibold">
							<AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
							<span>Job có dấu hiệu bị treo / Worker ngừng phản hồi</span>
						</div>
						{activeJob.stall_reason && <p>{activeJob.stall_reason}</p>}
						{(activeJob.seconds_since_heartbeat != null ||
							activeJob.heartbeat_at) && (
							<p className="font-mono">
								Nhịp tim cuối:{" "}
								{formatHeartbeatAge(
									activeJob.seconds_since_heartbeat,
									activeJob.heartbeat_at,
								)}
							</p>
						)}
					</div>
				)}

				{!isTerminalJob && sseFallback && (
					<div
						className="rounded-lg border border-warning-border bg-warning-subtle p-2.5 text-xs text-foreground"
						role="status"
					>
						Luồng SSE tạm gián đoạn — đã tự động chuyển sang chế độ hỏi vòng
						(polling) mỗi 2.5 giây.
					</div>
				)}

				{(activeJob.error || jobErrorReasons.length > 0) && (
					<div
						role="alert"
						data-testid="job-error-banner"
						className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive-foreground space-y-1"
					>
						<div className="flex items-center gap-2 font-semibold">
							<AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
							<span>
								{jobErrorObj?.code
									? `Lỗi ${jobErrorObj.code}`
									: "Job không thể thực thi"}
							</span>
						</div>
						{typeof activeJob.error === "string" && (
							<p className="break-words">{activeJob.error}</p>
						)}
						{jobErrorObj?.message && (
							<p className="break-words">{jobErrorObj.message}</p>
						)}
						{jobErrorReasons.length > 0 && (
							<p className="font-mono break-all">
								Lý do: {Array.from(new Set(jobErrorReasons)).join(", ")}
							</p>
						)}
						{jobErrorObj?.details != null && (
							<pre className="mt-1 max-h-28 overflow-auto rounded bg-background/60 p-2 font-mono text-xs text-foreground">
								{typeof jobErrorObj.details === "string"
									? jobErrorObj.details
									: JSON.stringify(jobErrorObj.details, null, 2)}
							</pre>
						)}
					</div>
				)}

				<div className="space-y-2" aria-live="polite">
					<SemanticProgressBar
						completed={doneUnits}
						total={totalUnitsRaw}
						unitLabel="đơn vị"
						percentOverride={pct}
						ariaLabel="Tiến độ thực thi job"
					/>
					<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
						<div className="flex flex-wrap gap-3">
							<span>Hoàn thành mới: {activeJob.progress?.done ?? 0}</span>
							<span>
								Tái sử dụng:{" "}
								{activeJob.progress?.reused ??
									activeJob.totals?.units_reused ??
									0}
							</span>
							<span>Lỗi: {activeJob.progress?.failed ?? 0}</span>
							<span>Bỏ qua: {activeJob.progress?.skipped ?? 0}</span>
						</div>
						{activeJob.progress?.current_stage && (
							<span className="font-mono">
								Stage hiện tại: {activeJob.progress.current_stage}
							</span>
						)}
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
									<td className="p-2.5 font-mono font-semibold">{sp.key}</td>
									<td className="p-2.5">
										<ModeBadge mode={sp.mode} />
									</td>
									<td className="hidden sm:table-cell p-2.5 text-right">
										{sp.units_total}
									</td>
									<td className="hidden sm:table-cell p-2.5 text-right">
										{sp.units_reused}
									</td>
									<td className="p-2.5 text-right">{sp.units_to_compute}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>

				{(activeJob.failed_units?.length ?? 0) > 0 && (
					<div className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3">
						<h4 className="text-xs font-semibold text-destructive-foreground">
							Trang lỗi &amp; Nhật ký Runtime ({activeJob.failed_units?.length})
						</h4>
						<div className="space-y-2 max-h-64 overflow-y-auto">
							{activeJob.failed_units?.map((fu) => (
								<div
									key={`${fu.page_uid}-${fu.stage_key}`}
									className="rounded border border-border bg-background/80 p-2 text-xs space-y-1"
								>
									<div className="flex flex-wrap items-center justify-between gap-2">
										<span className="font-mono font-semibold">
											{fu.stage_key} · {fu.page_uid}
										</span>
										{fu.error_code && (
											<Badge variant="outline">{fu.error_code}</Badge>
										)}
									</div>
									{fu.error_message && (
										<p className="text-muted-foreground break-words">
											{fu.error_message}
										</p>
									)}
									{fu.error_details?.log_file && (
										<p className="font-mono text-muted-foreground">
											Log: {fu.error_details.log_file}
										</p>
									)}
									{fu.error_details?.stderr_tail && (
										<pre
											data-testid="runtime-stderr-tail"
											className="max-h-32 overflow-auto rounded bg-muted/50 p-2 font-mono text-xs text-foreground whitespace-pre-wrap break-words"
										>
											{fu.error_details.stderr_tail}
										</pre>
									)}
								</div>
							))}
						</div>
					</div>
				)}

				{events.length > 0 && (
					<div className="space-y-1.5">
						<h4 className="text-xs font-semibold text-muted-foreground">
							Nhật ký sự kiện gần nhất
						</h4>
						<div
							className="max-h-40 overflow-y-auto rounded-lg border border-border bg-muted/20 p-2.5 space-y-1 font-mono text-xs"
							aria-live="polite"
						>
							{events.map((ev, i) => (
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
	);
};
