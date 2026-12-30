import {
	Cpu,
	Download,
	Layers,
	ShieldAlert,
	Sparkles,
	Zap,
} from "lucide-react";
import type React from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import type {
	CapabilitiesResponse,
	CoordMode,
	ExportFormat,
	PipelinePreset,
} from "@/types/semantic";

interface AutoPipelineExtractionSectionProps {
	capabilities: CapabilitiesResponse;
	runnableLocalCount: number;
	preset: PipelinePreset;
	onSelectPreset: (next: PipelinePreset) => void;
	customStages: string[];
	onCustomStagesChange: React.Dispatch<React.SetStateAction<string[]>>;
	customStageQuery: string;
	onCustomStageQueryChange: (q: string) => void;
	contextPolicy: "none" | "window" | "full_chapter";
	onContextPolicyChange: (v: "none" | "window" | "full_chapter") => void;
	vlmBackend: "off" | "ollama" | "openai_compat" | "gemini";
	onVlmBackendChange: (
		v: "off" | "ollama" | "openai_compat" | "gemini",
	) => void;
	externalConfirmed: boolean;
	onExternalConfirmedChange: (v: boolean) => void;
	autoBatchVlm: boolean;
	onAutoBatchVlmChange: (v: boolean) => void;
	forceExtract: boolean;
	onForceExtractChange: (v: boolean) => void;
	autoStartWorker: boolean;
	onAutoStartWorkerChange: (v: boolean) => void;
	autoExport: boolean;
	onAutoExportChange: (v: boolean) => void;
	exportFormat: ExportFormat;
	onExportFormatChange: (v: ExportFormat) => void;
	exportCoords: CoordMode;
	onExportCoordsChange: (v: CoordMode) => void;
	includeVectors: boolean;
	onIncludeVectorsChange: (v: boolean) => void;
	onOpenSettings?: () => void;
}

export const AutoPipelineExtractionSection: React.FC<
	AutoPipelineExtractionSectionProps
> = ({
	capabilities,
	runnableLocalCount,
	preset,
	onSelectPreset,
	customStages,
	onCustomStagesChange,
	customStageQuery,
	onCustomStageQueryChange,
	contextPolicy,
	onContextPolicyChange,
	vlmBackend,
	onVlmBackendChange,
	externalConfirmed,
	onExternalConfirmedChange,
	autoBatchVlm,
	onAutoBatchVlmChange,
	forceExtract,
	onForceExtractChange,
	autoStartWorker,
	onAutoStartWorkerChange,
	autoExport,
	onAutoExportChange,
	exportFormat,
	onExportFormatChange,
	exportCoords,
	onExportCoordsChange,
	includeVectors,
	onIncludeVectorsChange,
	onOpenSettings,
}) => {
	return (
		<>
			{/* 3. Phase 3 Extraction */}
			<section className="space-y-3 rounded-xl border border-border p-3.5">
				<h3 className="text-xs font-bold uppercase tracking-wide text-foreground">
					3. Cấu hình Trích xuất đặc trưng
				</h3>

				<div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
					<Button
						type="button"
						size="sm"
						variant={preset === "full_local_gpu" ? "default" : "outline"}
						onClick={() => onSelectPreset("full_local_gpu")}
						className="justify-start gap-1.5"
					>
						<Cpu className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
						<span className="truncate">
							Đầy đủ cục bộ ({runnableLocalCount})
						</span>
					</Button>
					<Button
						type="button"
						size="sm"
						variant={preset === "fast_cpu" ? "default" : "outline"}
						onClick={() => onSelectPreset("fast_cpu")}
						className="justify-start gap-1.5"
					>
						<Zap className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
						<span className="truncate">Nhanh (CPU)</span>
					</Button>
					<Button
						type="button"
						size="sm"
						variant={preset === "bundle_only" ? "default" : "outline"}
						onClick={() => onSelectPreset("bundle_only")}
						className="justify-start gap-1.5"
					>
						<Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
						<span className="truncate">Chỉ Bundle</span>
					</Button>
					<Button
						type="button"
						size="sm"
						variant={preset === "full_with_vlm" ? "default" : "outline"}
						onClick={() => onSelectPreset("full_with_vlm")}
						className="justify-start gap-1.5"
					>
						<Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
						<span className="truncate">Đầy đủ + VLM</span>
					</Button>
					<Button
						type="button"
						size="sm"
						variant={preset === "custom" ? "default" : "outline"}
						onClick={() => onSelectPreset("custom")}
						className="justify-start"
					>
						Tùy chỉnh stage…
					</Button>
				</div>

				{preset === "custom" && (
					<div className="space-y-2 rounded-lg border border-border p-2.5">
						<Input
							value={customStageQuery}
							onChange={(e) => onCustomStageQueryChange(e.target.value)}
							placeholder="Tìm nhanh stage (VD: vis., txt.ocr)…"
							aria-label="Tìm nhanh stage tùy chỉnh"
							className="h-8 text-xs"
						/>
						<ScrollArea className="h-56">
							<div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-3">
								{capabilities.stages
									.filter((s) => {
										if (
											!(s.status === "ready" || s.status === "degraded") ||
											s.key.startsWith("cur.")
										) {
											return false;
										}
										const q = customStageQuery.trim().toLowerCase();
										if (!q) return true;
										return (
											s.key.toLowerCase().includes(q) ||
											s.title.toLowerCase().includes(q)
										);
									})
									.map((s) => {
										const checked = customStages.includes(s.key);
										const sid = `pipe-stage-${s.key}`;
										return (
											<div
												key={s.key}
												className="flex items-center gap-2 rounded border border-border px-2 py-1"
											>
												<Checkbox
													id={sid}
													checked={checked}
													onCheckedChange={(c) => {
														onCustomStagesChange((prev) =>
															c === true
																? prev.includes(s.key)
																	? prev
																	: [...prev, s.key]
																: prev.filter((x) => x !== s.key),
														);
													}}
												/>
												<label
													htmlFor={sid}
													className="font-mono text-xs truncate cursor-pointer"
												>
													{s.key}
												</label>
											</div>
										);
									})}
							</div>
						</ScrollArea>
					</div>
				)}

				<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
					<div className="space-y-1">
						<span className="font-medium text-foreground/85">
							Chính sách ngữ cảnh
						</span>
						<Select
							value={contextPolicy}
							onValueChange={(v) =>
								onContextPolicyChange(v as "none" | "window" | "full_chapter")
							}
						>
							<SelectTrigger
								aria-label="Chính sách ngữ cảnh Auto-Pipeline"
								className="w-full min-w-0"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="none">Độc lập trang (none)</SelectItem>
								<SelectItem value="window">Cửa sổ lân cận (window)</SelectItem>
								<SelectItem value="full_chapter">
									Toàn chương (full_chapter)
								</SelectItem>
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-1">
						<span className="font-medium text-foreground/85">Backend VLM</span>
						<Select
							value={vlmBackend}
							onValueChange={(v) =>
								onVlmBackendChange(
									v as "off" | "ollama" | "openai_compat" | "gemini",
								)
							}
						>
							<SelectTrigger
								aria-label="Backend VLM Auto-Pipeline"
								className="w-full min-w-0"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="off">Tắt VLM (off — $0 API)</SelectItem>
								<SelectItem value="ollama">Ollama cục bộ</SelectItem>
								<SelectItem value="openai_compat">
									OpenAI-Compatible / vLLM
								</SelectItem>
								<SelectItem value="gemini">
									Gemini API ngoài (cần xác nhận)
								</SelectItem>
							</SelectContent>
						</Select>
					</div>
				</div>

				{vlmBackend === "gemini" && (
					<div
						role="alert"
						className="rounded-lg border border-warning-border bg-warning-subtle p-3 space-y-2 text-xs"
					>
						<div className="flex items-center justify-between gap-2">
							<span className="flex items-center gap-1.5 font-semibold text-foreground">
								<ShieldAlert
									className="h-4 w-4 text-warning-foreground shrink-0"
									aria-hidden="true"
								/>
								Xác nhận gửi ảnh sang Gemini API ngoài
							</span>
							{!capabilities.policy.external_vlm_allowed && onOpenSettings && (
								<Button
									type="button"
									size="sm"
									variant="outline"
									onClick={onOpenSettings}
								>
									Mở Tab 8 bật quyền VLM ngoài
								</Button>
							)}
						</div>
						<div className="flex items-center gap-2">
							<Checkbox
								id="pipe-ext-confirm"
								checked={externalConfirmed}
								onCheckedChange={(c) => onExternalConfirmedChange(c === true)}
							/>
							<label
								htmlFor="pipe-ext-confirm"
								className="cursor-pointer font-medium text-foreground"
							>
								Tôi hiểu và xác nhận cho phép gửi ảnh sang Gemini API
							</label>
						</div>
						<div className="flex items-center gap-2">
							<Checkbox
								id="pipe-auto-batch"
								checked={autoBatchVlm}
								onCheckedChange={(c) => onAutoBatchVlmChange(c === true)}
							/>
							<label
								htmlFor="pipe-auto-batch"
								className="cursor-pointer text-foreground/85"
							>
								Tự chia thành nhiều lô nhỏ theo giới hạn VLM mỗi job
							</label>
						</div>
					</div>
				)}

				<div className="flex flex-wrap gap-4">
					<div className="flex items-center gap-2">
						<Checkbox
							id="pipe-force-extract"
							checked={forceExtract}
							onCheckedChange={(c) => onForceExtractChange(c === true)}
						/>
						<label
							htmlFor="pipe-force-extract"
							className="cursor-pointer text-foreground/85"
						>
							Buộc tính lại đặc trưng (bỏ qua cache)
						</label>
					</div>
					<div className="flex items-center gap-2">
						<Checkbox
							id="pipe-auto-worker"
							checked={autoStartWorker}
							onCheckedChange={(c) => onAutoStartWorkerChange(c === true)}
						/>
						<label
							htmlFor="pipe-auto-worker"
							className="cursor-pointer text-foreground/85"
						>
							Tự bật tiến trình Worker nền nếu đang tắt
						</label>
					</div>
				</div>
			</section>

			{/* 4. Phase 4 Auto-Export */}
			<section className="space-y-3 rounded-xl border border-border p-3.5">
				<div className="flex items-center gap-2">
					<Checkbox
						id="pipe-auto-export"
						checked={autoExport}
						onCheckedChange={(c) => onAutoExportChange(c === true)}
					/>
					<label
						htmlFor="pipe-auto-export"
						className="cursor-pointer font-bold uppercase tracking-wide text-foreground flex items-center gap-1.5"
					>
						<Download className="h-3.5 w-3.5" aria-hidden="true" />
						<span>4. Tự động xuất gói dữ liệu sau khi trích xuất</span>
					</label>
				</div>

				{autoExport && (
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 pt-1">
						<div className="space-y-1">
							<span className="font-medium text-foreground/85">
								Định dạng xuất
							</span>
							<Select
								value={exportFormat}
								onValueChange={(v) => onExportFormatChange(v as ExportFormat)}
							>
								<SelectTrigger
									aria-label="Định dạng xuất tự động"
									className="w-full min-w-0"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="jsonl">JSONL + manifest.json</SelectItem>
									<SelectItem value="jsonl+npy">
										JSONL + NPY (kèm tensor)
									</SelectItem>
									<SelectItem value="parquet">Parquet (Snappy)</SelectItem>
									<SelectItem value="audit_pdf">
										Gói kiểm định AI (PDF + JSONL + DQ + ZIP)
									</SelectItem>
								</SelectContent>
							</Select>
						</div>

						<div className="space-y-1">
							<span className="font-medium text-foreground/85">Hệ tọa độ</span>
							<Select
								value={exportCoords}
								onValueChange={(v) => onExportCoordsChange(v as CoordMode)}
							>
								<SelectTrigger aria-label="Hệ tọa độ xuất tự động">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="normalized">
										Chuẩn hóa [0..1] (normalized)
									</SelectItem>
									<SelectItem value="pixel">Pixel gốc</SelectItem>
									<SelectItem value="lmm_1000">LMM [0..1000]</SelectItem>
								</SelectContent>
							</Select>
						</div>

						<div className="sm:col-span-2 flex items-center gap-2">
							<Checkbox
								id="pipe-export-vec"
								checked={includeVectors}
								onCheckedChange={(c) => onIncludeVectorsChange(c === true)}
							/>
							<label
								htmlFor="pipe-export-vec"
								className="cursor-pointer text-foreground/85"
							>
								Bao gồm vector nhúng vào gói xuất
							</label>
						</div>
					</div>
				)}
			</section>
		</>
	);
};
