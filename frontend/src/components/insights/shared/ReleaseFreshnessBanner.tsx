import {
	AlertTriangle,
	CheckCircle2,
	ChevronDown,
	ChevronUp,
	Database,
	Info,
	RefreshCw,
	Square,
	Zap,
} from "lucide-react";
import type React from "react";
import { useState } from "react";
import type {
	AnalyticsPipelineMode,
	AnalyticsPipelineStatus,
	ReleaseSummaryItem,
} from "@/api/analyticsLab";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import type { ReleaseCapabilities } from "@/types/insights";

export interface ReleaseFreshnessBannerProps {
	capabilities: ReleaseCapabilities | null;
	releases: ReleaseSummaryItem[];
	selectedReleaseId: string | null;
	onSelectRelease: (releaseId: string | null) => void;
	pipelineStatus: AnalyticsPipelineStatus | null;
	isPipelineRunning: boolean;
	isCancelling?: boolean;
	isActivating?: boolean;
	onTriggerRun: (mode: AnalyticsPipelineMode, forceExtract: boolean) => void;
	onCancelRun: () => void;
	onActivateRelease: (releaseId: string) => void;
}

export const ReleaseFreshnessBanner: React.FC<ReleaseFreshnessBannerProps> = ({
	capabilities,
	releases,
	selectedReleaseId,
	onSelectRelease,
	pipelineStatus,
	isPipelineRunning,
	isCancelling = false,
	isActivating = false,
	onTriggerRun,
	onCancelRun,
	onActivateRelease,
}) => {
	const [showLogs, setShowLogs] = useState(false);

	const age = capabilities?.snapshotAgeDays ?? null;
	const isOld = age !== null && age > 30;
	const isStale = age !== null && age >= 8 && age <= 30;
	const showFreshnessAlert = Boolean(capabilities) && (isOld || isStale);
	const showLegacyAlert = Boolean(capabilities?.isLegacyV1Release);

	const activeReleaseId = releases.find((r) => r.is_active)?.release_id ?? null;
	const viewingReleaseId =
		selectedReleaseId ?? capabilities?.manifest.release_id ?? null;
	const isPreviewingOldRelease =
		Boolean(viewingReleaseId) &&
		Boolean(activeReleaseId) &&
		viewingReleaseId !== activeReleaseId;

	const hasLocalBronze =
		(pipelineStatus?.available_bronze_snapshots?.length ?? 0) > 0;
	const logs = pipelineStatus?.recent_logs ?? [];

	return (
		<div className="space-y-2.5">
			{/* Always-available end-user control strip (zero CLI needed) */}
			<div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs">
				<div className="flex flex-wrap items-center gap-2">
					<Database className="size-4 text-primary" />
					<span className="font-semibold text-foreground">
						Dữ liệu phân tích
					</span>
					{capabilities && (
						<Badge variant="outline" className="text-xs tabular-nums">
							{age === 0
								? "Mới hôm nay"
								: age !== null
									? `Snapshot cách đây ${age} ngày`
									: capabilities.manifest.snapshot_date}
						</Badge>
					)}
					{pipelineStatus?.status === "running" && (
						<Badge variant="secondary" className="text-xs">
							Đang cập nhật ({pipelineStatus.progress_pct}%)
						</Badge>
					)}
				</div>

				<div className="flex flex-wrap items-center gap-2">
					{releases.length > 1 && capabilities && (
						<Select
							value={viewingReleaseId ?? capabilities.manifest.release_id}
							onValueChange={(val) => {
								onSelectRelease(val === activeReleaseId ? null : val);
							}}
						>
							<SelectTrigger
								aria-label="Chọn phiên bản snapshot"
								className="h-8 w-full max-w-[260px] text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{releases.map((rel) => (
									<SelectItem key={rel.release_id} value={rel.release_id}>
										{rel.release_id}
										{rel.snapshot_date ? ` (${rel.snapshot_date})` : ""}
										{rel.is_active ? " · Hiện hành" : ""}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					)}

					{isPreviewingOldRelease && viewingReleaseId && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={isPipelineRunning || isActivating}
							onClick={() => onActivateRelease(viewingReleaseId)}
							className="h-8 text-xs"
						>
							<CheckCircle2 className="size-3.5" />
							<span>Đặt làm phiên bản chính</span>
						</Button>
					)}

					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={isPipelineRunning || !hasLocalBronze}
						onClick={() => onTriggerRun("rebuild_latest", false)}
						title="Tính lại toàn bộ biểu đồ từ snapshot Bronze cục bộ mới nhất (nhanh, không đọc lại MongoDB)"
						className="h-8 text-xs"
					>
						<Zap className="size-3.5" />
						<span>Tính lại nhanh</span>
					</Button>

					<Button
						type="button"
						size="sm"
						disabled={isPipelineRunning}
						onClick={() => onTriggerRun("full", true)}
						className="h-8 text-xs"
					>
						<RefreshCw className="size-3.5" />
						<span>
							{isPipelineRunning ? "Đang cập nhật..." : "Cập nhật dữ liệu ngay"}
						</span>
					</Button>
				</div>
			</div>

			{/* Live running progress panel */}
			{(pipelineStatus?.status === "running" ||
				pipelineStatus?.status === "cancelling") && (
				<Card className="border-primary/30 bg-card">
					<CardContent className="space-y-2.5 py-3 text-xs" aria-live="polite">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="space-y-0.5">
								<p className="font-heading font-bold text-foreground">
									{pipelineStatus.stage}
								</p>
								<p className="text-muted-foreground">
									{pipelineStatus.mode === "rebuild_latest"
										? "Đang tính lại chỉ số từ snapshot cục bộ..."
										: "Đang trích xuất snapshot read-only và xây dựng lại báo cáo..."}
								</p>
							</div>
							<div className="flex items-center gap-2">
								<span className="font-semibold text-foreground tabular-nums">
									{pipelineStatus.progress_pct}%
								</span>
								{logs.length > 0 && (
									<Button
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => setShowLogs((v) => !v)}
										className="h-8 text-xs"
									>
										{showLogs ? (
											<ChevronUp className="size-3.5" />
										) : (
											<ChevronDown className="size-3.5" />
										)}
										<span>Xem nhật ký</span>
									</Button>
								)}
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={isCancelling}
									onClick={onCancelRun}
									className="h-8 text-xs"
								>
									<Square className="size-3" />
									<span>Hủy</span>
								</Button>
							</div>
						</div>
						<Progress value={pipelineStatus.progress_pct} />
						{showLogs && logs.length > 0 && (
							<pre className="max-h-40 overflow-auto rounded-lg border border-border bg-muted/40 p-2.5 text-xs text-muted-foreground">
								{logs.slice(-25).join("\n")}
							</pre>
						)}
					</CardContent>
				</Card>
			)}

			{/* Failed state with 1-click retry */}
			{pipelineStatus?.status === "failed" && (
				<Alert className="border-destructive-border bg-destructive-subtle text-destructive-foreground">
					<AlertTriangle className="size-4" />
					<AlertTitle className="font-heading text-sm font-bold">
						Cập nhật dữ liệu chưa thành công
					</AlertTitle>
					<AlertDescription className="mt-1 flex flex-col gap-2 text-xs sm:flex-row sm:items-center sm:justify-between">
						<span className="text-foreground/90">
							{pipelineStatus.error_message ||
								"Phiên bản dữ liệu cũ vẫn được giữ nguyên an toàn."}
						</span>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={isPipelineRunning}
							onClick={() => onTriggerRun(pipelineStatus.mode ?? "full", true)}
							className="h-8 shrink-0 bg-card text-foreground"
						>
							<RefreshCw className="size-3.5" />
							<span>Thử lại</span>
						</Button>
					</AlertDescription>
				</Alert>
			)}

			{/* Freshness or legacy v1.0 notice with direct UI button */}
			{(showFreshnessAlert || showLegacyAlert) && (
				<Alert
					className={
						isOld
							? "border-destructive-border bg-destructive-subtle text-destructive-foreground"
							: "border-warning-border bg-warning-subtle text-warning-foreground"
					}
				>
					{isOld ? (
						<AlertTriangle className="size-4" />
					) : (
						<Info className="size-4" />
					)}
					<AlertTitle className="font-heading text-sm font-bold">
						{showLegacyAlert
							? "Release được tạo bởi pipeline cũ (v1.0)"
							: `Dữ liệu snapshot cũ ${age} ngày`}
					</AlertTitle>
					<AlertDescription className="mt-1 flex flex-col gap-2 text-xs sm:flex-row sm:items-center sm:justify-between">
						<span className="text-foreground/90">
							{showLegacyAlert
								? "Thiếu các mart mới (Insight Feed / Manga Profile / Backtest). Nhấn nút bên cạnh để tự động nâng cấp dữ liệu."
								: "Các hành động gần đây trên thư viện chưa được phản ánh trong snapshot này."}
						</span>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={isPipelineRunning}
							onClick={() => onTriggerRun("full", true)}
							className="h-8 shrink-0 bg-card text-foreground"
						>
							<RefreshCw className="size-3.5" />
							<span>Cập nhật dữ liệu ngay</span>
						</Button>
					</AlertDescription>
				</Alert>
			)}
		</div>
	);
};
