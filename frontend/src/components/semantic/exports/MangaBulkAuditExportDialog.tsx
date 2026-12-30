import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	AlertCircle,
	AlertTriangle,
	Archive,
	BookOpen,
	CheckCircle2,
	Download,
	FileText,
	FolderDown,
	RefreshCw,
	Search,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiErrorMessage } from "@/api/client";
import { semanticApi } from "@/api/semantic";
import { ExportLiveProgressCard } from "@/components/semantic/exports/ExportLiveProgressCard";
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
import { Skeleton } from "@/components/ui/skeleton";
import { useOptionalActivityTracker } from "@/hooks/useActivityTracker";
import { useAlert } from "@/hooks/useAlert";
import {
	createExportOperationId,
	useExportOperationProgress,
} from "@/hooks/useExportOperationProgress";
import {
	type DownloadProgressSnapshot,
	downloadFileWithProgress,
} from "@/lib/downloadWithProgress";
import { formatBytes, formatViNumber } from "@/lib/semanticFormat";
import type {
	CoordMode,
	ExtractedMangaSummaryDTO,
	SemanticExportItem,
} from "@/types/semantic";

const DEFAULT_LAYERS = ["panels", "balloons", "text", "entities"] as const;

const LAYER_LABELS: Record<(typeof DEFAULT_LAYERS)[number], string> = {
	panels: "Khung tranh",
	balloons: "Bong bóng thoại",
	text: "Văn bản (OCR)",
	entities: "Nhân vật (Face/Body)",
};

export interface MangaBulkAuditExportDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	initialMangaId?: string | null;
	initialCoords?: CoordMode;
	initialLayers?: string[];
	onGoExtract?: () => void;
	onExportCreated?: (exp: SemanticExportItem) => void;
}

export const MangaBulkAuditExportDialog: React.FC<
	MangaBulkAuditExportDialogProps
> = ({
	open,
	onOpenChange,
	initialMangaId = null,
	initialCoords = "normalized",
	initialLayers,
	onGoExtract,
	onExportCreated,
}) => {
	const queryClient = useQueryClient();
	const { showToast } = useAlert();
	const activity = useOptionalActivityTracker();

	const [searchText, setSearchText] = useState("");
	const [selectedMangaId, setSelectedMangaId] = useState<string>("");
	const [chapterMode, setChapterMode] = useState<"all" | "selected">("all");
	const [selectedChapterIds, setSelectedChapterIds] = useState<string[]>([]);
	const [overlayLayers, setOverlayLayers] = useState<string[]>([
		...DEFAULT_LAYERS,
	]);
	const [includePageImages, setIncludePageImages] = useState(true);
	const [includeLayers, setIncludeLayers] = useState(true);
	const [includePdf, setIncludePdf] = useState(true);
	const [includeOriginal, setIncludeOriginal] = useState(true);
	const [compact, setCompact] = useState(true);
	const [autoDownload, setAutoDownload] = useState(true);
	const [coords, setCoords] = useState<CoordMode>(initialCoords);
	const [note, setNote] = useState("");
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const [createdExport, setCreatedExport] = useState<SemanticExportItem | null>(
		null,
	);
	const [activeOpId, setActiveOpId] = useState<string | null>(null);
	const [downloadingFile, setDownloadingFile] = useState<string | null>(null);
	const [dlProgress, setDlProgress] = useState<DownloadProgressSnapshot | null>(
		null,
	);

	const progressSectionRef = useRef<HTMLDivElement | null>(null);
	const readySectionRef = useRef<HTMLElement | null>(null);
	const errorSectionRef = useRef<HTMLDivElement | null>(null);

	const summaryQuery = useQuery({
		queryKey: ["semantic", "extracted-mangas-summary"],
		queryFn: semanticApi.listExtractedMangasSummary,
		enabled: open,
		staleTime: 15_000,
	});

	const mangas = summaryQuery.data?.items ?? [];

	const filteredMangas = useMemo(() => {
		const q = searchText.trim().toLowerCase();
		if (!q) return mangas;
		return mangas.filter(
			(m) =>
				m.manga_title.toLowerCase().includes(q) ||
				m.manga_id.toLowerCase().includes(q),
		);
	}, [mangas, searchText]);

	useEffect(() => {
		if (!open) return;
		setErrorMsg(null);
		setCreatedExport(null);
		setActiveOpId(null);
		setDownloadingFile(null);
		setDlProgress(null);
		setCoords(initialCoords);
		setOverlayLayers(
			initialLayers && initialLayers.length > 0
				? [...initialLayers]
				: [...DEFAULT_LAYERS],
		);
	}, [open, initialCoords, initialLayers]);

	useEffect(() => {
		if (!open || mangas.length === 0) return;
		const preferred =
			initialMangaId &&
			initialMangaId !== "all" &&
			mangas.some((m) => m.manga_id === initialMangaId)
				? initialMangaId
				: mangas[0].manga_id;
		setSelectedMangaId((prev) =>
			prev && mangas.some((m) => m.manga_id === prev) ? prev : preferred,
		);
	}, [open, initialMangaId, mangas]);

	const activeManga: ExtractedMangaSummaryDTO | null = useMemo(
		() => mangas.find((m) => m.manga_id === selectedMangaId) ?? null,
		[mangas, selectedMangaId],
	);

	useEffect(() => {
		if (!activeManga) {
			setSelectedChapterIds([]);
			return;
		}
		setChapterMode("all");
		setSelectedChapterIds(activeManga.chapters.map((c) => c.chapter_id));
	}, [activeManga]);

	const selectedChapters = useMemo(() => {
		if (!activeManga) return [];
		if (chapterMode === "all") return activeManga.chapters;
		const wanted = new Set(selectedChapterIds);
		return activeManga.chapters.filter((c) => wanted.has(c.chapter_id));
	}, [activeManga, chapterMode, selectedChapterIds]);

	const selectedPagesCount = useMemo(
		() => selectedChapters.reduce((sum, c) => sum + c.page_count, 0),
		[selectedChapters],
	);

	const handleTrackedDownload = useCallback(
		async (exportId: string, filename: string) => {
			setErrorMsg(null);
			setDownloadingFile(filename);
			setDlProgress({
				phase: "preparing",
				phaseLabel: `Đang chuẩn bị tải ${filename}…`,
				loadedBytes: 0,
				totalBytes: null,
				progressPct: 4,
				speedBps: null,
				elapsedSec: 0,
			});
			showToast(`Đang bắt đầu tải ${filename}…`, "info");
			try {
				const result = await downloadFileWithProgress({
					url: semanticApi.getExportDownloadUrl(exportId, filename),
					filename,
					label: `Tải ${filename} (${exportId})`,
					onProgress: (snap) => setDlProgress(snap),
				});
				showToast(
					`Đã tải xong ${result.filename} (${formatBytes(result.bytes)}).`,
					"success",
				);
			} catch (err) {
				const msg =
					err instanceof Error ? err.message : `Không thể tải ${filename}.`;
				setErrorMsg(msg);
				showToast(msg, "error");
			} finally {
				setDownloadingFile(null);
				setDlProgress(null);
			}
		},
		[showToast],
	);

	const exportMutation = useMutation({
		mutationFn: async (opId: string) => {
			if (!activeManga) {
				throw new Error("Vui lòng chọn một bộ manga.");
			}
			const chapterIds =
				chapterMode === "selected" ? selectedChapterIds : undefined;
			return semanticApi.createExport({
				manga_id: activeManga.manga_id,
				chapter_ids: chapterIds,
				format: "audit_pdf",
				coords,
				compact,
				include_layers: includeLayers,
				include_original: includeOriginal,
				include_page_images: includePageImages,
				include_pdf: includePdf,
				overlay_layers: overlayLayers,
				pdf_max_pages: Math.min(300, Math.max(1, selectedPagesCount || 120)),
				operation_id: opId,
				note:
					note.trim() ||
					`Tải hàng loạt ${activeManga.manga_title} (${selectedPagesCount} trang)`,
			});
		},
		onSuccess: (exp) => {
			setErrorMsg(null);
			setCreatedExport(exp);
			void queryClient.invalidateQueries({ queryKey: ["semantic", "exports"] });
			onExportCreated?.(exp);

			const totalBytes =
				typeof exp.total_bytes === "number" && exp.total_bytes >= 0
					? exp.total_bytes
					: exp.files.reduce((sum, f) => sum + (f.bytes || 0), 0);
			showToast(
				`Đã đóng gói xong ${exp.export_id} (${formatViNumber(exp.record_count)} trang · ${formatBytes(totalBytes)}).`,
				"success",
			);

			window.setTimeout(() => {
				readySectionRef.current?.scrollIntoView({
					behavior: "smooth",
					block: "nearest",
				});
			}, 80);

			if (autoDownload) {
				const preferred =
					exp.files.find((f) => f.name === "audit_bundle.zip") ??
					exp.files.find((f) => f.name === "audit_report.pdf") ??
					exp.files[0];
				if (preferred) {
					void handleTrackedDownload(exp.export_id, preferred.name);
				}
			}
		},
		onError: (err) => {
			const msg = apiErrorMessage(
				err,
				"Không thể tạo gói tải hàng loạt cho bộ manga này.",
			);
			setErrorMsg(msg);
			showToast(msg, "error");
			window.setTimeout(() => {
				errorSectionRef.current?.scrollIntoView({
					behavior: "smooth",
					block: "nearest",
				});
			}, 80);
		},
	});

	const liveProgress = useExportOperationProgress(
		activeOpId,
		exportMutation.isPending,
		`Đang khởi tạo đóng gói ${selectedPagesCount} trang…`,
	);

	const handleStartExport = () => {
		const opId = createExportOperationId("bulk");
		setActiveOpId(opId);
		setErrorMsg(null);
		setCreatedExport(null);
		showToast(
			`Đang đóng gói ${formatViNumber(selectedPagesCount)} trang cho ${activeManga?.manga_title ?? "manga"}…`,
			"info",
		);
		exportMutation.mutate(opId);
		window.setTimeout(() => {
			progressSectionRef.current?.scrollIntoView({
				behavior: "smooth",
				block: "nearest",
			});
		}, 60);
	};

	const toggleOverlayLayer = (layer: string, checked: boolean) => {
		setOverlayLayers((prev) =>
			checked
				? prev.includes(layer)
					? prev
					: [...prev, layer]
				: prev.filter((x) => x !== layer),
		);
	};

	const toggleChapter = (chapterId: string, checked: boolean) => {
		setSelectedChapterIds((prev) =>
			checked
				? prev.includes(chapterId)
					? prev
					: [...prev, chapterId]
				: prev.filter((x) => x !== chapterId),
		);
	};

	const canSubmit =
		Boolean(activeManga) &&
		selectedPagesCount > 0 &&
		(includePageImages || includePdf) &&
		overlayLayers.length > 0 &&
		!exportMutation.isPending;

	const zipFile = createdExport?.files.find(
		(f) => f.name === "audit_bundle.zip",
	);
	const pdfFile = createdExport?.files.find(
		(f) => f.name === "audit_report.pdf",
	);

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent
				data-testid="manga-bulk-audit-dialog"
				className="flex flex-col max-h-[90dvh] w-full sm:max-w-2xl p-0 gap-0 overflow-hidden"
			>
				<DialogHeader className="shrink-0 border-b border-border px-5 py-4 pr-12">
					<DialogTitle className="flex items-center gap-2 text-base">
						<FolderDown
							className="h-4 w-4 text-brand-orange shrink-0"
							aria-hidden="true"
						/>
						<span>Tải hàng loạt toàn bộ trang &amp; báo cáo theo Manga</span>
					</DialogTitle>
					<DialogDescription className="text-xs text-muted-foreground">
						Chọn bộ manga và phạm vi chương để đóng gói tất cả ảnh gốc, ảnh lớp
						phủ trích xuất, 4 lớp ảnh phụ, JSON từng trang, PDF tổng hợp và
						prompt kiểm định AI vào một tệp ZIP duy nhất.
					</DialogDescription>
				</DialogHeader>

				<div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 text-xs">
					{summaryQuery.isLoading ? (
						<div className="space-y-3" role="status">
							<Skeleton className="h-24 w-full" />
							<Skeleton className="h-28 w-full" />
							<Skeleton className="h-24 w-full" />
						</div>
					) : summaryQuery.isError ? (
						<div className="rounded-lg border border-destructive/40 bg-destructive/5 p-6 text-center space-y-3">
							<AlertCircle
								className="mx-auto h-8 w-8 text-destructive"
								aria-hidden="true"
							/>
							<p className="text-sm text-muted-foreground">
								Không tải được danh sách bộ manga đã trích xuất.
							</p>
							<Button
								type="button"
								size="sm"
								onClick={() => void summaryQuery.refetch()}
							>
								<RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
								Thử lại
							</Button>
						</div>
					) : mangas.length === 0 ? (
						<div className="rounded-lg border border-border p-8 text-center space-y-3">
							<BookOpen
								className="mx-auto h-9 w-9 text-muted-foreground"
								aria-hidden="true"
							/>
							<p className="text-sm font-medium">
								Chưa có bộ manga nào được trích xuất đặc trưng
							</p>
							<p className="text-xs text-muted-foreground">
								Hãy chạy pipeline hoặc job trích xuất trước khi tải gói kiểm
								định hàng loạt.
							</p>
							{onGoExtract ? (
								<Button
									type="button"
									size="sm"
									onClick={() => {
										onOpenChange(false);
										onGoExtract();
									}}
								>
									Đi tới tab Trích xuất
								</Button>
							) : null}
						</div>
					) : (
						<>
							{/* Step 1: Select Manga */}
							<section className="space-y-2 rounded-lg border border-border p-3">
								<div className="flex flex-wrap items-center justify-between gap-2">
									<span className="font-semibold text-foreground">
										1. Chọn bộ Manga đã trích xuất ({mangas.length})
									</span>
									<Badge variant="secondary">
										Tổng: {formatViNumber(summaryQuery.data?.total_pages ?? 0)}{" "}
										trang
									</Badge>
								</div>

								{mangas.length > 4 ? (
									<div className="relative">
										<Search
											className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground"
											aria-hidden="true"
										/>
										<Input
											value={searchText}
											onChange={(e) => setSearchText(e.target.value)}
											placeholder="Lọc nhanh tên manga…"
											aria-label="Lọc nhanh bộ manga để tải hàng loạt"
											className="h-8 pl-8 text-xs"
										/>
									</div>
								) : null}

								<ScrollArea className="max-h-44">
									<div className="grid grid-cols-1 gap-2 pr-2 sm:grid-cols-2">
										{filteredMangas.map((m) => {
											const isSelected = m.manga_id === selectedMangaId;
											return (
												<Button
													key={m.manga_id}
													type="button"
													variant={isSelected ? "default" : "outline"}
													onClick={() => {
														setSelectedMangaId(m.manga_id);
														setCreatedExport(null);
														setErrorMsg(null);
													}}
													className="h-auto w-full flex-col items-start justify-start gap-1 p-2.5 text-left"
												>
													<span className="w-full truncate font-semibold text-xs">
														{m.manga_title}
													</span>
													<span className="flex flex-wrap items-center gap-1.5 text-xs font-normal opacity-90">
														<span>{m.chapters.length} chương</span>
														<span>•</span>
														<span>{formatViNumber(m.total_pages)} trang</span>
														{m.stale_pages > 0 ? (
															<span className="inline-flex items-center gap-0.5 text-warning-foreground">
																<AlertTriangle
																	className="h-3 w-3"
																	aria-hidden="true"
																/>
																{m.stale_pages} cũ
															</span>
														) : null}
													</span>
												</Button>
											);
										})}
									</div>
								</ScrollArea>
							</section>

							{/* Step 2: Select Chapters */}
							{activeManga ? (
								<section className="space-y-2 rounded-lg border border-border p-3">
									<div className="flex flex-wrap items-center justify-between gap-2">
										<span className="font-semibold text-foreground">
											2. Chọn phạm vi chương
										</span>
										<Badge variant="outline">
											Đã chọn: {selectedChapters.length} chương •{" "}
											{formatViNumber(selectedPagesCount)} trang
										</Badge>
									</div>

									<div className="flex flex-wrap items-center gap-2">
										<Button
											type="button"
											size="sm"
											variant={chapterMode === "all" ? "default" : "outline"}
											onClick={() => setChapterMode("all")}
										>
											Tất cả chương ({activeManga.total_pages} trang)
										</Button>
										<Button
											type="button"
											size="sm"
											variant={
												chapterMode === "selected" ? "default" : "outline"
											}
											onClick={() => setChapterMode("selected")}
										>
											Chọn chương cụ thể
										</Button>
										{chapterMode === "selected" ? (
											<>
												<Button
													type="button"
													size="sm"
													variant="ghost"
													onClick={() =>
														setSelectedChapterIds(
															activeManga.chapters.map((c) => c.chapter_id),
														)
													}
												>
													Chọn tất cả
												</Button>
												<Button
													type="button"
													size="sm"
													variant="ghost"
													onClick={() => setSelectedChapterIds([])}
												>
													Bỏ chọn
												</Button>
											</>
										) : null}
									</div>

									{chapterMode === "selected" ? (
										<div className="grid grid-cols-1 gap-1.5 pt-1 sm:grid-cols-2">
											{activeManga.chapters.map((ch) => {
												const checked = selectedChapterIds.includes(
													ch.chapter_id,
												);
												const cid = `bulk-ch-${ch.chapter_id}`;
												return (
													<label
														key={ch.chapter_id}
														htmlFor={cid}
														className="flex items-center justify-between gap-2 rounded-md border border-border px-2.5 py-1.5 cursor-pointer"
													>
														<span className="flex items-center gap-2">
															<Checkbox
																id={cid}
																checked={checked}
																onCheckedChange={(v) =>
																	toggleChapter(ch.chapter_id, v === true)
																}
															/>
															<span className="font-medium">
																Ch.{ch.chapter_number || "?"}
															</span>
														</span>
														<span className="text-muted-foreground">
															{ch.page_count} trang
														</span>
													</label>
												);
											})}
										</div>
									) : null}
								</section>
							) : null}

							{/* Step 3: Content & Format options */}
							<section className="space-y-3 rounded-lg border border-border p-3">
								<span className="font-semibold text-foreground block">
									3. Tùy chọn ảnh &amp; dữ liệu đóng gói
								</span>

								<div className="space-y-1.5">
									<span className="text-muted-foreground">
										Lớp phủ hiển thị trên ảnh &amp; PDF:
									</span>
									<div className="flex flex-wrap gap-3">
										{DEFAULT_LAYERS.map((layerKey) => {
											const id = `bulk-layer-${layerKey}`;
											const checked = overlayLayers.includes(layerKey);
											return (
												<label
													key={layerKey}
													htmlFor={id}
													className="inline-flex items-center gap-1.5 cursor-pointer"
												>
													<Checkbox
														id={id}
														checked={checked}
														onCheckedChange={(v) =>
															toggleOverlayLayer(layerKey, v === true)
														}
													/>
													<span>{LAYER_LABELS[layerKey]}</span>
												</label>
											);
										})}
									</div>
								</div>

								<div className="space-y-2 border-t border-border/60 pt-2">
									<label
										htmlFor="bulk-opt-page-images"
										className="flex items-start gap-2 cursor-pointer"
									>
										<Checkbox
											id="bulk-opt-page-images"
											checked={includePageImages}
											onCheckedChange={(v) => setIncludePageImages(v === true)}
										/>
										<span>
											<strong>Xuất hàng loạt file ảnh từng trang</strong>{" "}
											(images/original/, images/overlay/ và pages_json/ khớp tên
											1-1)
										</span>
									</label>
									<label
										htmlFor="bulk-opt-layers"
										className="flex items-start gap-2 cursor-pointer"
									>
										<Checkbox
											id="bulk-opt-layers"
											checked={includeLayers}
											onCheckedChange={(v) => setIncludeLayers(v === true)}
										/>
										<span>
											Kèm 4 lớp ảnh phụ (Lineart, Screentone, Text Mask, Clean
											Art)
										</span>
									</label>
									<label
										htmlFor="bulk-opt-pdf"
										className="flex items-start gap-2 cursor-pointer"
									>
										<Checkbox
											id="bulk-opt-pdf"
											checked={includePdf}
											onCheckedChange={(v) => setIncludePdf(v === true)}
										/>
										<span>
											Tạo báo cáo PDF tổng hợp tất cả trang đã chọn
											(audit_report.pdf)
										</span>
									</label>
									{includePdf ? (
										<label
											htmlFor="bulk-opt-original"
											className="flex items-start gap-2 pl-6 cursor-pointer"
										>
											<Checkbox
												id="bulk-opt-original"
												checked={includeOriginal}
												onCheckedChange={(v) => setIncludeOriginal(v === true)}
											/>
											<span>
												Trong PDF: hiển thị song song Ảnh gốc + Lớp phủ SVG
											</span>
										</label>
									) : null}
									<label
										htmlFor="bulk-opt-compact"
										className="flex items-start gap-2 cursor-pointer"
									>
										<Checkbox
											id="bulk-opt-compact"
											checked={compact}
											onCheckedChange={(v) => setCompact(v === true)}
										/>
										<span>
											Xuất gọn records.jsonl (giảm dung lượng, giữ đủ đặc trưng
											cốt lõi)
										</span>
									</label>
									<label
										htmlFor="bulk-opt-autodownload"
										className="flex items-start gap-2 cursor-pointer"
									>
										<Checkbox
											id="bulk-opt-autodownload"
											checked={autoDownload}
											onCheckedChange={(v) => setAutoDownload(v === true)}
										/>
										<span>
											Tự động tải tệp về máy ngay sau khi đóng gói xong (hiển
											thị % tiến độ tải)
										</span>
									</label>
								</div>

								<div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
									<div className="space-y-1">
										<span className="text-muted-foreground">Hệ tọa độ</span>
										<Select
											value={coords}
											onValueChange={(v) => setCoords(v as CoordMode)}
										>
											<SelectTrigger
												aria-label="Hệ tọa độ xuất hàng loạt"
												className="h-9 w-full text-xs"
											>
												<SelectValue />
											</SelectTrigger>
											<SelectContent>
												<SelectItem value="normalized">
													Chuẩn hóa [0..1]
												</SelectItem>
												<SelectItem value="pixel">Pixel gốc</SelectItem>
												<SelectItem value="lmm_1000">LMM [0..1000]</SelectItem>
											</SelectContent>
										</Select>
									</div>
									<div className="space-y-1">
										<label
											htmlFor="bulk-export-note"
											className="text-muted-foreground"
										>
											Ghi chú (tùy chọn)
										</label>
										<Input
											id="bulk-export-note"
											value={note}
											onChange={(e) => setNote(e.target.value)}
											placeholder="VD: Kiểm định toàn bộ Psyren Ch.2…"
											maxLength={500}
											className="h-9 text-xs"
										/>
									</div>
								</div>
							</section>

							{/* Live Packaging Progress */}
							{exportMutation.isPending ? (
								<div ref={progressSectionRef}>
									<ExportLiveProgressCard
										testId="bulk-export-progress"
										title={`Đang đóng gói ${activeManga?.manga_title ?? "manga"} (${formatViNumber(selectedPagesCount)} trang)`}
										variant="audit_bulk"
										phase={liveProgress.phase}
										stepLabel={liveProgress.stepLabel}
										progressPct={liveProgress.progressPct}
										current={liveProgress.current}
										total={liveProgress.total}
										unit={liveProgress.unit}
										detail={liveProgress.detail}
										elapsedSec={liveProgress.elapsedSec}
										logs={liveProgress.logs}
										onOpenLiveDrawer={
											activity ? () => activity.openDrawerAt("live") : undefined
										}
									/>
								</div>
							) : null}

							{errorMsg ? (
								<div
									ref={errorSectionRef}
									role="alert"
									className="rounded-lg border border-destructive-border bg-destructive-subtle p-3 text-xs text-destructive-foreground flex flex-wrap items-center justify-between gap-2"
								>
									<span className="flex items-start gap-2 min-w-0 flex-1">
										<AlertCircle
											className="h-4 w-4 shrink-0 mt-0.5"
											aria-hidden="true"
										/>
										<span className="break-words">{errorMsg}</span>
									</span>
									<Button
										type="button"
										size="sm"
										variant="outline"
										disabled={!canSubmit}
										onClick={handleStartExport}
									>
										<RefreshCw
											className="mr-1.5 h-3.5 w-3.5"
											aria-hidden="true"
										/>
										Thử lại
									</Button>
								</div>
							) : null}

							{!includePageImages && !includePdf ? (
								<p className="text-xs text-warning-foreground">
									Hãy chọn ít nhất một trong hai: Xuất hàng loạt file ảnh hoặc
									Tạo báo cáo PDF.
								</p>
							) : null}

							{/* Download Ready Card */}
							{createdExport ? (
								<section
									ref={readySectionRef}
									data-testid="bulk-export-ready"
									className="rounded-lg border border-success-border bg-success-subtle p-3.5 space-y-3"
								>
									<div className="flex flex-wrap items-center justify-between gap-2">
										<div className="flex items-center gap-2 font-semibold text-success-foreground">
											<CheckCircle2
												className="h-4 w-4 shrink-0"
												aria-hidden="true"
											/>
											<span>
												Đã đóng gói xong: {createdExport.export_id} (
												{formatViNumber(createdExport.record_count)} trang)
											</span>
										</div>
										{createdExport.dq_report ? (
											<Badge variant="outline">
												DQ: {createdExport.dq_report.summary.pass} PASS ·{" "}
												{createdExport.dq_report.summary.warn} WARN ·{" "}
												{createdExport.dq_report.summary.fail} FAIL
											</Badge>
										) : null}
									</div>

									{downloadingFile && dlProgress ? (
										<ExportLiveProgressCard
											testId="bulk-download-progress"
											title={`Đang tải ${downloadingFile}`}
											variant="download"
											phase={dlProgress.phase}
											stepLabel={dlProgress.phaseLabel}
											progressPct={dlProgress.progressPct}
											detail={
												dlProgress.speedBps != null && dlProgress.speedBps > 0
													? `${formatBytes(dlProgress.speedBps)}/s`
													: null
											}
											elapsedSec={dlProgress.elapsedSec}
											compact
										/>
									) : null}

									<div className="flex flex-wrap gap-2">
										{zipFile ? (
											<Button
												type="button"
												size="sm"
												disabled={downloadingFile !== null}
												onClick={() =>
													void handleTrackedDownload(
														createdExport.export_id,
														zipFile.name,
													)
												}
											>
												<Archive
													className="mr-1.5 h-3.5 w-3.5"
													aria-hidden="true"
												/>
												{downloadingFile === zipFile.name
													? `Đang tải… ${dlProgress?.progressPct ?? 0}%`
													: `Tải trọn bộ audit_bundle.zip (${formatBytes(zipFile.bytes)})`}
											</Button>
										) : null}
										{pdfFile ? (
											<Button
												type="button"
												size="sm"
												variant="outline"
												disabled={downloadingFile !== null}
												onClick={() =>
													void handleTrackedDownload(
														createdExport.export_id,
														pdfFile.name,
													)
												}
											>
												<FileText
													className="mr-1.5 h-3.5 w-3.5"
													aria-hidden="true"
												/>
												{downloadingFile === pdfFile.name
													? `Đang tải… ${dlProgress?.progressPct ?? 0}%`
													: `audit_report.pdf (${formatBytes(pdfFile.bytes)})`}
											</Button>
										) : null}
										{createdExport.files
											.filter(
												(f) =>
													f.name !== "audit_bundle.zip" &&
													f.name !== "audit_report.pdf",
											)
											.map((f) => (
												<Button
													key={f.name}
													type="button"
													size="sm"
													variant="secondary"
													disabled={downloadingFile !== null}
													onClick={() =>
														void handleTrackedDownload(
															createdExport.export_id,
															f.name,
														)
													}
												>
													<Download
														className="mr-1.5 h-3.5 w-3.5"
														aria-hidden="true"
													/>
													{downloadingFile === f.name
														? `Đang tải… ${dlProgress?.progressPct ?? 0}%`
														: `${f.name} (${formatBytes(f.bytes)})`}
												</Button>
											))}
									</div>
								</section>
							) : null}
						</>
					)}
				</div>

				<div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3 bg-muted/20">
					<div className="text-xs text-muted-foreground min-w-0 truncate">
						{exportMutation.isPending ? (
							<span className="font-medium text-foreground">
								{liveProgress.progressPct}% ·{" "}
								{liveProgress.elapsedSec.toFixed(1)}s · {liveProgress.stepLabel}
							</span>
						) : downloadingFile && dlProgress ? (
							<span className="font-medium text-foreground">
								Đang tải {downloadingFile} ({dlProgress.progressPct}%)
							</span>
						) : (
							<span>Đã chọn {formatViNumber(selectedPagesCount)} trang</span>
						)}
					</div>
					<div className="flex items-center gap-2 shrink-0">
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => onOpenChange(false)}
						>
							Đóng
						</Button>
						<Button
							type="button"
							size="sm"
							disabled={!canSubmit}
							onClick={handleStartExport}
						>
							<FolderDown className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							{exportMutation.isPending
								? `Đang đóng gói… ${liveProgress.progressPct}%`
								: `Đóng gói & Tạo tải xuống (${formatViNumber(selectedPagesCount)} trang)`}
						</Button>
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
};
