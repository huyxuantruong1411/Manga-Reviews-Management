import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Cpu,
	HardDrive,
	Play,
	RefreshCw,
	RotateCw,
	Square,
} from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "@/api/client";
import { semanticApi } from "@/api/semantic";
import { ActionFeedbackBanner } from "@/components/semantic/ActionFeedbackBanner";
import { ConfirmActionDialog } from "@/components/semantic/ConfirmActionDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useActionFeedback } from "@/hooks/useActionFeedback";
import type { SemanticModelCatalogItemDTO } from "@/types/semantic";
import { ModelCatalogSection } from "./ModelCatalogSection";

export const WorkerModelsPanel: React.FC = () => {
	const queryClient = useQueryClient();
	const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
	const [licenseModalModel, setLicenseModalModel] =
		useState<SemanticModelCatalogItemDTO | null>(null);
	const [uninstallModalModel, setUninstallModalModel] =
		useState<SemanticModelCatalogItemDTO | null>(null);
	const [pendingWorkerAction, setPendingWorkerAction] = useState<
		"stop" | "restart" | null
	>(null);
	const [planMsg, setPlanMsg] = useState<string | null>(null);
	const [opMessage, setOpMessage] = useState<string | null>(null);
	const feedback = useActionFeedback();

	const workerQuery = useQuery({
		queryKey: ["semantic", "worker-status"],
		queryFn: semanticApi.getWorkerStatus,
		refetchInterval: 5000,
	});

	const modelsQuery = useQuery({
		queryKey: ["semantic", "models"],
		queryFn: semanticApi.listModels,
	});

	const activeTaskQuery = useQuery({
		queryKey: ["semantic", "ops-task", activeTaskId],
		queryFn: () =>
			activeTaskId ? semanticApi.getOpsTask(activeTaskId) : Promise.reject(),
		enabled: Boolean(activeTaskId),
		refetchInterval: (q) => {
			const st = q.state.data?.state;
			return st === "queued" || st === "running" ? 1500 : false;
		},
	});

	useEffect(() => {
		const st = activeTaskQuery.data?.state;
		if (st === "succeeded" || st === "failed") {
			void queryClient.invalidateQueries({ queryKey: ["semantic", "models"] });
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "capabilities"],
			});
		}
	}, [activeTaskQuery.data?.state, queryClient]);

	const workerAction = useMutation({
		mutationFn: async (
			action: "start" | "stop" | "restart" | "release-gpu",
		) => {
			if (action === "start") return semanticApi.startWorker();
			if (action === "stop") return semanticApi.stopWorker();
			if (action === "release-gpu") return semanticApi.releaseWarmGpu();
			return semanticApi.restartWorker();
		},
		onSuccess: (_data, action) => {
			setPendingWorkerAction(null);
			const msg =
				action === "release-gpu"
					? "Đã gửi yêu cầu giải phóng phiên warm & VRAM GPU."
					: null;
			setOpMessage(msg);
			feedback.notifySuccess(
				action === "release-gpu"
					? "Đã giải phóng phiên warm & VRAM GPU."
					: action === "stop"
						? "Đã gửi lệnh dừng Worker."
						: action === "restart"
							? "Đã gửi lệnh khởi động lại Worker."
							: "Đã gửi lệnh khởi động Worker.",
			);
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "worker-status"],
			});
		},
		onError: (err, action) => {
			setPendingWorkerAction(null);
			const msg = apiErrorMessage(err, "Không thể điều khiển Worker.");
			setOpMessage(msg);
			feedback.notifyError(err, "Không thể điều khiển Worker.", () =>
				workerAction.mutateAsync(action),
			);
		},
	});

	const planMutation = useMutation({
		mutationFn: () => semanticApi.planModels({ acknowledge_license: false }),
		onSuccess: (res) => {
			const allowed = res.items.filter((i) => Boolean(i.allowed)).length;
			setPlanMsg(
				`Đã kiểm tra ${res.items.length} model: ${allowed} model đủ điều kiện bản quyền & VRAM hiện tại.`,
			);
			feedback.notifySuccess(
				`Đã kiểm tra điều kiện tải cho ${res.items.length} model.`,
			);
		},
		onError: (err) => {
			feedback.notifyError(err, "Không thể kiểm tra điều kiện tải model.", () =>
				planMutation.mutateAsync(),
			);
		},
	});

	const installMutation = useMutation({
		mutationFn: ({ modelKey, ack }: { modelKey: string; ack: boolean }) =>
			semanticApi.installModel(modelKey, { acknowledge_license: ack }),
		onSuccess: (task) => {
			setActiveTaskId(task.task_id);
			setLicenseModalModel(null);
			setOpMessage(
				`Đang tải & kiểm chứng model ${String(task.params.model_key)}…`,
			);
		},
		onError: (err) => {
			setOpMessage(apiErrorMessage(err, "Không thể cài đặt model."));
			feedback.notifyError(err, "Không thể cài đặt model.");
		},
	});

	const verifyMutation = useMutation({
		mutationFn: (modelKey: string) =>
			semanticApi.verifyModel(modelKey, { verify_file_hashes: true }),
		onSuccess: (task) => {
			setActiveTaskId(task.task_id);
			setOpMessage(
				`Đang kiểm tra SHA-256 cho ${String(task.params.model_key)}…`,
			);
		},
		onError: (err, modelKey) => {
			const msg = apiErrorMessage(err, "Không thể kiểm tra SHA-256 model.");
			setOpMessage(msg);
			feedback.notifyError(err, "Không thể kiểm tra SHA-256 model.", () =>
				verifyMutation.mutateAsync(modelKey),
			);
		},
	});

	const uninstallMutation = useMutation({
		mutationFn: (modelKey: string) => semanticApi.uninstallModel(modelKey),
		onSuccess: (res) => {
			setUninstallModalModel(null);
			setOpMessage(`Đã gỡ bỏ trọng số model ${res.model_key}.`);
			feedback.notifySuccess(`Đã gỡ bỏ trọng số model ${res.model_key}.`);
			void queryClient.invalidateQueries({ queryKey: ["semantic", "models"] });
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "capabilities"],
			});
		},
		onError: (err) => {
			setUninstallModalModel(null);
			setOpMessage(apiErrorMessage(err, "Không thể gỡ bỏ model."));
			feedback.notifyError(err, "Không thể gỡ bỏ model.");
		},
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
		onSuccess: (task) => {
			setActiveTaskId(task.task_id);
			setOpMessage(
				task.state === "cancelled"
					? `Đã hủy tác vụ ${task.kind}.`
					: `Đang tiếp tục tác vụ ${task.kind}…`,
			);
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "ops-task", task.task_id],
			});
		},
		onError: (err) => {
			setOpMessage(apiErrorMessage(err, "Không thể điều khiển tác vụ model."));
			feedback.notifyError(err, "Không thể điều khiển tác vụ model.");
		},
	});

	const ws = workerQuery.data;
	const models = modelsQuery.data?.items ?? [];
	const activeWorkCount =
		(ws?.queues?.jobs_running ?? 0) + (ws?.queues?.curation_active ?? 0);

	const requestWorkerStopOrRestart = (action: "stop" | "restart") => {
		if (activeWorkCount > 0) {
			setPendingWorkerAction(action);
			return;
		}
		workerAction.mutate(action);
	};

	return (
		<div className="space-y-4">
			<ActionFeedbackBanner
				inlineError={feedback.inlineError}
				undoState={feedback.undoState}
				onRetry={() => void feedback.retryLast()}
				onDismissError={feedback.clearError}
				onTriggerUndo={() => void feedback.triggerUndo()}
				onDismissUndo={feedback.dismissUndo}
			/>
			{/* Worker & Services Card */}
			<Card>
				<CardHeader className="pb-3">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<CardTitle className="text-sm font-semibold flex items-center gap-2">
							<Cpu className="h-4 w-4 text-brand-orange" aria-hidden="true" />
							<span>Trạng thái Dịch vụ &amp; Worker nền (arq:semantic)</span>
						</CardTitle>
						<div className="flex flex-wrap gap-2">
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={
									workerAction.isPending || Boolean(ws?.external_running)
								}
								title={
									ws?.external_running
										? "Worker đang chạy bên ngoài (quản lý qua start_app.ps1 / stop_app.ps1)"
										: undefined
								}
								onClick={() => workerAction.mutate("start")}
							>
								<Play className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
								Khởi động
							</Button>
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={
									workerAction.isPending || Boolean(ws?.external_running)
								}
								title={
									ws?.external_running
										? "Worker đang chạy bên ngoài (quản lý qua start_app.ps1 / stop_app.ps1)"
										: undefined
								}
								onClick={() => requestWorkerStopOrRestart("restart")}
							>
								<RotateCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
								Khởi động lại
							</Button>
							<Button
								type="button"
								size="sm"
								variant="outline"
								className="border-destructive-border bg-destructive-subtle text-destructive-foreground hover:bg-destructive/15"
								disabled={
									workerAction.isPending ||
									!ws?.running ||
									Boolean(ws?.external_running)
								}
								title={
									ws?.external_running
										? "Worker đang chạy bên ngoài (quản lý qua start_app.ps1 / stop_app.ps1)"
										: undefined
								}
								onClick={() => requestWorkerStopOrRestart("stop")}
							>
								<Square className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
								Dừng Worker
							</Button>
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={workerAction.isPending}
								onClick={() => workerAction.mutate("release-gpu")}
							>
								<HardDrive className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
								Giải phóng GPU
							</Button>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								onClick={() => void workerQuery.refetch()}
								aria-label="Làm mới trạng thái worker"
							>
								<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
							</Button>
						</div>
					</div>
				</CardHeader>
				<CardContent className="space-y-3 text-xs">
					{workerQuery.isLoading ? (
						<Skeleton className="h-20 w-full" />
					) : workerQuery.isError ? (
						<p className="text-destructive">
							Không thể truy vấn trạng thái Worker.
						</p>
					) : ws ? (
						<>
							<div className="flex flex-wrap gap-2">
								<Badge
									variant="outline"
									className={
										ws.effective_running
											? "border-success-border bg-success-subtle text-success-foreground"
											: "border-warning-border bg-warning-subtle text-warning-foreground"
									}
								>
									Worker:{" "}
									{ws.effective_running
										? `Đang chạy${ws.pid ? ` (PID ${ws.pid})` : ""}`
										: "Chưa chạy"}
								</Badge>
								{ws.external_running ? (
									<Badge
										variant="outline"
										className="border-info-border bg-info-subtle text-info-foreground"
									>
										Worker đang chạy bên ngoài
									</Badge>
								) : ws.running ? (
									<Badge variant="outline">
										Do API quản lý (tiến trình tách biệt)
									</Badge>
								) : null}
								<Badge variant={ws.services.mongodb ? "secondary" : "outline"}>
									MongoDB: {ws.services.mongodb ? "OK" : "Lỗi"}
								</Badge>
								<Badge variant={ws.services.redis ? "secondary" : "outline"}>
									Redis: {ws.services.redis ? "OK" : "Tắt"}
								</Badge>
								<Badge variant={ws.services.minio ? "secondary" : "outline"}>
									MinIO: {ws.services.minio ? "OK" : "Tắt"}
								</Badge>
								<Badge variant="outline">
									CUDA:{" "}
									{ws.services.cuda
										? `${ws.services.gpu_name || "GPU"} (${ws.services.vram_mb} MB)`
										: "CPU"}
								</Badge>
								<Badge variant="outline">
									Hàng đợi: Job {ws.queues?.jobs_running ?? 0}/
									{ws.queues?.jobs_queued ?? 0} · Curation{" "}
									{ws.queues?.curation_active ?? 0} · HITL{" "}
									{ws.queues?.hitl_open ?? 0}
								</Badge>
								{ws.warm_session?.active_pid && (
									<Badge
										variant="outline"
										className="border-warning-border bg-warning-subtle text-warning-foreground"
									>
										Đang giữ VRAM{" "}
										{ws.warm_session.vram_mb != null
											? `~${ws.warm_session.vram_mb} MB`
											: `PID ${ws.warm_session.active_pid}`}
									</Badge>
								)}
							</div>

							{ws.log_tail.length > 0 && (
								<div className="space-y-1">
									<p className="text-xs font-medium text-muted-foreground">
										Nhật ký tiến trình worker (20 dòng cuối)
									</p>
									<pre className="whitespace-pre-wrap break-words rounded-md border border-border bg-muted/40 p-2.5 font-mono text-xs leading-relaxed">
										{ws.log_tail.slice(-20).join("\n")}
									</pre>
								</div>
							)}
						</>
					) : null}
				</CardContent>
			</Card>

			{opMessage && (
				<div
					role="status"
					className="rounded-lg border border-border bg-muted/40 p-3 text-xs flex flex-wrap items-center justify-between gap-2"
				>
					<span>{opMessage}</span>
					{activeTaskQuery.data && (
						<div className="flex flex-wrap items-center gap-2">
							<Badge
								variant="outline"
								className={
									activeTaskQuery.data.state === "interrupted"
										? "border-warning-border bg-warning-subtle text-warning-foreground"
										: ""
								}
							>
								{activeTaskQuery.data.kind}: {activeTaskQuery.data.state}
							</Badge>
							{(activeTaskQuery.data.state === "queued" ||
								activeTaskQuery.data.state === "running") && (
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={opsControlMutation.isPending}
									onClick={() =>
										opsControlMutation.mutate({
											action: "cancel",
											taskId: activeTaskQuery.data.task_id,
										})
									}
								>
									Hủy
								</Button>
							)}
							{(activeTaskQuery.data.state === "interrupted" ||
								activeTaskQuery.data.state === "failed" ||
								activeTaskQuery.data.state === "cancelled") && (
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={opsControlMutation.isPending}
									onClick={() =>
										opsControlMutation.mutate({
											action: "resume",
											taskId: activeTaskQuery.data.task_id,
										})
									}
								>
									Tiếp tục
								</Button>
							)}
						</div>
					)}
				</div>
			)}

			{activeTaskQuery.data?.error && (
				<div
					role="alert"
					className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive-foreground"
				>
					Lỗi tác vụ model: {activeTaskQuery.data.error}
				</div>
			)}

			<ModelCatalogSection
				models={models}
				isLoading={modelsQuery.isLoading}
				isError={modelsQuery.isError}
				planMsg={planMsg}
				planPending={planMutation.isPending}
				installPending={installMutation.isPending}
				verifyPending={verifyMutation.isPending}
				licenseModalModel={licenseModalModel}
				onCloseLicenseModal={() => setLicenseModalModel(null)}
				onOpenLicenseModal={setLicenseModalModel}
				onPlanModels={() => planMutation.mutate()}
				onRefetchModels={() => void modelsQuery.refetch()}
				onInstallModel={(modelKey, ack) =>
					installMutation.mutate({ modelKey, ack })
				}
				onVerifyModel={(modelKey) => verifyMutation.mutate(modelKey)}
				onRequestUninstall={setUninstallModalModel}
			/>

			<ConfirmActionDialog
				open={Boolean(pendingWorkerAction)}
				onOpenChange={(open) => {
					if (!open) setPendingWorkerAction(null);
				}}
				title={
					pendingWorkerAction === "stop"
						? "Dừng Semantic Worker khi đang xử lý?"
						: "Khởi động lại Semantic Worker khi đang xử lý?"
				}
				description="Worker hiện đang có tác vụ chạy nền. Dừng hoặc khởi động lại ngay lúc này có thể làm gián đoạn đơn vị đang xử lý."
				consequence={`Đang hoạt động: ${ws?.queues?.jobs_running ?? 0} job trích xuất, ${ws?.queues?.curation_active ?? 0} lượt tinh tuyển, ${ws?.queues?.jobs_queued ?? 0} job đang chờ.`}
				confirmLabel={
					pendingWorkerAction === "stop"
						? "Xác nhận dừng Worker"
						: "Xác nhận khởi động lại"
				}
				destructive
				isPending={workerAction.isPending}
				onConfirm={() => {
					if (pendingWorkerAction) {
						workerAction.mutate(pendingWorkerAction);
					}
				}}
			/>

			<ConfirmActionDialog
				open={Boolean(uninstallModalModel)}
				onOpenChange={(open) => {
					if (!open) setUninstallModalModel(null);
				}}
				title="Gỡ bỏ trọng số model cục bộ?"
				description={`Thư mục của ${uninstallModalModel?.model_key ?? ""} (${uninstallModalModel?.disk_mb ?? 0} MB) sẽ bị xóa khỏi đĩa. Bạn có thể tải lại bất cứ lúc nào từ màn hình này.`}
				confirmLabel="Xác nhận gỡ bỏ"
				destructive
				isPending={uninstallMutation.isPending}
				onConfirm={() => {
					if (uninstallModalModel) {
						uninstallMutation.mutate(uninstallModalModel.model_key);
					}
				}}
			/>
		</div>
	);
};
