import { useMutation, useQuery } from "@tanstack/react-query";
import {
	AlertCircle,
	Cpu,
	Download,
	FolderHeart,
	Layers,
	Loader2,
	Play,
	ShieldAlert,
	Sparkles,
	Zap,
} from "lucide-react";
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
	PipelineReviewPolicy,
} from "@/types/semantic";

interface AutoPipelineDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	capabilities: CapabilitiesResponse;
	initialMangaId?: string | null;
	initialMangaTitle?: string | null;
	onStarted: (pipelineId: string) => void;
	onOpenSettings?: () => void;
}

const VLM_STAGE_KEYS = new Set(["vlm.page", "seq.coref", "seq.memory"]);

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
						Xuất dữ liệu hoàn toàn trên Worker nền (`arq:semantic`), đóng tab
						vẫn tiếp tục chạy.
					</DialogDescription>
				</DialogHeader>

				<div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 text-xs">
					{submitErr && (
						<div
							role="alert"
							className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-red-700 dark:text-red-300 space-y-1"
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

					{/* 2. Phase 1 & 2 */}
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
										onCheckedChange={(c) => setRunCuration(c === true)}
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
										onCheckedChange={(c) => setForceCuration(c === true)}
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
										setReviewPolicy(v as PipelineReviewPolicy)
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
												setReviewThreshold(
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
										onCheckedChange={(c) => setSavePageSet(c === true)}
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
										onCheckedChange={(c) => setFreezePageSet(c === true)}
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
									onChange={(e) => setPageSetName(e.target.value)}
									placeholder="Tự đặt theo mã lượt chạy"
									className="h-9 text-xs"
								/>
							</div>
						</div>
					</section>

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
								onClick={() => handleSelectPreset("full_local_gpu")}
								className="justify-start gap-1.5"
							>
								<Cpu className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
								<span className="truncate">
									Đầy đủ cục bộ ({runnableLocalStages.length})
								</span>
							</Button>
							<Button
								type="button"
								size="sm"
								variant={preset === "fast_cpu" ? "default" : "outline"}
								onClick={() => handleSelectPreset("fast_cpu")}
								className="justify-start gap-1.5"
							>
								<Zap className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
								<span className="truncate">Nhanh (CPU)</span>
							</Button>
							<Button
								type="button"
								size="sm"
								variant={preset === "bundle_only" ? "default" : "outline"}
								onClick={() => handleSelectPreset("bundle_only")}
								className="justify-start gap-1.5"
							>
								<Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
								<span className="truncate">Chỉ Bundle</span>
							</Button>
							<Button
								type="button"
								size="sm"
								variant={preset === "full_with_vlm" ? "default" : "outline"}
								onClick={() => handleSelectPreset("full_with_vlm")}
								className="justify-start gap-1.5"
							>
								<Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
								<span className="truncate">Đầy đủ + VLM</span>
							</Button>
							<Button
								type="button"
								size="sm"
								variant={preset === "custom" ? "default" : "outline"}
								onClick={() => handleSelectPreset("custom")}
								className="justify-start"
							>
								Tùy chỉnh stage…
							</Button>
						</div>

						{preset === "custom" && (
							<div className="space-y-2 rounded-lg border border-border p-2.5">
								<Input
									value={customStageQuery}
									onChange={(e) => setCustomStageQuery(e.target.value)}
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
																setCustomStages((prev) =>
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
															className="font-mono text-[11px] truncate cursor-pointer"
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
										setContextPolicy(v as "none" | "window" | "full_chapter")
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
								<span className="font-medium text-foreground/85">
									Backend VLM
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
								className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 space-y-2 text-xs"
							>
								<div className="flex items-center justify-between gap-2">
									<span className="flex items-center gap-1.5 font-semibold text-foreground">
										<ShieldAlert
											className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0"
											aria-hidden="true"
										/>
										Xác nhận gửi ảnh sang Gemini API ngoài
									</span>
									{!capabilities.policy.external_vlm_allowed &&
										onOpenSettings && (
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
										onCheckedChange={(c) => setExternalConfirmed(c === true)}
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
										onCheckedChange={(c) => setAutoBatchVlm(c === true)}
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
									onCheckedChange={(c) => setForceExtract(c === true)}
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
									onCheckedChange={(c) => setAutoStartWorker(c === true)}
								/>
								<label
									htmlFor="pipe-auto-worker"
									className="cursor-pointer text-foreground/85"
								>
									Tự bật Worker arq:semantic nếu đang tắt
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
								onCheckedChange={(c) => setAutoExport(c === true)}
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
										onValueChange={(v) => setExportFormat(v as ExportFormat)}
									>
										<SelectTrigger
											aria-label="Định dạng xuất tự động"
											className="w-full min-w-0"
										>
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											<SelectItem value="jsonl">
												JSONL + manifest.json
											</SelectItem>
											<SelectItem value="jsonl+npy">
												JSONL + NPY (kèm tensor)
											</SelectItem>
											<SelectItem value="parquet">Parquet (Snappy)</SelectItem>
										</SelectContent>
									</Select>
								</div>

								<div className="space-y-1">
									<span className="font-medium text-foreground/85">
										Hệ tọa độ
									</span>
									<Select
										value={exportCoords}
										onValueChange={(v) => setExportCoords(v as CoordMode)}
									>
										<SelectTrigger aria-label="Hệ tọa độ xuất tự động">
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											<SelectItem value="normalized">
												Chuẩn hóa [0..1] (normalized)
											</SelectItem>
											<SelectItem value="pixel">Pixel gốc</SelectItem>
										</SelectContent>
									</Select>
								</div>

								<div className="sm:col-span-2 flex items-center gap-2">
									<Checkbox
										id="pipe-export-vec"
										checked={includeVectors}
										onCheckedChange={(c) => setIncludeVectors(c === true)}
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
				</div>

				<div className="shrink-0 border-t border-border bg-muted/40 px-5 py-3 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
					<span className="text-[11px] text-foreground/80">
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
