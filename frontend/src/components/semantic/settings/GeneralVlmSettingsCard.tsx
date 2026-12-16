import { KeyRound } from "lucide-react";
import type React from "react";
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
import type { SemanticGuiSettingsDTO } from "@/types/semantic";

interface GeneralVlmSettingsCardProps {
	draft: SemanticGuiSettingsDTO;
	geminiKeyInput: string;
	clearGeminiKey: boolean;
	openaiKeyInput: string;
	clearOpenaiKey: boolean;
	updateField: <K extends keyof SemanticGuiSettingsDTO>(
		key: K,
		value: SemanticGuiSettingsDTO[K],
	) => void;
	setNum: (
		key: keyof SemanticGuiSettingsDTO,
		raw: string,
		min?: number,
	) => void;
	onGeminiKeyInputChange: (val: string) => void;
	onToggleClearGeminiKey: () => void;
	onOpenaiKeyInputChange: (val: string) => void;
	onToggleClearOpenaiKey: () => void;
}

export const GeneralVlmSettingsCard: React.FC<GeneralVlmSettingsCardProps> = ({
	draft,
	geminiKeyInput,
	clearGeminiKey,
	openaiKeyInput,
	clearOpenaiKey,
	updateField,
	setNum,
	onGeminiKeyInputChange,
	onToggleClearGeminiKey,
	onOpenaiKeyInputChange,
	onToggleClearOpenaiKey,
}) => {
	return (
		<Card>
			<CardHeader className="pb-3">
				<CardTitle className="text-sm font-semibold flex items-center gap-2">
					<KeyRound className="h-4 w-4 text-brand-orange" aria-hidden="true" />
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
								<SelectItem value="off">Tắt VLM (off — mặc định)</SelectItem>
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

				<div className="flex items-start gap-2 rounded-md border border-warning-border bg-warning-subtle p-2.5">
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
								<Badge variant="secondary" className="text-xs">
									Đã lưu ({draft.gemini_api_key_hint})
								</Badge>
							) : (
								<Badge variant="outline" className="text-xs">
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
								onChange={(e) => onGeminiKeyInputChange(e.target.value)}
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
									onClick={onToggleClearGeminiKey}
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
							onChange={(e) => updateField("vlm_gemini_model", e.target.value)}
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
							onChange={(e) => updateField("vlm_ollama_url", e.target.value)}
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
							onChange={(e) => updateField("vlm_ollama_model", e.target.value)}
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
							onChange={(e) => updateField("vlm_openai_model", e.target.value)}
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
								<Badge variant="secondary" className="text-xs">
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
								onChange={(e) => onOpenaiKeyInputChange(e.target.value)}
								placeholder={
									draft.has_vlm_openai_api_key ? "Giữ nguyên" : "sk-..."
								}
							/>
							{draft.has_vlm_openai_api_key && (
								<Button
									type="button"
									size="sm"
									variant="outline"
									onClick={onToggleClearOpenaiKey}
								>
									{clearOpenaiKey ? "Giữ lại" : "Xóa"}
								</Button>
							)}
						</div>
					</div>
				</div>
			</CardContent>
		</Card>
	);
};
