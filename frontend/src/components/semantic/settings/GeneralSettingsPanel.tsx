import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, RotateCcw, Save } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "@/api/client";
import { semanticApi } from "@/api/semantic";
import { ConfirmActionDialog } from "@/components/semantic/ConfirmActionDialog";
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
import { Skeleton } from "@/components/ui/skeleton";
import type {
	SemanticGuiSettingsDTO,
	SemanticGuiSettingsUpdatePayload,
} from "@/types/semantic";
import { GeneralRuntimeAndQuotasCards } from "./GeneralRuntimeAndQuotasCards";
import { GeneralVlmSettingsCard } from "./GeneralVlmSettingsCard";

export const GeneralSettingsPanel: React.FC = () => {
	const queryClient = useQueryClient();
	const settingsQuery = useQuery({
		queryKey: ["semantic", "gui-settings"],
		queryFn: semanticApi.getGuiSettings,
	});

	const [draft, setDraft] = useState<SemanticGuiSettingsDTO | null>(null);
	const [geminiKeyInput, setGeminiKeyInput] = useState("");
	const [clearGeminiKey, setClearGeminiKey] = useState(false);
	const [openaiKeyInput, setOpenaiKeyInput] = useState("");
	const [clearOpenaiKey, setClearOpenaiKey] = useState(false);
	const [persistToEnv, setPersistToEnv] = useState(true);
	const [resetDialogOpen, setResetDialogOpen] = useState(false);
	const [feedback, setFeedback] = useState<{
		ok: boolean;
		msg: string;
	} | null>(null);

	useEffect(() => {
		if (settingsQuery.data) {
			setDraft(settingsQuery.data);
			setGeminiKeyInput("");
			setClearGeminiKey(false);
			setOpenaiKeyInput("");
			setClearOpenaiKey(false);
		}
	}, [settingsQuery.data]);

	const saveMutation = useMutation({
		mutationFn: async () => {
			if (!draft) throw new Error("Chưa có dữ liệu cấu hình.");
			const payload: SemanticGuiSettingsUpdatePayload = {
				enabled: draft.enabled,
				profile: draft.profile,
				runtime_python_path: draft.runtime_python_path,
				runtime_keep_warm: draft.runtime_keep_warm,
				runtime_idle_ttl_s: draft.runtime_idle_ttl_s,
				auto_start_worker: draft.auto_start_worker,
				models_dir: draft.models_dir,
				lance_dir: draft.lance_dir,
				artifact_prefix: draft.artifact_prefix,
				allow_noncommercial_models: draft.allow_noncommercial_models,
				allow_cpu_slow: draft.allow_cpu_slow,
				vlm_backend: draft.vlm_backend,
				vlm_allow_external_upload: draft.vlm_allow_external_upload,
				vlm_max_pages_per_job: draft.vlm_max_pages_per_job,
				vlm_gemini_model: draft.vlm_gemini_model,
				vlm_ollama_url: draft.vlm_ollama_url,
				vlm_ollama_model: draft.vlm_ollama_model,
				vlm_openai_base_url: draft.vlm_openai_base_url,
				vlm_openai_model: draft.vlm_openai_model,
				max_pages_per_job: draft.max_pages_per_job,
				max_pages_per_set: draft.max_pages_per_set,
				confirm_pages: draft.confirm_pages,
				gpu_concurrency: draft.gpu_concurrency,
				gpu_lock_timeout_s: draft.gpu_lock_timeout_s,
				cpu_concurrency: draft.cpu_concurrency,
				respect_translation_gpu: draft.respect_translation_gpu,
				lease_seconds_cpu: draft.lease_seconds_cpu,
				lease_seconds_gpu: draft.lease_seconds_gpu,
				staged_ttl_min: draft.staged_ttl_min,
				artifact_warn_gb: draft.artifact_warn_gb,
				auto_curate_on_import: draft.auto_curate_on_import,
				hitl_max_open: draft.hitl_max_open,
				thresholds_file: draft.thresholds_file,
				qa_policy_file: draft.qa_policy_file,
				export_ttl_days: draft.export_ttl_days,
				qa_enabled: draft.qa_enabled,
				psi_lock_enabled: draft.psi_lock_enabled,
				persist_to_env: persistToEnv,
			};
			if (clearGeminiKey) {
				payload.gemini_api_key = "";
			} else if (geminiKeyInput.trim()) {
				payload.gemini_api_key = geminiKeyInput.trim();
			}
			if (clearOpenaiKey) {
				payload.vlm_openai_api_key = "";
			} else if (openaiKeyInput.trim()) {
				payload.vlm_openai_api_key = openaiKeyInput.trim();
			}
			return semanticApi.updateGuiSettings(payload);
		},
		onSuccess: (updated) => {
			setDraft(updated);
			setGeminiKeyInput("");
			setClearGeminiKey(false);
			setOpenaiKeyInput("");
			setClearOpenaiKey(false);
			setFeedback({
				ok: true,
				msg: persistToEnv
					? "Đã lưu cấu hình, áp dụng ngay và đồng bộ tệp .env."
					: "Đã lưu cấu hình và áp dụng ngay trong phiên hiện tại.",
			});
			void queryClient.invalidateQueries({ queryKey: ["semantic"] });
		},
		onError: (err) => {
			setFeedback({
				ok: false,
				msg: apiErrorMessage(err, "Không thể lưu cấu hình hệ thống."),
			});
		},
	});

	const resetMutation = useMutation({
		mutationFn: () =>
			semanticApi.resetGuiSettings({ persist_to_env: persistToEnv }),
		onSuccess: (restored) => {
			setDraft(restored);
			setResetDialogOpen(false);
			setFeedback({
				ok: true,
				msg: "Đã khôi phục toàn bộ cấu hình Phòng đặc trưng về mặc định an toàn.",
			});
			void queryClient.invalidateQueries({ queryKey: ["semantic"] });
		},
		onError: (err) => {
			setResetDialogOpen(false);
			setFeedback({
				ok: false,
				msg: apiErrorMessage(err, "Không thể khôi phục mặc định."),
			});
		},
	});

	if (settingsQuery.isLoading || !draft) {
		return (
			<div className="space-y-4">
				<Skeleton className="h-32 w-full" />
				<Skeleton className="h-48 w-full" />
			</div>
		);
	}

	if (settingsQuery.isError) {
		return (
			<Card>
				<CardContent className="p-6 flex flex-wrap items-center justify-between gap-3">
					<p className="text-sm text-destructive">
						Không thể tải cấu hình hệ thống Phòng đặc trưng.
					</p>
					<Button
						type="button"
						variant="outline"
						onClick={() => void settingsQuery.refetch()}
					>
						Thử lại
					</Button>
				</CardContent>
			</Card>
		);
	}

	const updateField = <K extends keyof SemanticGuiSettingsDTO>(
		key: K,
		value: SemanticGuiSettingsDTO[K],
	) => {
		setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
		setFeedback(null);
	};

	const setNum = (key: keyof SemanticGuiSettingsDTO, raw: string, min = 0) => {
		const n = Number(raw);
		if (!Number.isNaN(n)) {
			updateField(key, Math.max(min, n) as never);
		}
	};

	return (
		<div className="space-y-4">
			{feedback && (
				<div
					role="status"
					className={`flex items-center gap-2 rounded-lg border p-3 text-xs ${
						feedback.ok
							? "border-success-border bg-success-subtle text-success-foreground"
							: "border-destructive/40 bg-destructive/10 text-destructive-foreground"
					}`}
				>
					{feedback.ok ? (
						<CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
					) : (
						<RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
					)}
					<span>{feedback.msg}</span>
				</div>
			)}

			<div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
				{/* 1. Core Activation & Hardware Profile */}
				<Card>
					<CardHeader className="pb-3">
						<CardTitle className="text-sm font-semibold">
							1. Kích hoạt &amp; Phần cứng / Worker
						</CardTitle>
					</CardHeader>
					<CardContent className="space-y-3 text-xs">
						<div className="flex items-center justify-between gap-2 rounded-md border border-border p-2.5">
							<div>
								<label
									htmlFor="cfg-enabled"
									className="font-medium cursor-pointer"
								>
									Bật Phòng đặc trưng ngữ nghĩa
								</label>
								<p className="text-muted-foreground">
									Hiển thị mục điều hướng và mở toàn bộ API/Tab trích xuất.
								</p>
							</div>
							<Checkbox
								id="cfg-enabled"
								checked={draft.enabled}
								onCheckedChange={(c) => updateField("enabled", Boolean(c))}
								aria-label="Bật Phòng đặc trưng ngữ nghĩa"
							/>
						</div>

						<div className="flex items-center justify-between gap-2 rounded-md border border-border p-2.5">
							<div>
								<label
									htmlFor="cfg-auto-worker"
									className="font-medium cursor-pointer"
								>
									Tự động khởi chạy Worker khi mở hệ thống
								</label>
								<p className="text-muted-foreground">
									Tự bật nền worker <code>arq:semantic</code> cùng backend.
								</p>
							</div>
							<Checkbox
								id="cfg-auto-worker"
								checked={draft.auto_start_worker}
								onCheckedChange={(c) =>
									updateField("auto_start_worker", Boolean(c))
								}
								aria-label="Tự động khởi chạy Worker"
							/>
						</div>

						<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
							<div className="space-y-1">
								<label
									htmlFor="cfg-profile"
									className="font-medium text-muted-foreground"
								>
									Hồ sơ phần cứng
								</label>
								<Select
									value={draft.profile}
									onValueChange={(v) =>
										updateField(
											"profile",
											v as SemanticGuiSettingsDTO["profile"],
										)
									}
								>
									<SelectTrigger
										id="cfg-profile"
										aria-label="Hồ sơ phần cứng Semantic"
									>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="auto">Tự động dò (auto)</SelectItem>
										<SelectItem value="cpu">Chỉ CPU (cpu)</SelectItem>
										<SelectItem value="gpu6">GPU 6GB VRAM (gpu6)</SelectItem>
										<SelectItem value="gpu12">GPU 12GB VRAM (gpu12)</SelectItem>
										<SelectItem value="gpu24">GPU 24GB VRAM (gpu24)</SelectItem>
										<SelectItem value="external_or_gpu24">
											VLM ngoài / GPU 24GB
										</SelectItem>
									</SelectContent>
								</Select>
							</div>

							<div className="space-y-1">
								<label
									htmlFor="cfg-idle-ttl"
									className="font-medium text-muted-foreground"
								>
									Thời gian giữ ấm runtime (giây)
								</label>
								<Input
									id="cfg-idle-ttl"
									type="number"
									min={5}
									max={3600}
									value={draft.runtime_idle_ttl_s}
									onChange={(e) =>
										setNum("runtime_idle_ttl_s", e.target.value, 5)
									}
								/>
							</div>
						</div>

						<div className="grid grid-cols-1 gap-2 sm:grid-cols-2 pt-1">
							<div className="flex items-center gap-2">
								<Checkbox
									id="cfg-keep-warm"
									checked={draft.runtime_keep_warm}
									onCheckedChange={(c) =>
										updateField("runtime_keep_warm", Boolean(c))
									}
								/>
								<label htmlFor="cfg-keep-warm" className="cursor-pointer">
									Giữ tiến trình model ấm (sf-runtime/2)
								</label>
							</div>

							<div className="flex items-center gap-2">
								<Checkbox
									id="cfg-respect-trans-gpu"
									checked={draft.respect_translation_gpu}
									onCheckedChange={(c) =>
										updateField("respect_translation_gpu", Boolean(c))
									}
								/>
								<label
									htmlFor="cfg-respect-trans-gpu"
									className="cursor-pointer"
								>
									Ưu tiên GPU cho Translation Studio
								</label>
							</div>
						</div>

						<div className="space-y-1">
							<label
								htmlFor="cfg-runtime-py"
								className="font-medium text-muted-foreground"
							>
								Đường dẫn Python Runtime tùy chỉnh (để trống = tự động)
							</label>
							<Input
								id="cfg-runtime-py"
								value={draft.runtime_python_path}
								onChange={(e) =>
									updateField("runtime_python_path", e.target.value)
								}
								placeholder="Tự động dùng services/semantic-runtime/.venv"
							/>
						</div>
					</CardContent>
				</Card>

				<GeneralVlmSettingsCard
					draft={draft}
					geminiKeyInput={geminiKeyInput}
					clearGeminiKey={clearGeminiKey}
					openaiKeyInput={openaiKeyInput}
					clearOpenaiKey={clearOpenaiKey}
					updateField={updateField}
					setNum={setNum}
					onGeminiKeyInputChange={(val) => {
						setGeminiKeyInput(val);
						setClearGeminiKey(false);
					}}
					onToggleClearGeminiKey={() => {
						setGeminiKeyInput("");
						setClearGeminiKey((v) => !v);
					}}
					onOpenaiKeyInputChange={(val) => {
						setOpenaiKeyInput(val);
						setClearOpenaiKey(false);
					}}
					onToggleClearOpenaiKey={() => {
						setOpenaiKeyInput("");
						setClearOpenaiKey((v) => !v);
					}}
				/>

				<GeneralRuntimeAndQuotasCards
					draft={draft}
					updateField={updateField}
					setNum={setNum}
				/>
			</div>

			{/* Save Bar */}
			<Card>
				<CardContent className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
					<div className="flex items-center gap-2">
						<Checkbox
							id="cfg-persist-env"
							checked={persistToEnv}
							onCheckedChange={(c) => setPersistToEnv(Boolean(c))}
						/>
						<label htmlFor="cfg-persist-env" className="cursor-pointer">
							Ghi đồng bộ xuống tệp cấu hình <code>.env</code> (giữ lại sau khi
							khởi động lại server)
						</label>
					</div>
					<div className="flex flex-wrap gap-2">
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={saveMutation.isPending || resetMutation.isPending}
							onClick={() => setResetDialogOpen(true)}
						>
							<RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							Khôi phục mặc định
						</Button>
						<Button
							type="button"
							size="sm"
							disabled={saveMutation.isPending || resetMutation.isPending}
							onClick={() => saveMutation.mutate()}
						>
							<Save className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							{saveMutation.isPending ? "Đang lưu…" : "Lưu cấu hình"}
						</Button>
					</div>
				</CardContent>
			</Card>

			<ConfirmActionDialog
				open={resetDialogOpen}
				onOpenChange={setResetDialogOpen}
				title="Khôi phục cấu hình mặc định?"
				description="Tất cả tùy chỉnh Phòng đặc trưng sẽ trở về mức mặc định an toàn (tắt upload VLM ngoài và chặn model phi thương mại). Khóa Gemini API hiện có sẽ được giữ lại."
				confirmLabel={
					resetMutation.isPending ? "Đang khôi phục…" : "Xác nhận khôi phục"
				}
				destructive
				isPending={resetMutation.isPending}
				onConfirm={() => resetMutation.mutate()}
			/>
		</div>
	);
};
