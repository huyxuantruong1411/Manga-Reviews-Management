import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	AlertCircle,
	ArrowLeft,
	ArrowRight,
	Ban,
	Check,
	CheckCircle2,
	Keyboard,
	RefreshCw,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { semanticApi } from "@/api/semantic";
import { MangaSearchPicker } from "@/components/semantic/MangaSearchPicker";
import { MangaThumb } from "@/components/semantic/MangaThumb";
import { ReasonPopover } from "@/components/semantic/ReasonPopover";
import { CurationStatusBadge } from "@/components/semantic/StageBadge";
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
import { useRegisterShortcuts, useShortcutScope } from "@/hooks/useShortcuts";
import type { CurationPageDTO } from "@/types/semantic";

const JUNK_KINDS: Array<{ key: string; label: string }> = [
	{ key: "credit", label: "Credit/tuyển dụng" },
	{ key: "tl_note", label: "Ghi chú dịch" },
	{ key: "cover", label: "Bìa/Mục lục" },
	{ key: "fanart_meme", label: "Fanart/Meme" },
	{ key: "low_info", label: "Ít chi tiết" },
	{ key: "blank", label: "Trang trắng/đen" },
	{ key: "other", label: "Khác" },
];

export interface ReviewQueueProps {
	initialMangaId?: string | null;
	initialMangaTitle?: string | null;
}

export const ReviewQueue: React.FC<ReviewQueueProps> = ({
	initialMangaId = null,
	initialMangaTitle = null,
}) => {
	const queryClient = useQueryClient();
	const [strategy, setStrategy] = useState<
		"boundary" | "stratified" | "random"
	>("boundary");
	const [selectedMangaId, setSelectedMangaId] = useState(() =>
		initialMangaId && initialMangaId !== "all" ? initialMangaId : "all",
	);
	const [selectedMangaTitle, setSelectedMangaTitle] = useState<string | null>(
		initialMangaTitle ?? null,
	);

	const [activeIndex, setActiveIndex] = useState(0);
	const [dismissedUids, setDismissedUids] = useState<string[]>([]);
	const [localAddedLabels, setLocalAddedLabels] = useState(0);

	const [junkKind, setJunkKind] = useState("credit");
	const [note, setNote] = useState("");
	const [applyOverride, setApplyOverride] = useState(true);
	const [submitting, setSubmitting] = useState(false);
	const [submitError, setSubmitError] = useState<string | null>(null);

	useEffect(() => {
		const nextId =
			initialMangaId && initialMangaId !== "all" ? initialMangaId : "all";
		setSelectedMangaId((prev) => {
			if (prev !== nextId) {
				setActiveIndex(0);
				setDismissedUids([]);
				setLocalAddedLabels(0);
			}
			return nextId;
		});
		setSelectedMangaTitle(initialMangaTitle ?? null);
	}, [initialMangaId, initialMangaTitle]);

	const queueQuery = useQuery({
		queryKey: [
			"semantic",
			"curation",
			"review-queue",
			strategy,
			selectedMangaId,
		],
		queryFn: () =>
			semanticApi.getReviewQueue({
				strategy,
				limit: 30,
				manga_id: selectedMangaId !== "all" ? selectedMangaId : undefined,
			}),
	});

	const resetBatchView = useCallback(() => {
		setActiveIndex(0);
		setDismissedUids([]);
		setLocalAddedLabels(0);
	}, []);

	const visibleItems: CurationPageDTO[] = (queueQuery.data?.items ?? []).filter(
		(it) => !dismissedUids.includes(it.page_uid),
	);
	const clampedIndex =
		visibleItems.length > 0
			? Math.min(activeIndex, visibleItems.length - 1)
			: 0;
	const currentPage: CurationPageDTO | undefined = visibleItems[clampedIndex];
	const labelsCount = (queueQuery.data?.labels_count ?? 0) + localAddedLabels;
	const totalRemaining = Math.max(
		0,
		(queueQuery.data?.total_review ?? 0) - dismissedUids.length,
	);

	const handleRecordLabel = useCallback(
		async (label: "keep" | "junk") => {
			if (!currentPage || submitting) return;
			setSubmitting(true);
			setSubmitError(null);
			try {
				await semanticApi.recordCurationLabel({
					page_uid: currentPage.page_uid,
					label,
					junk_kind: label === "junk" ? junkKind : null,
					note: note.trim(),
					apply_override: applyOverride,
				});
				setDismissedUids((prev) => [...prev, currentPage.page_uid]);
				setLocalAddedLabels((c) => c + 1);
				setNote("");
				void queryClient.invalidateQueries({
					queryKey: ["semantic", "curation", "summary"],
				});
				void queryClient.invalidateQueries({
					queryKey: ["semantic", "curation", "pages"],
				});
				void queryClient.invalidateQueries({
					queryKey: ["semantic", "selection"],
				});
			} catch (err) {
				setSubmitError(
					err instanceof Error
						? err.message
						: "Không thể ghi nhận nhãn duyệt trang.",
				);
			} finally {
				setSubmitting(false);
			}
		},
		[currentPage, submitting, junkKind, note, applyOverride, queryClient],
	);

	const queueActive = visibleItems.length > 0 && !submitting;
	useShortcutScope("queue");
	useRegisterShortcuts(
		[
			{
				id: "queue.keep",
				scope: "queue",
				keys: "k",
				label: "Keep (Giữ trang)",
				group: "Duyệt",
				writesData: true,
				handler: (e) => {
					e.preventDefault();
					void handleRecordLabel("keep");
				},
			},
			{
				id: "queue.junk",
				scope: "queue",
				keys: "x",
				label: "Junk (Đánh dấu rác)",
				group: "Duyệt",
				writesData: true,
				handler: (e) => {
					e.preventDefault();
					void handleRecordLabel("junk");
				},
			},
			{
				id: "queue.next",
				scope: "queue",
				keys: "arrowright",
				label: "Ảnh sau",
				group: "Duyệt",
				allowRepeat: true,
				handler: (e) => {
					e.preventDefault();
					setActiveIndex((idx) => Math.min(visibleItems.length - 1, idx + 1));
				},
			},
			{
				id: "queue.prev",
				scope: "queue",
				keys: "arrowleft",
				label: "Ảnh trước",
				group: "Duyệt",
				allowRepeat: true,
				handler: (e) => {
					e.preventDefault();
					setActiveIndex((idx) => Math.max(0, idx - 1));
				},
			},
		],
		queueActive,
	);

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card p-3">
				<div className="flex flex-wrap items-center gap-2">
					<Select
						value={strategy}
						onValueChange={(v) => {
							setStrategy(v as "boundary" | "stratified" | "random");
							resetBatchView();
						}}
					>
						<SelectTrigger className="w-52" aria-label="Chiến lược lấy mẫu">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="boundary">Gần biên quyết định</SelectItem>
							<SelectItem value="stratified">Phân tầng theo bộ</SelectItem>
							<SelectItem value="random">Ngẫu nhiên</SelectItem>
						</SelectContent>
					</Select>

					<MangaSearchPicker
						value={selectedMangaId}
						selectedTitleHint={selectedMangaTitle}
						onChange={(val, item) => {
							setSelectedMangaId(val);
							setSelectedMangaTitle(item?.title ?? null);
							resetBatchView();
						}}
						ariaLabel="Lọc hàng đợi theo bộ"
						className="w-full sm:w-56"
						testId="review-queue-manga-picker"
					/>

					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => {
							resetBatchView();
							void queueQuery.refetch();
						}}
					>
						<RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
						Làm mới lô
					</Button>
				</div>

				<div className="flex flex-wrap items-center gap-2 text-xs">
					<Badge variant="secondary" data-testid="review-labels-count">
						Đã gán nhãn: {labelsCount} — mục tiêu ≥ 100 cho hiệu chuẩn
					</Badge>
					<Badge variant="outline">
						Còn chờ duyệt: {totalRemaining.toLocaleString()}
					</Badge>
				</div>
			</div>

			{queueQuery.isLoading ? (
				<div
					className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_380px]"
					role="status"
					aria-label="Đang tải hàng đợi duyệt curation"
				>
					<Skeleton className="h-[460px] w-full rounded-xl" />
					<Skeleton className="h-[460px] w-full rounded-xl" />
				</div>
			) : queueQuery.isError ? (
				<Card className="border-destructive/40">
					<CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
						<AlertCircle
							className="h-8 w-8 text-destructive"
							aria-hidden="true"
						/>
						<p className="text-sm font-medium text-destructive">
							Không thể tải hàng đợi duyệt trang REVIEW
						</p>
						<Button
							type="button"
							variant="outline"
							onClick={() => void queueQuery.refetch()}
						>
							<RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
							Thử lại
						</Button>
					</CardContent>
				</Card>
			) : !currentPage ? (
				<Card>
					<CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
						<CheckCircle2
							className="h-10 w-10 text-success-foreground"
							aria-hidden="true"
						/>
						<div className="space-y-1">
							<p className="text-sm font-semibold">
								Không còn trang nào chờ duyệt
							</p>
							<p className="text-xs text-muted-foreground">
								Mọi trang nghi vấn trong phạm vi này đã được phân loại hoặc bạn
								có thể tải lô tiếp theo.
							</p>
						</div>
						<Button
							type="button"
							variant="outline"
							onClick={() => void queueQuery.refetch()}
						>
							Kiểm tra lại hàng đợi
						</Button>
					</CardContent>
				</Card>
			) : (
				<div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_380px]">
					<Card className="overflow-hidden">
						<CardHeader className="pb-2">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<CardTitle className="text-sm">
									Trang {currentPage.page_number} ({clampedIndex + 1}/
									{visibleItems.length})
								</CardTitle>
								<div className="flex items-center gap-1.5">
									<Button
										type="button"
										variant="outline"
										size="icon-sm"
										disabled={clampedIndex === 0}
										aria-label="Trang trước"
										onClick={() =>
											setActiveIndex((idx) => Math.max(0, idx - 1))
										}
									>
										<ArrowLeft className="h-4 w-4" aria-hidden="true" />
									</Button>
									<Button
										type="button"
										variant="outline"
										size="icon-sm"
										disabled={clampedIndex >= visibleItems.length - 1}
										aria-label="Trang tiếp theo"
										onClick={() =>
											setActiveIndex((idx) =>
												Math.min(visibleItems.length - 1, idx + 1),
											)
										}
									>
										<ArrowRight className="h-4 w-4" aria-hidden="true" />
									</Button>
								</div>
							</div>
							<p className="font-mono text-xs text-muted-foreground truncate">
								{currentPage.page_uid}
							</p>
						</CardHeader>
						<CardContent className="flex justify-center bg-muted/20 p-4">
							<div className="w-full max-w-md">
								<MangaThumb
									src={currentPage.thumb_url}
									alt={`Duyệt trang ${currentPage.page_number}`}
									priority="high"
								/>
							</div>
						</CardContent>
					</Card>

					<Card>
						<CardHeader className="pb-3">
							<CardTitle className="text-sm">Quyết định gán nhãn</CardTitle>
						</CardHeader>
						<CardContent className="space-y-4 text-xs">
							<div className="flex flex-wrap items-center gap-2">
								<CurationStatusBadge status={currentPage.effective_status} />
								<ReasonPopover
									reasons={currentPage.reasons}
									flags={currentPage.flags}
								/>
								{typeof currentPage.fusion_score === "number" && (
									<Badge variant="outline" className="font-mono">
										J={currentPage.fusion_score.toFixed(2)}
									</Badge>
								)}
							</div>

							<div className="space-y-1.5">
								<div className="font-medium">Phân loại rác (nếu chọn Loại)</div>
								<div className="flex flex-wrap gap-1.5">
									{JUNK_KINDS.map((jk) => (
										<Button
											key={jk.key}
											type="button"
											size="sm"
											variant={junkKind === jk.key ? "default" : "outline"}
											className="h-8 text-xs"
											onClick={() => setJunkKind(jk.key)}
										>
											{jk.label}
										</Button>
									))}
								</div>
							</div>

							<div className="space-y-1.5">
								<label htmlFor="review-note-input" className="font-medium">
									Ghi chú (tùy chọn)
								</label>
								<Input
									id="review-note-input"
									value={note}
									onChange={(e) => setNote(e.target.value)}
									placeholder="Ghi chú đặc điểm trang…"
									disabled={submitting}
								/>
							</div>

							<div className="flex items-center gap-2">
								<Checkbox
									id="review-apply-override"
									checked={applyOverride}
									onCheckedChange={(checked) =>
										setApplyOverride(checked === true)
									}
								/>
								<label
									htmlFor="review-apply-override"
									className="cursor-pointer"
								>
									Áp dụng ghi đè trạng thái ngay cho trang này
								</label>
							</div>

							{submitError && (
								<p role="alert" className="text-destructive">
									{submitError}
								</p>
							)}

							<div className="grid grid-cols-2 gap-2 pt-1">
								<Button
									type="button"
									className="min-h-11 gap-1.5"
									disabled={submitting}
									onClick={() => void handleRecordLabel("keep")}
								>
									<Check className="h-4 w-4" aria-hidden="true" />
									<span>Giữ (K)</span>
								</Button>
								<Button
									type="button"
									variant="outline"
									className="min-h-11 gap-1.5 border-destructive/40 bg-destructive/10 text-destructive-foreground hover:bg-destructive/15 dark:text-destructive-foreground"
									disabled={submitting}
									onClick={() => void handleRecordLabel("junk")}
								>
									<Ban className="h-4 w-4" aria-hidden="true" />
									<span>Loại (X)</span>
								</Button>
							</div>

							<div className="flex items-center gap-1.5 rounded-md bg-muted/50 p-2 text-xs text-foreground/80">
								<Keyboard className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
								<span>
									Phím tắt: <strong>K</strong> Giữ · <strong>X</strong> Loại ·{" "}
									<strong>←/→</strong> Chuyển trang (tự tắt khi gõ ghi chú)
								</span>
							</div>
						</CardContent>
					</Card>
				</div>
			)}
		</div>
	);
};
