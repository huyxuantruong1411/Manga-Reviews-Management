import { AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { GlossaryTerm } from "@/components/semantic/GlossaryTerm";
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
	onFitCalibration?: (body: {
		stage_key: string;
		method: "temperature" | "platt" | "isotonic";
	}) => Promise<void>;
	onCheckDrift?: (stageKey: string) => Promise<void>;
}

export function QaOverview({
	summary,
	calTables,
	drift,
	busy,
	onOverridePublishHold,
	onFitCalibration,
	onCheckDrift,
}: QaOverviewProps) {
	const [overrideOpen, setOverrideOpen] = useState(false);
	const [overrideReason, setOverrideReason] = useState("");
	const [calOpen, setCalOpen] = useState(false);
	const [calStage, setCalStage] = useState("vlm.page");
	const [calMethod, setCalMethod] = useState<
		"temperature" | "platt" | "isotonic"
	>("temperature");
	const [driftStage, setDriftStage] = useState("txt.ocr");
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
								<p className="text-sm font-semibold text-destructive-foreground">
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
							className="border-destructive/40 bg-destructive/10 text-destructive-foreground hover:bg-destructive/15 dark:text-destructive-foreground"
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
							<GlossaryTerm
								term="HITL"
								displayLabel="Tồn đọng duyệt tay (HITL) mở"
							/>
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
							<GlossaryTerm term="VLM" displayLabel="Tỷ lệ mâu thuẫn VLM" />
						</CardTitle>
					</CardHeader>
					<CardContent>
						<div className="text-2xl font-bold">
							{(ops.contradiction_rate * 100).toFixed(1)}%
						</div>
						<p className="text-xs text-muted-foreground mt-1">
							<GlossaryTerm
								term="HELD"
								displayLabel={`Trạng thái giữ chờ duyệt (HELD): ${summary.tier_counts.HELD ?? 0} mục`}
							/>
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
						{onFitCalibration && (
							<Button
								type="button"
								size="sm"
								variant="outline"
								className="mt-2 h-7 text-xs"
								disabled={busy}
								onClick={() => setCalOpen(true)}
							>
								Khớp hiệu chuẩn
							</Button>
						)}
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
									className="gap-1 border-destructive/40 bg-destructive/10 text-destructive-foreground"
								>
									<AlertTriangle className="h-3 w-3" />
									<GlossaryTerm term="PSI" displayLabel="Khóa PSI" />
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
						{onCheckDrift && (
							<div className="mt-2 flex items-center gap-1.5">
								<Input
									value={driftStage}
									onChange={(e) => setDriftStage(e.target.value)}
									className="h-7 w-24 text-xs font-mono"
									aria-label="Stage kiểm tra drift PSI"
								/>
								<Button
									type="button"
									size="sm"
									variant="outline"
									className="h-7 text-xs"
									disabled={busy || !driftStage.trim()}
									onClick={() => void onCheckDrift(driftStage.trim())}
								>
									Kiểm Drift
								</Button>
							</div>
						)}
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

			<Dialog open={calOpen} onOpenChange={setCalOpen}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Khớp bảng hiệu chuẩn xác suất</DialogTitle>
						<DialogDescription>
							Tự động khớp bảng hiệu chuẩn trên nhãn vàng có sẵn cho stage được
							chọn.
						</DialogDescription>
					</DialogHeader>
					<div className="space-y-3 py-2 text-xs">
						<div className="space-y-1">
							<label htmlFor="fit-cal-stage" className="font-medium">
								Stage cần hiệu chuẩn
							</label>
							<Input
								id="fit-cal-stage"
								value={calStage}
								onChange={(e) => setCalStage(e.target.value)}
							/>
						</div>
						<div className="space-y-1">
							<label htmlFor="fit-cal-method" className="font-medium">
								Phương pháp
							</label>
							<select
								id="fit-cal-method"
								className="w-full rounded-md border border-border bg-background px-2.5 py-1.5"
								value={calMethod}
								onChange={(e) =>
									setCalMethod(
										e.target.value as "temperature" | "platt" | "isotonic",
									)
								}
							>
								<option value="temperature">Temperature Scaling</option>
								<option value="platt">Platt Scaling</option>
								<option value="isotonic">Isotonic Regression</option>
							</select>
						</div>
					</div>
					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => setCalOpen(false)}
						>
							Đóng
						</Button>
						<Button
							type="button"
							disabled={busy || !calStage.trim()}
							onClick={async () => {
								if (!onFitCalibration) return;
								await onFitCalibration({
									stage_key: calStage.trim(),
									method: calMethod,
								});
								setCalOpen(false);
							}}
						>
							Chạy khớp hiệu chuẩn
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}
