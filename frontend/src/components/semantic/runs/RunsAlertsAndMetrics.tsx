import { AlertTriangle, Cpu, RefreshCw } from "lucide-react";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type {
	OperationalAlertDTO,
	StageMetricsResponseDTO,
} from "@/types/semantic";

interface RunsAlertsStripProps {
	metrics?: StageMetricsResponseDTO;
}

export const RunsAlertsStrip: React.FC<RunsAlertsStripProps> = ({
	metrics,
}) => {
	const alerts: OperationalAlertDTO[] = metrics?.alerts ?? [];
	const gpuBusy = Boolean(metrics?.gpu_status?.busy);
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
									? "border-warning-border bg-warning-subtle"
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
											isCrit ? "text-destructive" : "text-warning-foreground"
										}`}
										aria-hidden="true"
									/>
								)}
								<span className="font-semibold">{al.title}:</span>
								<span className="text-foreground/85">{al.message}</span>
							</div>
							<Badge
								variant="outline"
								className={`font-mono text-xs ${
									isCrit
										? "border-destructive/40 bg-destructive/10 text-destructive-foreground"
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

interface RunsStageMetricsCardProps {
	metrics?: StageMetricsResponseDTO;
	isLoading: boolean;
	isError: boolean;
	onRefetch: () => void;
}

export const RunsStageMetricsCard: React.FC<RunsStageMetricsCardProps> = ({
	metrics,
	isLoading,
	isError,
	onRefetch,
}) => {
	const entries = Object.entries(metrics?.stages ?? {});
	return (
		<Card>
			<CardHeader className="pb-2">
				<div className="flex items-center justify-between gap-2">
					<CardTitle className="text-sm">
						Chỉ số vận hành Stage (/metrics/stages)
					</CardTitle>
					<Button type="button" variant="ghost" size="sm" onClick={onRefetch}>
						<RefreshCw className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
						Làm mới
					</Button>
				</div>
			</CardHeader>
			<CardContent>
				{isLoading ? (
					<Skeleton className="h-24 w-full" />
				) : isError ? (
					<div className="flex items-center justify-between gap-2 text-xs text-destructive">
						<span>Không tải được chỉ số hiệu năng stage.</span>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={onRefetch}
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
											{m.reused ?? 0} ({Math.round((m.reuse_rate ?? 0) * 100)}%)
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
