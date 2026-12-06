import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	CheckCircle2,
	Cpu,
	Download,
	HardDrive,
	Play,
	RefreshCw,
	RotateCw,
	ShieldCheck,
	Square,
	Trash2,
} from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "@/api/client";
import { semanticApi } from "@/api/semantic";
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
import { Skeleton } from "@/components/ui/skeleton";
import type { SemanticModelCatalogItemDTO } from "@/types/semantic";

export const WorkerModelsPanel: React.FC = () => {
	const queryClient = useQueryClient();
	const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
	const [licenseModalModel, setLicenseModalModel] =
		useState<SemanticModelCatalogItemDTO | null>(null);
	const [uninstallModalModel, setUninstallModalModel] =
		useState<SemanticModelCatalogItemDTO | null>(null);
	const [planMsg, setPlanMsg] = useState<string | null>(null);
	const [opMessage, setOpMessage] = useState<string | null>(null);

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
		mutationFn: async (action: "start" | "stop" | "restart") => {
			if (action === "start") return semanticApi.startWorker();
			if (action === "stop") return semanticApi.stopWorker();
			return semanticApi.restartWorker();
		},
		onSuccess: () => {
			setOpMessage(null);
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "worker-status"],
			});
		},
		onError: (err) => {
			setOpMessage(apiErrorMessage(err, "Không thể điều khiển Worker."));
		},
	});

	const planMutation = useMutation({
		mutationFn: () => semanticApi.planModels({ acknowledge_license: false }),
		onSuccess: (res) => {
			const allowed = res.items.filter((i) => Boolean(i.allowed)).length;
			setPlanMsg(
				`Đã kiểm tra ${res.items.length} model: ${allowed} model đủ điều kiện bản quyền & VRAM hiện tại.`,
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
	});

	const uninstallMutation = useMutation({
		mutationFn: (modelKey: string) => semanticApi.uninstallModel(modelKey),
		onSuccess: (res) => {
			setUninstallModalModel(null);
			setOpMessage(`Đã gỡ bỏ trọng số model ${res.model_key}.`);
			void queryClient.invalidateQueries({ queryKey: ["semantic", "models"] });
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "capabilities"],
			});
		},
	});

	const ws = workerQuery.data;
	const models = modelsQuery.data?.items ?? [];

	return (
		<div className="space-y-4">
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
								disabled={workerAction.isPending}
								onClick={() => workerAction.mutate("start")}
							>
								<Play className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
								Khởi động
							</Button>
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={workerAction.isPending}
								onClick={() => workerAction.mutate("restart")}
							>
								<RotateCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
								Khởi động lại
							</Button>
							<Button
								type="button"
								size="sm"
								variant="outline"
								className="border-destructive/40 bg-destructive/10 text-red-700 hover:bg-destructive/15 dark:text-red-300"
								disabled={workerAction.isPending || !ws?.running}
								onClick={() => workerAction.mutate("stop")}
							>
								<Square className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
								Dừng Worker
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
											? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
											: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
									}
								>
									Worker:{" "}
									{ws.effective_running
										? `Đang chạy${ws.pid ? ` (PID ${ws.pid})` : ""}`
										: "Chưa chạy"}
								</Badge>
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
									Hàng đợi: Job {ws.queues.jobs_running}/{ws.queues.jobs_queued}{" "}
									· Curation {ws.queues.curation_active} · HITL{" "}
									{ws.queues.hitl_open}
								</Badge>
							</div>

							{ws.log_tail.length > 0 && (
								<div className="space-y-1">
									<p className="text-[11px] font-medium text-muted-foreground">
										Nhật ký tiến trình worker (20 dòng cuối)
									</p>
									<pre className="whitespace-pre-wrap break-words rounded-md border border-border bg-muted/40 p-2.5 font-mono text-[11px] leading-relaxed">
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
						<Badge variant="outline">
							{activeTaskQuery.data.kind}: {activeTaskQuery.data.state}
						</Badge>
					)}
				</div>
			)}

			{activeTaskQuery.data?.error && (
				<div
					role="alert"
					className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-red-700 dark:text-red-300"
				>
					Lỗi tác vụ model: {activeTaskQuery.data.error}
				</div>
			)}

			{/* Model Catalog */}
			<Card>
				<CardHeader className="pb-3">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<CardTitle className="text-sm font-semibold flex items-center gap-2">
							<HardDrive
								className="h-4 w-4 text-brand-orange"
								aria-hidden="true"
							/>
							<span>Danh mục Checkpoint AI ({models.length} mô hình)</span>
						</CardTitle>
						<div className="flex flex-wrap gap-2">
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={planMutation.isPending}
								onClick={() => planMutation.mutate()}
							>
								<CheckCircle2
									className="mr-1.5 h-3.5 w-3.5"
									aria-hidden="true"
								/>
								Dự toán VRAM &amp; Bản quyền
							</Button>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								onClick={() => void modelsQuery.refetch()}
								aria-label="Làm mới danh sách model"
							>
								<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
							</Button>
						</div>
					</div>
					{planMsg && (
						<p className="text-xs text-emerald-700 dark:text-emerald-300 pt-1">
							{planMsg}
						</p>
					)}
				</CardHeader>
				<CardContent>
					{modelsQuery.isLoading ? (
						<div className="space-y-2">
							<Skeleton className="h-12 w-full" />
							<Skeleton className="h-12 w-full" />
						</div>
					) : modelsQuery.isError ? (
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => void modelsQuery.refetch()}
						>
							Thử tải lại danh sách model
						</Button>
					) : (
						<div className="overflow-x-auto">
							<table className="w-full text-left text-xs">
								<thead className="border-b border-border text-muted-foreground">
									<tr>
										<th className="py-2 pr-3 font-medium">Model</th>
										<th className="py-2 pr-3 font-medium">Trạng thái</th>
										<th className="py-2 pr-3 font-medium hidden sm:table-cell">
											Giấy phép
										</th>
										<th className="py-2 pr-3 font-medium hidden md:table-cell">
											VRAM / Đĩa
										</th>
										<th className="py-2 pr-3 font-medium hidden lg:table-cell">
											Stage sử dụng
										</th>
										<th className="py-2 text-right font-medium">Thao tác</th>
									</tr>
								</thead>
								<tbody className="divide-y divide-border">
									{models.map((m) => {
										const isInstalled =
											m.status === "verified" || m.status === "installed";
										const isBlocked =
											m.status === "unavailable" || m.status === "excluded";
										return (
											<tr key={m.model_key}>
												<td className="py-2.5 pr-3">
													<div className="font-mono font-semibold">
														{m.model_key}
													</div>
													<div className="text-[11px] text-muted-foreground">
														{m.hf_id || "—"}
													</div>
												</td>
												<td className="py-2.5 pr-3">
													<Badge
														variant="outline"
														className={
															m.status === "verified"
																? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
																: isBlocked
																	? "border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300"
																	: ""
														}
													>
														{m.status}
													</Badge>
												</td>
												<td className="py-2.5 pr-3 hidden sm:table-cell">
													<div>{m.license}</div>
													{m.requires_noncommercial_flag && (
														<span className="text-[10px] text-amber-700 dark:text-amber-300">
															Cần bật NC
														</span>
													)}
												</td>
												<td className="py-2.5 pr-3 hidden md:table-cell">
													{m.vram_mb_fp16} MB ·{" "}
													{m.disk_mb > 0 ? `${m.disk_mb} MB` : "—"}
												</td>
												<td className="py-2.5 pr-3 hidden lg:table-cell font-mono text-[11px]">
													{m.stages.join(", ") || "—"}
												</td>
												<td className="py-2.5 text-right">
													<div className="inline-flex flex-wrap justify-end gap-1">
														{!isBlocked && !isInstalled && (
															<Button
																type="button"
																size="sm"
																variant="outline"
																disabled={installMutation.isPending}
																onClick={() => {
																	if (m.requires_noncommercial_flag) {
																		setLicenseModalModel(m);
																	} else {
																		installMutation.mutate({
																			modelKey: m.model_key,
																			ack: false,
																		});
																	}
																}}
															>
																<Download
																	className="mr-1 h-3 w-3"
																	aria-hidden="true"
																/>
																Cài đặt
															</Button>
														)}
														{isInstalled && (
															<>
																<Button
																	type="button"
																	size="sm"
																	variant="outline"
																	disabled={verifyMutation.isPending}
																	onClick={() =>
																		verifyMutation.mutate(m.model_key)
																	}
																>
																	<ShieldCheck
																		className="mr-1 h-3 w-3"
																		aria-hidden="true"
																	/>
																	Kiểm SHA
																</Button>
																<Button
																	type="button"
																	size="sm"
																	variant="outline"
																	className="border-destructive/40 bg-destructive/10 text-red-700 hover:bg-destructive/15 dark:text-red-300"
																	onClick={() => setUninstallModalModel(m)}
																	aria-label={`Gỡ bỏ ${m.model_key}`}
																>
																	<Trash2
																		className="h-3 w-3"
																		aria-hidden="true"
																	/>
																</Button>
															</>
														)}
													</div>
												</td>
											</tr>
										);
									})}
								</tbody>
							</table>
						</div>
					)}
				</CardContent>
			</Card>

			<Dialog
				open={Boolean(licenseModalModel)}
				onOpenChange={(open) => {
					if (!open) setLicenseModalModel(null);
				}}
			>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Xác nhận giấy phép phi thương mại</DialogTitle>
						<DialogDescription>
							Model <strong>{licenseModalModel?.model_key}</strong> sử dụng giấy
							phép <strong>{licenseModalModel?.license}</strong>. Bạn xác nhận
							chỉ sử dụng cho mục đích phi thương mại? (Cần bật tùy chọn NC
							trong Cài đặt hệ thống.)
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => setLicenseModalModel(null)}
						>
							Hủy
						</Button>
						<Button
							type="button"
							disabled={installMutation.isPending || !licenseModalModel}
							onClick={() => {
								if (licenseModalModel) {
									installMutation.mutate({
										modelKey: licenseModalModel.model_key,
										ack: true,
									});
								}
							}}
						>
							Tôi hiểu và Cài đặt
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			<Dialog
				open={Boolean(uninstallModalModel)}
				onOpenChange={(open) => {
					if (!open) setUninstallModalModel(null);
				}}
			>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Gỡ bỏ trọng số model cục bộ?</DialogTitle>
						<DialogDescription>
							Thư mục của <strong>{uninstallModalModel?.model_key}</strong> (
							{uninstallModalModel?.disk_mb} MB) sẽ bị xóa khỏi đĩa. Bạn có thể
							tải lại bất cứ lúc nào từ màn hình này.
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => setUninstallModalModel(null)}
						>
							Hủy
						</Button>
						<Button
							type="button"
							variant="outline"
							className="border-destructive/40 bg-destructive/10 text-red-700 hover:bg-destructive/15 dark:text-red-300"
							disabled={uninstallMutation.isPending || !uninstallModalModel}
							onClick={() => {
								if (uninstallModalModel) {
									uninstallMutation.mutate(uninstallModalModel.model_key);
								}
							}}
						>
							Xác nhận gỡ bỏ
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
};
