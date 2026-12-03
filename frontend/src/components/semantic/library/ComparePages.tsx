import { Columns2, ImageOff, X } from "lucide-react";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { usePageRecord } from "@/hooks/usePageRecord";
import type { SemanticPageRecord } from "@/types/semantic";

interface ComparePagesProps {
	leftRecord: SemanticPageRecord | null;
	rightPageUid: string | null;
	onClose: () => void;
}

const ComparePane: React.FC<{
	label: string;
	record: SemanticPageRecord | null;
	isLoading?: boolean;
}> = ({ label, record, isLoading }) => {
	if (isLoading) {
		return (
			<div className="space-y-2 rounded-lg border border-border p-3">
				<Skeleton className="h-5 w-32" />
				<Skeleton className="h-64 w-full" />
			</div>
		);
	}
	if (!record) {
		return (
			<div className="rounded-lg border border-border p-4 text-xs text-muted-foreground text-center">
				Chưa có dữ liệu trang để so sánh.
			</div>
		);
	}

	const stages = Object.keys(record.features);
	const panelCount = record.bundle?.panels.length ?? 0;

	return (
		<div className="rounded-lg border border-border p-3 space-y-2.5 bg-muted/20">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<Badge variant="outline" className="text-xs">
					{label}
				</Badge>
				<span className="font-mono text-[11px] text-muted-foreground truncate">
					{record.page.page_uid}
				</span>
			</div>
			<div className="rounded border border-border bg-muted/40 aspect-[3/4] overflow-hidden flex items-center justify-center">
				{record.page.image_url ? (
					<img
						src={record.page.image_url}
						alt={`So sánh trang ${record.page.page_number}`}
						loading="lazy"
						decoding="async"
						className="h-full w-full object-contain"
					/>
				) : (
					<ImageOff
						className="h-8 w-8 text-muted-foreground"
						aria-hidden="true"
					/>
				)}
			</div>
			<div className="text-xs space-y-1">
				<p>
					Trang #{record.page.page_number} • {panelCount} khung tranh •{" "}
					{stages.length} stage
				</p>
				<div className="flex flex-wrap gap-1">
					{stages.map((s) => (
						<Badge
							key={s}
							variant="secondary"
							className="text-[10px] font-mono"
						>
							{s}
						</Badge>
					))}
				</div>
			</div>
		</div>
	);
};

export const ComparePages: React.FC<ComparePagesProps> = ({
	leftRecord,
	rightPageUid,
	onClose,
}) => {
	const rightQuery = usePageRecord(rightPageUid, "normalized");
	if (!rightPageUid) return null;

	return (
		<Card className="border-brand-orange/40">
			<CardHeader className="pb-2">
				<div className="flex items-center justify-between gap-2">
					<CardTitle className="text-sm flex items-center gap-2">
						<Columns2
							className="h-4 w-4 text-brand-orange"
							aria-hidden="true"
						/>
						<span>So sánh hai trang song song</span>
					</CardTitle>
					<Button
						type="button"
						variant="ghost"
						size="sm"
						onClick={onClose}
						aria-label="Đóng chế độ so sánh"
					>
						<X className="h-4 w-4" aria-hidden="true" />
					</Button>
				</div>
			</CardHeader>
			<CardContent>
				<div className="grid grid-cols-1 gap-4 md:grid-cols-2">
					<ComparePane label="Trang đang xem" record={leftRecord} />
					<ComparePane
						label="Trang đối chiếu"
						record={rightQuery.data ?? null}
						isLoading={rightQuery.isLoading}
					/>
				</div>
			</CardContent>
		</Card>
	);
};
