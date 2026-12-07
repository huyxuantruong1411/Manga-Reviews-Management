import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
	AlertCircle,
	AlertTriangle,
	BookOpen,
	CheckCircle2,
	Download,
	ImageOff,
	Layers,
	RefreshCw,
	RotateCcw,
	Search,
} from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import { semanticApi } from "@/api/semantic";
import { ComparePages } from "@/components/semantic/library/ComparePages";
import { GraphExplorer } from "@/components/semantic/library/GraphExplorer";
import { SimilarGrid } from "@/components/semantic/library/SimilarGrid";
import { MangaSearchPicker } from "@/components/semantic/MangaSearchPicker";
import { ModeBadge } from "@/components/semantic/ModeBadge";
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
import { Skeleton } from "@/components/ui/skeleton";
import { useExtractedPages, usePageRecord } from "@/hooks/usePageRecord";
import type { CoordMode, SearchMode } from "@/types/semantic";

interface LibraryTabProps {
	selectedPageUid: string | null;
	onSelectPage: (pageUid: string) => void;
	onGoExtract: () => void;
}

type LayerViewMode =
	| "original"
	| "lineart"
	| "screentone_map"
	| "text_mask"
	| "clean_art_lite";

export const LibraryTab: React.FC<LibraryTabProps> = ({
	selectedPageUid,
	onSelectPage,
	onGoExtract,
}) => {
	const queryClient = useQueryClient();
	const [selectedMangaId, setSelectedMangaId] = useState("all");
	const [selectedMangaTitle, setSelectedMangaTitle] = useState<string | null>(
		null,
	);
	const [pageFilterText, setPageFilterText] = useState("");
	const [onlyStale, setOnlyStale] = useState(false);
	const [coordsMode, setCoordsMode] = useState<CoordMode>("normalized");
	const [layerMode, setLayerMode] = useState<LayerViewMode>("original");
	const [showPanels, setShowPanels] = useState(true);
	const [showBalloons, setShowBalloons] = useState(true);
	const [showTexts, setShowTexts] = useState(true);
	const [showEntities, setShowEntities] = useState(true);
	const [imgLoaded, setImgLoaded] = useState(false);
	const [imgFailed, setImgFailed] = useState(false);
	const [searchMode, setSearchMode] = useState<SearchMode>("vector_similar");
	const [searchInput, setSearchInput] = useState("");
	const [hasSearched, setHasSearched] = useState(false);
	const [compareUid, setCompareUid] = useState<string | null>(null);

	const pagesQuery = useExtractedPages({
		manga_id: selectedMangaId !== "all" ? selectedMangaId : undefined,
		is_stale: onlyStale ? true : undefined,
		limit: 60,
	});

	const items = pagesQuery.data?.items ?? [];
	const filteredItems = useMemo(() => {
		const q = pageFilterText.trim().toLowerCase();
		if (!q) return items;
		return items.filter(
			(item) =>
				item.page_uid.toLowerCase().includes(q) ||
				(item.manga_title ?? "").toLowerCase().includes(q) ||
				`ch.${item.chapter_number}`.toLowerCase().includes(q),
		);
	}, [items, pageFilterText]);
	const effectiveUid = selectedPageUid ?? filteredItems[0]?.page_uid ?? null;
	// Always request normalized coordinates for the SVG overlay (`viewBox` scales cleanly), while also supporting inspector coords
	const recordQuery = usePageRecord(effectiveUid, "normalized");
	const inspectorRecordQuery = usePageRecord(
		coordsMode === "normalized" ? null : effectiveUid,
		coordsMode,
	);

	const invalidateMutation = useMutation({
		mutationFn: async (stageKeys: string[]) => {
			if (!effectiveUid || stageKeys.length === 0) return null;
			return semanticApi.invalidateFeatures({
				page_uids: [effectiveUid],
				stage_keys: stageKeys,
				reason: "manual_marked_stale_from_ui",
			});
		},
		onSuccess: () => {
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "extracted-pages"],
			});
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "page-record", effectiveUid],
			});
		},
	});

	const searchMutation = useMutation({
		mutationFn: async (overrideMode?: SearchMode) => {
			const mode = overrideMode ?? searchMode;
			setHasSearched(true);
			if (mode === "vector_similar") {
				return semanticApi.searchFeatures({
					mode: "vector_similar",
					page_uid: effectiveUid ?? undefined,
					k: 8,
				});
			}
			if (mode === "tags") {
				const tagList = searchInput
					.split(",")
					.map((t) => t.trim())
					.filter(Boolean);
				return semanticApi.searchFeatures({
					mode: "tags",
					tags: tagList.length > 0 ? tagList : ["monochrome"],
					k: 8,
				});
			}
			if (mode === "hybrid") {
				const tagList = searchInput
					.split(",")
					.map((s) => s.trim())
					.filter(Boolean);
				return semanticApi.searchFeatures({
					mode: "hybrid",
					page_uid: effectiveUid ?? undefined,
					text: searchInput.trim() || undefined,
					tags: tagList.length > 0 ? tagList : undefined,
					k: 8,
				});
			}
			return semanticApi.searchFeatures({
				mode: "text",
				text: searchInput.trim() || "chapter",
				k: 8,
			});
		},
	});

	if (pagesQuery.isLoading) {
		return (
			<div
				className="space-y-4"
				role="status"
				aria-label="Đang tải thư viện đặc trưng"
			>
				<Skeleton className="h-20 w-full" />
				<Skeleton className="h-96 w-full" />
			</div>
		);
	}

	if (pagesQuery.isError) {
		return (
			<Card className="border-destructive/40">
				<CardContent className="py-8 flex flex-col items-center gap-3 text-center">
					<AlertCircle
						className="h-8 w-8 text-destructive"
						aria-hidden="true"
					/>
					<p className="text-sm text-muted-foreground">
						Không tải được danh sách trang đã trích xuất đặc trưng.
					</p>
					<Button type="button" onClick={() => void pagesQuery.refetch()}>
						<RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
						Thử lại
					</Button>
				</CardContent>
			</Card>
		);
	}

	if (items.length === 0) {
		const hasFilter = onlyStale || selectedMangaId !== "all";
		return (
			<Card>
				<CardContent className="py-12 text-center space-y-3">
					<BookOpen
						className="mx-auto h-10 w-10 text-muted-foreground"
						aria-hidden="true"
					/>
					<p className="text-base font-medium">
						{selectedMangaId !== "all"
							? `Chưa có trang đã trích xuất cho "${selectedMangaTitle || selectedMangaId}"`
							: onlyStale
								? "Không có trang nào đang ở trạng thái cũ (stale)"
								: "Chưa có trang nào được trích xuất đặc trưng"}
					</p>
					<p className="text-sm text-muted-foreground">
						{hasFilter
							? "Thử bỏ bộ lọc hiện tại hoặc chạy job trích xuất cho bộ này."
							: "Chạy một job ở tab Trích xuất để xem lớp phủ SVG, các lớp ảnh tách biệt và Page Record."}
					</p>
					<div className="flex flex-wrap justify-center gap-2">
						{hasFilter && (
							<Button
								type="button"
								variant="outline"
								onClick={() => {
									setOnlyStale(false);
									setSelectedMangaId("all");
									setSelectedMangaTitle(null);
								}}
							>
								Hiện tất cả trang
							</Button>
						)}
						<Button type="button" onClick={onGoExtract}>
							Đi tới tab Trích xuất
						</Button>
					</div>
				</CardContent>
			</Card>
		);
	}

	const rec = recordQuery.data ?? null;
	const displayRec =
		coordsMode === "normalized" ? rec : (inspectorRecordQuery.data ?? rec);
	const bundle = rec?.bundle ?? null;
	const pageW = Math.max(100, rec?.page.width ?? 1000);
	const pageH = Math.max(100, rec?.page.height ?? 1400);

	const activeImageUrl =
		layerMode === "original"
			? (rec?.page.image_url ?? null)
			: (bundle?.layer_urls?.[layerMode] ?? rec?.page.image_url ?? null);

	const extractedStageKeys = Object.keys(rec?.features ?? {}).filter((k) =>
		Boolean(rec?.features[k]?.feature_id),
	);

	const handleDownloadRecordJson = () => {
		if (!displayRec) return;
		const blob = new Blob([JSON.stringify(displayRec, null, 2)], {
			type: "application/json",
		});
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = `page-record-${displayRec.page.page_uid}.json`;
		a.click();
		URL.revokeObjectURL(url);
	};

	return (
		<div className="space-y-4">
			{/* Filter bar */}
			<Card>
				<CardContent className="py-3 flex flex-wrap items-center justify-between gap-3">
					<div className="flex flex-wrap items-center gap-3">
						<span className="text-sm font-medium">
							Trang đã trích xuất ({pagesQuery.data?.total ?? items.length})
						</span>
						<MangaSearchPicker
							value={selectedMangaId}
							selectedTitleHint={selectedMangaTitle}
							onChange={(val, item) => {
								setSelectedMangaId(val);
								setSelectedMangaTitle(item?.title ?? null);
							}}
							ariaLabel="Lọc thư viện đặc trưng theo bộ manga"
							testId="library-manga-picker"
						/>
						<div className="flex items-center gap-2 text-xs">
							<Checkbox
								id="lib-only-stale"
								checked={onlyStale}
								onCheckedChange={(c) => setOnlyStale(Boolean(c))}
								aria-label="Chỉ hiện trang có đặc trưng cũ (stale)"
							/>
							<label htmlFor="lib-only-stale" className="cursor-pointer">
								Chỉ hiện trang cũ (stale)
							</label>
						</div>
					</div>

					<div className="flex flex-wrap items-center gap-2">
						<Select
							value={searchMode}
							onValueChange={(v) => setSearchMode(v as SearchMode)}
						>
							<SelectTrigger
								className="w-36 h-9 text-xs"
								aria-label="Chế độ tìm kiếm đặc trưng"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="vector_similar">Tương tự ảnh</SelectItem>
								<SelectItem value="tags">Theo thẻ WD</SelectItem>
								<SelectItem value="text">Theo thoại OCR</SelectItem>
								<SelectItem value="hybrid">Tìm kiếm lai (Hybrid)</SelectItem>
							</SelectContent>
						</Select>
						{searchMode !== "vector_similar" && (
							<Input
								value={searchInput}
								onChange={(e) => setSearchInput(e.target.value)}
								placeholder={
									searchMode === "tags"
										? "sword, night, outdoors…"
										: searchMode === "hybrid"
											? "Từ khóa / thẻ (ngăn cách dấu phẩy)…"
											: "Từ khóa thoại/SFX…"
								}
								aria-label="Từ khóa tìm kiếm đặc trưng"
								className="w-48 h-9 text-xs"
							/>
						)}
						<Button
							type="button"
							size="sm"
							variant="secondary"
							disabled={
								searchMutation.isPending ||
								(searchMode === "vector_similar" && !effectiveUid)
							}
							onClick={() => searchMutation.mutate(undefined)}
						>
							<Search className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							Tìm trang giống
						</Button>
						<Select
							value={coordsMode}
							onValueChange={(v) => setCoordsMode(v as CoordMode)}
						>
							<SelectTrigger
								className="w-44 h-9 text-xs"
								aria-label="Hệ tọa độ hiển thị"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="normalized">
									Tọa độ chuẩn hóa [0..1]
								</SelectItem>
								<SelectItem value="pixel">Tọa độ Pixel gốc</SelectItem>
								<SelectItem value="lmm_1000">Tọa độ LMM [0..1000]</SelectItem>
							</SelectContent>
						</Select>
					</div>
				</CardContent>
			</Card>

			<div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
				{/* Left column: Extracted pages list */}
				<Card className="lg:col-span-3">
					<CardHeader className="pb-2 space-y-2">
						<CardTitle className="text-sm">
							Danh sách trang ({filteredItems.length})
						</CardTitle>
						<Input
							value={pageFilterText}
							onChange={(e) => setPageFilterText(e.target.value)}
							placeholder="Lọc page_uid / tên / ch.…"
							aria-label="Lọc nhanh trang đã trích xuất"
							className="h-8 text-xs"
						/>
					</CardHeader>
					<CardContent className="space-y-2 max-h-[640px] overflow-y-auto">
						{filteredItems.map((item) => {
							const isSelected = item.page_uid === effectiveUid;
							return (
								<button
									key={item.page_uid}
									type="button"
									onClick={() => {
										setImgLoaded(false);
										setImgFailed(false);
										onSelectPage(item.page_uid);
									}}
									className={`w-full text-left rounded-lg border p-2.5 transition-colors space-y-1 ${
										isSelected
											? "border-brand-orange bg-brand-orange/5"
											: "border-border hover:bg-muted/40"
									}`}
								>
									<div className="flex items-center justify-between gap-1.5">
										<span className="text-xs font-semibold truncate">
											{item.manga_title || "Manga"} • Ch.{item.chapter_number} #
											{item.page_number}
										</span>
										{item.is_stale ? (
											<Badge
												variant="destructive"
												className="gap-1 text-[10px]"
											>
												<AlertTriangle className="h-3 w-3" aria-hidden="true" />
												<span>Cũ</span>
											</Badge>
										) : (
											<Badge variant="secondary" className="gap-1 text-[10px]">
												<CheckCircle2
													className="h-3 w-3 text-emerald-500"
													aria-hidden="true"
												/>
												<span>{item.stage_count} stage</span>
											</Badge>
										)}
									</div>
									<p className="text-[11px] font-mono text-muted-foreground truncate">
										{item.page_uid}
									</p>
								</button>
							);
						})}
					</CardContent>
				</Card>

				{/* Center column: SVG Overlay + Layer Switcher */}
				<Card className="lg:col-span-5">
					<CardHeader className="pb-3 space-y-2">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<CardTitle className="text-sm flex items-center gap-1.5">
								<Layers
									className="h-4 w-4 text-brand-orange"
									aria-hidden="true"
								/>
								<span>Trình xem lớp &amp; Lớp phủ SVG</span>
							</CardTitle>
							<Select
								value={layerMode}
								onValueChange={(v) => {
									setImgLoaded(false);
									setImgFailed(false);
									setLayerMode(v as LayerViewMode);
								}}
							>
								<SelectTrigger
									className="w-44 h-8 text-xs"
									aria-label="Chọn lớp ảnh hiển thị"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="original">Ảnh gốc</SelectItem>
									<SelectItem value="lineart">Lớp nét vẽ (Lineart)</SelectItem>
									<SelectItem value="screentone_map">
										Bản đồ Screentone
									</SelectItem>
									<SelectItem value="text_mask">Mặt nạ chữ (Mask)</SelectItem>
									<SelectItem value="clean_art_lite">
										Clean Art (Lite)
									</SelectItem>
								</SelectContent>
							</Select>
						</div>

						<div className="flex flex-wrap gap-3 text-xs">
							<div className="flex items-center gap-1.5">
								<Checkbox
									id="ov-show-panels"
									checked={showPanels}
									onCheckedChange={(c) => setShowPanels(Boolean(c))}
									aria-label="Hiện lớp phủ Khung tranh"
								/>
								<label htmlFor="ov-show-panels" className="cursor-pointer">
									Khung ({bundle?.panels.length ?? 0})
								</label>
							</div>
							<div className="flex items-center gap-1.5">
								<Checkbox
									id="ov-show-balloons"
									checked={showBalloons}
									onCheckedChange={(c) => setShowBalloons(Boolean(c))}
									aria-label="Hiện lớp phủ Bong bóng"
								/>
								<label htmlFor="ov-show-balloons" className="cursor-pointer">
									Bong bóng ({bundle?.balloons.length ?? 0})
								</label>
							</div>
							<div className="flex items-center gap-1.5">
								<Checkbox
									id="ov-show-texts"
									checked={showTexts}
									onCheckedChange={(c) => setShowTexts(Boolean(c))}
									aria-label="Hiện lớp phủ Văn bản"
								/>
								<label htmlFor="ov-show-texts" className="cursor-pointer">
									Văn bản ({bundle?.text_elements.length ?? 0})
								</label>
							</div>
							<div className="flex items-center gap-1.5">
								<Checkbox
									id="ov-show-entities"
									checked={showEntities}
									onCheckedChange={(c) => setShowEntities(Boolean(c))}
									aria-label="Hiện lớp phủ Nhân vật"
								/>
								<label htmlFor="ov-show-entities" className="cursor-pointer">
									Nhân vật ({bundle?.entities.length ?? 0})
								</label>
							</div>
						</div>
					</CardHeader>

					<CardContent>
						{recordQuery.isLoading ? (
							<Skeleton className="aspect-[3/4] w-full rounded-lg" />
						) : (
							<div className="relative w-full overflow-hidden rounded-lg border border-border bg-muted/30 aspect-[3/4]">
								{!imgLoaded && !imgFailed && activeImageUrl && (
									<Skeleton className="absolute inset-0 h-full w-full" />
								)}
								{activeImageUrl && !imgFailed ? (
									<img
										src={activeImageUrl}
										alt={`Trang ${rec?.page.page_number ?? ""}`}
										decoding="async"
										onLoad={() => setImgLoaded(true)}
										onError={() => setImgFailed(true)}
										className="h-full w-full object-contain"
									/>
								) : (
									<div className="flex h-full w-full flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
										<ImageOff className="h-8 w-8" aria-hidden="true" />
										<span>Không có ảnh nền — vẫn hiển thị lớp phủ SVG</span>
									</div>
								)}

								{bundle && (
									<svg
										viewBox={`0 0 ${pageW} ${pageH}`}
										preserveAspectRatio="xMidYMid meet"
										className="pointer-events-none absolute inset-0 h-full w-full"
										role="img"
										aria-label="Lớp phủ cấu trúc ngữ nghĩa của trang"
									>
										{showPanels &&
											bundle.panels.map((p) => {
												const [x1, y1, x2, y2] = p.bbox;
												const rx = x1 * pageW;
												const ry = y1 * pageH;
												const rw = Math.max(2, (x2 - x1) * pageW);
												const rh = Math.max(2, (y2 - y1) * pageH);
												return (
													<g key={p.panel_id}>
														<rect
															x={rx}
															y={ry}
															width={rw}
															height={rh}
															className="fill-brand-orange/10 stroke-brand-orange stroke-2"
														/>
														<text
															x={rx + 8}
															y={ry + 24}
															className="fill-brand-orange text-lg font-bold"
														>
															#{p.order + 1}
														</text>
													</g>
												);
											})}

										{showBalloons &&
											bundle.balloons.map((b) => {
												const pts =
													b.polygon && b.polygon.length >= 3
														? b.polygon
																.map(
																	(pt) => `${pt[0] * pageW},${pt[1] * pageH}`,
																)
																.join(" ")
														: null;
												const [x1, y1, x2, y2] = b.bbox;
												return (
													<g key={b.balloon_id}>
														{pts ? (
															<polygon
																points={pts}
																className="fill-sky-500/15 stroke-sky-500 stroke-2"
															/>
														) : (
															<rect
																x={x1 * pageW}
																y={y1 * pageH}
																width={Math.max(2, (x2 - x1) * pageW)}
																height={Math.max(2, (y2 - y1) * pageH)}
																className="fill-sky-500/15 stroke-sky-500 stroke-2"
															/>
														)}
														{b.tail_tip && (
															<circle
																cx={b.tail_tip[0] * pageW}
																cy={b.tail_tip[1] * pageH}
																r={6}
																className="fill-sky-500 stroke-background stroke-2"
															/>
														)}
													</g>
												);
											})}

										{showTexts &&
											bundle.text_elements.map((t) => {
												const [x1, y1, x2, y2] = t.bbox;
												return (
													<rect
														key={t.text_id}
														x={x1 * pageW}
														y={y1 * pageH}
														width={Math.max(2, (x2 - x1) * pageW)}
														height={Math.max(2, (y2 - y1) * pageH)}
														className="fill-emerald-500/15 stroke-emerald-500 stroke-2"
													/>
												);
											})}

										{showEntities &&
											bundle.entities.map((e) => {
												const [x1, y1, x2, y2] = e.bbox;
												return (
													<rect
														key={e.entity_id}
														x={x1 * pageW}
														y={y1 * pageH}
														width={Math.max(2, (x2 - x1) * pageW)}
														height={Math.max(2, (y2 - y1) * pageH)}
														className="fill-purple-500/15 stroke-purple-500 stroke-2"
													/>
												);
											})}
									</svg>
								)}
							</div>
						)}
					</CardContent>
				</Card>

				{/* Right column: Structured Stage Inspector */}
				<Card className="lg:col-span-4">
					<CardHeader className="pb-3">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<CardTitle className="text-sm">Hồ sơ Page Record</CardTitle>
							<div className="flex flex-wrap gap-1.5">
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={
										extractedStageKeys.length === 0 ||
										invalidateMutation.isPending
									}
									onClick={() => invalidateMutation.mutate(extractedStageKeys)}
								>
									<RotateCcw
										className="mr-1.5 h-3.5 w-3.5"
										aria-hidden="true"
									/>
									Đánh dấu cũ
								</Button>
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={!displayRec}
									onClick={handleDownloadRecordJson}
								>
									<Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
									JSON
								</Button>
							</div>
						</div>
					</CardHeader>

					<CardContent className="space-y-3 max-h-[600px] overflow-y-auto">
						{recordQuery.isLoading ? (
							<div className="space-y-2">
								<Skeleton className="h-16 w-full" />
								<Skeleton className="h-28 w-full" />
							</div>
						) : displayRec ? (
							<>
								{bundle && bundle.missing_components.length > 0 && (
									<div className="rounded-lg border border-border bg-muted/30 p-2.5 text-xs space-y-1">
										<p className="font-medium">Thành phần chưa cài đặt:</p>
										<p className="text-muted-foreground font-mono">
											{bundle.missing_components.join(", ")}
										</p>
									</div>
								)}

								{Object.entries(displayRec.features).map(([stageKey, feat]) => (
									<div
										key={stageKey}
										className="rounded-lg border border-border p-3 space-y-2 text-xs"
									>
										<div className="flex flex-wrap items-center justify-between gap-1.5">
											<span className="font-mono font-semibold">
												{stageKey}
											</span>
											<div className="flex flex-wrap items-center gap-1">
												{feat.mode && <ModeBadge mode={feat.mode} />}
												{feat.is_stale && (
													<Badge
														variant="outline"
														className="text-[10px] border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300"
													>
														Cũ ({feat.stale_reason ?? "stale"})
													</Badge>
												)}
												{feat.q_summary?.qa_gate_tier && (
													<Badge variant="outline" className="text-[10px]">
														{feat.q_summary.qa_gate_tier}
													</Badge>
												)}
											</div>
										</div>

										{feat.payload && (
											<pre className="whitespace-pre-wrap break-words rounded bg-muted/50 p-2 font-mono text-[11px]">
												{JSON.stringify(feat.payload, null, 2)}
											</pre>
										)}
									</div>
								))}
							</>
						) : (
							<p className="text-xs text-muted-foreground">
								Chọn một trang bên trái để xem chi tiết đặc trưng.
							</p>
						)}
					</CardContent>
				</Card>
			</div>

			<SimilarGrid
				hits={searchMutation.data?.hits}
				vectorTable={searchMutation.data?.vector_table}
				isLoading={searchMutation.isPending}
				isError={searchMutation.isError}
				hasSearched={hasSearched}
				onRetry={() => searchMutation.mutate(undefined)}
				onOpenPage={(uid) => {
					setImgLoaded(false);
					setImgFailed(false);
					onSelectPage(uid);
				}}
				onComparePage={(uid) => setCompareUid(uid)}
			/>

			<ComparePages
				leftRecord={rec}
				rightPageUid={compareUid}
				onClose={() => setCompareUid(null)}
			/>

			<GraphExplorer
				mangaId={rec?.page.manga_id}
				onOpenPage={(uid) => {
					setImgLoaded(false);
					setImgFailed(false);
					onSelectPage(uid);
				}}
			/>
		</div>
	);
};
