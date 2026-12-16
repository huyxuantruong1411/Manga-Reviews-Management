import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Activity,
	Archive,
	Database,
	RefreshCw,
	ShieldCheck,
	Sparkles,
	Trash2,
	Wrench,
} from "lucide-react";
import type React from "react";
import { useState } from "react";
import { apiErrorMessage } from "@/api/client";
import { semanticApi } from "@/api/semantic";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { formatViDateTime } from "@/lib/semanticFormat";
import type { AdminBackfillResponseDTO } from "@/types/semantic";

interface MaintenanceOpsPanelProps {
	onGoExtract?: (missingPageUids?: string[]) => void;
}

export const MaintenanceOpsPanel: React.FC<MaintenanceOpsPanelProps> = ({
	onGoExtract,
}) => {
	const queryClient = useQueryClient();
	const [gcDryRun, setGcDryRun] = useState(true);
	const [reconcileDryRun, setReconcileDryRun] = useState(true);
	const [includeVectors, setIncludeVectors] = useState(true);
	const [backfillStage, setBackfillStage] = useState("vis.siglip2");
	const [backupDir, setBackupDir] = useState("D:/backups/manga-semantic-meta");
	const [pilotBackend, setPilotBackend] = useState<
		"fake" | "ollama" | "gemini"
	>("fake");
	const [lastAdminOutput, setLastAdminOutput] = useState<string>("");
	const [lastBackfill, setLastBackfill] =
		useState<AdminBackfillResponseDTO | null>(null);
	const [adminError, setAdminError] = useState<string | null>(null);

	const stagesQuery = useQuery({
		queryKey: ["semantic", "capabilities"],
		queryFn: semanticApi.getCapabilities,
	});

	const workerStatusQuery = useQuery({
		queryKey: ["semantic", "worker-status"],
		queryFn: semanticApi.getWorkerStatus,
	});

	const tasksQuery = useQuery({
		queryKey: ["semantic", "ops-tasks"],
		queryFn: () => semanticApi.listOpsTasks(20),
		refetchInterval: (q) => {
			const items = q.state.data?.items ?? [];
			return items.some((t) => t.state === "queued" || t.state === "running")
				? 2000
				: false;
		},
	});

	const gcMutation = useMutation({
		mutationFn: () => semanticApi.runAdminGc({ dry_run: gcDryRun }),
		onSuccess: (res) => {
			setAdminError(null);
			setLastAdminOutput(JSON.stringify(res, null, 2));
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "worker-status"],
			});
		},
		onError: (err) => setAdminError(apiErrorMessage(err, "Lỗi dọn rác GC.")),
	});

	const reconcileMutation = useMutation({
		mutationFn: () =>
			semanticApi.runAdminReconcile({
				dry_run: reconcileDryRun,
				include_vectors: includeVectors,
			}),
		onSuccess: (res) => {
			setAdminError(null);
			setLastAdminOutput(JSON.stringify(res, null, 2));
		},
		onError: (err) =>
			setAdminError(apiErrorMessage(err, "Lỗi đối soát dữ liệu.")),
	});

	const backfillMutation = useMutation({
		mutationFn: () =>
			semanticApi.runAdminBackfill({
				stage_key: backfillStage,
				dry_run: true,
			}),
		onSuccess: (res) => {
			setAdminError(null);
			setLastBackfill(res);
			setLastAdminOutput(JSON.stringify(res, null, 2));
		},
		onError: (err) => setAdminError(apiErrorMessage(err, "Lỗi kiểm backfill.")),
	});

	const backupMutation = useMutation({
		mutationFn: (mode: "create" | "verify") =>
			mode === "create"
				? semanticApi.runAdminBackup({
						directory: backupDir.trim(),
						writers_paused: false,
					})
				: semanticApi.verifyAdminBackup({ directory: backupDir.trim() }),
		onSuccess: (res) => {
			setAdminError(null);
			setLastAdminOutput(JSON.stringify(res, null, 2));
		},
		onError: (err) =>
			setAdminError(apiErrorMessage(err, "Thao tác sao lưu không thành công.")),
	});

	const opsMutation = useMutation({
		mutationFn: ({
			kind,
			params,
		}: {
			kind: string;
			params?: Record<string, unknown>;
		}) => semanticApi.createOpsTask({ kind, params }),
		onSuccess: () => {
			setAdminError(null);
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "ops-tasks"],
			});
		},
		onError: (err) =>
			setAdminError(apiErrorMessage(err, "Không thể chạy tác vụ chẩn đoán.")),
	});

	const opsControlMutation = useMutation({
		mutationFn: ({
			action,
			taskId,
		}: {
			action: "cancel" | "resume";
			taskId: string;
		}) =>
			action === "cancel"
				? semanticApi.cancelOpsTask(taskId)
				: semanticApi.resumeOpsTask(taskId),
		onSuccess: () => {
			setAdminError(null);
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "ops-tasks"],
			});
		},
		onError: (err) =>
			setAdminError(apiErrorMessage(err, "Không thể điều khiển tác vụ ops.")),
	});

	const stages = stagesQuery.data?.stages ?? [];
	const opsTasks = tasksQuery.data?.items ?? [];

	return (
		<div className="space-y-4">
			{adminError && (
				<div
					role="alert"
					className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive-foreground"
				>
					{adminError}
				</div>
			)}

			<div className="grid grid-cols-1 gap-4 lg:grid-cols-2 text-xs">
				{/* GC & Vector Reconciliation */}
				<Card>
					<CardHeader className="pb-2">
						<CardTitle className="text-sm flex items-center gap-2">
							<Trash2 className="h-4 w-4 text-brand-orange" />
							<span>Dọn rác &amp; Đối soát MongoDB ↔ LanceDB</span>
						</CardTitle>
					</CardHeader>
					<CardContent className="space-y-3">
						<div className="space-y-2 rounded-md border border-border p-2.5">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<div className="flex items-center gap-2">
									<Checkbox
										id="ops-gc-dry"
										checked={gcDryRun}
										onCheckedChange={(c) => setGcDryRun(Boolean(c))}
									/>
									<label htmlFor="ops-gc-dry" className="cursor-pointer">
										Chạy thử GC trước (dry-run)
									</label>
								</div>
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={gcMutation.isPending}
									onClick={() => gcMutation.mutate()}
								>
									{gcDryRun ? "Xem trước dọn rác" : "Chạy dọn rác thật"}
								</Button>
							</div>
							<p className="text-xs text-muted-foreground">
								Lần dọn GC gần nhất:{" "}
								{workerStatusQuery.data?.last_gc_at
									? formatViDateTime(workerStatusQuery.data.last_gc_at)
									: "Chưa ghi nhận (cron hằng ngày 03:30 UTC)"}
							</p>
						</div>

						<div className="space-y-2 rounded-md border border-border p-2.5">
							<div className="flex flex-wrap gap-4">
								<div className="flex items-center gap-2">
									<Checkbox
										id="ops-rec-dry"
										checked={reconcileDryRun}
										onCheckedChange={(c) => setReconcileDryRun(Boolean(c))}
									/>
									<label htmlFor="ops-rec-dry" className="cursor-pointer">
										Dry-run đối soát
									</label>
								</div>
								<div className="flex items-center gap-2">
									<Checkbox
										id="ops-rec-vec"
										checked={includeVectors}
										onCheckedChange={(c) => setIncludeVectors(Boolean(c))}
									/>
									<label htmlFor="ops-rec-vec" className="cursor-pointer">
										Quét cả VectorStore (LanceDB)
									</label>
								</div>
							</div>
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={reconcileMutation.isPending}
								onClick={() => reconcileMutation.mutate()}
							>
								<Database className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
								{reconcileDryRun
									? "Kiểm tra vector/head mồ côi"
									: "Sửa & xóa vector mồ côi"}
							</Button>
						</div>
					</CardContent>
				</Card>

				{/* Backfill & Metadata Backup */}
				<Card>
					<CardHeader className="pb-2">
						<CardTitle className="text-sm flex items-center gap-2">
							<Archive className="h-4 w-4 text-brand-orange" />
							<span>Backfill Stage &amp; Sao lưu Metadata</span>
						</CardTitle>
					</CardHeader>
					<CardContent className="space-y-3">
						<div className="flex flex-wrap items-center gap-2">
							<Select value={backfillStage} onValueChange={setBackfillStage}>
								<SelectTrigger
									className="w-52"
									aria-label="Chọn stage kiểm tra backfill"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{stages.length > 0 ? (
										stages.map((s) => (
											<SelectItem key={s.key} value={s.key}>
												{s.key}
											</SelectItem>
										))
									) : (
										<SelectItem value="vis.siglip2">vis.siglip2</SelectItem>
									)}
								</SelectContent>
							</Select>
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={backfillMutation.isPending}
								onClick={() => backfillMutation.mutate()}
							>
								Kiểm tra trang còn thiếu
							</Button>
							{lastBackfill &&
								lastBackfill.candidate_pages > 0 &&
								onGoExtract && (
									<Button
										type="button"
										size="sm"
										onClick={() => onGoExtract(lastBackfill.missing_page_uids)}
									>
										<Sparkles className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
										Điền sang Tab 3 ({lastBackfill.candidate_pages} trang)
									</Button>
								)}
						</div>

						<div className="space-y-2 border-t border-border pt-2">
							<label
								htmlFor="ops-backup-dir"
								className="font-medium text-muted-foreground"
							>
								Thư mục sao lưu ngoài mã nguồn
							</label>
							<div className="flex flex-wrap gap-2">
								<Input
									id="ops-backup-dir"
									className="flex-1 min-w-48 font-mono"
									value={backupDir}
									onChange={(e) => setBackupDir(e.target.value)}
								/>
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={backupMutation.isPending}
									onClick={() => backupMutation.mutate("create")}
								>
									Tạo bản sao lưu
								</Button>
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={backupMutation.isPending}
									onClick={() => backupMutation.mutate("verify")}
								>
									Xác minh &amp; Phục hồi thử
								</Button>
							</div>
						</div>
					</CardContent>
				</Card>
			</div>

			{/* Diagnostics & Benchmarks */}
			<Card>
				<CardHeader className="pb-2">
					<CardTitle className="text-sm flex items-center gap-2">
						<Wrench className="h-4 w-4 text-brand-orange" />
						<span>Chẩn đoán Phần cứng, Nhất quán &amp; Benchmark</span>
					</CardTitle>
				</CardHeader>
				<CardContent className="space-y-3 text-xs">
					<div className="flex flex-wrap items-center gap-2">
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={opsMutation.isPending}
							onClick={() => opsMutation.mutate({ kind: "probe_env" })}
						>
							<Activity className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							Kiểm tra phần cứng &amp; dịch vụ
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={opsMutation.isPending}
							onClick={() => opsMutation.mutate({ kind: "check_consistency" })}
						>
							<ShieldCheck className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							Kiểm tra đồng bộ Registry
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={opsMutation.isPending}
							onClick={() => opsMutation.mutate({ kind: "report_readiness" })}
						>
							Báo cáo sẵn sàng 41 stage
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={opsMutation.isPending}
							onClick={() =>
								opsMutation.mutate({
									kind: "bench_warm_session",
									params: { stages: "txt.embed,cin.depth", chunks: 2 },
								})
							}
						>
							Benchmark phiên ấm GPU
						</Button>
					</div>

					<div className="flex flex-wrap items-center gap-2 pt-1">
						<span className="text-muted-foreground">Thử nghiệm VLM Pilot:</span>
						<Select
							value={pilotBackend}
							onValueChange={(v) =>
								setPilotBackend(v as "fake" | "ollama" | "gemini")
							}
						>
							<SelectTrigger className="w-52" aria-label="Backend pilot VLM">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="fake">
									Offline mô phỏng (FakeVlmBackend)
								</SelectItem>
								<SelectItem value="ollama">Ollama cục bộ</SelectItem>
								<SelectItem value="gemini">
									Gemini API (cần cho phép)
								</SelectItem>
							</SelectContent>
						</Select>
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={opsMutation.isPending}
							onClick={() =>
								opsMutation.mutate({
									kind: "pilot_vlm",
									params: {
										backend: pilotBackend,
										pages: 10,
										allow_external_upload: pilotBackend === "gemini",
									},
								})
							}
						>
							Chạy VLM Pilot (10 trang)
						</Button>
					</div>

					{lastAdminOutput && (
						<div className="space-y-1">
							<p className="text-xs font-medium text-muted-foreground">
								Kết quả thao tác quản trị gần nhất
							</p>
							<pre className="whitespace-pre-wrap break-words rounded-md border border-border bg-muted/40 p-2.5 font-mono text-xs">
								{lastAdminOutput.length > 4000
									? `${lastAdminOutput.slice(0, 4000)}\n…`
									: lastAdminOutput}
							</pre>
						</div>
					)}
				</CardContent>
			</Card>

			{/* Recent Ops Tasks */}
			<Card>
				<CardHeader className="pb-2">
					<div className="flex items-center justify-between">
						<CardTitle className="text-sm">
							Lịch sử tác vụ chẩn đoán / cài đặt gần đây ({opsTasks.length})
						</CardTitle>
						<Button
							type="button"
							size="sm"
							variant="ghost"
							onClick={() => void tasksQuery.refetch()}
							aria-label="Làm mới lịch sử tác vụ ops"
						>
							<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
						</Button>
					</div>
				</CardHeader>
				<CardContent className="space-y-2 text-xs">
					{opsTasks.length === 0 ? (
						<p className="text-muted-foreground">
							Chưa có tác vụ chẩn đoán nào được chạy trong phiên này.
						</p>
					) : (
						opsTasks.map((t) => (
							<div
								key={t.task_id}
								className="rounded-md border border-border p-2.5 space-y-1.5"
							>
								<div className="flex flex-wrap items-center justify-between gap-2">
									<div className="font-mono font-semibold">
										{t.kind}{" "}
										<span className="text-muted-foreground">({t.task_id})</span>
									</div>
									<div className="flex flex-wrap items-center gap-2">
										<Badge
											variant="outline"
											className={
												t.state === "succeeded"
													? "border-success-border bg-success-subtle text-success-foreground"
													: t.state === "interrupted"
														? "border-warning-border bg-warning-subtle text-warning-foreground"
														: t.state === "failed" || t.state === "cancelled"
															? "border-destructive/40 bg-destructive/10 text-destructive-foreground"
															: ""
											}
										>
											{t.state}
										</Badge>
										{(t.state === "queued" || t.state === "running") && (
											<Button
												type="button"
												size="sm"
												variant="outline"
												disabled={opsControlMutation.isPending}
												onClick={() =>
													opsControlMutation.mutate({
														action: "cancel",
														taskId: t.task_id,
													})
												}
											>
												Hủy
											</Button>
										)}
										{(t.state === "interrupted" ||
											t.state === "failed" ||
											t.state === "cancelled") && (
											<Button
												type="button"
												size="sm"
												variant="outline"
												disabled={opsControlMutation.isPending}
												onClick={() =>
													opsControlMutation.mutate({
														action: "resume",
														taskId: t.task_id,
													})
												}
											>
												Tiếp tục
											</Button>
										)}
									</div>
								</div>
								{t.error && (
									<p className="text-destructive-foreground">{t.error}</p>
								)}
								{t.result && (
									<pre className="whitespace-pre-wrap break-words rounded bg-muted/40 p-2 font-mono text-xs">
										{(() => {
											const raw = JSON.stringify(t.result, null, 2);
											return raw.length > 2500
												? `${raw.slice(0, 2500)}\n…`
												: raw;
										})()}
									</pre>
								)}
							</div>
						))
					)}
				</CardContent>
			</Card>
		</div>
	);
};
