import {
	CheckCircle2,
	Download,
	HardDrive,
	RefreshCw,
	ShieldCheck,
	Trash2,
} from "lucide-react";
import type React from "react";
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

interface ModelCatalogSectionProps {
	models: SemanticModelCatalogItemDTO[];
	isLoading: boolean;
	isError: boolean;
	planMsg: string | null;
	planPending: boolean;
	installPending: boolean;
	verifyPending: boolean;
	licenseModalModel: SemanticModelCatalogItemDTO | null;
	onCloseLicenseModal: () => void;
	onOpenLicenseModal: (model: SemanticModelCatalogItemDTO) => void;
	onPlanModels: () => void;
	onRefetchModels: () => void;
	onInstallModel: (modelKey: string, ack: boolean) => void;
	onVerifyModel: (modelKey: string) => void;
	onRequestUninstall: (model: SemanticModelCatalogItemDTO) => void;
}

export const ModelCatalogSection: React.FC<ModelCatalogSectionProps> = ({
	models,
	isLoading,
	isError,
	planMsg,
	planPending,
	installPending,
	verifyPending,
	licenseModalModel,
	onCloseLicenseModal,
	onOpenLicenseModal,
	onPlanModels,
	onRefetchModels,
	onInstallModel,
	onVerifyModel,
	onRequestUninstall,
}) => {
	return (
		<>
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
								disabled={planPending}
								onClick={onPlanModels}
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
								onClick={onRefetchModels}
								aria-label="Làm mới danh sách model"
							>
								<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
							</Button>
						</div>
					</div>
					{planMsg && (
						<p className="text-xs text-success-foreground pt-1">{planMsg}</p>
					)}
				</CardHeader>
				<CardContent>
					{isLoading ? (
						<div className="space-y-2">
							<Skeleton className="h-12 w-full" />
							<Skeleton className="h-12 w-full" />
						</div>
					) : isError ? (
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={onRefetchModels}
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
													<div className="text-xs text-muted-foreground">
														{m.hf_id || "—"}
													</div>
												</td>
												<td className="py-2.5 pr-3">
													<Badge
														variant="outline"
														className={
															m.status === "verified"
																? "border-success-border bg-success-subtle text-success-foreground"
																: isBlocked
																	? "border-destructive/40 bg-destructive/10 text-destructive-foreground"
																	: ""
														}
													>
														{m.status}
													</Badge>
												</td>
												<td className="py-2.5 pr-3 hidden sm:table-cell">
													<div>{m.license}</div>
													{m.requires_noncommercial_flag && (
														<span className="text-xs text-warning-foreground">
															Cần bật NC
														</span>
													)}
												</td>
												<td className="py-2.5 pr-3 hidden md:table-cell">
													{m.vram_mb_fp16} MB ·{" "}
													{m.disk_mb > 0 ? `${m.disk_mb} MB` : "—"}
												</td>
												<td className="py-2.5 pr-3 hidden lg:table-cell font-mono text-xs">
													{m.stages.join(", ") || "—"}
												</td>
												<td className="py-2.5 text-right">
													<div className="inline-flex flex-wrap justify-end gap-1">
														{!isBlocked && !isInstalled && (
															<Button
																type="button"
																size="sm"
																variant="outline"
																disabled={installPending}
																onClick={() => {
																	if (m.requires_noncommercial_flag) {
																		onOpenLicenseModal(m);
																	} else {
																		onInstallModel(m.model_key, false);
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
																	disabled={verifyPending}
																	onClick={() => onVerifyModel(m.model_key)}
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
																	className="border-destructive/40 bg-destructive/10 text-destructive-foreground hover:bg-destructive/15"
																	onClick={() => onRequestUninstall(m)}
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
					if (!open) onCloseLicenseModal();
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
							onClick={onCloseLicenseModal}
						>
							Hủy
						</Button>
						<Button
							type="button"
							disabled={installPending || !licenseModalModel}
							onClick={() => {
								if (licenseModalModel) {
									onInstallModel(licenseModalModel.model_key, true);
								}
							}}
						>
							Tôi hiểu và Cài đặt
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
};
