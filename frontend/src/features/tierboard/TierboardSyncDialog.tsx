import { AlertTriangle, RefreshCw, SlidersHorizontal } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "@/api/client";
import { previewTierboardSync, syncTierboard } from "@/api/tierboards";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { PoolFilterFields } from "@/features/manga-lists/PoolFilterFields";
import type { TagOption } from "@/features/manga-lists/TriStateTagPicker";
import { useAlert } from "@/hooks/useAlert";
import { createDefaultPoolFilter } from "@/lib/periodRange";
import type { MangaListSummary } from "@/types/mangaList";
import type {
	PoolFilter,
	TierboardDetail,
	TierboardSyncPreviewResponse,
} from "@/types/tierboard";

type StaleAction = "keep" | "exclude" | "remove";

interface TierboardSyncDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	mode: "sync" | "edit";
	boardId: string;
	initialFilter: PoolFilter | null;
	expectedRevision: number;
	tags: TagOption[];
	lists: MangaListSummary[];
	beforeCommit?: () => Promise<number | null>;
	onSynced: (updated: TierboardDetail) => void;
}

export const TierboardSyncDialog: React.FC<TierboardSyncDialogProps> = ({
	open,
	onOpenChange,
	mode,
	boardId,
	initialFilter,
	expectedRevision,
	tags,
	lists,
	beforeCommit,
	onSynced,
}) => {
	const { showToast } = useAlert();
	const [editingFilter, setEditingFilter] = useState(mode === "edit");
	const [draftFilter, setDraftFilter] = useState<PoolFilter>(
		() => initialFilter ?? createDefaultPoolFilter("this_year"),
	);
	const [preview, setPreview] = useState<TierboardSyncPreviewResponse | null>(
		null,
	);
	const [loading, setLoading] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState("");

	const [addChecked, setAddChecked] = useState<Set<string>>(new Set());
	const [excludeNewIds, setExcludeNewIds] = useState<Set<string>>(new Set());
	const [staleActions, setStaleActions] = useState<Record<string, StaleAction>>(
		{},
	);

	const runPreview = async (filterToRun: PoolFilter) => {
		setLoading(true);
		setError("");
		try {
			const res = await previewTierboardSync(boardId, filterToRun);
			setPreview(res);
			setAddChecked(new Set(res.to_add.map((i) => i.manga_id)));
			setExcludeNewIds(new Set());
			const initialStale: Record<string, StaleAction> = {};
			for (const item of res.no_longer_matching) {
				initialStale[item.manga_id] = "keep";
			}
			setStaleActions(initialStale);
			setEditingFilter(false);
		} catch (err) {
			setError(apiErrorMessage(err, "Không xem trước được thay đổi đồng bộ."));
		} finally {
			setLoading(false);
		}
	};

	useEffect(() => {
		if (!open) {
			setPreview(null);
			setError("");
			return;
		}
		const baseFilter = initialFilter ?? createDefaultPoolFilter("this_year");
		setDraftFilter(baseFilter);
		if (mode === "edit" || !initialFilter) {
			setEditingFilter(true);
			setPreview(null);
		} else {
			setEditingFilter(false);
			runPreview(baseFilter);
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open, mode, initialFilter, boardId]);

	const handleApply = async () => {
		if (!preview) return;
		setSubmitting(true);
		setError("");
		try {
			const latestRev = beforeCommit ? await beforeCommit() : expectedRevision;
			const revToUse = latestRev ?? expectedRevision;

			// For brand-new items marked "Ẩn luôn", pass in BOTH add_ids and exclude_ids
			// so backend adds them to members(origin="filter") and immediately excludes them.
			const addIds = new Set<string>(addChecked);
			const excludeIds = new Set<string>();
			for (const exNew of excludeNewIds) {
				addIds.add(exNew);
				excludeIds.add(exNew);
			}
			const removeIds = new Set<string>();
			for (const [mid, action] of Object.entries(staleActions)) {
				if (action === "exclude") excludeIds.add(mid);
				else if (action === "remove") removeIds.add(mid);
			}

			const updated = await syncTierboard(boardId, {
				filter: draftFilter,
				add_ids: Array.from(addIds),
				exclude_ids: Array.from(excludeIds),
				remove_ids: Array.from(removeIds),
				expected_revision: revToUse,
			});
			showToast("Đã đồng bộ bộ lọc thành công.", "success");
			onSynced(updated);
			onOpenChange(false);
		} catch (err) {
			setError(apiErrorMessage(err, "Không đồng bộ được bảng xếp hạng."));
		} finally {
			setSubmitting(false);
		}
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="flex max-h-[88vh] flex-col sm:max-w-3xl">
				<DialogHeader>
					<DialogTitle className="flex items-center gap-2">
						{editingFilter ? (
							<SlidersHorizontal
								className="size-4 text-primary"
								aria-hidden="true"
							/>
						) : (
							<RefreshCw className="size-4 text-primary" aria-hidden="true" />
						)}
						{editingFilter ? "Sửa bộ lọc bảng xếp hạng" : "Đồng bộ theo bộ lọc"}
					</DialogTitle>
					<DialogDescription>
						Đồng bộ không bao giờ tự đổi thứ hạng. Truyện thêm tay hoặc từ danh
						sách luôn được giữ nguyên.
					</DialogDescription>
				</DialogHeader>

				{editingFilter ? (
					<ScrollArea className="h-96 pr-3">
						<PoolFilterFields
							value={draftFilter}
							onChange={setDraftFilter}
							tags={tags}
							lists={lists}
						/>
					</ScrollArea>
				) : loading ? (
					<div className="space-y-3 py-4">
						<Skeleton className="h-12 w-full" />
						<Skeleton className="h-24 w-full" />
						<Skeleton className="h-24 w-full" />
					</div>
				) : preview ? (
					<ScrollArea className="h-96 pr-3">
						<div className="space-y-4 text-xs">
							{preview.undated_completed_count > 0 && (
								<Alert>
									<AlertTriangle className="size-4" aria-hidden="true" />
									<AlertDescription>
										Có {preview.undated_completed_count} truyện Completed thiếu
										ngày hoàn thành nên không thể khớp bộ lọc theo kỳ.
									</AlertDescription>
								</Alert>
							)}

							<div className="space-y-2 rounded-lg border border-border p-3">
								<div className="flex items-center justify-between">
									<p className="font-semibold text-emerald-700 dark:text-emerald-400">
										Truyện mới khớp bộ lọc ({preview.to_add.length})
									</p>
									<Badge variant="outline">Mặc định sẽ thêm</Badge>
								</div>
								{preview.to_add.length === 0 ? (
									<p className="text-muted-foreground">Không có truyện mới.</p>
								) : (
									<div className="space-y-1.5">
										{preview.to_add.map((item) => {
											const isAdded = addChecked.has(item.manga_id);
											const isHiddenForever = excludeNewIds.has(item.manga_id);
											return (
												<div
													key={item.manga_id}
													className="flex flex-wrap items-center justify-between gap-2 rounded px-2 py-1.5 hover:bg-muted/40"
												>
													<label className="flex cursor-pointer items-center gap-2">
														<Checkbox
															checked={isAdded}
															onCheckedChange={() => {
																setAddChecked((prev) => {
																	const next = new Set(prev);
																	if (next.has(item.manga_id)) {
																		next.delete(item.manga_id);
																	} else {
																		next.add(item.manga_id);
																		setExcludeNewIds((ePrev) => {
																			const eNext = new Set(ePrev);
																			eNext.delete(item.manga_id);
																			return eNext;
																		});
																	}
																	return next;
																});
															}}
														/>
														<span className="font-medium">{item.title}</span>
													</label>
													{!isAdded && (
														<label className="flex cursor-pointer items-center gap-1.5 text-muted-foreground">
															<Checkbox
																checked={isHiddenForever}
																onCheckedChange={() =>
																	setExcludeNewIds((prev) => {
																		const next = new Set(prev);
																		if (next.has(item.manga_id))
																			next.delete(item.manga_id);
																		else next.add(item.manga_id);
																		return next;
																	})
																}
															/>
															<span>Ẩn luôn</span>
														</label>
													)}
												</div>
											);
										})}
									</div>
								)}
							</div>

							<div className="space-y-2 rounded-lg border border-border p-3">
								<p className="font-semibold text-foreground">
									Không còn khớp bộ lọc ({preview.no_longer_matching.length})
								</p>
								{preview.no_longer_matching.length === 0 ? (
									<p className="text-muted-foreground">
										Tất cả truyện từ bộ lọc đều vẫn khớp.
									</p>
								) : (
									<div className="space-y-2">
										{preview.no_longer_matching.map((item) => {
											const action = staleActions[item.manga_id] ?? "keep";
											return (
												<div
													key={item.manga_id}
													className="flex flex-wrap items-center justify-between gap-2 rounded border border-border px-2.5 py-2"
												>
													<span className="truncate font-medium">
														{item.title}
													</span>
													<div className="flex items-center gap-1">
														<Button
															type="button"
															size="xs"
															variant={
																action === "keep" ? "default" : "outline"
															}
															onClick={() =>
																setStaleActions((prev) => ({
																	...prev,
																	[item.manga_id]: "keep",
																}))
															}
														>
															Giữ
														</Button>
														<Button
															type="button"
															size="xs"
															variant={
																action === "exclude" ? "secondary" : "outline"
															}
															onClick={() =>
																setStaleActions((prev) => ({
																	...prev,
																	[item.manga_id]: "exclude",
																}))
															}
														>
															Ẩn
														</Button>
														<Button
															type="button"
															size="xs"
															variant={
																action === "remove" ? "destructive" : "outline"
															}
															onClick={() =>
																setStaleActions((prev) => ({
																	...prev,
																	[item.manga_id]: "remove",
																}))
															}
														>
															Gỡ
														</Button>
													</div>
												</div>
											);
										})}
									</div>
								)}
							</div>
						</div>
					</ScrollArea>
				) : null}

				{error && (
					<p className="text-xs text-destructive" role="alert">
						{error}
					</p>
				)}

				<DialogFooter>
					<Button
						type="button"
						variant="outline"
						onClick={() => onOpenChange(false)}
					>
						Hủy
					</Button>
					{editingFilter ? (
						<Button
							type="button"
							disabled={loading}
							onClick={() => runPreview(draftFilter)}
						>
							{loading ? "Đang tính…" : "Xem trước thay đổi"}
						</Button>
					) : (
						<>
							<Button
								type="button"
								variant="ghost"
								onClick={() => setEditingFilter(true)}
							>
								Chỉnh bộ lọc
							</Button>
							<Button
								type="button"
								disabled={submitting || !preview}
								onClick={handleApply}
							>
								{submitting ? "Đang đồng bộ…" : "Áp dụng đồng bộ"}
							</Button>
						</>
					)}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
