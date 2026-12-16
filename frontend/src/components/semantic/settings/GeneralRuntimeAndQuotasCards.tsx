import type React from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { SemanticGuiSettingsDTO } from "@/types/semantic";

interface GeneralRuntimeAndQuotasCardsProps {
	draft: SemanticGuiSettingsDTO;
	updateField: <K extends keyof SemanticGuiSettingsDTO>(
		key: K,
		value: SemanticGuiSettingsDTO[K],
	) => void;
	setNum: (
		key: keyof SemanticGuiSettingsDTO,
		raw: string,
		min?: number,
	) => void;
}

export const GeneralRuntimeAndQuotasCards: React.FC<
	GeneralRuntimeAndQuotasCardsProps
> = ({ draft, updateField, setNum }) => {
	return (
		<>
			{/* 3. Models Policy, Directories & Concurrency */}
			<Card>
				<CardHeader className="pb-3">
					<CardTitle className="text-sm font-semibold">
						3. Thư mục, Bản quyền Model &amp; Tài nguyên
					</CardTitle>
				</CardHeader>
				<CardContent className="space-y-3 text-xs">
					<div className="flex items-start gap-2 rounded-md border border-border p-2.5">
						<Checkbox
							id="cfg-allow-nc"
							checked={draft.allow_noncommercial_models}
							onCheckedChange={(c) =>
								updateField("allow_noncommercial_models", Boolean(c))
							}
						/>
						<label htmlFor="cfg-allow-nc" className="cursor-pointer">
							<span className="font-medium block">
								Cho phép model phi thương mại (NC)
							</span>
							<span className="text-muted-foreground">
								Chỉ dùng nghiên cứu cá nhân (chẳng hạn Magi v2, Depth Anything
								v2 Base/Large).
							</span>
						</label>
					</div>

					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<div className="flex items-center gap-2">
							<Checkbox
								id="cfg-cpu-slow"
								checked={draft.allow_cpu_slow}
								onCheckedChange={(c) =>
									updateField("allow_cpu_slow", Boolean(c))
								}
							/>
							<label htmlFor="cfg-cpu-slow" className="cursor-pointer">
								Cho phép chạy stage GPU trên CPU (chậm)
							</label>
						</div>

						<div className="flex items-center gap-2">
							<Checkbox
								id="cfg-auto-curate"
								checked={draft.auto_curate_on_import}
								onCheckedChange={(c) =>
									updateField("auto_curate_on_import", Boolean(c))
								}
							/>
							<label htmlFor="cfg-auto-curate" className="cursor-pointer">
								Tự tinh tuyển trang mới nhập
							</label>
						</div>
					</div>

					<div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
						<div className="space-y-1">
							<label
								htmlFor="cfg-models-dir"
								className="font-medium text-muted-foreground"
							>
								Thư mục lưu model
							</label>
							<Input
								id="cfg-models-dir"
								value={draft.models_dir}
								onChange={(e) => updateField("models_dir", e.target.value)}
							/>
						</div>
						<div className="space-y-1">
							<label
								htmlFor="cfg-lance-dir"
								className="font-medium text-muted-foreground"
							>
								Thư mục LanceDB
							</label>
							<Input
								id="cfg-lance-dir"
								value={draft.lance_dir}
								onChange={(e) => updateField("lance_dir", e.target.value)}
							/>
						</div>
						<div className="space-y-1">
							<label
								htmlFor="cfg-prefix"
								className="font-medium text-muted-foreground"
							>
								Tiền tố MinIO
							</label>
							<Input
								id="cfg-prefix"
								value={draft.artifact_prefix}
								onChange={(e) => updateField("artifact_prefix", e.target.value)}
							/>
						</div>
					</div>

					<div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
						<div className="space-y-1">
							<label
								htmlFor="cfg-gpu-conc"
								className="font-medium text-muted-foreground"
							>
								GPU đồng thời
							</label>
							<Input
								id="cfg-gpu-conc"
								type="number"
								min={1}
								max={8}
								value={draft.gpu_concurrency}
								onChange={(e) => setNum("gpu_concurrency", e.target.value, 1)}
							/>
						</div>
						<div className="space-y-1">
							<label
								htmlFor="cfg-cpu-conc"
								className="font-medium text-muted-foreground"
							>
								CPU đồng thời (0=auto)
							</label>
							<Input
								id="cfg-cpu-conc"
								type="number"
								min={0}
								max={64}
								value={draft.cpu_concurrency}
								onChange={(e) => setNum("cpu_concurrency", e.target.value, 0)}
							/>
						</div>
						<div className="space-y-1">
							<label
								htmlFor="cfg-gpu-wait"
								className="font-medium text-muted-foreground"
							>
								Chờ khóa GPU (s)
							</label>
							<Input
								id="cfg-gpu-wait"
								type="number"
								min={1}
								max={600}
								value={draft.gpu_lock_timeout_s}
								onChange={(e) =>
									setNum("gpu_lock_timeout_s", e.target.value, 1)
								}
							/>
						</div>
						<div className="space-y-1">
							<label
								htmlFor="cfg-warn-gb"
								className="font-medium text-muted-foreground"
							>
								Cảnh báo dung lượng (GB)
							</label>
							<Input
								id="cfg-warn-gb"
								type="number"
								min={1}
								max={2000}
								value={draft.artifact_warn_gb}
								onChange={(e) => setNum("artifact_warn_gb", e.target.value, 1)}
							/>
						</div>
					</div>

					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<div className="space-y-1">
							<label
								htmlFor="cfg-lease-cpu"
								className="font-medium text-muted-foreground"
							>
								Thuê tác vụ CPU (s)
							</label>
							<Input
								id="cfg-lease-cpu"
								type="number"
								min={10}
								max={3600}
								value={draft.lease_seconds_cpu}
								onChange={(e) =>
									setNum("lease_seconds_cpu", e.target.value, 10)
								}
							/>
						</div>
						<div className="space-y-1">
							<label
								htmlFor="cfg-lease-gpu"
								className="font-medium text-muted-foreground"
							>
								Thuê tác vụ GPU (s)
							</label>
							<Input
								id="cfg-lease-gpu"
								type="number"
								min={10}
								max={3600}
								value={draft.lease_seconds_gpu}
								onChange={(e) =>
									setNum("lease_seconds_gpu", e.target.value, 10)
								}
							/>
						</div>
						<div className="space-y-1">
							<label
								htmlFor="cfg-thresholds-file"
								className="font-medium text-muted-foreground"
							>
								Tệp ngưỡng tinh tuyển tùy chỉnh
							</label>
							<Input
								id="cfg-thresholds-file"
								value={draft.thresholds_file}
								onChange={(e) => updateField("thresholds_file", e.target.value)}
								placeholder="Mặc định hệ thống"
							/>
						</div>
						<div className="space-y-1">
							<label
								htmlFor="cfg-qa-policy-file"
								className="font-medium text-muted-foreground"
							>
								Tệp chính sách QA tùy chỉnh
							</label>
							<Input
								id="cfg-qa-policy-file"
								value={draft.qa_policy_file}
								onChange={(e) => updateField("qa_policy_file", e.target.value)}
								placeholder="Mặc định hệ thống"
							/>
						</div>
					</div>
				</CardContent>
			</Card>

			{/* 4. Quotas, QA Gates & TTL */}
			<Card>
				<CardHeader className="pb-3">
					<CardTitle className="text-sm font-semibold">
						4. Giới hạn Job, Hàng đợi QA &amp; Lưu trữ
					</CardTitle>
				</CardHeader>
				<CardContent className="space-y-3 text-xs">
					<div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
						<div className="space-y-1">
							<label
								htmlFor="cfg-max-job"
								className="font-medium text-muted-foreground"
							>
								Tối đa trang / Job
							</label>
							<Input
								id="cfg-max-job"
								type="number"
								min={1}
								max={50000}
								value={draft.max_pages_per_job}
								onChange={(e) => setNum("max_pages_per_job", e.target.value, 1)}
							/>
						</div>
						<div className="space-y-1">
							<label
								htmlFor="cfg-max-set"
								className="font-medium text-muted-foreground"
							>
								Tối đa trang / PageSet
							</label>
							<Input
								id="cfg-max-set"
								type="number"
								min={1}
								max={50000}
								value={draft.max_pages_per_set}
								onChange={(e) => setNum("max_pages_per_set", e.target.value, 1)}
							/>
						</div>
						<div className="space-y-1">
							<label
								htmlFor="cfg-confirm-pages"
								className="font-medium text-muted-foreground"
							>
								Ngưỡng hỏi xác nhận
							</label>
							<Input
								id="cfg-confirm-pages"
								type="number"
								min={1}
								max={50000}
								value={draft.confirm_pages}
								onChange={(e) => setNum("confirm_pages", e.target.value, 1)}
							/>
						</div>
						<div className="space-y-1">
							<label
								htmlFor="cfg-hitl-max"
								className="font-medium text-muted-foreground"
							>
								Trần HITL mở
							</label>
							<Input
								id="cfg-hitl-max"
								type="number"
								min={1}
								max={5000}
								value={draft.hitl_max_open}
								onChange={(e) => setNum("hitl_max_open", e.target.value, 1)}
							/>
						</div>
						<div className="space-y-1">
							<label
								htmlFor="cfg-staged-ttl"
								className="font-medium text-muted-foreground"
							>
								TTL nháp (phút)
							</label>
							<Input
								id="cfg-staged-ttl"
								type="number"
								min={5}
								max={10080}
								value={draft.staged_ttl_min}
								onChange={(e) => setNum("staged_ttl_min", e.target.value, 5)}
							/>
						</div>
						<div className="space-y-1">
							<label
								htmlFor="cfg-export-ttl"
								className="font-medium text-muted-foreground"
							>
								TTL gói xuất (ngày)
							</label>
							<Input
								id="cfg-export-ttl"
								type="number"
								min={1}
								max={365}
								value={draft.export_ttl_days}
								onChange={(e) => setNum("export_ttl_days", e.target.value, 1)}
							/>
						</div>
					</div>

					<div className="grid grid-cols-1 gap-2 sm:grid-cols-2 pt-1">
						<div className="flex items-center gap-2">
							<Checkbox
								id="cfg-qa-enabled"
								checked={draft.qa_enabled}
								onCheckedChange={(c) => updateField("qa_enabled", Boolean(c))}
							/>
							<label htmlFor="cfg-qa-enabled" className="cursor-pointer">
								Bật kiểm định QA &amp; HITL Gate
							</label>
						</div>
						<div className="flex items-center gap-2">
							<Checkbox
								id="cfg-psi-lock"
								checked={draft.psi_lock_enabled}
								onCheckedChange={(c) =>
									updateField("psi_lock_enabled", Boolean(c))
								}
							/>
							<label htmlFor="cfg-psi-lock" className="cursor-pointer">
								Bật tự khóa xuất bản khi PSI ≥ 0.25
							</label>
						</div>
					</div>
				</CardContent>
			</Card>
		</>
	);
};
