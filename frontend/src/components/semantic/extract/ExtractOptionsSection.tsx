import { ShieldAlert } from "lucide-react";
import type React from "react";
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
import type { PageSetDTO } from "@/types/semantic";

interface ExtractOptionsSectionProps {
	sets: PageSetDTO[];
	hasBasket: boolean;
	sourceMode: "set" | "basket";
	onSourceModeChange: (mode: "set" | "basket") => void;
	selectedSetId: string;
	onSelectedSetIdChange: (id: string) => void;
	jobName: string;
	onJobNameChange: (name: string) => void;
	contextPolicy: "none" | "window" | "full_chapter";
	onContextPolicyChange: (policy: "none" | "window" | "full_chapter") => void;
	vlmBackend: "off" | "ollama" | "openai_compat" | "gemini";
	onVlmBackendChange: (
		backend: "off" | "ollama" | "openai_compat" | "gemini",
	) => void;
	forceRecompute: boolean;
	onForceRecomputeChange: (checked: boolean) => void;
	includeReview: boolean;
	onIncludeReviewChange: (checked: boolean) => void;
	externalConfirmed: boolean;
	onExternalConfirmedChange: (checked: boolean) => void;
}

export const ExtractOptionsSection: React.FC<ExtractOptionsSectionProps> = ({
	sets,
	hasBasket,
	sourceMode,
	onSourceModeChange,
	selectedSetId,
	onSelectedSetIdChange,
	jobName,
	onJobNameChange,
	contextPolicy,
	onContextPolicyChange,
	vlmBackend,
	onVlmBackendChange,
	forceRecompute,
	onForceRecomputeChange,
	includeReview,
	onIncludeReviewChange,
	externalConfirmed,
	onExternalConfirmedChange,
}) => {
	return (
		<div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
			<Card>
				<CardHeader className="pb-3">
					<CardTitle className="text-base">1. Nguồn trang đầu vào</CardTitle>
				</CardHeader>
				<CardContent className="space-y-4">
					<div className="flex flex-wrap gap-2">
						<Button
							type="button"
							size="sm"
							variant={sourceMode === "set" ? "default" : "outline"}
							disabled={sets.length === 0}
							onClick={() => onSourceModeChange("set")}
						>
							Từ Tập trang đã lưu ({sets.length})
						</Button>
						<Button
							type="button"
							size="sm"
							variant={sourceMode === "basket" ? "default" : "outline"}
							disabled={!hasBasket}
							onClick={() => onSourceModeChange("basket")}
						>
							Từ Giỏ chọn hiện tại
						</Button>
					</div>

					{sourceMode === "set" && sets.length > 0 && (
						<div className="space-y-1.5">
							<span className="text-xs font-medium text-muted-foreground">
								Chọn tập trang
							</span>
							<Select
								value={selectedSetId || sets[0].set_id}
								onValueChange={onSelectedSetIdChange}
							>
								<SelectTrigger aria-label="Chọn tập trang nguồn">
									<SelectValue placeholder="Chọn tập trang" />
								</SelectTrigger>
								<SelectContent>
									{sets.map((s) => (
										<SelectItem key={s.set_id} value={s.set_id}>
											{s.name} ({s.counts.eligible ?? s.counts.total ?? 0} trang
											hợp lệ)
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
					)}

					<div className="space-y-1.5">
						<label
							htmlFor="semantic-job-name"
							className="text-xs font-medium text-muted-foreground"
						>
							Tên job trích xuất
						</label>
						<Input
							id="semantic-job-name"
							value={jobName}
							onChange={(e) => onJobNameChange(e.target.value)}
							placeholder="Nhập tên job dễ nhớ..."
						/>
					</div>
				</CardContent>
			</Card>

			<Card>
				<CardHeader className="pb-3">
					<CardTitle className="text-base">
						2. Tùy chọn điều phối &amp; Riêng tư
					</CardTitle>
				</CardHeader>
				<CardContent className="space-y-3">
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<div className="space-y-1">
							<span className="text-xs font-medium text-muted-foreground">
								Chính sách ngữ cảnh
							</span>
							<Select
								value={contextPolicy}
								onValueChange={(v) =>
									onContextPolicyChange(v as "none" | "window" | "full_chapter")
								}
							>
								<SelectTrigger aria-label="Chính sách ngữ cảnh">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="none">
										Độc lập từng trang (none)
									</SelectItem>
									<SelectItem value="window">
										Cửa sổ lân cận (window)
									</SelectItem>
									<SelectItem value="full_chapter">
										Toàn chương (full_chapter)
									</SelectItem>
								</SelectContent>
							</Select>
						</div>

						<div className="space-y-1">
							<span className="text-xs font-medium text-muted-foreground">
								Backend VLM (tùy chọn)
							</span>
							<Select
								value={vlmBackend}
								onValueChange={(v) =>
									onVlmBackendChange(
										v as "off" | "ollama" | "openai_compat" | "gemini",
									)
								}
							>
								<SelectTrigger aria-label="Chọn Backend VLM">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="off">Tắt VLM (off — mặc định)</SelectItem>
									<SelectItem value="ollama">
										Ollama cục bộ (thử nghiệm)
									</SelectItem>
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

					<div className="flex flex-wrap gap-4 pt-1">
						<div className="flex items-center gap-2 text-sm">
							<Checkbox
								id="opt-force-recompute"
								checked={forceRecompute}
								onCheckedChange={(c) => onForceRecomputeChange(Boolean(c))}
								aria-label="Buộc tính lại toàn bộ (force)"
							/>
							<label htmlFor="opt-force-recompute" className="cursor-pointer">
								Buộc tính lại (bỏ qua cache)
							</label>
						</div>

						<div className="flex items-center gap-2 text-sm">
							<Checkbox
								id="opt-include-review"
								checked={includeReview}
								onCheckedChange={(c) => onIncludeReviewChange(Boolean(c))}
								aria-label="Bao gồm trang REVIEW"
							/>
							<label htmlFor="opt-include-review" className="cursor-pointer">
								Bao gồm trang REVIEW
							</label>
						</div>
					</div>

					{vlmBackend === "gemini" && (
						<div
							className="rounded-lg border border-warning-border bg-warning-subtle p-3 space-y-2 text-xs"
							role="alert"
						>
							<div className="flex items-center gap-2 font-semibold text-foreground">
								<ShieldAlert
									className="h-4 w-4 text-warning shrink-0"
									aria-hidden="true"
								/>
								<span>Xác nhận gửi ảnh ra dịch vụ VLM bên ngoài (Gemini)</span>
							</div>
							<p className="text-muted-foreground">
								Ảnh trang truyện đã chọn sẽ được tải lên máy chủ đám mây bên
								ngoài. Hãy chắc chắn bạn chấp thuận chính sách riêng tư và bản
								quyền trước khi tiếp tục.
							</p>
							<div className="flex items-center gap-2 font-medium text-foreground">
								<Checkbox
									id="opt-external-vlm-confirm"
									checked={externalConfirmed}
									onCheckedChange={(c) => onExternalConfirmedChange(Boolean(c))}
									aria-label="Tôi xác nhận cho phép gửi ảnh ra API VLM ngoài"
								/>
								<label
									htmlFor="opt-external-vlm-confirm"
									className="cursor-pointer"
								>
									Tôi hiểu và xác nhận cho phép gửi ảnh sang Gemini API
								</label>
							</div>
						</div>
					)}
				</CardContent>
			</Card>
		</div>
	);
};
