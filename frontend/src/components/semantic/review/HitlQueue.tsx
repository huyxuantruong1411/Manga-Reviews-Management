import { memo } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import type { HitlItemDTO } from "@/types/semantic";

interface HitlQueueItemProps {
	item: HitlItemDTO;
	selected: boolean;
	onSelect: (itemId: string) => void;
}

const HitlQueueRow = memo(function HitlQueueRow({
	item,
	selected,
	onSelect,
}: HitlQueueItemProps) {
	return (
		<button
			type="button"
			aria-pressed={selected}
			onClick={() => onSelect(item.item_id)}
			className={`w-full text-left rounded-lg border p-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
				selected
					? "border-primary bg-primary/5"
					: "border-border bg-card hover:bg-muted/50"
			}`}
		>
			<div className="flex items-center justify-between gap-2">
				<span className="text-xs font-mono font-semibold truncate">
					{item.page_uid}
				</span>
				<Badge
					variant={
						item.status === "open"
							? "outline"
							: item.status === "resolved"
								? "default"
								: "secondary"
					}
					className={`text-[11px] ${
						item.status === "open"
							? "border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300"
							: ""
					}`}
				>
					{item.status === "open"
						? "Chờ duyệt"
						: item.status === "resolved"
							? "Đã duyệt"
							: "Từ chối"}
				</Badge>
			</div>
			<p className="text-xs text-foreground/80 mt-1 truncate">
				{item.reason} · {item.contradictions.length} mâu thuẫn ·{" "}
				{item.claims.length} mệnh đề
			</p>
			{(item.quality?.u_aleatoric != null ||
				item.quality?.u_epistemic != null ||
				(item.undo_count ?? 0) > 0) && (
				<div className="flex flex-wrap gap-1.5 mt-1.5">
					{item.quality?.u_aleatoric != null && (
						<Badge variant="outline" className="font-mono text-[10px]">
							u_a {item.quality.u_aleatoric.toFixed(2)}
						</Badge>
					)}
					{item.quality?.u_epistemic != null && (
						<Badge variant="outline" className="font-mono text-[10px]">
							u_e {item.quality.u_epistemic.toFixed(2)}
						</Badge>
					)}
					{(item.undo_count ?? 0) > 0 && (
						<Badge variant="secondary" className="text-[10px]">
							Hoàn tác ×{item.undo_count}
						</Badge>
					)}
				</div>
			)}
		</button>
	);
});

interface HitlQueueProps {
	items: HitlItemDTO[];
	selectedId: string | null;
	onSelect: (itemId: string) => void;
}

export function HitlQueue({ items, selectedId, onSelect }: HitlQueueProps) {
	if (items.length === 0) {
		return (
			<Card>
				<CardContent className="p-6 text-center text-sm text-muted-foreground">
					Không có mục nào trong hàng đợi duyệt chất lượng hiện tại.
				</CardContent>
			</Card>
		);
	}

	return (
		<div className="space-y-2">
			{items.map((item) => (
				<HitlQueueRow
					key={item.item_id}
					item={item}
					selected={item.item_id === selectedId}
					onSelect={onSelect}
				/>
			))}
		</div>
	);
}
