import { ImageOff, Layers, RefreshCw } from "lucide-react";
import type React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import type { SemanticPageRecord } from "@/types/semantic";

export type LayerViewMode =
	| "original"
	| "lineart"
	| "screentone_map"
	| "text_mask"
	| "clean_art_lite";

interface LibrarySvgViewerProps {
	rec: SemanticPageRecord | null;
	isLoading: boolean;
	layerMode: LayerViewMode;
	onLayerModeChange: (mode: LayerViewMode) => void;
	showPanels: boolean;
	onShowPanelsChange: (v: boolean) => void;
	showBalloons: boolean;
	onShowBalloonsChange: (v: boolean) => void;
	showTexts: boolean;
	onShowTextsChange: (v: boolean) => void;
	showEntities: boolean;
	onShowEntitiesChange: (v: boolean) => void;
	imgLoaded: boolean;
	imgFailed: boolean;
	imgRetryKey?: number;
	onImgLoad: () => void;
	onImgError: () => void;
	onRetryImage?: () => void;
}

export const LibrarySvgViewer: React.FC<LibrarySvgViewerProps> = ({
	rec,
	isLoading,
	layerMode,
	onLayerModeChange,
	showPanels,
	onShowPanelsChange,
	showBalloons,
	onShowBalloonsChange,
	showTexts,
	onShowTextsChange,
	showEntities,
	onShowEntitiesChange,
	imgLoaded,
	imgFailed,
	imgRetryKey = 0,
	onImgLoad,
	onImgError,
	onRetryImage,
}) => {
	const bundle = rec?.bundle ?? null;
	const pageW = Math.max(100, rec?.page.width ?? 1000);
	const pageH = Math.max(100, rec?.page.height ?? 1400);
	const activeImageUrl =
		layerMode === "original"
			? (rec?.page.image_url ?? null)
			: (bundle?.layer_urls?.[layerMode] ?? rec?.page.image_url ?? null);

	return (
		<Card className="lg:col-span-5">
			<CardHeader className="pb-3 space-y-2">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<CardTitle className="text-sm flex items-center gap-1.5">
						<Layers className="h-4 w-4 text-brand-orange" aria-hidden="true" />
						<span>Trình xem lớp &amp; Lớp phủ SVG</span>
					</CardTitle>
					<Select
						value={layerMode}
						onValueChange={(v) => onLayerModeChange(v as LayerViewMode)}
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
							<SelectItem value="screentone_map">Bản đồ Screentone</SelectItem>
							<SelectItem value="text_mask">Mặt nạ chữ (Mask)</SelectItem>
							<SelectItem value="clean_art_lite">Clean Art (Lite)</SelectItem>
						</SelectContent>
					</Select>
				</div>

				<div className="flex flex-wrap gap-3 text-xs">
					<div className="flex items-center gap-1.5">
						<Checkbox
							id="ov-show-panels"
							checked={showPanels}
							onCheckedChange={(c) => onShowPanelsChange(Boolean(c))}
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
							onCheckedChange={(c) => onShowBalloonsChange(Boolean(c))}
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
							onCheckedChange={(c) => onShowTextsChange(Boolean(c))}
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
							onCheckedChange={(c) => onShowEntitiesChange(Boolean(c))}
							aria-label="Hiện lớp phủ Nhân vật"
						/>
						<label htmlFor="ov-show-entities" className="cursor-pointer">
							Nhân vật ({bundle?.entities.length ?? 0})
						</label>
					</div>
				</div>
			</CardHeader>

			<CardContent>
				{isLoading ? (
					<Skeleton className="aspect-[3/4] w-full rounded-lg" />
				) : (
					<div className="relative w-full overflow-hidden rounded-lg border border-border bg-muted/30 aspect-[3/4]">
						{!imgLoaded && !imgFailed && activeImageUrl && (
							<Skeleton className="absolute inset-0 h-full w-full" />
						)}
						{activeImageUrl && !imgFailed ? (
							<img
								key={`${activeImageUrl}:${imgRetryKey}`}
								src={
									imgRetryKey > 0
										? `${activeImageUrl}${activeImageUrl.includes("?") ? "&" : "?"}retry=${imgRetryKey}`
										: activeImageUrl
								}
								alt={`Trang ${rec?.page.page_number ?? ""}`}
								decoding="async"
								onLoad={onImgLoad}
								onError={onImgError}
								className="h-full w-full object-contain"
							/>
						) : (
							<div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center text-xs text-muted-foreground">
								<ImageOff className="h-8 w-8" aria-hidden="true" />
								<span>Không có ảnh nền — vẫn hiển thị lớp phủ SVG</span>
								{activeImageUrl && onRetryImage ? (
									<Button
										type="button"
										size="sm"
										variant="outline"
										onClick={onRetryImage}
									>
										<RefreshCw
											className="mr-1.5 h-3.5 w-3.5"
											aria-hidden="true"
										/>
										Thử tải lại
									</Button>
								) : null}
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
														.map((pt) => `${pt[0] * pageW},${pt[1] * pageH}`)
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
	);
};
