import { Cpu, Sparkles, Wrench } from "lucide-react";
import type React from "react";
import { Badge } from "@/components/ui/badge";

interface ModeBadgeProps {
	mode: string | null | undefined;
}

const MODE_LABELS: Record<string, { label: string; isModel: boolean }> = {
	model: { label: "Mô hình AI", isModel: true },
	zero_shot: { label: "Zero-shot", isModel: true },
	exact: { label: "Chính xác", isModel: false },
	heuristic: { label: "Heuristic", isModel: false },
	lite: { label: "Lite CPU", isModel: false },
	rules: { label: "Luật", isModel: false },
	gated: { label: "Có điều kiện", isModel: false },
	tier1_2: { label: "Tầng 1–2", isModel: false },
	proposed_formula: { label: "Công thức đề xuất", isModel: false },
	off: { label: "Đang tắt", isModel: false },
};

export const ModeBadge: React.FC<ModeBadgeProps> = ({ mode }) => {
	if (!mode) {
		return (
			<Badge variant="outline" className="gap-1 text-xs font-normal">
				<Cpu className="h-3 w-3" aria-hidden="true" />
				<span>Chưa rõ</span>
			</Badge>
		);
	}
	const info = MODE_LABELS[mode] ?? { label: mode, isModel: false };
	return (
		<Badge variant="secondary" className="gap-1 text-xs font-normal">
			{info.isModel ? (
				<Sparkles className="h-3 w-3 text-brand-orange" aria-hidden="true" />
			) : (
				<Wrench className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
			)}
			<span>{info.label}</span>
		</Badge>
	);
};
