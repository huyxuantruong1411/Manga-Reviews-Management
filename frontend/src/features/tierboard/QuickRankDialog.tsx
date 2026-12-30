import { ArrowLeft, ArrowRight, Keyboard, SkipForward } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { BlurredCover } from "@/components/ui/BlurredCover";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { useMangaBlur } from "@/hooks/useMangaBlur";
import type { BoardRow } from "./model";
import type { BoardCardItem } from "./types";

interface QuickRankDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	rows: BoardRow[];
	poolIds: string[];
	itemsById: ReadonlyMap<string, BoardCardItem>;
	hideRating?: boolean;
	onRankItem: (mangaId: string, rowId: string) => void;
	onUndoLastRank: () => void;
}

export const QuickRankDialog: React.FC<QuickRankDialogProps> = ({
	open,
	onOpenChange,
	rows,
	poolIds,
	itemsById,
	hideRating = false,
	onRankItem,
	onUndoLastRank,
}) => {
	const { shouldBlur } = useMangaBlur();
	const [skippedIds, setSkippedIds] = useState<Set<string>>(new Set());
	const [historyStack, setHistoryStack] = useState<
		Array<{ mangaId: string; kind: "rank" | "skip" }>
	>([]);

	useEffect(() => {
		if (!open) {
			setSkippedIds(new Set());
			setHistoryStack([]);
		}
	}, [open]);

	const activePool = useMemo(
		() => poolIds.filter((id) => !skippedIds.has(id)),
		[poolIds, skippedIds],
	);
	const currentId = activePool[0] ?? null;
	const currentItem = currentId ? itemsById.get(currentId) : undefined;
	const rankableRows = useMemo(() => rows.slice(0, 9), [rows]);

	const handleRank = useCallback(
		(rowId: string) => {
			if (!currentId) return;
			setHistoryStack((prev) => [
				...prev,
				{ mangaId: currentId, kind: "rank" },
			]);
			onRankItem(currentId, rowId);
		},
		[currentId, onRankItem],
	);

	const handleSkip = useCallback(() => {
		if (!currentId) return;
		setHistoryStack((prev) => [...prev, { mangaId: currentId, kind: "skip" }]);
		setSkippedIds((prev) => {
			const next = new Set(prev);
			next.add(currentId);
			return next;
		});
	}, [currentId]);

	const handleBack = useCallback(() => {
		setHistoryStack((prev) => {
			if (prev.length === 0) return prev;
			const last = prev[prev.length - 1];
			if (last.kind === "skip") {
				setSkippedIds((sPrev) => {
					const next = new Set(sPrev);
					next.delete(last.mangaId);
					return next;
				});
			} else {
				onUndoLastRank();
			}
			return prev.slice(0, -1);
		});
	}, [onUndoLastRank]);

	useEffect(() => {
		if (!open) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.metaKey || e.ctrlKey || e.altKey) return;
			const tag = (e.target as HTMLElement | null)?.tagName;
			if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

			if (e.key >= "1" && e.key <= "9") {
				const idx = Number(e.key) - 1;
				const row = rankableRows[idx];
				if (row && currentId) {
					e.preventDefault();
					e.stopPropagation();
					handleRank(row.id);
				}
			} else if (e.key === "ArrowRight" || e.key === "0") {
				if (currentId) {
					e.preventDefault();
					e.stopPropagation();
					handleSkip();
				}
			} else if (e.key === "ArrowLeft") {
				if (historyStack.length > 0) {
					e.preventDefault();
					e.stopPropagation();
					handleBack();
				}
			}
		};
		window.addEventListener("keydown", onKeyDown, { capture: true });
		return () =>
			window.removeEventListener("keydown", onKeyDown, { capture: true });
	}, [
		open,
		rankableRows,
		currentId,
		historyStack.length,
		handleRank,
		handleSkip,
		handleBack,
	]);

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-lg">
				<DialogHeader>
					<DialogTitle className="flex items-center justify-between gap-2 pr-6">
						<span className="flex items-center gap-2">
							<Keyboard className="size-4 text-primary" aria-hidden="true" />
							Xếp nhanh
						</span>
						<Badge variant="secondary">
							Còn lại {activePool.length}/{poolIds.length}
						</Badge>
					</DialogTitle>
					<DialogDescription>
						Nhấn phím 1–9 để xếp hàng, → hoặc 0 để bỏ qua, ← để quay lại.
					</DialogDescription>
				</DialogHeader>

				{currentItem ? (
					<div className="space-y-4 py-2">
						<div className="flex flex-col items-center gap-3">
							<div className="aspect-[2/3] w-44 overflow-hidden rounded-xl border border-border bg-muted shadow-md">
								{currentItem.cover_url ? (
									<BlurredCover
										src={currentItem.cover_url}
										alt={currentItem.title}
										className="h-full w-full object-cover"
										censored={currentItem.cover_censored}
										contentRating={currentItem.content_rating}
										shouldBlur={
											Boolean(currentItem.cover_censored) ||
											shouldBlur({
												content_rating: currentItem.content_rating,
												tag_ids: currentItem.tag_ids,
											})
										}
									/>
								) : null}
							</div>
							<div className="text-center">
								<h3 className="text-base font-bold text-foreground">
									{currentItem.title}
								</h3>
								<p className="text-xs text-muted-foreground">
									{currentItem.year || "—"}
									{!hideRating && currentItem.personal_rating != null
										? ` · ★ ${currentItem.personal_rating}`
										: ""}
								</p>
							</div>
						</div>

						<div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
							{rankableRows.map((row, idx) => (
								<Button
									key={row.id}
									type="button"
									variant="outline"
									onClick={() => handleRank(row.id)}
									className="flex h-auto flex-col gap-0.5 py-2"
								>
									<span className="text-xs font-bold text-primary">
										[{idx + 1}]
									</span>
									<span className="max-w-full truncate text-xs font-semibold">
										{row.label}
									</span>
								</Button>
							))}
						</div>
					</div>
				) : (
					<div className="space-y-2 py-8 text-center">
						<p className="text-sm font-semibold text-foreground">
							{poolIds.length === 0
								? "Tuyệt vời! Bạn đã xếp hết tất cả truyện."
								: "Đã duyệt qua tất cả truyện chưa bỏ qua."}
						</p>
						{skippedIds.size > 0 && (
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => setSkippedIds(new Set())}
							>
								<SkipForward className="mr-1.5 size-4" aria-hidden="true" />
								Xem lại {skippedIds.size} truyện đã bỏ qua
							</Button>
						)}
					</div>
				)}

				<DialogFooter className="flex-row items-center justify-between gap-2 sm:justify-between">
					<div className="flex items-center gap-1.5">
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={historyStack.length === 0}
							onClick={handleBack}
						>
							<ArrowLeft className="mr-1 size-4" aria-hidden="true" />
							Quay lại
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={!currentId}
							onClick={handleSkip}
						>
							Bỏ qua
							<ArrowRight className="ml-1 size-4" aria-hidden="true" />
						</Button>
					</div>
					<Button
						type="button"
						variant="secondary"
						onClick={() => onOpenChange(false)}
					>
						Đóng
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
