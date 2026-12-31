import { SmoothChartTooltipContent } from "./SmoothChartTooltip";

export const CHART_PALETTE = [
	"var(--chart-1)",
	"var(--chart-2)",
	"var(--chart-3)",
	"var(--chart-4)",
	"var(--chart-5)",
	"var(--chart-6)",
	"var(--chart-7)",
	"var(--chart-8)",
] as const;

export const CHART_TOOLTIP_PROPS = {
	isAnimationActive: true,
	animationDuration: 180,
	animationEasing: "ease-out" as const,
	useTranslate3d: true,
	content: SmoothChartTooltipContent,
	wrapperStyle: {
		zIndex: 50,
		pointerEvents: "none" as const,
		visibility: "visible" as const,
	},
	contentStyle: {
		backgroundColor: "var(--popover)",
		border: "1px solid var(--border)",
		color: "var(--popover-foreground)",
		borderRadius: "12px",
		fontSize: "12px",
		padding: "10px 14px",
		boxShadow: "0 12px 28px -6px rgba(0, 0, 0, 0.28)",
	},
	itemStyle: {
		color: "var(--popover-foreground)",
		fontWeight: 600,
	},
	labelStyle: {
		color: "var(--muted-foreground)",
		fontWeight: 700,
		marginBottom: "4px",
	},
};

export const CHART_BAR_CURSOR = {
	fill: "var(--chart-cursor)",
	radius: 6,
};

export const CHART_LINE_CURSOR = {
	stroke: "var(--border)",
	strokeWidth: 1.5,
	strokeDasharray: "4 4",
};
