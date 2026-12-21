import { cn } from "cn";
import { Activity, AlertTriangle, Terminal, XCircle } from "lucide-react";
import type React from "react";
import { Button } from "@/components/ui/button";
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
			? "border-warning-border bg-warning-subtle text-warning-foreground hover:bg-warning-subtle/80"
			: summary.mode === "error"
				? "border-destructive-border bg-destructive-subtle text-destructive-foreground hover:bg-destructive-subtle/80"
				: summary.mode === "running"
					? "border-success-border bg-success-subtle text-success-foreground hover:bg-success-subtle/80"
					: "border-border bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground";

	const dotClass =
		summary.mode === "stalled"
			? "bg-warning animate-pulse"
			: summary.mode === "error"
				? "bg-destructive"
				: summary.mode === "running"
					? "bg-success animate-pulse"
					: "bg-muted-foreground/60";

	return (
		<Button
			type="button"
			variant="outline"
			size="sm"
			data-testid="live-activity-pill"
			onClick={handleClick}
			aria-expanded={drawerOpen}
			aria-controls="live-activity-drawer"
			title={`${summary.headline} — ${summary.subline} (Ctrl+\`)`}
			className={cn(
				"h-9 gap-1.5 rounded-xl px-2 sm:gap-2 sm:px-2.5 text-xs font-medium shrink-0 max-w-full",
				toneClass,
			)}
		>
			<span
				className={cn("size-2 shrink-0 rounded-full", dotClass)}
				aria-hidden="true"
			/>
			{summary.mode === "stalled" ? (
				<AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
			) : summary.mode === "error" ? (
				<XCircle className="size-3.5 shrink-0" aria-hidden="true" />
			) : summary.mode === "running" ? (
				<Activity className="size-3.5 shrink-0" aria-hidden="true" />
			) : (
				<Terminal className="size-3.5 shrink-0" aria-hidden="true" />
			)}

			<span className="hidden max-w-[160px] truncate font-semibold sm:inline lg:max-w-[240px]">
				{summary.mode === "running" || summary.mode === "stalled"
					? `${summary.headline}${summary.subline ? ` · ${summary.subline}` : ""}`
					: summary.headline}
			</span>

			{summary.activeCount > 0 && (
				<span className="inline-flex items-center justify-center rounded-md border border-border bg-background/80 px-1.5 py-0.5 font-mono text-2xs font-bold text-foreground">
					{summary.activeCount}
				</span>
			)}
		</Button>
	);
};
