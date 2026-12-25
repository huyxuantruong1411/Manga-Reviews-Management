import { AlertTriangle, ArrowRight, CheckCircle2, XCircle } from "lucide-react";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { formatViDateTime } from "@/lib/semanticFormat";
import type { ExportDqDiffItemDTO, ExportDqReportDTO } from "@/types/semantic";

interface ExportDqReportPanelProps {
	report: ExportDqReportDTO;
}

const DQ_STATUS_CLASS: Record<"PASS" | "WARN" | "FAIL", string> = {
	PASS: "bg-success-subtle text-success-foreground border-success-border",
	WARN: "bg-warning-subtle text-warning-foreground border-warning-border",
	FAIL: "bg-destructive-subtle text-destructive-foreground border-destructive-border",
};

function renderDiffBadge(
	diff: ExportDqDiffItemDTO | undefined,
): React.ReactNode {
	if (!diff) return <span className="text-muted-foreground">—</span>;
	const statusChanged = diff.prev_status !== diff.curr_status;
	const deltaText =
		typeof diff.delta === "number" && diff.delta !== 0
			? ` (${diff.delta > 0 ? "+" : ""}${diff.delta})`
			: "";
	if (!statusChanged && !deltaText) {
		return <span className="text-muted-foreground">Không đổi</span>;
	}
	const cls =
		diff.improved === true
			? "text-success-foreground"
			: diff.improved === false
				? "text-destructive-foreground"
				: "text-muted-foreground";
	return (
		<span
			className={`inline-flex flex-wrap items-center gap-1 font-mono ${cls}`}
		>
			{statusChanged ? (
				<>
					<span>{diff.prev_status}</span>
					<ArrowRight className="h-3 w-3 shrink-0" aria-hidden={true} />
					<span className="font-semibold">{diff.curr_status}</span>
				</>
			) : null}
			{deltaText ? <span>{deltaText.trim()}</span> : null}
		</span>
	);
}

export const ExportDqReportPanel: React.FC<ExportDqReportPanelProps> = ({
	report,
}) => {
	const { summary, results } = report;
	const diffByCode = new Map(
		(report.baseline_diff ?? []).map((item) => [item.code, item]),
	);
	const hasBaseline = diffByCode.size > 0;

	return (
		<div className="rounded-md border border-border/70 bg-muted/20 p-3 space-y-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex flex-wrap items-center gap-2 text-xs">
					<span className="font-semibold text-foreground">
						Báo cáo chất lượng dữ liệu (DQ-01…20)
					</span>
					<Badge variant="outline" className={DQ_STATUS_CLASS.PASS}>
						<CheckCircle2 className="mr-1 h-3 w-3" aria-hidden={true} />
						PASS: {summary.pass}
					</Badge>
					<Badge variant="outline" className={DQ_STATUS_CLASS.WARN}>
						<AlertTriangle className="mr-1 h-3 w-3" aria-hidden={true} />
						WARN: {summary.warn}
					</Badge>
					<Badge variant="outline" className={DQ_STATUS_CLASS.FAIL}>
						<XCircle className="mr-1 h-3 w-3" aria-hidden={true} />
						FAIL: {summary.fail}
					</Badge>
					{report.baseline_export_id ? (
						<Badge
							variant="outline"
							className="text-muted-foreground font-mono"
						>
							Δ so với {report.baseline_export_id}
						</Badge>
					) : null}
				</div>
				<span className="text-xs text-muted-foreground">
					{report.record_count} bản ghi •{" "}
					{formatViDateTime(report.generated_at)}
				</span>
			</div>

			<div className="overflow-x-auto rounded-md border border-border/60 bg-background">
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead className="w-20 text-xs">Mã</TableHead>
							<TableHead className="w-20 text-xs">Kết quả</TableHead>
							<TableHead className="text-xs">Phép kiểm</TableHead>
							<TableHead className="text-xs">Giá trị</TableHead>
							{hasBaseline ? (
								<TableHead className="text-xs whitespace-nowrap">
									Δ so với export trước
								</TableHead>
							) : null}
							<TableHead className="text-xs">Chi tiết &amp; gợi ý</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{results.map((item) => (
							<TableRow key={item.code}>
								<TableCell className="font-mono text-xs font-medium whitespace-nowrap">
									{item.code}
								</TableCell>
								<TableCell className="whitespace-nowrap">
									<Badge
										variant="outline"
										className={DQ_STATUS_CLASS[item.status]}
									>
										{item.status}
									</Badge>
								</TableCell>
								<TableCell className="text-xs text-foreground">
									{item.title}
								</TableCell>
								<TableCell className="font-mono text-xs text-foreground">
									{String(item.value ?? "")}
								</TableCell>
								{hasBaseline ? (
									<TableCell className="text-xs whitespace-nowrap">
										{renderDiffBadge(diffByCode.get(item.code))}
									</TableCell>
								) : null}
								<TableCell className="text-xs text-muted-foreground space-y-1">
									{item.detail ? <p>{item.detail}</p> : null}
									{item.remediation ? (
										<p className="text-foreground font-medium">
											Gợi ý: {item.remediation}
										</p>
									) : null}
								</TableCell>
							</TableRow>
						))}
					</TableBody>
				</Table>
			</div>
		</div>
	);
};
