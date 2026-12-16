import { FilterX, HelpCircle, Lock, Search } from "lucide-react";
import type React from "react";
import { ModeBadge } from "@/components/semantic/ModeBadge";
import { StageBadge } from "@/components/semantic/StageBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import type { CapabilityStage } from "@/types/semantic";

interface StageGroup {
	prefix: string;
	title: string;
	items: CapabilityStage[];
}

interface ExtractStagePickerCardProps {
	requestedStages: string[];
	stageSearch: string;
	onStageSearchChange: (q: string) => void;
	stageStatusFilter: "all" | "ready" | "selected" | "locked";
	onStageStatusFilterChange: (
		f: "all" | "ready" | "selected" | "locked",
	) => void;
	groupedStages: StageGroup[];
	requiredByMap: Map<string, string[]>;
	isStageRunnable: (s: CapabilityStage) => boolean;
	onSelectFullLocal: () => void;
	onSelectFastCpu: () => void;
	onSelectBundleOnly: () => void;
	onClearStages: () => void;
	onToggleStage: (key: string, checked: boolean) => void;
	formatReasonText: (reason: string) => string;
	onOpenRuntimeSettings?: () => void;
}

export const ExtractStagePickerCard: React.FC<ExtractStagePickerCardProps> = ({
	requestedStages,
	stageSearch,
	onStageSearchChange,
	stageStatusFilter,
	onStageStatusFilterChange,
	groupedStages,
	requiredByMap,
	isStageRunnable,
	onSelectFullLocal,
	onSelectFastCpu,
	onSelectBundleOnly,
	onClearStages,
	onToggleStage,
	formatReasonText,
	onOpenRuntimeSettings,
}) => {
	return (
		<Card>
			<CardHeader className="pb-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<CardTitle className="text-base">
						3. Chọn stage trích xuất ({requestedStages.length} đã chọn)
					</CardTitle>
					<div className="flex flex-wrap gap-2">
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={onSelectFullLocal}
						>
							Preset: Đầy đủ cục bộ (GPU)
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={onSelectFastCpu}
						>
							Preset: Nhanh (CPU)
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={onSelectBundleOnly}
						>
							Preset: Chỉ Bundle
						</Button>
						<Button
							type="button"
							size="sm"
							variant="ghost"
							onClick={onClearStages}
						>
							Bỏ chọn hết
						</Button>
					</div>
				</div>
			</CardHeader>
			<CardContent className="space-y-5">
				<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 p-2.5">
					<div className="relative flex-1 min-w-52">
						<Search
							className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground"
							aria-hidden="true"
						/>
						<Input
							value={stageSearch}
							onChange={(e) => onStageSearchChange(e.target.value)}
							placeholder="Tìm stage (VD: vis.tone_motion, ocr, vlm)…"
							aria-label="Tìm stage trích xuất"
							className="h-8 pl-8 text-xs"
						/>
					</div>
					<div className="flex flex-wrap items-center gap-1.5">
						{(
							[
								{ key: "all", label: "Tất cả" },
								{ key: "ready", label: "Sẵn sàng" },
								{ key: "selected", label: "Đã chọn" },
								{ key: "locked", label: "Đang khóa" },
							] as const
						).map((opt) => (
							<button
								key={opt.key}
								type="button"
								aria-pressed={stageStatusFilter === opt.key}
								onClick={() => onStageStatusFilterChange(opt.key)}
								className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors cursor-pointer ${
									stageStatusFilter === opt.key
										? "border-brand-orange bg-brand-orange/15 text-foreground font-semibold"
										: "border-border bg-card text-muted-foreground hover:text-foreground"
								}`}
							>
								{opt.label}
							</button>
						))}
					</div>
				</div>

				{groupedStages.length === 0 ? (
					<div className="flex flex-col items-center justify-center gap-2.5 rounded-lg border border-dashed border-border py-8 text-center text-xs">
						<p className="text-muted-foreground">
							Không tìm thấy stage nào khớp từ khóa hoặc bộ lọc.
						</p>
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={() => {
								onStageSearchChange("");
								onStageStatusFilterChange("all");
							}}
						>
							<FilterX className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							Xóa bộ lọc
						</Button>
					</div>
				) : (
					groupedStages.map((grp) => (
						<div key={grp.prefix} className="space-y-2">
							<h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
								{grp.title}
							</h3>
							<div className="grid grid-cols-1 gap-2 md:grid-cols-2">
								{grp.items.map((stage) => {
									const runnable = isStageRunnable(stage);
									const directChecked = requestedStages.includes(stage.key);
									const reqByOwners = requiredByMap.get(stage.key) ?? [];
									const autoLocked = reqByOwners.length > 0 && !directChecked;
									const isChecked = directChecked || autoLocked;
									const needsModelInstall = stage.reasons.some((r) =>
										r.startsWith("MODEL_NOT_INSTALLED"),
									);

									return (
										<div
											key={stage.key}
											className={`flex items-start justify-between gap-3 rounded-lg border p-3 ${
												runnable
													? "border-border bg-card"
													: "border-border/60 bg-muted/40"
											}`}
										>
											<div className="flex items-start gap-2.5 min-w-0">
												<Checkbox
													id={`stage-pick-${stage.key}`}
													checked={isChecked}
													disabled={!runnable || autoLocked}
													onCheckedChange={(c) =>
														onToggleStage(stage.key, Boolean(c))
													}
													aria-label={`Chọn stage ${stage.key}`}
												/>
												<div className="space-y-1 min-w-0">
													<div className="flex flex-wrap items-center gap-1.5">
														<label
															htmlFor={`stage-pick-${stage.key}`}
															className={`font-mono text-xs font-semibold ${
																!runnable || autoLocked
																	? "cursor-not-allowed opacity-70"
																	: "cursor-pointer"
															}`}
														>
															{stage.key}
														</label>
														<ModeBadge mode={stage.mode} />
														{autoLocked && (
															<Badge variant="outline" className="text-xs">
																Bắt buộc bởi {reqByOwners[0]}
															</Badge>
														)}
													</div>
													<p className="text-xs text-foreground/80">
														{stage.title}
													</p>
												</div>
											</div>

											<div className="flex items-center gap-1.5 shrink-0">
												{!runnable && (
													<Lock
														className="h-3.5 w-3.5 text-muted-foreground"
														aria-hidden="true"
													/>
												)}
												<StageBadge status={stage.status} />
												{stage.reasons.length > 0 && (
													<Popover>
														<PopoverTrigger asChild>
															<Button
																type="button"
																variant="ghost"
																size="icon"
																className="h-8 w-8"
																aria-label={`Xem lý do trạng thái của ${stage.key}`}
															>
																<HelpCircle
																	className="h-4 w-4"
																	aria-hidden="true"
																/>
															</Button>
														</PopoverTrigger>
														<PopoverContent className="w-72 text-xs space-y-2">
															<p className="font-semibold">
																Chi tiết trạng thái {stage.key}
															</p>
															<ul className="list-disc pl-4 space-y-1 text-muted-foreground">
																{stage.reasons.map((r) => (
																	<li key={r}>{formatReasonText(r)}</li>
																))}
															</ul>
															{needsModelInstall && onOpenRuntimeSettings && (
																<Button
																	type="button"
																	size="sm"
																	variant="outline"
																	className="w-full"
																	onClick={onOpenRuntimeSettings}
																>
																	Mở Cài đặt › Model AI
																</Button>
															)}
														</PopoverContent>
													</Popover>
												)}
											</div>
										</div>
									);
								})}
							</div>
						</div>
					))
				)}
			</CardContent>
		</Card>
	);
};
