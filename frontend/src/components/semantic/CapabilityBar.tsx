import { Cpu, ShieldAlert, Sparkles } from "lucide-react";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import type { CapabilitiesResponse } from "@/types/semantic";

interface CapabilityBarProps {
	capabilities: CapabilitiesResponse;
}

export const CapabilityBar: React.FC<CapabilityBarProps> = ({
	capabilities,
}) => {
	const readyCount = capabilities.stages.filter(
		(s) => s.status === "ready" || s.status === "degraded",
	).length;
	const vlmOff =
		capabilities.policy.vlm_backend === "off" ||
		!capabilities.policy.external_vlm_allowed;

	return (
		<div className="flex flex-wrap items-center gap-2">
			<Badge variant="secondary" className="gap-1.5">
				<Cpu className="h-3.5 w-3.5" aria-hidden="true" />
				<span>Hồ sơ: {capabilities.profile}</span>
			</Badge>
			<Badge variant="outline" className="gap-1.5">
				<Sparkles
					className="h-3.5 w-3.5 text-brand-orange"
					aria-hidden="true"
				/>
				<span>
					{readyCount}/{capabilities.stages.length} stage sẵn sàng
				</span>
			</Badge>
			{vlmOff && (
				<Badge
					variant="outline"
					className="gap-1.5 border-amber-500/40 text-amber-700 dark:text-amber-300"
				>
					<ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
					<span>VLM ngoài: tắt</span>
				</Badge>
			)}
			{capabilities.warnings.length > 0 && (
				<Popover>
					<PopoverTrigger asChild>
						<button
							type="button"
							className="inline-flex min-h-8 items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs font-medium text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						>
							<ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
							<span>{capabilities.warnings.length} lưu ý</span>
						</button>
					</PopoverTrigger>
					<PopoverContent className="w-72 text-xs space-y-1.5">
						<div className="font-semibold">
							Chính sách & phần cứng hiện hành
						</div>
						<ul className="list-disc pl-4 space-y-1 text-muted-foreground">
							{capabilities.warnings.map((w) => (
								<li key={w}>{w}</li>
							))}
						</ul>
					</PopoverContent>
				</Popover>
			)}
		</div>
	);
};
