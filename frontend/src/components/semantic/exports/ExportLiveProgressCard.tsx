import { CheckCircle2, Clock, Terminal } from "lucide-react";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { ActivityEventDTO } from "@/types/semantic";

export type ExportProgressVariant =
	| "audit_bulk"
	| "standard_export"
	| "single_page"
	| "download";

interface StepSpec {
	key: string;
	label: string;
	matchPhases: string[];
}

const STEP_SPECS: Record<ExportProgressVariant, StepSpec[]> = {
	audit_bulk: [
		{ key: "records", label: "Hồ sơ", matchPhases: ["resolve", "records"] },
		{ key: "dq", label: "Kiểm định DQ", matchPhases: ["dq"] },
		{ key: "media", label: "Tải ảnh", matchPhases: ["media"] },
		{ key: "pdf", label: "PDF", matchPhases: ["pdf"] },
		{ key: "overlays", label: "Lớp phủ", matchPhases: ["overlays"] },
		{ key: "package", label: "Nén ZIP", matchPhases: ["package", "done"] },
	],
	standard_export: [
		{ key: "records", label: "Tổng hợp", matchPhases: ["resolve", "records"] },
		{
			key: "package",
			label: "Ghi & tải lên",
			matchPhases: ["package", "done"],
		},
	],
	single_page: [
		{ key: "records", label: "Hồ sơ", matchPhases: ["resolve", "records"] },
		{ key: "media", label: "Ảnh & lớp", matchPhases: ["media"] },
		{ key: "pdf", label: "Kết xuất PDF", matchPhases: ["pdf"] },
		{
			key: "download",
			label: "Tải xuống",
			matchPhases: ["package", "downloading", "saving", "done"],
		},
	],
	download: [
		{ key: "preparing", label: "Chuẩn bị", matchPhases: ["preparing"] },
		{ key: "downloading", label: "Tải tệp", matchPhases: ["downloading"] },
		{ key: "saving", label: "Lưu máy", matchPhases: ["saving", "done"] },
	],
};

function resolveActiveStepIdx(steps: StepSpec[], phase: string): number {
	const idx = steps.findIndex((s) => s.matchPhases.includes(phase));
	return idx >= 0 ? idx : 0;
}

export interface ExportLiveProgressCardProps {
	title: string;
	variant: ExportProgressVariant;
	phase: string;
	stepLabel: string;
	progressPct: number;
	current?: number;
	total?: number;
	unit?: string;
	detail?: string | null;
	elapsedSec?: number;
	logs?: ActivityEventDTO[];
	onOpenLiveDrawer?: () => void;
	compact?: boolean;
	testId?: string;
}

export const ExportLiveProgressCard: React.FC<ExportLiveProgressCardProps> = ({
	title,
	variant,
	phase,
	stepLabel,
	progressPct,
	current = 0,
	total = 0,
	unit = "trang",
	detail = null,
	elapsedSec,
	logs = [],
	onOpenLiveDrawer,
	compact = false,
	testId,
}) => {
	const clampedPct = Math.max(0, Math.min(100, Math.round(progressPct)));
	const steps = STEP_SPECS[variant];
	const activeIdx = resolveActiveStepIdx(steps, phase);
	const isDownload = variant === "download";
	const recentLogs = compact ? [] : logs.slice(-4);

	return (
		<section
			role="status"
			aria-live="polite"
			data-testid={testId}
			className={
				isDownload
					? "rounded-lg border border-success-border bg-success-subtle p-3 space-y-2 text-xs"
					: "rounded-lg border border-info-border bg-info-subtle p-3 space-y-2.5 text-xs"
			}
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0 font-semibold text-foreground">
					<span
						className={
							isDownload
								? "size-2 shrink-0 rounded-full bg-success animate-pulse"
								: "size-2 shrink-0 rounded-full bg-brand-orange animate-pulse"
						}
						aria-hidden="true"
					/>
					<span className="truncate">{title}</span>
				</div>
				<div className="flex items-center gap-1.5 shrink-0">
					{typeof elapsedSec === "number" ? (
						<Badge variant="outline" className="gap-1 font-mono text-xs">
							<Clock className="h-3 w-3" aria-hidden="true" />
							{elapsedSec.toFixed(1)}s
						</Badge>
					) : null}
					<Badge variant="default" className="font-mono text-xs">
						{clampedPct}%
					</Badge>
				</div>
			</div>

			{!compact ? (
				<div className="flex flex-wrap items-center gap-1.5">
					{steps.map((step, idx) => {
						const isDone = idx < activeIdx || phase === "done";
						const isCurrent = idx === activeIdx && phase !== "done";
						return (
							<Badge
								key={step.key}
								variant={
									isCurrent ? "default" : isDone ? "secondary" : "outline"
								}
								className={
									isDone
										? "gap-1 text-xs border-success-border text-success-foreground"
										: "gap-1 text-xs"
								}
							>
								{isDone ? (
									<CheckCircle2
										className="h-3 w-3 shrink-0"
										aria-hidden="true"
									/>
								) : null}
								<span>{step.label}</span>
							</Badge>
						);
					})}
				</div>
			) : null}

			<Progress value={clampedPct} aria-label={`${title}: ${clampedPct}%`} />

			<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
				<span className="text-foreground font-medium">
					{stepLabel}
					{detail ? ` · ${detail}` : ""}
				</span>
				{total > 0 ? (
					<span className="font-mono shrink-0">
						{current}/{total} {unit}
					</span>
				) : null}
			</div>

			{recentLogs.length > 0 ? (
				<ul className="rounded-md border border-border/70 bg-background/80 p-2 space-y-1 font-mono text-xs text-muted-foreground">
					{recentLogs.map((ev) => (
						<li key={ev.id} className="truncate">
							{ev.message}
						</li>
					))}
				</ul>
			) : null}

			{onOpenLiveDrawer ? (
				<div className="flex justify-end">
					<Button
						type="button"
						size="sm"
						variant="outline"
						className="h-7 px-2.5 text-xs"
						onClick={onOpenLiveDrawer}
					>
						<Terminal className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
						Mở Bảng theo dõi trực tiếp
					</Button>
				</div>
			) : null}
		</section>
	);
};
