import { Info } from "lucide-react";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import type { ReasonDTO } from "@/types/semantic";

interface ReasonPopoverProps {
	reasons: ReasonDTO[];
	flags?: string[];
}

export const ReasonPopover: React.FC<ReasonPopoverProps> = ({
	reasons,
	flags = [],
}) => {
	const hasSignals = reasons.length > 0 || flags.length > 0;
	return (
		<Popover>
			<PopoverTrigger asChild>
				<button
					type="button"
					className={`inline-flex min-h-8 items-center gap-1 rounded px-1.5 py-0.5 text-xs transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
						hasSignals
							? "font-medium text-foreground/90"
							: "text-muted-foreground"
					}`}
					aria-label="Xem lý do phân loại"
				>
					<Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
					<span>Lý do ({reasons.length})</span>
				</button>
			</PopoverTrigger>
			<PopoverContent className="w-80 max-h-[70dvh] overflow-y-auto space-y-2 text-xs">
				<div className="font-semibold">Tín hiệu & luật quyết định</div>
				{reasons.length === 0 ? (
					<p className="text-muted-foreground">Không có lý do chi tiết.</p>
				) : (
					<ul className="space-y-1.5">
						{reasons.map((r) => (
							<li
								key={`${r.code}-${r.source}-${r.detail}`}
								className="rounded border border-border bg-muted/40 p-2"
							>
								<div className="flex items-center justify-between gap-2 font-mono text-[11px] font-semibold">
									<span>{r.code}</span>
									<span className="text-muted-foreground">{r.source}</span>
								</div>
								{r.detail && (
									<div className="mt-0.5 text-muted-foreground">{r.detail}</div>
								)}
							</li>
						))}
					</ul>
				)}
				{flags.length > 0 && (
					<div className="flex flex-wrap gap-1 pt-1">
						{flags.map((fl) => (
							<Badge key={fl} variant="outline" className="text-[10px]">
								{fl}
							</Badge>
						))}
					</div>
				)}
			</PopoverContent>
		</Popover>
	);
};
