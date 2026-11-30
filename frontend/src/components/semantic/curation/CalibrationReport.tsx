import { AlertTriangle, CheckCircle2, Info, Sparkles } from "lucide-react";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type {
	CalibrationReportData,
	CurationThresholdsConfig,
} from "@/types/semantic";

interface CalibrationReportProps {
	report: CalibrationReportData;
	applying?: boolean;
	onApplyProposed: (thresholds: CurationThresholdsConfig) => void;
}

function formatNum(value: number | undefined | null, digits = 2): string {
	if (typeof value !== "number" || Number.isNaN(value)) return "—";
	return value.toFixed(digits);
}

export const CalibrationReport: React.FC<CalibrationReportProps> = ({
	report,
	applying = false,
	onApplyProposed,
}) => {
	const excludedPct = (report.excluded_or_review_ratio * 100).toFixed(1);
	const isSanityTriggered =
		report.excluded_or_review_ratio > 0.15 || report.warnings.length > 0;
	const isUncalibrated = report.acceptance.status.startsWith("uncalibrated");
	const metricRows = Object.entries(report.distributions.single_pages.metrics);

	return (
		<Card className="border-border">
			<CardHeader className="pb-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<CardTitle className="text-sm font-semibold">
						Báo cáo hiệu chuẩn ({report.sample_size} trang mẫu)
					</CardTitle>
					<Badge
						variant="outline"
						className={
							report.acceptance.accepted
								? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
								: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
						}
					>
						{isUncalibrated ? (
							<>
								<Info className="mr-1 h-3 w-3" aria-hidden="true" />
								Chưa đủ nhãn hiệu chuẩn ({report.acceptance.n_labels} nhãn)
							</>
						) : report.acceptance.accepted ? (
							<>
								<CheckCircle2 className="mr-1 h-3 w-3" aria-hidden="true" />
								Đạt ngưỡng chấp nhận
							</>
						) : (
							<>
								<AlertTriangle className="mr-1 h-3 w-3" aria-hidden="true" />
								Cần rà soát ({report.acceptance.status})
							</>
						)}
					</Badge>
				</div>
			</CardHeader>
			<CardContent className="space-y-4 text-xs">
				{isSanityTriggered && (
					<div
						role="alert"
						className="flex items-start gap-2 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-amber-900 dark:text-amber-200"
					>
						<AlertTriangle
							className="mt-0.5 h-4 w-4 shrink-0"
							aria-hidden="true"
						/>
						<div className="space-y-1">
							<div className="font-semibold">
								Cảnh báo kiểm tra hợp lý: {excludedPct}% trang bị loại hoặc cần
								duyệt
							</div>
							{report.warnings.map((w) => (
								<p key={w.code} className="text-muted-foreground">
									[{w.code}] {w.message}
								</p>
							))}
						</div>
					</div>
				)}

				<div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
					<div className="rounded-md border border-border p-2">
						<div className="text-muted-foreground">Trang đơn</div>
						<div className="text-sm font-semibold">
							{report.distributions.single_pages.count}
						</div>
					</div>
					<div className="rounded-md border border-border p-2">
						<div className="text-muted-foreground">Trang đôi</div>
						<div className="text-sm font-semibold">
							{report.distributions.spread_pages.count}
						</div>
					</div>
					<div className="rounded-md border border-border p-2">
						<div className="text-muted-foreground">Tỉ lệ loại/duyệt</div>
						<div className="text-sm font-semibold">{excludedPct}%</div>
					</div>
					<div className="rounded-md border border-border p-2">
						<div className="text-muted-foreground">Thay đổi (what-if)</div>
						<div className="text-sm font-semibold">
							{report.what_if.changed_count} / {report.what_if.total_evaluated}
						</div>
					</div>
				</div>

				{metricRows.length > 0 && (
					<div className="overflow-x-auto rounded-md border border-border">
						<table className="w-full text-left text-xs">
							<thead className="bg-muted/50 text-muted-foreground">
								<tr>
									<th className="px-2.5 py-1.5 font-medium">Chỉ số</th>
									<th className="px-2.5 py-1.5 font-medium">p5</th>
									<th className="px-2.5 py-1.5 font-medium">p50</th>
									<th className="px-2.5 py-1.5 font-medium">p95</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-border">
								{metricRows.map(([metric, dist]) => (
									<tr key={metric}>
										<td className="px-2.5 py-1.5 font-mono">{metric}</td>
										<td className="px-2.5 py-1.5">{formatNum(dist.p5)}</td>
										<td className="px-2.5 py-1.5">{formatNum(dist.p50)}</td>
										<td className="px-2.5 py-1.5">{formatNum(dist.p95)}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}

				<div className="flex flex-wrap items-center justify-between gap-2 pt-1">
					<span className="text-muted-foreground">
						Đề xuất chỉ mang tính tham khảo — không tự động áp dụng.
					</span>
					<Button
						type="button"
						size="sm"
						variant="secondary"
						disabled={applying}
						onClick={() => onApplyProposed(report.proposed_thresholds)}
					>
						<Sparkles className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
						{applying ? "Đang áp dụng…" : "Áp dụng đề xuất"}
					</Button>
				</div>
			</CardContent>
		</Card>
	);
};
