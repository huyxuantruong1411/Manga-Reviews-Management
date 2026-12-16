import { Activity, AlertTriangle, Terminal, XCircle } from "lucide-react";
import type React from "react";
import { useActivityTracker } from "@/hooks/useActivityTracker";

export const LiveActivityPill: React.FC = () => {
	const { drawerOpen, setDrawerOpen, openDrawerAt, summary } =
		useActivityTracker();

	const handleClick = () => {
		if (drawerOpen) {
			setDrawerOpen(false);
			return;
		}
		if (summary.mode === "error") {
			openDrawerAt("actions");
			return;
		}
		if (summary.mode === "stalled" || summary.mode === "running") {
			openDrawerAt("live");
			return;
		}
		setDrawerOpen(true);
	};

	const toneClass =
		summary.mode === "stalled"
			? "border-amber-500/50 bg-amber-500/10 text-amber-900 dark:text-amber-200 hover:bg-amber-500/20"
			: summary.mode === "error"
				? "border-destructive/50 bg-destructive/10 text-red-700 dark:text-red-300 hover:bg-destructive/20"
				: summary.mode === "running"
					? "border-emerald-500/50 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-500/20"
					: "border-[var(--border-primary)] bg-[var(--bg-primary)]/70 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-muted/60";

	const dotClass =
		summary.mode === "stalled"
			? "bg-amber-500 animate-pulse"
			: summary.mode === "error"
				? "bg-red-500"
				: summary.mode === "running"
					? "bg-emerald-500 animate-pulse"
					: "bg-zinc-400";

	return (
		<button
			type="button"
			data-testid="live-activity-pill"
			onClick={handleClick}
			aria-expanded={drawerOpen}
			aria-controls="live-activity-drawer"
			title={`${summary.headline} — ${summary.subline} (Ctrl+\`)`}
			className={`inline-flex items-center gap-1.5 sm:gap-2 rounded-xl border px-2 sm:px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer shrink-0 max-w-full ${toneClass}`}
		>
			<span
				className={`h-2 w-2 rounded-full shrink-0 ${dotClass}`}
				aria-hidden="true"
			/>
			{summary.mode === "stalled" ? (
				<AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
			) : summary.mode === "error" ? (
				<XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
			) : summary.mode === "running" ? (
				<Activity className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
			) : (
				<Terminal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
			)}

			<span className="hidden sm:inline truncate max-w-[170px] lg:max-w-[260px] font-semibold">
				{summary.mode === "running" || summary.mode === "stalled"
					? `${summary.headline}${summary.subline ? ` · ${summary.subline}` : ""}`
					: summary.headline}
			</span>

			{summary.activeCount > 0 && (
				<span className="inline-flex items-center justify-center rounded-md bg-background/80 border border-border px-1.5 py-0.5 font-mono text-[10px] font-bold">
					{summary.activeCount}
				</span>
			)}
		</button>
	);
};
