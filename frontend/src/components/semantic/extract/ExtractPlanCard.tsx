import { Calculator, CheckCircle2, Play } from "lucide-react";
import type React from "react";
import { ModeBadge } from "@/components/semantic/ModeBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { SemanticJobDTO } from "@/types/semantic";

interface ExtractPlanCardProps {
	canDryRun: boolean;
	canStartJob: boolean;
	dryRunPending: boolean;
	createPending: boolean;
	actionError: string | null;
	planPreview: SemanticJobDTO | null;
	hasPreconditionBlock: boolean;
	onDryRun: () => void;
	onCreateJob: () => void;
	onOpenRuntimeSettings?: () => void;
}

export const ExtractPlanCard: React.FC<ExtractPlanCardProps> = ({
	canDryRun,
	canStartJob,
	dryRunPending,
	createPending,
	actionError,
	planPreview,
	hasPreconditionBlock,
	onDryRun,
	onCreateJob,
	onOpenRuntimeSettings,
}) => {
	return (
		<Card>
			<CardHeader className="pb-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<CardTitle className="text-base">
						4. Xem kế hoạch (Dry-Run) &amp; Khởi chạy
					</CardTitle>
					<div className="flex flex-wrap gap-2">
						<Button
							type="button"
							variant="outline"
							disabled={!canDryRun || dryRunPending}
							onClick={onDryRun}
						>
							<Calculator className="mr-2 h-4 w-4" aria-hidden="true" />
							{dryRunPending
								? "Đang tính kế hoạch..."
								: "Xem kế hoạch (Dry-Run)"}
						</Button>
						<Button type="button" disabled={!canStartJob} onClick={onCreateJob}>
							<Play className="mr-2 h-4 w-4" aria-hidden="true" />
							{createPending ? "Đang khởi tạo..." : "Bắt đầu trích xuất"}
						</Button>
					</div>
				</div>
			</CardHeader>
			<CardContent className="space-y-4">
				{actionError && (
					<div
						className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive-foreground"
						role="alert"
					>
						{actionError}
					</div>
				)}

				{planPreview ? (
					<div className="space-y-3">
						<div className="flex flex-wrap items-center gap-3 text-xs">
							<Badge variant="outline">
								Trang đã chọn: {planPreview.totals.pages_selected}
							</Badge>
							<Badge variant="outline">
								Tổng đơn vị: {planPreview.totals.units_total}
							</Badge>
							<Badge variant="secondary" className="gap-1">
								<CheckCircle2
									className="h-3.5 w-3.5 text-success"
									aria-hidden="true"
								/>
								<span>Tái sử dụng: {planPreview.totals.units_reused}</span>
							</Badge>
							<Badge variant="default">
								Cần tính mới: {planPreview.totals.units_to_compute}
							</Badge>
						</div>

						{hasPreconditionBlock && (
							<div
								className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive-foreground space-y-2"
								role="alert"
							>
								<p className="font-semibold">
									Không đủ điều kiện tiền đề (failed_precondition):
								</p>
								<ul className="list-disc pl-4">
									{(planPreview.precondition_reasons ?? []).map((r) => (
										<li key={r}>{r}</li>
									))}
								</ul>
								{onOpenRuntimeSettings && (
									<Button
										type="button"
										size="sm"
										variant="outline"
										onClick={onOpenRuntimeSettings}
									>
										Mở Cài đặt › Model AI
									</Button>
								)}
							</div>
						)}

						<div className="overflow-x-auto rounded-lg border border-border">
							<table className="w-full text-left text-xs">
								<thead className="bg-muted/50 text-muted-foreground">
									<tr>
										<th className="p-2.5 font-medium">Stage</th>
										<th className="p-2.5 font-medium">Vai trò</th>
										<th className="p-2.5 font-medium">Chế độ</th>
										<th className="p-2.5 font-medium text-right">Tổng</th>
										<th className="p-2.5 font-medium text-right">
											Tái sử dụng
										</th>
										<th className="p-2.5 font-medium text-right">Cần tính</th>
										<th className="p-2.5 font-medium text-right">
											Ước tính (s)
										</th>
									</tr>
								</thead>
								<tbody className="divide-y divide-border">
									{planPreview.stages_planned.map((sp) => (
										<tr key={sp.key}>
											<td className="p-2.5 font-mono font-semibold">
												{sp.key}
											</td>
											<td className="p-2.5">
												{sp.reason === "requested" ? "Yêu cầu" : "Phụ thuộc"}
											</td>
											<td className="p-2.5">
												<ModeBadge mode={sp.mode} />
											</td>
											<td className="p-2.5 text-right">{sp.units_total}</td>
											<td className="p-2.5 text-right text-success-foreground">
												{sp.units_reused}
											</td>
											<td className="p-2.5 text-right font-semibold">
												{sp.units_to_compute}
											</td>
											<td className="p-2.5 text-right">
												{sp.est_seconds !== null ? `${sp.est_seconds}s` : "—"}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					</div>
				) : (
					<p className="text-xs text-muted-foreground">
						Nhấn &ldquo;Xem kế hoạch (Dry-Run)&rdquo; để kiểm tra số lượng đơn
						vị tái sử dụng (cache) và thời gian ước tính mà không ghi vào cơ sở
						dữ liệu.
					</p>
				)}
			</CardContent>
		</Card>
	);
};
