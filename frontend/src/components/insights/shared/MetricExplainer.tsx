import { Info } from "lucide-react";
import type React from "react";
import { Button } from "@/components/ui/button";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import {
	CAVEAT_LABELS,
	METRIC_DEFINITIONS,
} from "@/config/insights/metricDefinitions";

export interface MetricExplainerProps {
	metricId: string;
	caveatCode?: string;
	className?: string;
}

export const MetricExplainer: React.FC<MetricExplainerProps> = ({
	metricId,
	caveatCode,
	className,
}) => {
	const def = METRIC_DEFINITIONS[metricId];
	if (!def) return null;

	const caveatText = (caveatCode && CAVEAT_LABELS[caveatCode]) || def.caveat;

	return (
		<Popover>
			<PopoverTrigger asChild>
				<Button
					type="button"
					variant="ghost"
					size="icon-xs"
					aria-label={`Giải thích chỉ số ${def.name}`}
					className={className}
				>
					<Info className="size-3.5 text-muted-foreground" />
				</Button>
			</PopoverTrigger>
			<PopoverContent align="start" className="w-80 space-y-2 text-xs">
				<p className="font-heading text-sm font-bold text-foreground">
					{def.name}
				</p>
				<div className="space-y-1">
					<p className="font-semibold text-muted-foreground">Công thức</p>
					<code className="block rounded-md bg-muted px-2 py-1 font-mono text-foreground">
						{def.formula}
					</code>
				</div>
				<div className="space-y-0.5">
					<p className="font-semibold text-muted-foreground">Mẫu số</p>
					<p className="text-foreground">{def.denominator}</p>
				</div>
				<div className="space-y-0.5">
					<p className="font-semibold text-warning-foreground">Lưu ý</p>
					<p className="text-muted-foreground">{caveatText}</p>
				</div>
			</PopoverContent>
		</Popover>
	);
};
