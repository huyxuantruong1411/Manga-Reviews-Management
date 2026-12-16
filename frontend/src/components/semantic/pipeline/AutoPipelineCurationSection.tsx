import { FolderHeart } from "lucide-react";
import type React from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import type { PipelineReviewPolicy } from "@/types/semantic";

interface AutoPipelineCurationSectionProps {
	runCuration: boolean;
	onRunCurationChange: (v: boolean) => void;
	forceCuration: boolean;
	onForceCurationChange: (v: boolean) => void;
	reviewPolicy: PipelineReviewPolicy;
	onReviewPolicyChange: (v: PipelineReviewPolicy) => void;
	reviewThreshold: number;
	onReviewThresholdChange: (v: number) => void;
	autoExport: boolean;
	savePageSet: boolean;
	onSavePageSetChange: (v: boolean) => void;
	freezePageSet: boolean;
	onFreezePageSetChange: (v: boolean) => void;
	pageSetName: string;
	onPageSetNameChange: (v: string) => void;
}

export const AutoPipelineCurationSection: React.FC<
	AutoPipelineCurationSectionProps
> = ({
	runCuration,
	onRunCurationChange,
	forceCuration,
	onForceCurationChange,
	reviewPolicy,
	onReviewPolicyChange,
	reviewThreshold,
	onReviewThresholdChange,
	autoExport,
	savePageSet,
	onSavePageSetChange,
	freezePageSet,
	onFreezePageSetChange,
	pageSetName,
	onPageSetNameChange,
}) => {
	return (
		<section className="space-y-3 rounded-xl border border-border p-3.5">
			<h3 className="text-xs font-bold uppercase tracking-wide text-foreground">
				2. Pha Tinh tuyển &amp; Lưu tập trang
			</h3>

			<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
				<div className="space-y-2">
					<div className="flex items-center gap-2">
						<Checkbox
							id="pipe-run-cur"
							checked={runCuration}
							onCheckedChange={(c) => onRunCurationChange(c === true)}
						/>
						<label
							htmlFor="pipe-run-cur"
							className="cursor-pointer font-medium"
						>
							Tự động quét tinh tuyển nếu chưa quét
						</label>
					</div>

					<div className="flex items-center gap-2">
						<Checkbox
							id="pipe-force-cur"
							checked={forceCuration}
							disabled={!runCuration}
							onCheckedChange={(c) => onForceCurationChange(c === true)}
						/>
						<label
							htmlFor="pipe-force-cur"
							className="cursor-pointer text-foreground/85 peer-disabled:cursor-not-allowed peer-disabled:opacity-50"
						>
							Quét lại toàn bộ (bỏ qua SHA cũ)
						</label>
					</div>
				</div>

				<div className="space-y-1.5">
					<span className="font-medium text-foreground/85">
						Xử lý trang REVIEW
					</span>
					<Select
						value={reviewPolicy}
						onValueChange={(v) =>
							onReviewPolicyChange(v as PipelineReviewPolicy)
						}
					>
						<SelectTrigger
							aria-label="Chính sách trang REVIEW"
							className="w-full min-w-0"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="eligible_only">
								Chỉ lấy trang ELIGIBLE (khuyên dùng)
							</SelectItem>
							<SelectItem value="include_review">
								Tự động gộp luôn trang REVIEW
							</SelectItem>
							<SelectItem value="pause_if_review">
								Tạm dừng chờ duyệt nếu có trang REVIEW
							</SelectItem>
						</SelectContent>
					</Select>

					{reviewPolicy === "pause_if_review" && (
						<div className="flex items-center gap-2 pt-1">
							<label
								htmlFor="pipe-rev-threshold"
								className="text-foreground/85 shrink-0"
							>
								Ngưỡng trang REVIEW tạm dừng:
							</label>
							<Input
								id="pipe-rev-threshold"
								type="number"
								min={1}
								max={50000}
								value={reviewThreshold}
								onChange={(e) =>
									onReviewThresholdChange(
										Math.max(1, Number(e.target.value) || 1),
									)
								}
								className="h-8 w-24 text-xs"
							/>
						</div>
					)}
				</div>
			</div>

			<div className="border-t border-border pt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
				<div className="space-y-2">
					<div className="flex items-center gap-2">
						<Checkbox
							id="pipe-save-set"
							checked={autoExport ? true : savePageSet}
							disabled={autoExport}
							onCheckedChange={(c) => onSavePageSetChange(c === true)}
						/>
						<label
							htmlFor="pipe-save-set"
							className="cursor-pointer font-medium flex items-center gap-1.5 peer-disabled:cursor-not-allowed peer-disabled:opacity-60"
						>
							<FolderHeart className="h-3.5 w-3.5" aria-hidden="true" />
							<span>Lưu thành tập trang tĩnh (PageSet)</span>
						</label>
					</div>
					<div className="flex items-center gap-2">
						<Checkbox
							id="pipe-freeze-set"
							checked={freezePageSet}
							disabled={!(autoExport || savePageSet)}
							onCheckedChange={(c) => onFreezePageSetChange(c === true)}
						/>
						<label
							htmlFor="pipe-freeze-set"
							className="cursor-pointer text-foreground/85 peer-disabled:cursor-not-allowed peer-disabled:opacity-50"
						>
							Đóng băng (freeze) để tái lập kết quả
						</label>
					</div>
				</div>

				<div className="space-y-1">
					<label
						htmlFor="pipe-set-name"
						className={`font-medium text-foreground/85 ${
							!(autoExport || savePageSet)
								? "cursor-not-allowed opacity-50"
								: ""
						}`}
					>
						Tên PageSet (tùy chọn)
					</label>
					<Input
						id="pipe-set-name"
						value={pageSetName}
						disabled={!(autoExport || savePageSet)}
						onChange={(e) => onPageSetNameChange(e.target.value)}
						placeholder="Tự đặt theo mã lượt chạy"
						className="h-9 text-xs"
					/>
				</div>
			</div>
		</section>
	);
};
