import { AlertTriangle, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { HitlEditor } from "@/components/semantic/review/HitlEditor";
import { HitlQueue } from "@/components/semantic/review/HitlQueue";
import { QaOverview } from "@/components/semantic/review/QaOverview";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useHitl } from "@/hooks/useHitl";

export function ReviewTab() {
	const [statusFilter, setStatusFilter] = useState("open");
	const [reasonFilter, setReasonFilter] = useState("all");
	const {
		summary,
		hitlList,
		calTables,
		drift,
		loading,
		busy,
		error,
		reload,
		resolveItem,
		undoItem,
		managePublishHold,
	} = useHitl(statusFilter, reasonFilter === "all" ? "" : reasonFilter);
	const [selectedId, setSelectedId] = useState<string | null>(null);

	useEffect(() => {
		const items = hitlList?.items ?? [];
		if (items.length === 0) {
			setSelectedId(null);
			return;
		}
		if (!selectedId || !items.some((i) => i.item_id === selectedId)) {
			setSelectedId(items[0].item_id);
		}
	}, [hitlList, selectedId]);

	useEffect(() => {
		const items = hitlList?.items ?? [];
		if (items.length <= 1) return;
		const onKeyDown = (e: KeyboardEvent) => {
			const target = e.target as HTMLElement | null;
			if (
				target &&
				(target.tagName === "INPUT" ||
					target.tagName === "TEXTAREA" ||
					target.tagName === "SELECT" ||
					target.isContentEditable)
			) {
				return;
			}
			const k = e.key.toLowerCase();
			if (k === "j" || e.key === "ArrowDown") {
				e.preventDefault();
				const idx = items.findIndex((i) => i.item_id === selectedId);
				const nextIdx = idx >= 0 ? Math.min(items.length - 1, idx + 1) : 0;
				setSelectedId(items[nextIdx].item_id);
			} else if (k === "k" || e.key === "ArrowUp") {
				e.preventDefault();
				const idx = items.findIndex((i) => i.item_id === selectedId);
				const prevIdx = idx > 0 ? idx - 1 : 0;
				setSelectedId(items[prevIdx].item_id);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [hitlList, selectedId]);

	if (loading && !summary) {
		return (
			<div className="space-y-4">
				<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
					<Skeleton className="h-24 w-full" />
					<Skeleton className="h-24 w-full" />
					<Skeleton className="h-24 w-full" />
					<Skeleton className="h-24 w-full" />
				</div>
				<Skeleton className="h-72 w-full" />
			</div>
		);
	}

	if (error && !summary) {
		return (
			<Card>
				<CardContent className="flex flex-wrap items-center justify-between gap-3 p-6">
					<p className="text-sm text-destructive">{error}</p>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => void reload()}
					>
						Thử lại
					</Button>
				</CardContent>
			</Card>
		);
	}

	const selectedItem =
		hitlList?.items.find((i) => i.item_id === selectedId) ?? null;
	const openCount = hitlList?.open_count ?? summary?.hitl.open ?? 0;
	const maxOpen = Math.max(
		1,
		hitlList?.max_open ?? summary?.hitl.max_open ?? 50,
	);
	const capPct = Math.min(100, Math.round((openCount / maxOpen) * 100));
	const isOverflow = Boolean(
		hitlList?.queue_overflow || summary?.hitl.queue_overflow,
	);
	const reasonsAvailable = hitlList?.reasons_available ?? [];

	return (
		<div className="space-y-4">
			{summary && (
				<QaOverview
					summary={summary}
					calTables={calTables}
					drift={drift}
					busy={busy}
					onOverridePublishHold={(reason) =>
						managePublishHold("override", reason)
					}
				/>
			)}

			<Card
				className={
					isOverflow ? "border-destructive/50 bg-destructive/5" : undefined
				}
			>
				<CardContent className="p-3.5 space-y-2">
					<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
						<div className="flex items-center gap-2">
							<span className="font-medium">
								Trần hàng đợi HITL: {openCount} / {maxOpen} ({capPct}%)
							</span>
							{isOverflow && (
								<Badge
									variant="outline"
									className="gap-1 border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300"
								>
									<AlertTriangle className="h-3 w-3" aria-hidden="true" />
									Vượt ngưỡng hàng đợi
								</Badge>
							)}
						</div>
						{(hitlList?.queue_overflow_count ??
							summary?.hitl.queue_overflow_count ??
							0) > 0 && (
							<span className="text-destructive font-medium">
								Mục chờ tràn:{" "}
								{hitlList?.queue_overflow_count ??
									summary?.hitl.queue_overflow_count}
							</span>
						)}
					</div>
					<Progress value={capPct} aria-label="Tỷ lệ trần hàng đợi HITL" />
				</CardContent>
			</Card>

			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex flex-wrap items-center gap-2">
					<span className="text-sm font-medium">Lọc hàng đợi:</span>
					<Select value={statusFilter} onValueChange={setStatusFilter}>
						<SelectTrigger
							className="w-44"
							aria-label="Lọc trạng thái hàng đợi HITL"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="open">Chờ duyệt (open)</SelectItem>
							<SelectItem value="resolved">Đã duyệt (resolved)</SelectItem>
							<SelectItem value="rejected">Từ chối (rejected)</SelectItem>
						</SelectContent>
					</Select>
					<Select value={reasonFilter} onValueChange={setReasonFilter}>
						<SelectTrigger
							className="w-56"
							aria-label="Lọc theo lý do giữ HITL"
						>
							<SelectValue placeholder="Tất cả lý do" />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="all">Tất cả lý do</SelectItem>
							{reasonsAvailable.map((r) => (
								<SelectItem key={r.reason} value={r.reason}>
									{r.reason} ({r.count})
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				<Button
					type="button"
					variant="outline"
					size="sm"
					disabled={busy || loading}
					onClick={() => void reload()}
				>
					<RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
					Làm mới
				</Button>
			</div>

			{error && <p className="text-xs text-destructive">{error}</p>}

			<div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
				<div className="lg:col-span-4">
					<HitlQueue
						items={hitlList?.items ?? []}
						selectedId={selectedId}
						onSelect={setSelectedId}
					/>
				</div>
				<div className="lg:col-span-8">
					{selectedItem ? (
						<HitlEditor
							item={selectedItem}
							busy={busy}
							onResolve={resolveItem}
							onUndo={undoItem}
						/>
					) : (
						<Card>
							<CardContent className="p-8 text-center text-sm text-muted-foreground">
								Chọn một mục trong hàng đợi HITL bên trái để kiểm tra và phê
								duyệt.
							</CardContent>
						</Card>
					)}
				</div>
			</div>
		</div>
	);
}
