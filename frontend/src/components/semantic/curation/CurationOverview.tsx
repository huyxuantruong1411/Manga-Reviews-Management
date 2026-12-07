import {
	AlertCircle,
	ArrowRight,
	Play,
	RefreshCw,
	Sliders,
} from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { semanticApi } from "@/api/semantic";
import { MangaSearchPicker } from "@/components/semantic/MangaSearchPicker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import type { CurationRunResponse, CurationSummaryDTO } from "@/types/semantic";
import { ThresholdsDrawer } from "./ThresholdsDrawer";

interface CurationOverviewProps {
	summary: CurationSummaryDTO | undefined;
	isLoading: boolean;
	isError: boolean;
	selectedMangaId: string;
	selectedMangaTitle?: string | null;
	onSelectMangaId: (mangaId: string, mangaTitle?: string | null) => void;
	onRetry: () => void;
	onScanFinished: () => void;
	onGoSelect?: () => void;
	onOpenAutoPipeline?: () => void;
}

export const CurationOverview: React.FC<CurationOverviewProps> = ({
	summary,
	isLoading,
	isError,
	selectedMangaId,
	selectedMangaTitle = null,
	onSelectMangaId,
	onRetry,
	onScanFinished,
	onGoSelect,
	onOpenAutoPipeline,
}) => {
	const [forceScan, setForceScan] = useState(false);
	const [startingScan, setStartingScan] = useState(false);
	const [activeRun, setActiveRun] = useState<CurationRunResponse | null>(null);
	const [scanError, setScanError] = useState<string | null>(null);
	const [drawerOpen, setDrawerOpen] = useState(false);

	useEffect(() => {
		if (
			!activeRun ||
			(activeRun.state !== "queued" && activeRun.state !== "running")
		) {
			return;
		}
		const timer = setInterval(() => {
			semanticApi
				.getCurationRun(activeRun.run_id)
				.then((updated) => {
					setActiveRun(updated);
					if (updated.state === "completed" || updated.state === "partial") {
						onScanFinished();
					}
				})
				.catch(() => {
					// Keep polling briefly on transient errors
				});
		}, 1200);
		return () => clearInterval(timer);
	}, [activeRun, onScanFinished]);

	const handleStartScan = async () => {
		setStartingScan(true);
		setScanError(null);
		try {
			const res = await semanticApi.startCurationScan({
				manga_ids: selectedMangaId !== "all" ? [selectedMangaId] : undefined,
				force: forceScan,
			});
			if ("run_id" in res) {
				setActiveRun(res);
				if (res.state === "completed" || res.state === "partial") {
					onScanFinished();
				}
			}
		} catch (err) {
			setScanError(
				err instanceof Error
					? err.message
					: "Không thể khởi tạo quét curation.",
			);
		} finally {
			setStartingScan(false);
		}
	};

	const eligibleCount = summary?.by_status.ELIGIBLE ?? 0;
	const reviewCount = summary?.by_status.REVIEW ?? 0;
	const excludedCount = Object.entries(summary?.by_status ?? {}).reduce(
		(acc, [status, count]) =>
			status.startsWith("EXCLUDED_") ? acc + count : acc,
		0,
	);
	const curatedPct =
		summary && summary.total > 0
			? Math.round((summary.curated / summary.total) * 100)
			: 0;

	const runPct =
		activeRun?.counts && activeRun.counts.total > 0
			? Math.round((activeRun.counts.processed / activeRun.counts.total) * 100)
			: activeRun?.state === "completed"
				? 100
				: 0;

	return (
		<div className="space-y-4">
			<Card>
				<CardHeader className="pb-3">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<div>
							<CardTitle className="text-base">
								Tổng quan tinh tuyển thư viện
							</CardTitle>
							<p className="text-xs text-muted-foreground">
								Phân loại trang hợp lệ, cần duyệt và loại rác trước khi trích
								xuất đặc trưng.
							</p>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<MangaSearchPicker
								value={selectedMangaId}
								selectedTitleHint={selectedMangaTitle}
								onChange={(val, item) =>
									onSelectMangaId(val, item?.title ?? null)
								}
								ariaLabel="Chọn phạm vi bộ manga"
								testId="curation-manga-picker"
							/>

							<Button
								type="button"
								variant="outline"
								onClick={() => setDrawerOpen(true)}
							>
								<Sliders className="mr-1.5 h-4 w-4" aria-hidden="true" />
								Ngưỡng &amp; Hiệu chuẩn
							</Button>

							<Button
								type="button"
								disabled={startingScan}
								onClick={() => void handleStartScan()}
								title={
									selectedMangaId !== "all"
										? `Quét riêng bộ: ${selectedMangaTitle || selectedMangaId}`
										: "Quét toàn bộ thư viện manga"
								}
							>
								<Play className="mr-1.5 h-4 w-4" aria-hidden="true" />
								{startingScan ? "Đang xếp hàng…" : "Quét tinh tuyển"}
							</Button>
						</div>
					</div>
				</CardHeader>
				<CardContent className="space-y-4">
					<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
						<div className="flex items-center gap-2">
							<Checkbox
								id="curation-force-scan"
								checked={forceScan}
								onCheckedChange={(checked) => setForceScan(checked === true)}
							/>
							<label
								htmlFor="curation-force-scan"
								className="cursor-pointer text-muted-foreground"
							>
								Quét lại toàn bộ (bỏ qua kết quả cũ khớp SHA)
							</label>
						</div>
						{summary && (
							<span className="text-muted-foreground">
								Đã xử lý {summary.curated.toLocaleString()} /{" "}
								{summary.total.toLocaleString()} trang ({curatedPct}%)
							</span>
						)}
					</div>

					<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs">
						{selectedMangaId !== "all" ? (
							<>
								<div className="flex flex-wrap items-center gap-2 min-w-0">
									<Badge variant="secondary">Phạm vi riêng</Badge>
									<span className="truncate font-medium text-foreground">
										{selectedMangaTitle || selectedMangaId}
									</span>
								</div>
								<div className="flex flex-wrap items-center gap-2">
									<Button
										type="button"
										size="sm"
										variant="ghost"
										onClick={() => onSelectMangaId("all", null)}
									>
										Bỏ lọc
									</Button>
									{onGoSelect && eligibleCount > 0 && (
										<Button
											type="button"
											size="sm"
											variant="outline"
											onClick={onGoSelect}
										>
											<span>Sang Chọn trang</span>
											<ArrowRight
												className="ml-1.5 h-3.5 w-3.5"
												aria-hidden="true"
											/>
										</Button>
									)}
									{onOpenAutoPipeline && (
										<Button
											type="button"
											size="sm"
											onClick={onOpenAutoPipeline}
										>
											<Play className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
											<span>Chạy trọn gói</span>
										</Button>
									)}
								</div>
							</>
						) : (
							<p className="text-foreground/75">
								<strong className="font-semibold text-foreground">
									Phạm vi: Toàn bộ thư viện
								</strong>
								{(summary?.total ?? 0) > 2000
									? " — hãy tìm và chọn 1 bộ manga ở ô trên nếu chỉ muốn quét riêng bộ đó."
									: "."}
							</p>
						)}
					</div>

					{scanError && (
						<div
							role="alert"
							className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
						>
							<AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
							<span>{scanError}</span>
						</div>
					)}

					{activeRun && (
						<div
							role="status"
							className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-xs"
						>
							<div className="flex flex-wrap items-center justify-between gap-2">
								<span className="font-medium">
									Phiên quét{" "}
									<code className="font-mono">{activeRun.run_id}</code>
								</span>
								<Badge variant="outline">{activeRun.state}</Badge>
							</div>
							<Progress
								value={runPct}
								aria-label="Tiến độ phiên quét curation"
							/>
							{activeRun.counts && (
								<div className="flex flex-wrap gap-3 text-muted-foreground">
									<span>
										Đã xử lý: {activeRun.counts.processed}/
										{activeRun.counts.total}
									</span>
									<span>Tái sử dụng: {activeRun.counts.skipped_unchanged}</span>
									<span>Lỗi: {activeRun.counts.failed}</span>
								</div>
							)}
						</div>
					)}

					{isLoading ? (
						<div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
							{["m1", "m2", "m3", "m4", "m5", "m6"].map((slot) => (
								<Skeleton
									key={`cur-sum-skel-${slot}`}
									className="h-20 w-full"
								/>
							))}
						</div>
					) : isError ? (
						<div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
							<div className="flex items-center gap-2">
								<AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
								<span>Không thể tải số liệu tổng hợp curation.</span>
							</div>
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={onRetry}
							>
								<RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
								Thử lại
							</Button>
						</div>
					) : (
						<div className="space-y-3">
							<Progress
								value={curatedPct}
								aria-label="Tỉ lệ trang đã curation"
							/>
							<div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
								<div className="rounded-lg border border-border p-3">
									<div className="text-xs text-muted-foreground">
										Tổng trang
									</div>
									<div className="text-xl font-bold">
										{(summary?.total ?? 0).toLocaleString()}
									</div>
								</div>
								<div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
									<div className="text-xs text-emerald-700 dark:text-emerald-300">
										Hợp lệ (ELIGIBLE)
									</div>
									<div className="text-xl font-bold text-emerald-700 dark:text-emerald-300">
										{eligibleCount.toLocaleString()}
									</div>
								</div>
								<div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
									<div className="text-xs text-amber-800 dark:text-amber-300">
										Cần duyệt (REVIEW)
									</div>
									<div className="text-xl font-bold text-amber-800 dark:text-amber-300">
										{reviewCount.toLocaleString()}
									</div>
								</div>
								<div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3">
									<div className="text-xs text-red-700 dark:text-red-300">
										Đã loại
									</div>
									<div className="text-xl font-bold text-red-700 dark:text-red-300">
										{excludedCount.toLocaleString()}
									</div>
								</div>
								<div className="rounded-lg border border-border p-3">
									<div className="text-xs text-muted-foreground">Chờ quét</div>
									<div className="text-xl font-bold">
										{(summary?.pending ?? 0).toLocaleString()}
									</div>
								</div>
								<div className="rounded-lg border border-border p-3">
									<div className="text-xs text-muted-foreground">
										Cần quét lại
									</div>
									<div className="text-xl font-bold">
										{(summary?.stale ?? 0).toLocaleString()}
									</div>
								</div>
							</div>
						</div>
					)}
				</CardContent>
			</Card>

			<ThresholdsDrawer
				open={drawerOpen}
				onOpenChange={setDrawerOpen}
				selectedMangaId={selectedMangaId !== "all" ? selectedMangaId : null}
				onSaved={onScanFinished}
			/>
		</div>
	);
};
