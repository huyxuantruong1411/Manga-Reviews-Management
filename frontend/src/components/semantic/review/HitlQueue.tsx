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
			onClick={() => onSelect(item.item_id)}
			className={`w-full text-left rounded-lg border p-3 transition-colors focus-visible:outline-none focus-visible:ring-2 ${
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
							? "destructive"
							: item.status === "resolved"
								? "default"
								: "secondary"
					}
					className="text-[11px]"
				>
					{item.status === "open"
						? "Chờ duyệt"
						: item.status === "resolved"
							? "Đã duyệt"
							: "Từ chối"}
				</Badge>
			</div>
			<p className="text-xs text-muted-foreground mt-1 truncate">
				{item.reason} · {item.contradictions.length} mâu thuẫn ·{" "}
				{item.claims.length} mệnh đề
			</p>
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
