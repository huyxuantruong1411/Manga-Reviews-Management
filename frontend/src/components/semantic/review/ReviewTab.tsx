import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { HitlEditor } from "@/components/semantic/review/HitlEditor";
import { HitlQueue } from "@/components/semantic/review/HitlQueue";
import { QaOverview } from "@/components/semantic/review/QaOverview";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
		managePublishHold,
	} = useHitl(statusFilter);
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

			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2">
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
				</div>
				<Button
					type="button"
					variant="outline"
					size="sm"
					disabled={busy || loading}
					onClick={() => void reload()}
				>
					<RefreshCw className="h-3.5 w-3.5 mr-1.5" />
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
