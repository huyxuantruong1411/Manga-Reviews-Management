import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertCircle, Loader2, Play, Sparkles } from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
import { semanticApi } from "@/api/semantic";
import { MangaSearchPicker } from "@/components/semantic/MangaSearchPicker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import type {
	CapabilitiesResponse,
	CoordMode,
	ExportFormat,
	PipelinePreset,
	PipelineReviewPolicy,
} from "@/types/semantic";
import { AutoPipelineCurationSection } from "./AutoPipelineCurationSection";
import { AutoPipelineExtractionSection } from "./AutoPipelineExtractionSection";

interface AutoPipelineDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	capabilities: CapabilitiesResponse;
	initialMangaId?: string | null;
	initialMangaTitle?: string | null;
	onStarted: (pipelineId: string) => void;
	onOpenSettings?: () => void;
}

const VLM_STAGE_KEYS = new Set([
	"vlm.page",
	"qa.vlm_consistency",
	"qa.grounding",
	"seq.coref",
	"seq.memory",
]);

function extractApiError(err: unknown): { message: string; hint?: string } {
	if (err && typeof err === "object" && "response" in err) {
		const resp = (err as { response?: { data?: { detail?: unknown } } })
			.response;
		const detail = resp?.data?.detail;
		if (detail && typeof detail === "object") {
			const msg = (detail as { message?: string }).message;
			const hint = (detail as { hint?: string }).hint;
			if (msg) return { message: msg, hint };
		}
	}
	return {
		message:
			err instanceof Error ? err.message : "Không thể khởi chạy Auto-Pipeline.",
	};
}

export const AutoPipelineDialog: React.FC<AutoPipelineDialogProps> = ({
	open,
	onOpenChange,
	capabilities,
	initialMangaId = null,
	initialMangaTitle = null,
	onStarted,
	onOpenSettings,
}) => {
	const [mangaId, setMangaId] = useState<string>(() =>
		initialMangaId && initialMangaId !== "all" ? initialMangaId : "all",
	);
	const [mangaTitle, setMangaTitle] = useState<string | null>(
		initialMangaTitle ?? null,
	);
	const [chapterMode, setChapterMode] = useState<"all" | "selected">("all");
	const [selectedChapterIds, setSelectedChapterIds] = useState<string[]>([]);
	const [pipelineName, setPipelineName] = useState("");

	const [runCuration, setRunCuration] = useState(true);
	const [forceCuration, setForceCuration] = useState(false);
	const [reviewPolicy, setReviewPolicy] =
		useState<PipelineReviewPolicy>("eligible_only");
	const [reviewThreshold, setReviewThreshold] = useState(1);

	const [savePageSet, setSavePageSet] = useState(true);
	const [pageSetName, setPageSetName] = useState("");
	const [freezePageSet, setFreezePageSet] = useState(false);

	const [preset, setPreset] = useState<PipelinePreset>("full_local_gpu");
	const [customStages, setCustomStages] = useState<string[]>(["bun.assemble"]);
	const [customStageQuery, setCustomStageQuery] = useState("");
	const [contextPolicy, setContextPolicy] = useState<
		"none" | "window" | "full_chapter"
	>("full_chapter");
	const [forceExtract, setForceExtract] = useState(false);
	const [vlmBackend, setVlmBackend] = useState<
		"off" | "ollama" | "openai_compat" | "gemini"
	>(() => {
		const raw = capabilities.policy.vlm_backend;
		return raw === "ollama" || raw === "openai_compat" || raw === "gemini"
			? raw
			: "off";
	});
	const [externalConfirmed, setExternalConfirmed] = useState(false);
	const [autoBatchVlm, setAutoBatchVlm] = useState(true);

	const [autoExport, setAutoExport] = useState(false);
	const [exportFormat, setExportFormat] = useState<ExportFormat>("jsonl");
	const [exportCoords, setExportCoords] = useState<CoordMode>("normalized");
	const [includeVectors, setIncludeVectors] = useState(false);
	const [autoStartWorker, setAutoStartWorker] = useState(true);
	const [submitErr, setSubmitErr] = useState<{
		message: string;
		hint?: string;
	} | null>(null);

	useEffect(() => {
		if (!open) return;
		const nextId =
			initialMangaId && initialMangaId !== "all" ? initialMangaId : "all";
		setMangaId(nextId);
		setMangaTitle(initialMangaTitle ?? null);
		setChapterMode("all");
		setSelectedChapterIds([]);
		setSubmitErr(null);
	}, [open, initialMangaId, initialMangaTitle]);

	const chaptersQuery = useQuery({
		queryKey: ["semantic", "pipeline", "chapters", mangaId],
		enabled: open && mangaId !== "all" && chapterMode === "selected",
		queryFn: () => semanticApi.listMangaChapters(mangaId),
	});

	const runnableLocalStages = useMemo(
		() =>
			capabilities.stages.filter(
				(s) =>
					(s.status === "ready" || s.status === "degraded") &&
					s.requires_ok !== false &&
					!s.key.startsWith("cur.") &&
					!VLM_STAGE_KEYS.has(s.key),
			),
		[capabilities.stages],
	);

	const handleSelectPreset = (next: PipelinePreset) => {
		setPreset(next);
		if (next === "full_local_gpu" || next === "full_with_vlm") {
			setContextPolicy("full_chapter");
			if (
				next === "full_with_vlm" &&
				vlmBackend === "off" &&
				capabilities.policy.vlm_backend !== "off"
			) {
				const b = capabilities.policy.vlm_backend;
				if (b === "gemini" || b === "ollama" || b === "openai_compat") {
					setVlmBackend(b);
				}
			}
		} else if (next === "fast_cpu" || next === "bundle_only") {
			setContextPolicy("none");
		}
	};

	const launchMutation = useMutation({
		mutationFn: () =>
			semanticApi.createPipeline({
				name: pipelineName.trim() || undefined,
				manga_id: mangaId !== "all" ? mangaId : undefined,
				manga_title: mangaTitle ?? undefined,
				chapter_ids: chapterMode === "selected" ? selectedChapterIds : [],
				preset,
				stages: preset === "custom" ? customStages : [],
				run_curation: runCuration,
				force_curation: forceCuration,
				review_policy: reviewPolicy,
				review_pause_threshold: Math.max(1, reviewThreshold || 1),
				save_page_set: autoExport ? true : savePageSet,
				page_set_name: pageSetName.trim() || undefined,
				freeze_page_set: freezePageSet,
				context_policy: contextPolicy,
				force_extract: forceExtract,
				vlm_backend: vlmBackend,
				external_upload_confirmed:
					vlmBackend === "gemini" ? externalConfirmed : false,
				auto_batch_vlm: autoBatchVlm,
				auto_export: autoExport,
				export_format: exportFormat,
				export_coords: exportCoords,
				include_vectors: includeVectors,
				auto_start_worker: autoStartWorker,
			}),
		onSuccess: (created) => {
			setSubmitErr(null);
			onOpenChange(false);
			onStarted(created.pipeline_id);
		},
		onError: (err) => {
			setSubmitErr(extractApiError(err));
		},
	});

	const canSubmit =
		mangaId !== "all" &&
		(chapterMode === "all" || selectedChapterIds.length > 0) &&
		(preset !== "custom" || customStages.length > 0) &&
		(preset !== "full_with_vlm" || vlmBackend !== "off") &&
		(vlmBackend !== "gemini" || externalConfirmed) &&
		!launchMutation.isPending;

	const chapters = chaptersQuery.data ?? [];

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="flex flex-col max-h-[90dvh] w-full sm:max-w-2xl p-0 gap-0 overflow-hidden">
				<DialogHeader className="shrink-0 border-b border-border px-5 py-4 pr-12">
					<DialogTitle className="flex items-center gap-2 text-base">
						<Sparkles
							className="h-4 w-4 text-brand-orange shrink-0"
							aria-hidden="true"
						/>
						<span>Chạy trọn gói tự động (Auto-Pipeline)</span>
					</DialogTitle>
					<DialogDescription className="text-xs text-foreground/80">
						Chạy nối tiếp Tinh tuyển → Lưu tập trang → Trích xuất đặc trưng →
						Xuất dữ liệu hoàn toàn trên Worker nền, đóng tab vẫn tiếp tục chạy.
					</DialogDescription>
					<div className="flex flex-wrap items-center gap-1.5 pt-2 text-xs">
						<Badge variant="outline">1. Phạm vi &amp; Tinh tuyển</Badge>
						<span aria-hidden="true" className="text-muted-foreground">
							→
						</span>
						<Badge variant="outline">2. Mức trích xuất</Badge>
						<span aria-hidden="true" className="text-muted-foreground">
							→
						</span>
						<Badge variant="outline">3. Xuất &amp; Khởi chạy</Badge>
					</div>
				</DialogHeader>

				<div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 text-xs">
					{submitErr && (
						<div
							role="alert"
							className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive-foreground space-y-1"
						>
							<div className="flex items-center gap-2 font-semibold">
								<AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
								<span>{submitErr.message}</span>
							</div>
							{submitErr.hint && (
								<p className="text-foreground/85">{submitErr.hint}</p>
							)}
						</div>
					)}

					{/* 1. Scope */}
					<section className="space-y-3 rounded-xl border border-border p-3.5">
						<div className="flex items-center justify-between gap-2">
							<h3 className="text-xs font-bold uppercase tracking-wide text-foreground">
								1. Phạm vi chạy
							</h3>
							{mangaId !== "all" && (
								<Badge variant="secondary">{mangaTitle || mangaId}</Badge>
							)}
						</div>

						<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
							<div className="space-y-1">
								<span className="font-medium text-foreground/85">
									Bộ manga mục tiêu
								</span>
								<MangaSearchPicker
									value={mangaId}
									selectedTitleHint={mangaTitle}
									onChange={(val, item) => {
										setMangaId(val);
										setMangaTitle(item?.title ?? null);
										setSelectedChapterIds([]);
									}}
									ariaLabel="Chọn bộ manga cho Auto-Pipeline"
									allLabel="Chọn một bộ manga…"
									className="w-full"
									testId="auto-pipeline-manga-picker"
								/>
							</div>

							<div className="space-y-1">
								<label
									htmlFor="auto-pipe-name"
									className="font-medium text-foreground/85"
								>
									Tên lượt chạy (tùy chọn)
								</label>
								<Input
									id="auto-pipe-name"
									value={pipelineName}
									onChange={(e) => setPipelineName(e.target.value)}
									placeholder={
										mangaTitle
											? `Auto: ${mangaTitle}`
											: "Ví dụ: Reverberation GPU"
									}
									className="h-9 text-xs"
								/>
							</div>
						</div>

						<div className="space-y-2">
							<div className="flex flex-wrap items-center gap-2">
								<Button
									type="button"
									size="sm"
									variant={chapterMode === "all" ? "default" : "outline"}
									onClick={() => setChapterMode("all")}
								>
									Tất cả chương
								</Button>
								<Button
									type="button"
									size="sm"
									variant={chapterMode === "selected" ? "default" : "outline"}
									disabled={mangaId === "all"}
									onClick={() => setChapterMode("selected")}
								>
									Chọn chương cụ thể
								</Button>
							</div>

							{chapterMode === "selected" && mangaId !== "all" && (
								<div className="space-y-2 rounded-lg border border-border bg-muted/20 p-2.5">
									<div className="flex flex-wrap items-center justify-between gap-2">
										<span className="text-foreground/85 font-medium">
											Đã chọn {selectedChapterIds.length} / {chapters.length}{" "}
											chương
										</span>
										<div className="flex flex-wrap gap-1.5">
											<Button
												type="button"
												size="sm"
												variant="outline"
												disabled={chapters.length === 0}
												onClick={() => setSelectedChapterIds([chapters[0].id])}
											>
												1 chương đầu
											</Button>
											<Button
												type="button"
												size="sm"
												variant="outline"
												disabled={chapters.length === 0}
												onClick={() =>
													setSelectedChapterIds(chapters.map((c) => c.id))
												}
											>
												Tất cả
											</Button>
											<Button
												type="button"
												size="sm"
												variant="ghost"
												onClick={() => setSelectedChapterIds([])}
											>
												Bỏ chọn
											</Button>
										</div>
									</div>

									{chaptersQuery.isLoading ? (
										<div className="flex items-center gap-2 py-2 text-foreground/80">
											<Loader2
												className="h-3.5 w-3.5 animate-spin"
												aria-hidden="true"
											/>
											<span>Đang tải danh sách chương…</span>
										</div>
									) : chapters.length === 0 ? (
										<p className="text-foreground/80">
											Chưa có chương nào trong cơ sở dữ liệu.
										</p>
									) : (
										<ScrollArea className="h-48">
											<div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 pr-3">
												{chapters.map((ch) => {
													const checked = selectedChapterIds.includes(ch.id);
													const cid = `pipe-ch-${ch.id}`;
													return (
														<div
															key={ch.id}
															className="flex items-center gap-1.5 rounded border border-border bg-card px-2 py-1"
														>
															<Checkbox
																id={cid}
																checked={checked}
																onCheckedChange={(c) => {
																	setSelectedChapterIds((prev) =>
																		c === true
																			? prev.includes(ch.id)
																				? prev
																				: [...prev, ch.id]
																			: prev.filter((x) => x !== ch.id),
																	);
																}}
															/>
															<label
																htmlFor={cid}
																className="truncate cursor-pointer"
															>
																Ch. {ch.chapter_number}
																{ch.language ? ` [${ch.language}]` : ""}
															</label>
														</div>
													);
												})}
											</div>
										</ScrollArea>
									)}
								</div>
							)}
						</div>
					</section>

					<AutoPipelineCurationSection
						runCuration={runCuration}
						onRunCurationChange={setRunCuration}
						forceCuration={forceCuration}
						onForceCurationChange={setForceCuration}
						reviewPolicy={reviewPolicy}
						onReviewPolicyChange={setReviewPolicy}
						reviewThreshold={reviewThreshold}
						onReviewThresholdChange={setReviewThreshold}
						autoExport={autoExport}
						savePageSet={savePageSet}
						onSavePageSetChange={setSavePageSet}
						freezePageSet={freezePageSet}
						onFreezePageSetChange={setFreezePageSet}
						pageSetName={pageSetName}
						onPageSetNameChange={setPageSetName}
					/>

					<AutoPipelineExtractionSection
						capabilities={capabilities}
						runnableLocalCount={runnableLocalStages.length}
						preset={preset}
						onSelectPreset={handleSelectPreset}
						customStages={customStages}
						onCustomStagesChange={setCustomStages}
						customStageQuery={customStageQuery}
						onCustomStageQueryChange={setCustomStageQuery}
						contextPolicy={contextPolicy}
						onContextPolicyChange={setContextPolicy}
						vlmBackend={vlmBackend}
						onVlmBackendChange={(v) => {
							setVlmBackend(v);
							setExternalConfirmed(false);
						}}
						externalConfirmed={externalConfirmed}
						onExternalConfirmedChange={setExternalConfirmed}
						autoBatchVlm={autoBatchVlm}
						onAutoBatchVlmChange={setAutoBatchVlm}
						forceExtract={forceExtract}
						onForceExtractChange={setForceExtract}
						autoStartWorker={autoStartWorker}
						onAutoStartWorkerChange={setAutoStartWorker}
						autoExport={autoExport}
						onAutoExportChange={setAutoExport}
						exportFormat={exportFormat}
						onExportFormatChange={setExportFormat}
						exportCoords={exportCoords}
						onExportCoordsChange={setExportCoords}
						includeVectors={includeVectors}
						onIncludeVectorsChange={setIncludeVectors}
						onOpenSettings={onOpenSettings}
					/>
				</div>

				<div className="shrink-0 border-t border-border bg-muted/40 px-5 py-3 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
					<span className="text-xs text-foreground/80">
						{mangaId === "all"
							? "Chọn một bộ manga ở mục 1 để bắt đầu."
							: `Sẵn sàng chạy cho ${mangaTitle || mangaId}.`}
					</span>
					<div className="flex flex-wrap justify-end gap-2">
						<Button
							type="button"
							variant="outline"
							onClick={() => onOpenChange(false)}
						>
							Đóng
						</Button>
						<Button
							type="button"
							disabled={!canSubmit}
							onClick={() => launchMutation.mutate()}
						>
							{launchMutation.isPending ? (
								<Loader2
									className="mr-1.5 h-4 w-4 animate-spin"
									aria-hidden="true"
								/>
							) : (
								<Play className="mr-1.5 h-4 w-4" aria-hidden="true" />
							)}
							{launchMutation.isPending
								? "Đang xếp hàng…"
								: "Bắt đầu chạy trọn gói"}
						</Button>
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
};
