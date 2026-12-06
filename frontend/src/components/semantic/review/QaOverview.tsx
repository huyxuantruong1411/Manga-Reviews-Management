import { AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type {
	CalibrationTableDTO,
	DriftListResponseDTO,
	QaSummaryDTO,
} from "@/types/semantic";

interface QaOverviewProps {
	summary: QaSummaryDTO;
	calTables: CalibrationTableDTO[];
	drift: DriftListResponseDTO | null;
	busy: boolean;
	onOverridePublishHold: (reason: string) => Promise<void>;
}

export function QaOverview({
	summary,
	calTables,
	drift,
	busy,
	onOverridePublishHold,
}: QaOverviewProps) {
	const [overrideOpen, setOverrideOpen] = useState(false);
	const [overrideReason, setOverrideReason] = useState("");
	const isLocked = Boolean(
		summary.drift.publish_locked || drift?.publish_locked,
	);
	const ops = summary.operational_metrics;

	const handleConfirmOverride = async () => {
		if (overrideReason.trim().length < 3) return;
		await onOverridePublishHold(overrideReason.trim());
		setOverrideReason("");
		setOverrideOpen(false);
	};

	return (
		<div className="space-y-4">
			{isLocked && (
				<Card className="border-destructive/50 bg-destructive/5">
					<CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
						<div className="flex items-start gap-2.5 min-w-0">
							<ShieldAlert className="h-5 w-5 shrink-0 text-destructive mt-0.5" />
							<div className="space-y-0.5">
								<p className="text-sm font-semibold text-red-700 dark:text-red-300">
									Khóa xuất bản do lệch phân phối PSI (PSI ={" "}
									{summary.drift.max_psi.toFixed(3)})
								</p>
								<p className="text-xs text-foreground/80">
									Phân phối độ tin cậy vượt ngưỡng 0.25. Cần hiệu chuẩn lại
									trước khi tự động xuất bản.
								</p>
							</div>
						</div>
						<Button
							type="button"
							variant="outline"
							size="sm"
							className="border-destructive/40 bg-destructive/10 text-red-700 hover:bg-destructive/15 dark:text-red-300"
							disabled={busy}
							onClick={() => setOverrideOpen(true)}
						>
							Xuất bản dù sao
						</Button>
					</CardContent>
				</Card>
			)}

			<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
				<Card>
					<CardHeader className="pb-2">
						<CardTitle className="text-xs font-medium text-muted-foreground">
							Tồn đọng HITL mở
						</CardTitle>
					</CardHeader>
					<CardContent>
						<div className="text-2xl font-bold">
							{ops.held_backlog.open} / {ops.held_backlog.limit}
						</div>
						<p className="text-xs text-muted-foreground mt-1">
							Tỷ lệ hàng đợi: {(ops.held_backlog.ratio * 100).toFixed(1)}%
						</p>
					</CardContent>
				</Card>

				<Card>
					<CardHeader className="pb-2">
						<CardTitle className="text-xs font-medium text-muted-foreground">
							Tỷ lệ mâu thuẫn VLM
						</CardTitle>
					</CardHeader>
					<CardContent>
						<div className="text-2xl font-bold">
							{(ops.contradiction_rate * 100).toFixed(1)}%
						</div>
						<p className="text-xs text-muted-foreground mt-1">
							Trạng thái HELD: {summary.tier_counts.HELD ?? 0} mục
						</p>
					</CardContent>
				</Card>

				<Card>
					<CardHeader className="pb-2">
						<CardTitle className="text-xs font-medium text-muted-foreground">
							Độ phủ hiệu chuẩn
						</CardTitle>
					</CardHeader>
					<CardContent>
						<div className="text-2xl font-bold">
							{(ops.calibration_coverage * 100).toFixed(0)}%
						</div>
						<p className="text-xs text-muted-foreground mt-1">
							Bảng hiệu chuẩn: {calTables.length}
						</p>
					</CardContent>
				</Card>

				<Card>
					<CardHeader className="pb-2">
						<CardTitle className="text-xs font-medium text-muted-foreground">
							Đồng thuận con người
						</CardTitle>
					</CardHeader>
					<CardContent>
						<div className="flex items-center gap-2">
							<span className="text-2xl font-bold">
								{(ops.human_agreement_rate * 100).toFixed(1)}%
							</span>
							{isLocked ? (
								<Badge
									variant="outline"
									className="gap-1 border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300"
								>
									<AlertTriangle className="h-3 w-3" />
									PSI Lock
								</Badge>
							) : (
								<Badge variant="secondary" className="gap-1">
									<CheckCircle2 className="h-3 w-3" />
									Ổn định
								</Badge>
							)}
						</div>
						<p className="text-xs text-muted-foreground mt-1">
							Đã duyệt: {summary.hitl.resolved} · Từ chối:{" "}
							{summary.hitl.rejected}
						</p>
					</CardContent>
				</Card>
			</div>

			<Dialog open={overrideOpen} onOpenChange={setOverrideOpen}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Xác nhận ghi đè khóa xuất bản PSI</DialogTitle>
						<DialogDescription>
							Hành động này sẽ mở khóa xuất bản dù PSI đang vượt ngưỡng 0.25 và
							sẽ được ghi vào nhật ký kiểm toán.
						</DialogDescription>
					</DialogHeader>
					<div className="space-y-2 py-2">
						<label
							htmlFor="psi-override-reason"
							className="text-xs font-medium"
						>
							Lý do ghi đè (tối thiểu 3 ký tự)
						</label>
						<Input
							id="psi-override-reason"
							value={overrideReason}
							onChange={(e) => setOverrideReason(e.target.value)}
							placeholder="Ví dụ: Đã kiểm tra lô chương mới và xác nhận an toàn"
						/>
					</div>
					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => setOverrideOpen(false)}
						>
							Hủy
						</Button>
						<Button
							type="button"
							variant="destructive"
							disabled={busy || overrideReason.trim().length < 3}
							onClick={() => void handleConfirmOverride()}
						>
							Xác nhận Xuất bản dù sao
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}
