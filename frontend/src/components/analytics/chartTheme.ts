export const CHART_TOOLTIP_PROPS = {
	wrapperStyle: {
		zIndex: 50,
		pointerEvents: "none" as const,
	},
	contentStyle: {
		backgroundColor: "var(--bg-card)",
		borderColor: "var(--border-primary)",
		color: "var(--text-primary)",
		borderRadius: "14px",
		fontSize: "12px",
		padding: "10px 14px",
		boxShadow: "0 12px 28px -6px rgba(0, 0, 0, 0.35)",
	},
	itemStyle: {
		color: "var(--text-primary)",
		fontWeight: 600,
	},
	labelStyle: {
		color: "var(--text-secondary)",
		fontWeight: 700,
		marginBottom: "4px",
	},
};

export const CHART_BAR_CURSOR = {
	fill: "var(--chart-cursor)",
};
