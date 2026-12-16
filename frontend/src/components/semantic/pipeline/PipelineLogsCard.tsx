import { Terminal } from "lucide-react";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { PipelineLogEntryDTO } from "@/types/semantic";

interface PipelineLogsCardProps {
	logs: PipelineLogEntryDTO[];
	logPhaseFilter: string;
	onLogPhaseFilterChange: (ph: string) => void;
	logLevelFilter: string;
	onLogLevelFilterChange: (lv: string) => void;
	formatTimeShort: (iso: string | null | undefined) => string;
	onOpenLiveLogs?: () => void;
}

export const PipelineLogsCard: React.FC<PipelineLogsCardProps> = ({
	logs,
	logPhaseFilter,
	onLogPhaseFilterChange,
	logLevelFilter,
	onLogLevelFilterChange,
	formatTimeShort,
	onOpenLiveLogs,
}) => {
	return (
		<Card>
			<CardHeader className="pb-2">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<CardTitle className="text-sm">
						Nhật ký tiến trình hợp nhất ({logs.length})
					</CardTitle>
					<div className="flex flex-wrap gap-1.5">
						{(
							[
								"all",
								"system",
								"curation",
								"page_set",
								"extract",
								"export",
							] as const
						).map((ph) => (
							<Button
								key={ph}
								type="button"
								size="sm"
								variant={logPhaseFilter === ph ? "default" : "outline"}
								onClick={() => onLogPhaseFilterChange(ph)}
							>
								{ph === "all" ? "Tất cả pha" : ph}
							</Button>
						))}
						{(["all", "info", "warn", "error"] as const).map((lv) => (
							<Button
								key={lv}
								type="button"
								size="sm"
								variant={logLevelFilter === lv ? "default" : "ghost"}
								onClick={() => onLogLevelFilterChange(lv)}
							>
								{lv === "all" ? "Mọi mức" : lv.toUpperCase()}
							</Button>
						))}
						{onOpenLiveLogs && (
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={onOpenLiveLogs}
							>
								<Terminal className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
								Xem log trực tiếp
							</Button>
						)}
					</div>
				</div>
			</CardHeader>
			<CardContent>
				{logs.length === 0 ? (
					<p className="text-xs text-foreground/80 py-3">
						Không có dòng nhật ký nào khớp bộ lọc.
					</p>
				) : (
					<ScrollArea className="max-h-80">
						<ul className="space-y-1.5 pr-3 text-xs">
							{logs.map((entry) => (
								<li
									key={entry.seq}
									className="flex flex-wrap items-start gap-2 rounded-lg border border-border bg-card px-2.5 py-2"
								>
									<span className="font-mono text-xs text-foreground/75 shrink-0">
										{formatTimeShort(entry.ts)}
									</span>
									<Badge
										variant="outline"
										className="font-mono text-xs shrink-0"
									>
										{entry.phase}
									</Badge>
									<Badge
										variant={
											entry.level === "error" ? "destructive" : "secondary"
										}
										className={`font-mono text-xs shrink-0 ${
											entry.level === "error"
												? "text-destructive-foreground"
												: entry.level === "warn"
													? "border-warning-border bg-warning-subtle text-warning-foreground"
													: ""
										}`}
									>
										{entry.level.toUpperCase()}
									</Badge>
									<span className="flex-1 min-w-0 text-foreground">
										{entry.message}
									</span>
								</li>
							))}
						</ul>
					</ScrollArea>
				)}
			</CardContent>
		</Card>
	);
};
