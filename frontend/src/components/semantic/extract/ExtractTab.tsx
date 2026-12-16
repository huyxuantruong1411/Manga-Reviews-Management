import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Play, RefreshCw, Sparkles } from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import { semanticApi } from "@/api/semantic";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type {
	CapabilitiesResponse,
	CapabilityStage,
	SelectionSpecV1,
	SemanticJobDTO,
} from "@/types/semantic";
import { ExtractOptionsSection } from "./ExtractOptionsSection";
import { ExtractPlanCard } from "./ExtractPlanCard";
import { ExtractStagePickerCard } from "./ExtractStagePickerCard";

interface ExtractTabProps {
	capabilities: CapabilitiesResponse;
	initialSetId?: string | null;
	basketSpec: SelectionSpecV1 | null;
	onGoSelect: () => void;
	onJobStarted: (jobId: string) => void;
	workerRunning?: boolean;
	onStartWorker?: () => void;
	onOpenRuntimeSettings?: () => void;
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

const VLM_STAGE_KEYS = new Set([
	"vlm.page",
	"qa.vlm_consistency",
	"qa.grounding",
	"seq.coref",
	"seq.memory",
]);

function formatReasonText(reason: string): string {
	if (reason.startsWith("MODEL_NOT_INSTALLED:")) {
		const mk = reason.split(":")[1] ?? "";
		return `Chưa cài đặt trọng số mô hình (${mk}) — mở Tab 8 (Cài đặt & Vận hành → Worker & Model AI) để cài đặt chỉ với 1 lần bấm.`;
	}
	if (reason.startsWith("MISSING_REQUIRED_STAGE:")) {
		const deps = reason.split(":")[1] ?? "";
		return `Cần stage tiền đề sẵn sàng trước: ${deps} (VLM đang tắt hoặc stage phụ thuộc chưa khả dụng).`;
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
	return (
		(stage.status === "ready" || stage.status === "degraded") &&
		stage.requires_ok !== false
	);
}

export const ExtractTab: React.FC<ExtractTabProps> = ({
	capabilities,
	initialSetId,
	basketSpec,
	onGoSelect,
	onJobStarted,
	workerRunning,
	onStartWorker,
	onOpenRuntimeSettings,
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
			{workerRunning === false && (
				<Card className="border-warning-border bg-warning-subtle">
					<CardContent className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
						<span>
							Worker nền đang tắt — bạn vẫn có thể xem kế hoạch (Dry-Run), và
							cần khởi động Worker để job bắt đầu xử lý.
						</span>
						<div className="flex flex-wrap gap-2">
							{onStartWorker && (
								<Button
									type="button"
									size="sm"
									variant="outline"
									onClick={onStartWorker}
								>
									<Play className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
									Khởi động Worker
								</Button>
							)}
							{onOpenRuntimeSettings && (
								<Button
									type="button"
									size="sm"
									variant="ghost"
									onClick={onOpenRuntimeSettings}
								>
									Mở Cài đặt › Worker
								</Button>
							)}
						</div>
					</CardContent>
				</Card>
			)}
			{/* 1. Source & Options */}
			<ExtractOptionsSection
				sets={sets}
				hasBasket={hasBasket}
				sourceMode={sourceMode}
				onSourceModeChange={(mode) => {
					setSourceMode(mode);
					setPlanPreview(null);
				}}
				selectedSetId={selectedSetId}
				onSelectedSetIdChange={(id) => {
					setSelectedSetId(id);
					setPlanPreview(null);
				}}
				jobName={jobName}
				onJobNameChange={setJobName}
				contextPolicy={contextPolicy}
				onContextPolicyChange={setContextPolicy}
				vlmBackend={vlmBackend}
				onVlmBackendChange={(backend) => {
					setVlmBackend(backend);
					setExternalConfirmed(false);
				}}
				forceRecompute={forceRecompute}
				onForceRecomputeChange={(checked) => {
					setForceRecompute(checked);
					setPlanPreview(null);
				}}
				includeReview={includeReview}
				onIncludeReviewChange={(checked) => {
					setIncludeReview(checked);
					setPlanPreview(null);
				}}
				externalConfirmed={externalConfirmed}
				onExternalConfirmedChange={setExternalConfirmed}
			/>

			<ExtractStagePickerCard
				requestedStages={requestedStages}
				stageSearch={stageSearch}
				onStageSearchChange={setStageSearch}
				stageStatusFilter={stageStatusFilter}
				onStageStatusFilterChange={setStageStatusFilter}
				groupedStages={groupedStages}
				requiredByMap={requiredByMap}
				isStageRunnable={isStageRunnable}
				onSelectFullLocal={() => {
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
				onSelectFastCpu={() => {
					setPlanPreview(null);
					setRequestedStages(
						FAST_CPU_PRESET.filter((k) => {
							const s = stageMap.get(k);
							return s ? isStageRunnable(s) : false;
						}),
					);
				}}
				onSelectBundleOnly={() => {
					setPlanPreview(null);
					setRequestedStages(["bun.assemble"]);
				}}
				onClearStages={() => {
					setPlanPreview(null);
					setRequestedStages([]);
				}}
				onToggleStage={toggleRequestedStage}
				formatReasonText={formatReasonText}
				onOpenRuntimeSettings={onOpenRuntimeSettings}
			/>

			<ExtractPlanCard
				canDryRun={Boolean(activeSelectionSpec) && requestedStages.length > 0}
				canStartJob={canStartJob}
				dryRunPending={dryRunMutation.isPending}
				createPending={createJobMutation.isPending}
				actionError={actionError}
				planPreview={planPreview}
				hasPreconditionBlock={hasPreconditionBlock}
				onDryRun={() => dryRunMutation.mutate()}
				onCreateJob={() => createJobMutation.mutate()}
				onOpenRuntimeSettings={onOpenRuntimeSettings}
			/>
		</div>
	);
};
