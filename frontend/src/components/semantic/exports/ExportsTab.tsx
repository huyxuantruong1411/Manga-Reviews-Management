import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	AlertCircle,
	Download,
	FileJson,
	FilterX,
	FolderDown,
	PackagePlus,
	RefreshCw,
} from "lucide-react";
import type React from "react";
import { useCallback, useMemo, useState } from "react";
import { semanticApi } from "@/api/semantic";
import { ActionFeedbackBanner } from "@/components/semantic/ActionFeedbackBanner";
import { ExportCard } from "@/components/semantic/exports/ExportCard";
import { ExportLiveProgressCard } from "@/components/semantic/exports/ExportLiveProgressCard";
import {
	type ExportCoordFilter,
	type ExportFormatFilter,
	type ExportSortMode,
	type ExportStatusFilter,
	ExportToolbar,
} from "@/components/semantic/exports/ExportToolbar";
import { MangaBulkAuditExportDialog } from "@/components/semantic/exports/MangaBulkAuditExportDialog";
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
import { useActionFeedback } from "@/hooks/useActionFeedback";
import { useOptionalActivityTracker } from "@/hooks/useActivityTracker";
import { useAlert } from "@/hooks/useAlert";
import {
	createExportOperationId,
	useExportOperationProgress,
} from "@/hooks/useExportOperationProgress";
import { formatViNumber } from "@/lib/semanticFormat";
import type {
	CoordMode,
	ExportFormat,
	SemanticExportItem,
	SemanticExportState,
} from "@/types/semantic";

function resolveEffectiveState(exp: SemanticExportItem): SemanticExportState {
	if (exp.effective_state) return exp.effective_state;
	if (exp.is_expired) return "expired";
	const ms = Date.parse(exp.expires_at);
	if (
		!Number.isNaN(ms) &&
		ms < Date.now() &&
		(exp.state === "completed" || exp.state === "partial")
	) {
		return "expired";
	}
	return exp.state;
}

function resolveTotalBytes(exp: SemanticExportItem): number {
	if (typeof exp.total_bytes === "number" && exp.total_bytes >= 0) {
		return exp.total_bytes;
	}
	return exp.files.reduce((sum, f) => sum + (f.bytes || 0), 0);
}

function getCreatedMs(exp: SemanticExportItem): number {
	const ms = Date.parse(exp.created_at);
	return Number.isNaN(ms) ? 0 : ms;
}

export const ExportsTab: React.FC = () => {
	const queryClient = useQueryClient();
	const [sourceType, setSourceType] = useState<"set" | "job" | "manga">("set");
	const [selectedSetId, setSelectedSetId] = useState("");
	const [selectedJobId, setSelectedJobId] = useState("");
	const [selectedMangaId, setSelectedMangaId] = useState("");
	const [selectedChapterId, setSelectedChapterId] = useState("all");
	const [bulkDialogOpen, setBulkDialogOpen] = useState(false);
	const [format, setFormat] = useState<ExportFormat>("jsonl");
	const [coords, setCoords] = useState<CoordMode>("normalized");
	const [compact, setCompact] = useState(true);
	const [includeLayers, setIncludeLayers] = useState(true);
	const [includeOriginal, setIncludeOriginal] = useState(true);
	const [includePageImages, setIncludePageImages] = useState(true);
	const [includePdf, setIncludePdf] = useState(true);
	const [createNote, setCreateNote] = useState("");
	const [copiedExportId, setCopiedExportId] = useState<string | null>(null);
	const [savingNoteId, setSavingNoteId] = useState<string | null>(null);
	const [runningDqId, setRunningDqId] = useState<string | null>(null);
	const [generatingPdfId, setGeneratingPdfId] = useState<string | null>(null);
	const [createOpId, setCreateOpId] = useState<string | null>(null);
	const [pdfOpId, setPdfOpId] = useState<string | null>(null);

	const [searchQuery, setSearchQuery] = useState("");
	const [statusFilter, setStatusFilter] = useState<ExportStatusFilter>("all");
	const [formatFilter, setFormatFilter] = useState<ExportFormatFilter>("all");
	const [coordFilter, setCoordFilter] = useState<ExportCoordFilter>("all");
	const [sortMode, setSortMode] = useState<ExportSortMode>("newest");

	const feedback = useActionFeedback();
	const { showToast } = useAlert();
	const activity = useOptionalActivityTracker();

	const exportsQuery = useQuery({
		queryKey: ["semantic", "exports"],
		queryFn: semanticApi.listExports,
	});
	const setsQuery = useQuery({
		queryKey: ["semantic", "page-sets"],
		queryFn: semanticApi.listPageSets,
	});
	const jobsQuery = useQuery({
		queryKey: ["semantic", "jobs"],
		queryFn: () => semanticApi.listJobs({ limit: 30 }),
	});
	const mangasSummaryQuery = useQuery({
		queryKey: ["semantic", "extracted-mangas-summary"],
		queryFn: semanticApi.listExtractedMangasSummary,
		staleTime: 15_000,
	});

	const sets = setsQuery.data ?? [];
	const jobs = jobsQuery.data?.items ?? [];
	const extractedMangas = mangasSummaryQuery.data?.items ?? [];
	const effSetId = selectedSetId || sets[0]?.set_id || "";
	const effJobId = selectedJobId || jobs[0]?.job_id || "";
	const effMangaId = selectedMangaId || extractedMangas[0]?.manga_id || "";
	const activeSummaryManga =
		extractedMangas.find((m) => m.manga_id === effMangaId) ?? null;

	const createMutation = useMutation({
		mutationFn: async (opId?: string) => {
			const trimmedNote = createNote.trim();
			return semanticApi.createExport({
				set_id: sourceType === "set" ? effSetId : undefined,
				job_id: sourceType === "job" ? effJobId : undefined,
				manga_id: sourceType === "manga" ? effMangaId : undefined,
				chapter_ids:
					sourceType === "manga" && selectedChapterId !== "all"
						? [selectedChapterId]
						: undefined,
				format,
				coords,
				compact,
				note: trimmedNote || undefined,
				include_layers: format === "audit_pdf" ? includeLayers : undefined,
				include_original: format === "audit_pdf" ? includeOriginal : undefined,
				include_page_images:
					format === "audit_pdf" ? includePageImages : undefined,
				include_pdf: format === "audit_pdf" ? includePdf : undefined,
				operation_id: opId,
			});
		},
		onSuccess: (created) => {
			setCreateNote("");
			void queryClient.invalidateQueries({ queryKey: ["semantic", "exports"] });
			feedback.notifySuccess(
				`Đã tạo gói xuất bản ${created.export_id} (${formatViNumber(created.record_count)} bản ghi).`,
			);
		},
		onError: (err) => {
			feedback.notifyError(err, "Không thể tạo gói xuất bản dữ liệu.", () => {
				const retryOp = createExportOperationId("exp");
				setCreateOpId(retryOp);
				return createMutation.mutateAsync(retryOp);
			});
		},
		onSettled: () => {
			setCreateOpId(null);
		},
	});

	const createProgress = useExportOperationProgress(
		createOpId,
		createMutation.isPending,
		"Đang khởi tạo gói xuất bản trên máy chủ…",
	);

	const handleStartCreateExport = () => {
		const opId = createExportOperationId("exp");
		setCreateOpId(opId);
		showToast(`Đang bắt đầu tạo gói xuất bản (${format})…`, "info");
		createMutation.mutate(opId);
	};

	const updateNoteMutation = useMutation({
		mutationFn: async (vars: { exportId: string; note: string | null }) => {
			setSavingNoteId(vars.exportId);
			return semanticApi.updateExportNote(vars.exportId, vars.note);
		},
		onSuccess: (updated) => {
			void queryClient.invalidateQueries({ queryKey: ["semantic", "exports"] });
			feedback.notifySuccess(
				updated.note
					? `Đã lưu ghi chú cho gói ${updated.export_id}.`
					: `Đã xóa ghi chú của gói ${updated.export_id}.`,
			);
		},
		onError: (err, vars) => {
			feedback.notifyError(
				err,
				`Không thể lưu ghi chú cho gói ${vars.exportId}.`,
				() => updateNoteMutation.mutateAsync(vars),
			);
		},
		onSettled: () => {
			setSavingNoteId(null);
		},
	});

	const handleCopyManifest = useCallback(
		async (exportId: string, manifest: Record<string, unknown>) => {
			try {
				await navigator.clipboard.writeText(JSON.stringify(manifest, null, 2));
				setCopiedExportId(exportId);
				setTimeout(() => setCopiedExportId(null), 1800);
			} catch {
				// Ignore clipboard permission failure
			}
		},
		[],
	);

	const runDqMutation = useMutation({
		mutationFn: async (exportId: string) => {
			setRunningDqId(exportId);
			return semanticApi.runExportDqReport(exportId);
		},
		onSuccess: (report, exportId) => {
			void queryClient.invalidateQueries({ queryKey: ["semantic", "exports"] });
			feedback.notifySuccess(
				`Kiểm định chất lượng ${exportId}: ${report.summary.pass} PASS · ${report.summary.warn} WARN · ${report.summary.fail} FAIL.`,
			);
		},
		onError: (err, exportId) => {
			feedback.notifyError(
				err,
				`Không thể chạy báo cáo chất lượng dữ liệu cho gói ${exportId}.`,
				() => runDqMutation.mutateAsync(exportId),
			);
		},
		onSettled: () => {
			setRunningDqId(null);
		},
	});

	const handleRunDqReport = useCallback(
		async (exportId: string) => {
			await runDqMutation.mutateAsync(exportId);
		},
		[runDqMutation],
	);

	const generatePdfMutation = useMutation({
		mutationFn: async (vars: {
			exportId: string;
			force: boolean;
			opId: string;
		}) => {
			setGeneratingPdfId(vars.exportId);
			setPdfOpId(vars.opId);
			showToast(
				`Đang bắt đầu tạo PDF & gói kiểm định AI cho ${vars.exportId}…`,
				"info",
			);
			return semanticApi.generateExportAuditPdf(vars.exportId, {
				force: vars.force,
				operation_id: vars.opId,
			});
		},
		onSuccess: (updated) => {
			void queryClient.invalidateQueries({ queryKey: ["semantic", "exports"] });
			feedback.notifySuccess(
				`Đã tạo gói kiểm định AI (PDF + ZIP) cho ${updated.export_id}.`,
			);
		},
		onError: (err, vars) => {
			feedback.notifyError(
				err,
				`Không thể tạo PDF kiểm định cho gói ${vars.exportId}.`,
				() =>
					generatePdfMutation.mutateAsync({
						exportId: vars.exportId,
						force: vars.force,
						opId: createExportOperationId("pdf"),
					}),
			);
		},
		onSettled: () => {
			setGeneratingPdfId(null);
			setPdfOpId(null);
		},
	});

	const pdfProgress = useExportOperationProgress(
		pdfOpId,
		generatePdfMutation.isPending,
		"Đang khởi tạo tạo PDF kiểm định AI…",
	);

	const handleGenerateAuditPdf = useCallback(
		async (exportId: string, force: boolean) => {
			await generatePdfMutation.mutateAsync({
				exportId,
				force,
				opId: createExportOperationId("pdf"),
			});
		},
		[generatePdfMutation],
	);

	const handleSaveNote = useCallback(
		async (exportId: string, note: string | null) => {
			await updateNoteMutation.mutateAsync({ exportId, note });
		},
		[updateNoteMutation],
	);

	const allExports = exportsQuery.data?.items ?? [];

	const { latestExport, completedCount, issueCount, expiredCount } =
		useMemo(() => {
			let newest: SemanticExportItem | null = null;
			let newestMs = -1;
			let completed = 0;
			let issues = 0;
			let expired = 0;

			for (const exp of allExports) {
				const st = resolveEffectiveState(exp);
				if (st === "completed") completed += 1;
				else if (st === "partial" || st === "failed") issues += 1;
				else if (st === "expired") expired += 1;

				const ms = getCreatedMs(exp);
				if (newest === null || ms > newestMs) {
					newest = exp;
					newestMs = ms;
				}
			}

			return {
				latestExport: newest,
				completedCount: completed,
				issueCount: issues,
				expiredCount: expired,
			};
		}, [allExports]);

	const filteredExports = useMemo(() => {
		const q = searchQuery.trim().toLowerCase();
		const list = allExports.filter((exp) => {
			const st = resolveEffectiveState(exp);
			if (statusFilter !== "all" && st !== statusFilter) return false;
			if (formatFilter !== "all" && exp.format !== formatFilter) return false;
			if (coordFilter !== "all" && exp.coords !== coordFilter) return false;
			if (!q) return true;

			const src = exp.source ?? {};
			const haystack = [
				exp.export_id,
				exp.note ?? "",
				exp.error ?? "",
				exp.source_label ?? "",
				typeof src.name === "string" ? src.name : "",
				typeof src.set_id === "string" ? src.set_id : "",
				typeof src.job_id === "string" ? src.job_id : "",
				...(exp.manga_titles ?? []),
				...exp.files.map((f) => f.name),
			]
				.join(" ")
				.toLowerCase();
			return haystack.includes(q);
		});

		const sorted = [...list];
		sorted.sort((a, b) => {
			if (sortMode === "oldest") return getCreatedMs(a) - getCreatedMs(b);
			if (sortMode === "records_desc")
				return (
					b.record_count - a.record_count || getCreatedMs(b) - getCreatedMs(a)
				);
			if (sortMode === "size_desc")
				return (
					resolveTotalBytes(b) - resolveTotalBytes(a) ||
					getCreatedMs(b) - getCreatedMs(a)
				);
			return getCreatedMs(b) - getCreatedMs(a);
		});
		return sorted;
	}, [
		allExports,
		searchQuery,
		statusFilter,
		formatFilter,
		coordFilter,
		sortMode,
	]);

	const hasActiveFilters =
		searchQuery.trim().length > 0 ||
		statusFilter !== "all" ||
		formatFilter !== "all" ||
		coordFilter !== "all" ||
		sortMode !== "newest";

	const handleResetFilters = () => {
		setSearchQuery("");
		setStatusFilter("all");
		setFormatFilter("all");
		setCoordFilter("all");
		setSortMode("newest");
	};

	const canCreate =
		(sourceType === "set"
			? Boolean(effSetId)
			: sourceType === "job"
				? Boolean(effJobId)
				: Boolean(effMangaId)) &&
		(format !== "audit_pdf" || includePageImages || includePdf) &&
		!createMutation.isPending;

	return (
		<div className="space-y-6">
			<ActionFeedbackBanner
				inlineError={feedback.inlineError}
				undoState={feedback.undoState}
				onRetry={() => void feedback.retryLast()}
				onDismissError={feedback.clearError}
				onTriggerUndo={() => void feedback.triggerUndo()}
				onDismissUndo={feedback.dismissUndo}
			/>

			{/* Export Builder */}
			<Card>
				<CardHeader className="pb-3">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<CardTitle className="text-base flex items-center gap-2">
							<PackagePlus
								className="h-4 w-4 text-brand-orange"
								aria-hidden="true"
							/>
							<span>Đóng gói xuất bản dữ liệu &amp; Báo cáo kiểm định AI</span>
						</CardTitle>
						<Button
							type="button"
							size="sm"
							data-testid="exports-bulk-manga-btn"
							onClick={() => setBulkDialogOpen(true)}
						>
							<FolderDown className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							Tải hàng loạt theo Manga (PDF + Ảnh + ZIP)
						</Button>
					</div>
				</CardHeader>
				<CardContent className="space-y-4">
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
						<div className="space-y-1">
							<span className="text-xs font-medium text-muted-foreground">
								Loại nguồn
							</span>
							<Select
								value={sourceType}
								onValueChange={(v) =>
									setSourceType(v as "set" | "job" | "manga")
								}
							>
								<SelectTrigger
									aria-label="Loại nguồn xuất bản"
									className="w-full min-w-0 cursor-pointer"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="set">Từ Tập trang (PageSet)</SelectItem>
									<SelectItem value="job">Từ Job đã chạy</SelectItem>
									<SelectItem value="manga">
										Theo bộ Manga (toàn bộ trang)
									</SelectItem>
								</SelectContent>
							</Select>
						</div>

						<div className="space-y-1">
							<span className="text-xs font-medium text-muted-foreground">
								{sourceType === "set"
									? "Chọn tập trang"
									: sourceType === "job"
										? "Chọn job"
										: "Chọn bộ manga"}
							</span>
							{sourceType === "set" ? (
								<Select value={effSetId} onValueChange={setSelectedSetId}>
									<SelectTrigger
										aria-label="Chọn tập trang để xuất"
										className="w-full min-w-0 cursor-pointer"
									>
										<SelectValue placeholder="Chưa có tập trang" />
									</SelectTrigger>
									<SelectContent>
										{sets.map((s) => (
											<SelectItem key={s.set_id} value={s.set_id}>
												{s.name}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							) : sourceType === "job" ? (
								<Select value={effJobId} onValueChange={setSelectedJobId}>
									<SelectTrigger
										aria-label="Chọn job để xuất"
										className="w-full min-w-0 cursor-pointer"
									>
										<SelectValue placeholder="Chưa có job" />
									</SelectTrigger>
									<SelectContent>
										{jobs.map((j) => (
											<SelectItem key={j.job_id} value={j.job_id}>
												{j.name || j.job_id}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							) : (
								<Select
									value={effMangaId}
									onValueChange={(val) => {
										setSelectedMangaId(val);
										setSelectedChapterId("all");
									}}
								>
									<SelectTrigger
										aria-label="Chọn bộ manga để xuất"
										className="w-full min-w-0 cursor-pointer"
									>
										<SelectValue placeholder="Chưa có manga đã trích xuất" />
									</SelectTrigger>
									<SelectContent>
										{extractedMangas.map((m) => (
											<SelectItem key={m.manga_id} value={m.manga_id}>
												{m.manga_title} ({m.total_pages} trang)
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							)}
						</div>

						<div className="space-y-1">
							<span className="text-xs font-medium text-muted-foreground">
								Định dạng gói
							</span>
							<Select
								value={format}
								onValueChange={(v) => setFormat(v as ExportFormat)}
							>
								<SelectTrigger
									aria-label="Định dạng gói xuất bản"
									className="w-full min-w-0 cursor-pointer"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="jsonl">JSONL + manifest.json</SelectItem>
									<SelectItem value="jsonl+npy">
										JSONL + Vector (.npy)
									</SelectItem>
									<SelectItem value="parquet">
										Parquet (Snappy) + manifest.json
									</SelectItem>
									<SelectItem value="audit_pdf">
										Gói kiểm định AI (PDF + JSONL + DQ + ZIP)
									</SelectItem>
								</SelectContent>
							</Select>
						</div>

						<div className="space-y-1">
							<span className="text-xs font-medium text-muted-foreground">
								Hệ tọa độ xuất ra
							</span>
							<Select
								value={coords}
								onValueChange={(v) => setCoords(v as CoordMode)}
							>
								<SelectTrigger
									aria-label="Hệ tọa độ xuất bản"
									className="w-full min-w-0 cursor-pointer"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="normalized">Chuẩn hóa [0..1]</SelectItem>
									<SelectItem value="pixel">Pixel gốc</SelectItem>
									<SelectItem value="lmm_1000">LMM [0..1000]</SelectItem>
								</SelectContent>
							</Select>
						</div>
					</div>

					<div className="flex flex-col gap-3 sm:flex-row sm:items-end">
						<div className="space-y-1 flex-1 min-w-0">
							<label
								htmlFor="export-create-note"
								className="text-xs font-medium text-muted-foreground"
							>
								Ghi chú (tùy chọn)
							</label>
							<Input
								id="export-create-note"
								aria-label="Ghi chú khi tạo gói xuất"
								value={createNote}
								onChange={(e) => setCreateNote(e.target.value)}
								maxLength={500}
								placeholder="VD: Đợt xuất sau khi sửa seq.reid, dùng để train..."
								className="w-full min-w-0"
							/>
						</div>
						<Button
							type="button"
							disabled={!canCreate}
							className="cursor-pointer disabled:cursor-not-allowed shrink-0"
							onClick={handleStartCreateExport}
						>
							<Download className="mr-2 h-4 w-4" aria-hidden="true" />
							{createMutation.isPending
								? `Đang tạo gói… ${createProgress.progressPct}%`
								: "Tạo gói xuất bản"}
						</Button>
					</div>

					{createMutation.isPending ? (
						<ExportLiveProgressCard
							testId="exports-create-progress"
							title={`Đang tạo gói xuất bản (${format.toUpperCase()})`}
							variant={
								format === "audit_pdf" ? "audit_bulk" : "standard_export"
							}
							phase={createProgress.phase}
							stepLabel={createProgress.stepLabel}
							progressPct={createProgress.progressPct}
							current={createProgress.current}
							total={createProgress.total}
							unit={createProgress.unit}
							detail={createProgress.detail}
							elapsedSec={createProgress.elapsedSec}
							logs={createProgress.logs}
							onOpenLiveDrawer={
								activity ? () => activity.openDrawerAt("live") : undefined
							}
						/>
					) : null}

					{sourceType === "manga" && activeSummaryManga ? (
						<div className="max-w-xs space-y-1">
							<span className="text-xs font-medium text-muted-foreground">
								Phạm vi chương
							</span>
							<Select
								value={selectedChapterId}
								onValueChange={setSelectedChapterId}
							>
								<SelectTrigger
									aria-label="Chọn chương để xuất"
									className="w-full min-w-0 cursor-pointer"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="all">
										Tất cả chương ({activeSummaryManga.total_pages} trang)
									</SelectItem>
									{activeSummaryManga.chapters.map((ch) => (
										<SelectItem key={ch.chapter_id} value={ch.chapter_id}>
											Ch.{ch.chapter_number || "?"} ({ch.page_count} trang)
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
					) : null}

					<div className="flex flex-wrap gap-x-6 gap-y-2">
						<label
							htmlFor="export-compact-checkbox"
							className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none"
						>
							<Checkbox
								id="export-compact-checkbox"
								checked={compact}
								onCheckedChange={(v) => setCompact(Boolean(v))}
								className="cursor-pointer"
							/>
							<span>
								Xuất gọn (mặc định: bỏ bun.* trùng lặp, keypoints thô và đồ thị
								toàn chương; bỏ chọn để xuất đầy đủ)
							</span>
						</label>
						{format === "audit_pdf" ? (
							<>
								<label
									htmlFor="export-include-page-images-checkbox"
									className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none"
								>
									<Checkbox
										id="export-include-page-images-checkbox"
										checked={includePageImages}
										onCheckedChange={(v) => setIncludePageImages(Boolean(v))}
										className="cursor-pointer"
									/>
									<span>
										Xuất hàng loạt ảnh gốc + ảnh lớp phủ + JSON từng trang
									</span>
								</label>
								<label
									htmlFor="export-include-layers-checkbox"
									className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none"
								>
									<Checkbox
										id="export-include-layers-checkbox"
										checked={includeLayers}
										onCheckedChange={(v) => setIncludeLayers(Boolean(v))}
										className="cursor-pointer"
									/>
									<span>
										Kèm 4 lớp ảnh phụ (Lineart, Screentone, Text Mask, Clean
										Art)
									</span>
								</label>
								<label
									htmlFor="export-include-pdf-checkbox"
									className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none"
								>
									<Checkbox
										id="export-include-pdf-checkbox"
										checked={includePdf}
										onCheckedChange={(v) => setIncludePdf(Boolean(v))}
										className="cursor-pointer"
									/>
									<span>Tạo báo cáo PDF tổng hợp</span>
								</label>
								{includePdf ? (
									<label
										htmlFor="export-include-original-checkbox"
										className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none"
									>
										<Checkbox
											id="export-include-original-checkbox"
											checked={includeOriginal}
											onCheckedChange={(v) => setIncludeOriginal(Boolean(v))}
											className="cursor-pointer"
										/>
										<span>Trong PDF: song song Ảnh gốc + Lớp phủ SVG</span>
									</label>
								) : null}
							</>
						) : null}
					</div>
				</CardContent>
			</Card>

			{/* Exports List */}
			{exportsQuery.isLoading ? (
				<div
					className="space-y-3"
					role="status"
					aria-label="Đang tải danh sách gói xuất"
				>
					<Skeleton className="h-24 w-full" />
					<Skeleton className="h-24 w-full" />
				</div>
			) : exportsQuery.isError ? (
				<Card className="border-destructive/40">
					<CardContent className="py-8 flex flex-col items-center gap-3 text-center">
						<AlertCircle
							className="h-8 w-8 text-destructive"
							aria-hidden="true"
						/>
						<p className="text-sm text-muted-foreground">
							Không tải được danh sách gói xuất bản.
						</p>
						<Button
							type="button"
							className="cursor-pointer"
							onClick={() => void exportsQuery.refetch()}
						>
							<RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
							Thử lại
						</Button>
					</CardContent>
				</Card>
			) : allExports.length === 0 ? (
				<Card>
					<CardContent className="py-10 text-center space-y-2">
						<FileJson
							className="mx-auto h-10 w-10 text-muted-foreground"
							aria-hidden="true"
						/>
						<p className="text-sm font-medium">Chưa có gói xuất bản nào</p>
						<p className="text-xs text-muted-foreground">
							Chọn Tập trang hoặc Job ở biểu mẫu phía trên và nhấn &ldquo;Tạo
							gói xuất bản&rdquo; để sinh tệp JSONL kèm manifest SHA-256.
						</p>
					</CardContent>
				</Card>
			) : (
				<div className="space-y-4">
					<ExportToolbar
						totalCount={allExports.length}
						filteredCount={filteredExports.length}
						completedCount={completedCount}
						issueCount={issueCount}
						expiredCount={expiredCount}
						latestExport={latestExport}
						searchQuery={searchQuery}
						statusFilter={statusFilter}
						formatFilter={formatFilter}
						coordFilter={coordFilter}
						sortMode={sortMode}
						hasActiveFilters={hasActiveFilters}
						isFetching={exportsQuery.isFetching}
						onSearchChange={setSearchQuery}
						onStatusChange={setStatusFilter}
						onFormatChange={setFormatFilter}
						onCoordChange={setCoordFilter}
						onSortChange={setSortMode}
						onResetFilters={handleResetFilters}
						onRefresh={() => void exportsQuery.refetch()}
					/>

					{filteredExports.length === 0 ? (
						<Card>
							<CardContent className="py-10 text-center space-y-3">
								<FileJson
									className="mx-auto h-8 w-8 text-muted-foreground"
									aria-hidden="true"
								/>
								<p className="text-sm font-medium">
									Không tìm thấy gói xuất phù hợp với bộ lọc
								</p>
								<Button
									type="button"
									size="sm"
									variant="outline"
									className="cursor-pointer"
									onClick={handleResetFilters}
								>
									<FilterX className="mr-1.5 h-3.5 w-3.5" aria-hidden={true} />
									Xóa bộ lọc
								</Button>
							</CardContent>
						</Card>
					) : (
						<div className="space-y-3">
							{filteredExports.map((exp) => (
								<ExportCard
									key={exp.export_id}
									exp={exp}
									isLatest={latestExport?.export_id === exp.export_id}
									isCopied={copiedExportId === exp.export_id}
									isSavingNote={savingNoteId === exp.export_id}
									isRunningDq={runningDqId === exp.export_id}
									isGeneratingPdf={generatingPdfId === exp.export_id}
									generatingPdfProgress={
										generatingPdfId === exp.export_id ? pdfProgress : null
									}
									onOpenLiveDrawer={
										activity ? () => activity.openDrawerAt("live") : undefined
									}
									onCopyManifest={handleCopyManifest}
									onSaveNote={handleSaveNote}
									onRunDqReport={handleRunDqReport}
									onGenerateAuditPdf={handleGenerateAuditPdf}
								/>
							))}
						</div>
					)}
				</div>
			)}

			<MangaBulkAuditExportDialog
				open={bulkDialogOpen}
				onOpenChange={setBulkDialogOpen}
				initialMangaId={selectedMangaId || null}
				initialCoords={coords}
			/>
		</div>
	);
};
