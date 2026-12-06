import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	AlertTriangle,
	CheckCircle2,
	KeyRound,
	RotateCcw,
	Save,
	ShieldAlert,
} from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "@/api/client";
import { semanticApi } from "@/api/semantic";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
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
							? "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
							: "border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300"
					}`}
				>
					{feedback.ok ? (
						<CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
					) : (
						<AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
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

				{/* 2. VLM & API Keys */}
				<Card>
					<CardHeader className="pb-3">
						<CardTitle className="text-sm font-semibold flex items-center gap-2">
							<KeyRound className="h-4 w-4 text-brand-orange" />
							<span>2. Cấu hình VLM &amp; API Keys</span>
						</CardTitle>
					</CardHeader>
					<CardContent className="space-y-3 text-xs">
						<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
							<div className="space-y-1">
								<label
									htmlFor="cfg-vlm-backend"
									className="font-medium text-muted-foreground"
								>
									Backend VLM mặc định
								</label>
								<Select
									value={draft.vlm_backend}
									onValueChange={(v) =>
										updateField(
											"vlm_backend",
											v as SemanticGuiSettingsDTO["vlm_backend"],
										)
									}
								>
									<SelectTrigger
										id="cfg-vlm-backend"
										aria-label="Backend VLM mặc định"
									>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="off">
											Tắt VLM (off — mặc định)
										</SelectItem>
										<SelectItem value="ollama">Ollama cục bộ</SelectItem>
										<SelectItem value="openai_compat">
											OpenAI-Compatible / vLLM
										</SelectItem>
										<SelectItem value="gemini">
											Gemini API (Đám mây ngoài)
										</SelectItem>
									</SelectContent>
								</Select>
							</div>

							<div className="space-y-1">
								<label
									htmlFor="cfg-vlm-max-pages"
									className="font-medium text-muted-foreground"
								>
									Giới hạn trang VLM / job
								</label>
								<Input
									id="cfg-vlm-max-pages"
									type="number"
									min={1}
									max={5000}
									value={draft.vlm_max_pages_per_job}
									onChange={(e) =>
										setNum("vlm_max_pages_per_job", e.target.value, 1)
									}
								/>
							</div>
						</div>

						<div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5">
							<Checkbox
								id="cfg-ext-upload"
								checked={draft.vlm_allow_external_upload}
								onCheckedChange={(c) =>
									updateField("vlm_allow_external_upload", Boolean(c))
								}
								aria-label="Cho phép upload ảnh ra VLM bên ngoài"
							/>
							<label htmlFor="cfg-ext-upload" className="cursor-pointer">
								<span className="font-semibold block text-foreground">
									Cho phép gửi ảnh sang VLM đám mây bên ngoài
								</span>
								<span className="text-foreground/80">
									Mặc định tắt để giữ ảnh truyện 100% cục bộ. Chỉ bật nếu dùng
									Gemini hoặc endpoint từ xa.
								</span>
							</label>
						</div>

						<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
							<div className="space-y-1">
								<div className="flex items-center justify-between">
									<label
										htmlFor="cfg-gemini-key"
										className="font-medium text-muted-foreground"
									>
										Gemini API Key
									</label>
									{draft.has_gemini_api_key && !clearGeminiKey ? (
										<Badge variant="secondary" className="text-[10px]">
											Đã lưu ({draft.gemini_api_key_hint})
										</Badge>
									) : (
										<Badge variant="outline" className="text-[10px]">
											Chưa đặt
										</Badge>
									)}
								</div>
								<div className="flex gap-1.5">
									<Input
										id="cfg-gemini-key"
										type="password"
										autoComplete="off"
										value={geminiKeyInput}
										onChange={(e) => {
											setGeminiKeyInput(e.target.value);
											setClearGeminiKey(false);
										}}
										placeholder={
											draft.has_gemini_api_key
												? "Nhập khóa mới để thay thế…"
												: "AIza..."
										}
									/>
									{draft.has_gemini_api_key && (
										<Button
											type="button"
											size="sm"
											variant="outline"
											onClick={() => {
												setGeminiKeyInput("");
												setClearGeminiKey((v) => !v);
											}}
										>
											{clearGeminiKey ? "Giữ lại" : "Xóa"}
										</Button>
									)}
								</div>
							</div>

							<div className="space-y-1">
								<label
									htmlFor="cfg-gemini-model"
									className="font-medium text-muted-foreground"
								>
									Tên model Gemini
								</label>
								<Input
									id="cfg-gemini-model"
									value={draft.vlm_gemini_model}
									onChange={(e) =>
										updateField("vlm_gemini_model", e.target.value)
									}
								/>
							</div>
						</div>

						<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
							<div className="space-y-1">
								<label
									htmlFor="cfg-ollama-url"
									className="font-medium text-muted-foreground"
								>
									Ollama URL (để trống = dùng chung)
								</label>
								<Input
									id="cfg-ollama-url"
									value={draft.vlm_ollama_url}
									onChange={(e) =>
										updateField("vlm_ollama_url", e.target.value)
									}
									placeholder="http://127.0.0.1:11434"
								/>
							</div>
							<div className="space-y-1">
								<label
									htmlFor="cfg-ollama-model"
									className="font-medium text-muted-foreground"
								>
									Ollama Model
								</label>
								<Input
									id="cfg-ollama-model"
									value={draft.vlm_ollama_model}
									onChange={(e) =>
										updateField("vlm_ollama_model", e.target.value)
									}
								/>
							</div>
						</div>

						<div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
							<div className="space-y-1 sm:col-span-1">
								<label
									htmlFor="cfg-openai-url"
									className="font-medium text-muted-foreground"
								>
									OpenAI-Compat URL
								</label>
								<Input
									id="cfg-openai-url"
									value={draft.vlm_openai_base_url}
									onChange={(e) =>
										updateField("vlm_openai_base_url", e.target.value)
									}
								/>
							</div>
							<div className="space-y-1 sm:col-span-1">
								<label
									htmlFor="cfg-openai-model"
									className="font-medium text-muted-foreground"
								>
									OpenAI-Compat Model
								</label>
								<Input
									id="cfg-openai-model"
									value={draft.vlm_openai_model}
									onChange={(e) =>
										updateField("vlm_openai_model", e.target.value)
									}
								/>
							</div>
							<div className="space-y-1 sm:col-span-1">
								<div className="flex items-center justify-between">
									<label
										htmlFor="cfg-openai-key"
										className="font-medium text-muted-foreground"
									>
										API Key
									</label>
									{draft.has_vlm_openai_api_key && !clearOpenaiKey && (
										<Badge variant="secondary" className="text-[10px]">
											{draft.vlm_openai_api_key_hint}
										</Badge>
									)}
								</div>
								<div className="flex gap-1.5">
									<Input
										id="cfg-openai-key"
										type="password"
										autoComplete="off"
										value={openaiKeyInput}
										onChange={(e) => {
											setOpenaiKeyInput(e.target.value);
											setClearOpenaiKey(false);
										}}
										placeholder={
											draft.has_vlm_openai_api_key ? "Giữ nguyên" : "sk-..."
										}
									/>
									{draft.has_vlm_openai_api_key && (
										<Button
											type="button"
											size="sm"
											variant="outline"
											onClick={() => {
												setOpenaiKeyInput("");
												setClearOpenaiKey((v) => !v);
											}}
										>
											{clearOpenaiKey ? "Giữ lại" : "Xóa"}
										</Button>
									)}
								</div>
							</div>
						</div>
					</CardContent>
				</Card>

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
									onChange={(e) =>
										updateField("artifact_prefix", e.target.value)
									}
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
									onChange={(e) =>
										setNum("artifact_warn_gb", e.target.value, 1)
									}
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
									onChange={(e) =>
										updateField("thresholds_file", e.target.value)
									}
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
									onChange={(e) =>
										updateField("qa_policy_file", e.target.value)
									}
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
									onChange={(e) =>
										setNum("max_pages_per_job", e.target.value, 1)
									}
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
									onChange={(e) =>
										setNum("max_pages_per_set", e.target.value, 1)
									}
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

			<Dialog open={resetDialogOpen} onOpenChange={setResetDialogOpen}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle className="flex items-center gap-2">
							<ShieldAlert className="h-4 w-4 text-amber-500" />
							<span>Khôi phục cấu hình mặc định?</span>
						</DialogTitle>
						<DialogDescription>
							Tất cả tùy chỉnh Phòng đặc trưng sẽ trở về mức mặc định an toàn
							(tắt upload VLM ngoài và chặn model phi thương mại). Khóa Gemini
							API hiện có sẽ được giữ lại.
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => setResetDialogOpen(false)}
						>
							Hủy
						</Button>
						<Button
							type="button"
							variant="outline"
							className="border-destructive/40 bg-destructive/10 text-red-700 hover:bg-destructive/15 dark:text-red-300"
							disabled={resetMutation.isPending}
							onClick={() => resetMutation.mutate()}
						>
							{resetMutation.isPending
								? "Đang khôi phục…"
								: "Xác nhận khôi phục"}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
};
