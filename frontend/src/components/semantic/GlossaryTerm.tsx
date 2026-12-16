import { HelpCircle } from "lucide-react";
import type React from "react";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import { lookupGlossary } from "@/lib/semanticGlossary";

interface GlossaryTermProps {
	term: string;
	displayLabel?: string;
	showCode?: boolean;
	className?: string;
}

export const GlossaryTerm: React.FC<GlossaryTermProps> = ({
	term,
	displayLabel,
	showCode = false,
	className = "",
}) => {
	const entry = lookupGlossary(term);
	const text = displayLabel ?? entry.label;

	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<button
					type="button"
					className={`inline-flex items-center gap-1 underline decoration-dotted decoration-muted-foreground/70 underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs cursor-help ${className}`}
				>
					<span>{text}</span>
					{showCode && (
						<span className="font-mono text-xs text-muted-foreground">
							({entry.key})
						</span>
					)}
					<HelpCircle
						className="h-3 w-3 shrink-0 text-muted-foreground"
						aria-hidden="true"
					/>
				</button>
			</TooltipTrigger>
			<TooltipContent side="top" className="max-w-xs space-y-1 text-left">
				<div className="font-semibold">
					{entry.label}{" "}
					<span className="font-mono opacity-80">[{entry.key}]</span>
				</div>
				<p className="text-xs leading-relaxed opacity-90">
					{entry.description}
				</p>
			</TooltipContent>
		</Tooltip>
	);
};
