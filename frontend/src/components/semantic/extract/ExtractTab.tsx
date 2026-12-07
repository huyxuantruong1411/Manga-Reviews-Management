import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	AlertTriangle,
	Calculator,
	CheckCircle2,
	FilterX,
	HelpCircle,
	Lock,
	Play,
	RefreshCw,
	Search,
	ShieldAlert,
	Sparkles,
} from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import { semanticApi } from "@/api/semantic";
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
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import type {
	CapabilitiesResponse,
	CapabilityStage,
	SelectionSpecV1,
	SemanticJobDTO,
} from "@/types/semantic";

interface ExtractTabProps {
	capabilities: CapabilitiesResponse;
	initialSetId?: string | null;
	basketSpec: SelectionSpecV1 | null;
	onGoSelect: () => void;
	onJobStarted: (jobId: string) => void;
}

const GROUP_LABELS: Array<{ prefix: string; title: string }> = [
	{ prefix: "bun.", title: "Nhóm Bundle & Bố cục (bun.*)" },
	{ prefix: "txt.", title: "Nhóm Văn bản, OCR & Bong bóng (txt.*)" },
	{ prefix: "vis.", title: "Nhóm Thị giác & Kết cấu (vis.*)" },
	{ prefix: "cin.", title: "Nhóm Ngôn ngữ Điện ảnh (cin.*)" },
	{ prefix: "ctx.", title: "Nhóm Bối cảnh & Thẻ (ctx.*)" },
	{ prefix: "chr.", title: "Nhóm Nhân vật (chr.*)" },
	{ prefix: "vlm.", title: "Nhóm Suy luận VLM (vlm.*)" },
	{ prefix: "rag.", title: "Nhóm Tài liệu RAG (rag.*)" },
	{ prefix: "seq.", title: "Nhóm Mạch truyện & Chuỗi (seq.*)" },
	{ prefix: "qa.", title: "Nhóm Kiểm định QA (qa.*)" },
	{ prefix: "cur.", title: "Nhóm Tinh tuyển nền (cur.*)" },
];

const FAST_CPU_PRESET = [
	"bun.assemble",
	"vis.tone_motion",
	"txt.bubble_type",
	"txt.sfx",
	"cin.action_lines",
	"cin.pacing",
	"cin.shot_angle",
];

const VLM_STAGE_KEYS = new Set(["vlm.page", "seq.coref", "seq.memory"]);

function formatReasonText(reason: string): string {
	if (reason.startsWith("MODEL_NOT_INSTALLED:")) {
		const mk = reason.split(":")[1] ?? "";
		return `Chưa cài đặt trọng số mô hình (${mk}) — mở Tab 8 (Cài đặt & Vận hành → Worker & Model AI) để cài đặt chỉ với 1 lần bấm.`;
	}
	if (reason === "NO_GPU") {
		return "Stage yêu cầu GPU CUDA (hoặc bật SEMANTIC_ALLOW_CPU_SLOW cho stage hỗ trợ).";
	}
	if (reason === "VLM_BACKEND_OFF") {
		return "Backend VLM hiện đang đặt ở chế độ 'off'.";
	}
	if (reason === "EXTERNAL_VLM_DISABLED") {
		return "Chính sách riêng tư đang chặn upload ảnh ra API ngoài.";
	}
	if (reason === "LICENSE_NC_BLOCKED") {
		return "Mô hình phi thương mại bị chặn bởi cấu hình bản quyền.";
	}
	if (reason === "STAGE_NOT_IMPLEMENTED") {
		return "Stage thuộc pha tiếp theo, chưa kích hoạt bộ chạy.";
	}
	return reason;
}

function isStageRunnable(stage: CapabilityStage): boolean {
	return stage.status === "ready" || stage.status === "degraded";
}

export const ExtractTab: React.FC<ExtractTabProps> = ({
	capabilities,
	initialSetId,
	basketSpec,
	onGoSelect,
	onJobStarted,
}) => {
	const queryClient = useQueryClient();
	const pageSetsQuery = useQuery({
		queryKey: ["semantic", "page-sets"],
		queryFn: semanticApi.listPageSets,
	});

	const [sourceMode, setSourceMode] = useState<"basket" | "set">(() =>
		initialSetId ? "set" : basketSpec ? "basket" : "set",
	);
	const [selectedSetId, setSelectedSetId] = useState<string>(
		initialSetId ?? "",
	);
	const [requestedStages, setRequestedStages] = useState<string[]>(() =>
		FAST_CPU_PRESET.filter((k) => {
			const st = capabilities.stages.find((s) => s.key === k);
			return st ? isStageRunnable(st) : false;
		}),
	);
	const [jobName, setJobName] = useState("Job trích xuất CPU Pha 2");
	const [contextPolicy, setContextPolicy] = useState<
		"none" | "window" | "full_chapter"
	>("none");
	const [forceRecompute, setForceRecompute] = useState(false);
	const [includeReview, setIncludeReview] = useState(false);
	const [vlmBackend, setVlmBackend] = useState<
		"off" | "ollama" | "openai_compat" | "gemini"
	>(() => {
		const raw = capabilities.policy.vlm_backend;
		if (
			raw === "off" ||
			raw === "ollama" ||
			raw === "openai_compat" ||
			raw === "gemini"
		) {
			return raw;
		}
		return "off";
	});
	const [externalConfirmed, setExternalConfirmed] = useState(false);
	const [planPreview, setPlanPreview] = useState<SemanticJobDTO | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [stageSearch, setStageSearch] = useState("");
	const [stageStatusFilter, setStageStatusFilter] = useState<
		"all" | "ready" | "selected" | "locked"
	>("all");

	const stageMap = useMemo(() => {
		const m = new Map<string, CapabilityStage>();
		for (const s of capabilities.stages) {
			m.set(s.key, s);
		}
		return m;
	}, [capabilities.stages]);

	// Compute transitive required stages (`10 §4`: auto-ticked dependencies)
	const requiredByMap = useMemo(() => {
		const reqBy = new Map<string, string[]>();
		const visit = (rootKey: string, curKey: string, visited: Set<string>) => {
			const spec = stageMap.get(curKey);
			if (!spec) return;
			for (const dep of spec.requires) {
				if (visited.has(dep)) continue;
				visited.add(dep);
				const list = reqBy.get(dep) ?? [];
				if (!list.includes(rootKey)) {
					reqBy.set(dep, [...list, rootKey]);
				}
				visit(rootKey, dep, visited);
			}
		};
		for (const rk of requestedStages) {
			visit(rk, rk, new Set([rk]));
		}
		return reqBy;
	}, [requestedStages, stageMap]);

	const activeSelectionSpec = useMemo<SelectionSpecV1 | null>(() => {
		if (
			sourceMode === "basket" &&
			basketSpec &&
			basketSpec.includes.length > 0
		) {
			return basketSpec;
		}
		const targetSet =
			selectedSetId || (pageSetsQuery.data?.[0]?.set_id ?? null);
		if (!targetSet) return null;
		return {
			version: 1,
			includes: [{ type: "page_set", set_id: targetSet }],
			eligibility: {
				mode: includeReview ? "include_review" : "eligible_only",
				honor_overrides: true,
			},
		};
	}, [
		sourceMode,
		basketSpec,
		selectedSetId,
		pageSetsQuery.data,
		includeReview,
	]);

	const buildJobOptions = () => ({
		context_policy: contextPolicy,
		force: forceRecompute,
		include_review: includeReview,
		vlm_backend: vlmBackend,
		external_upload_confirmed:
			vlmBackend === "gemini" ? externalConfirmed : false,
	});

	const dryRunMutation = useMutation({
		mutationFn: async () => {
			if (!activeSelectionSpec) {
				throw new Error("Chưa chọn tập trang hoặc giỏ trang nguồn.");
			}
			return semanticApi.previewJobPlan({
				name: jobName,
				selection_spec: activeSelectionSpec,
				stages: requestedStages,
				options: buildJobOptions(),
			});
		},
		onSuccess: (data) => {
			setPlanPreview(data);
			setActionError(null);
		},
		onError: (err: Error) => {
			setActionError(err.message || "Không thể lập kế hoạch xem trước.");
		},
	});

	const createJobMutation = useMutation({
		mutationFn: async () => {
			if (!activeSelectionSpec) {
				throw new Error("Chưa chọn tập trang hoặc giỏ trang nguồn.");
			}
			return semanticApi.createJob({
				name: jobName,
				selection_spec: activeSelectionSpec,
				stages: requestedStages,
				options: buildJobOptions(),
			});
		},
		onSuccess: (created) => {
			setActionError(null);
			void queryClient.invalidateQueries({ queryKey: ["semantic", "jobs"] });
			onJobStarted(created.job_id);
		},
		onError: (err: Error) => {
			setActionError(err.message || "Không thể khởi tạo job trích xuất.");
		},
	});

	const toggleRequestedStage = (key: string, checked: boolean) => {
		setPlanPreview(null);
		setRequestedStages((prev) =>
			checked
				? prev.includes(key)
					? prev
					: [...prev, key]
				: prev.filter((k) => k !== key),
		);
	};

	const groupedStages = useMemo(() => {
		const q = stageSearch.trim().toLowerCase();
		return GROUP_LABELS.map((grp) => ({
			...grp,
			items: capabilities.stages.filter((s) => {
				if (!s.key.startsWith(grp.prefix)) return false;
				const runnable = isStageRunnable(s);
				const isPicked =
					requestedStages.includes(s.key) ||
					(requiredByMap.get(s.key)?.length ?? 0) > 0;
				if (stageStatusFilter === "ready" && !runnable) return false;
				if (stageStatusFilter === "locked" && runnable) return false;
				if (stageStatusFilter === "selected" && !isPicked) return false;
				if (!q) return true;
				return (
					s.key.toLowerCase().includes(q) || s.title.toLowerCase().includes(q)
				);
			}),
		})).filter((g) => g.items.length > 0);
	}, [
		capabilities.stages,
		stageSearch,
		stageStatusFilter,
		requestedStages,
		requiredByMap,
	]);

	if (pageSetsQuery.isLoading) {
		return (
			<div
				className="space-y-4"
				role="status"
				aria-label="Đang tải cấu hình trích xuất"
			>
				<Skeleton className="h-28 w-full" />
				<Skeleton className="h-72 w-full" />
			</div>
		);
	}

	if (pageSetsQuery.isError) {
		return (
			<Card className="border-destructive/40">
				<CardContent className="py-8 flex flex-col items-center gap-3 text-center">
					<AlertTriangle
						className="h-8 w-8 text-destructive"
						aria-hidden="true"
					/>
					<p className="text-sm text-muted-foreground">
						Không tải được danh sách tập trang nguồn.
					</p>
					<Button type="button" onClick={() => void pageSetsQuery.refetch()}>
						<RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
						Thử lại
					</Button>
				</CardContent>
			</Card>
		);
	}

	const sets = pageSetsQuery.data ?? [];
	const hasBasket = Boolean(basketSpec && basketSpec.includes.length > 0);
	if (!hasBasket && sets.length === 0) {
		return (
			<Card>
				<CardContent className="py-12 text-center space-y-3">
					<Sparkles
						className="mx-auto h-10 w-10 text-muted-foreground"
						aria-hidden="true"
					/>
					<p className="text-base font-medium">
						Chưa có tập trang hoặc giỏ chọn nào để trích xuất
					</p>
					<p className="text-sm text-muted-foreground">
						Hãy chọn các trang đủ điều kiện (ELIGIBLE) ở tab Chọn trang hoặc lưu
						một Tập trang trước.
					</p>
					<Button type="button" onClick={onGoSelect}>
						Đi tới Chọn trang
					</Button>
				</CardContent>
			</Card>
		);
	}

	const requiresExternalConfirm = vlmBackend === "gemini" && !externalConfirmed;
	const hasPreconditionBlock =
		planPreview?.state === "failed_precondition" || planPreview?.ok === false;
	const canStartJob =
		Boolean(activeSelectionSpec) &&
		requestedStages.length > 0 &&
		!requiresExternalConfirm &&
		!hasPreconditionBlock &&
		!createJobMutation.isPending;

	return (
		<div className="space-y-6">
			{/* 1. Source & Options */}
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
								onClick={() => {
									setSourceMode("set");
									setPlanPreview(null);
								}}
							>
								Từ Tập trang đã lưu ({sets.length})
							</Button>
							<Button
								type="button"
								size="sm"
								variant={sourceMode === "basket" ? "default" : "outline"}
								disabled={!hasBasket}
								onClick={() => {
									setSourceMode("basket");
									setPlanPreview(null);
								}}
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
									onValueChange={(val) => {
										setSelectedSetId(val);
										setPlanPreview(null);
									}}
								>
									<SelectTrigger aria-label="Chọn tập trang nguồn">
										<SelectValue placeholder="Chọn tập trang" />
									</SelectTrigger>
									<SelectContent>
										{sets.map((s) => (
											<SelectItem key={s.set_id} value={s.set_id}>
												{s.name} ({s.counts.eligible ?? s.counts.total ?? 0}{" "}
												trang hợp lệ)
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
								onChange={(e) => setJobName(e.target.value)}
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
										setContextPolicy(v as "none" | "window" | "full_chapter")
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
									onValueChange={(v) => {
										setVlmBackend(
											v as "off" | "ollama" | "openai_compat" | "gemini",
										);
										setExternalConfirmed(false);
									}}
								>
									<SelectTrigger aria-label="Chọn Backend VLM">
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="off">
											Tắt VLM (off — mặc định)
										</SelectItem>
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
									onCheckedChange={(c) => {
										setForceRecompute(Boolean(c));
										setPlanPreview(null);
									}}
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
									onCheckedChange={(c) => {
										setIncludeReview(Boolean(c));
										setPlanPreview(null);
									}}
									aria-label="Bao gồm trang REVIEW"
								/>
								<label htmlFor="opt-include-review" className="cursor-pointer">
									Bao gồm trang REVIEW
								</label>
							</div>
						</div>

						{vlmBackend === "gemini" && (
							<div
								className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 space-y-2 text-xs"
								role="alert"
							>
								<div className="flex items-center gap-2 font-semibold text-foreground">
									<ShieldAlert
										className="h-4 w-4 text-amber-500 shrink-0"
										aria-hidden="true"
									/>
									<span>
										Xác nhận gửi ảnh ra dịch vụ VLM bên ngoài (Gemini)
									</span>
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
										onCheckedChange={(c) => setExternalConfirmed(Boolean(c))}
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

			{/* 2. Stage Picker */}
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
								onClick={() => {
									setPlanPreview(null);
									setRequestedStages(
										capabilities.stages
											.filter(
												(s) =>
													isStageRunnable(s) &&
													!s.key.startsWith("cur.") &&
													!VLM_STAGE_KEYS.has(s.key),
											)
											.map((s) => s.key),
									);
								}}
							>
								Preset: Đầy đủ cục bộ (GPU)
							</Button>
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => {
									setPlanPreview(null);
									setRequestedStages(
										FAST_CPU_PRESET.filter((k) => {
											const s = stageMap.get(k);
											return s ? isStageRunnable(s) : false;
										}),
									);
								}}
							>
								Preset: Nhanh (CPU)
							</Button>
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => {
									setPlanPreview(null);
									setRequestedStages(["bun.assemble"]);
								}}
							>
								Preset: Chỉ Bundle
							</Button>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								onClick={() => {
									setPlanPreview(null);
									setRequestedStages([]);
								}}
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
								onChange={(e) => setStageSearch(e.target.value)}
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
									onClick={() => setStageStatusFilter(opt.key)}
									className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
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
									setStageSearch("");
									setStageStatusFilter("all");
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
															toggleRequestedStage(stage.key, Boolean(c))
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
																<Badge
																	variant="outline"
																	className="text-[11px]"
																>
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
															<PopoverContent className="w-72 text-xs space-y-1.5">
																<p className="font-semibold">
																	Chi tiết trạng thái {stage.key}
																</p>
																<ul className="list-disc pl-4 space-y-1 text-muted-foreground">
																	{stage.reasons.map((r) => (
																		<li key={r}>{formatReasonText(r)}</li>
																	))}
																</ul>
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

			{/* 3. Dry-Run Plan Table & Start Button */}
			<Card>
				<CardHeader className="pb-3">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<CardTitle className="text-base">
							4. Xem kế hoạch (Dry-Run) &amp; Khởi chạy
						</CardTitle>
						<div className="flex flex-wrap gap-2">
							<Button
								type="button"
								variant="outline"
								disabled={
									!activeSelectionSpec ||
									requestedStages.length === 0 ||
									dryRunMutation.isPending
								}
								onClick={() => dryRunMutation.mutate()}
							>
								<Calculator className="mr-2 h-4 w-4" aria-hidden="true" />
								{dryRunMutation.isPending
									? "Đang tính kế hoạch..."
									: "Xem kế hoạch (Dry-Run)"}
							</Button>
							<Button
								type="button"
								disabled={!canStartJob}
								onClick={() => createJobMutation.mutate()}
							>
								<Play className="mr-2 h-4 w-4" aria-hidden="true" />
								{createJobMutation.isPending
									? "Đang khởi tạo..."
									: "Bắt đầu trích xuất"}
							</Button>
						</div>
					</div>
				</CardHeader>
				<CardContent className="space-y-4">
					{actionError && (
						<div
							className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-red-700 dark:text-red-300"
							role="alert"
						>
							{actionError}
						</div>
					)}

					{planPreview ? (
						<div className="space-y-3">
							<div className="flex flex-wrap items-center gap-3 text-xs">
								<Badge variant="outline">
									Trang đã chọn: {planPreview.totals.pages_selected}
								</Badge>
								<Badge variant="outline">
									Tổng đơn vị: {planPreview.totals.units_total}
								</Badge>
								<Badge variant="secondary" className="gap-1">
									<CheckCircle2
										className="h-3.5 w-3.5 text-emerald-500"
										aria-hidden="true"
									/>
									<span>Tái sử dụng: {planPreview.totals.units_reused}</span>
								</Badge>
								<Badge variant="default">
									Cần tính mới: {planPreview.totals.units_to_compute}
								</Badge>
							</div>

							{hasPreconditionBlock && (
								<div
									className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-red-700 dark:text-red-300 space-y-1"
									role="alert"
								>
									<p className="font-semibold">
										Không đủ điều kiện tiền đề (failed_precondition):
									</p>
									<ul className="list-disc pl-4">
										{(planPreview.precondition_reasons ?? []).map((r) => (
											<li key={r}>{r}</li>
										))}
									</ul>
								</div>
							)}

							<div className="overflow-x-auto rounded-lg border border-border">
								<table className="w-full text-left text-xs">
									<thead className="bg-muted/50 text-muted-foreground">
										<tr>
											<th className="p-2.5 font-medium">Stage</th>
											<th className="p-2.5 font-medium">Vai trò</th>
											<th className="p-2.5 font-medium">Chế độ</th>
											<th className="p-2.5 font-medium text-right">Tổng</th>
											<th className="p-2.5 font-medium text-right">
												Tái sử dụng
											</th>
											<th className="p-2.5 font-medium text-right">Cần tính</th>
											<th className="p-2.5 font-medium text-right">
												Ước tính (s)
											</th>
										</tr>
									</thead>
									<tbody className="divide-y divide-border">
										{planPreview.stages_planned.map((sp) => (
											<tr key={sp.key}>
												<td className="p-2.5 font-mono font-semibold">
													{sp.key}
												</td>
												<td className="p-2.5">
													{sp.reason === "requested" ? "Yêu cầu" : "Phụ thuộc"}
												</td>
												<td className="p-2.5">
													<ModeBadge mode={sp.mode} />
												</td>
												<td className="p-2.5 text-right">{sp.units_total}</td>
												<td className="p-2.5 text-right text-emerald-600 dark:text-emerald-400">
													{sp.units_reused}
												</td>
												<td className="p-2.5 text-right font-semibold">
													{sp.units_to_compute}
												</td>
												<td className="p-2.5 text-right">
													{sp.est_seconds !== null ? `${sp.est_seconds}s` : "—"}
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						</div>
					) : (
						<p className="text-xs text-muted-foreground">
							Nhấn &ldquo;Xem kế hoạch (Dry-Run)&rdquo; để kiểm tra số lượng đơn
							vị tái sử dụng (cache) và thời gian ước tính mà không ghi vào cơ
							sở dữ liệu.
						</p>
					)}
				</CardContent>
			</Card>
		</div>
	);
};
