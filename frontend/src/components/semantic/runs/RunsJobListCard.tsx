import { RefreshCw, Search } from "lucide-react";
import type React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { JobState, SemanticJobDTO } from "@/types/semantic";

interface RunsJobListCardProps {
	jobs: SemanticJobDTO[];
	filteredJobs: SemanticJobDTO[];
	activeJobId: string;
	jobQuery: string;
	onJobQueryChange: (q: string) => void;
	jobStateFilter: "all" | "active" | "completed" | "failed";
	onJobStateFilterChange: (
		f: "all" | "active" | "completed" | "failed",
	) => void;
	onRefetch: () => void;
	onSelectJob: (jobId: string) => void;
	renderJobStateBadge: (state: JobState) => React.ReactNode;
}

export const RunsJobListCard: React.FC<RunsJobListCardProps> = ({
	jobs,
	filteredJobs,
	activeJobId,
	jobQuery,
	onJobQueryChange,
	jobStateFilter,
	onJobStateFilterChange,
	onRefetch,
	onSelectJob,
	renderJobStateBadge,
}) => {
	return (
		<Card className="lg:col-span-4">
			<CardHeader className="pb-3 space-y-2.5">
				<div className="flex items-center justify-between gap-2">
					<CardTitle className="text-sm">
						Danh sách Job ({filteredJobs.length} / {jobs.length})
					</CardTitle>
					<Button
						type="button"
						variant="ghost"
						size="icon"
						className="h-8 w-8"
						onClick={onRefetch}
						aria-label="Làm mới danh sách job"
					>
						<RefreshCw className="h-4 w-4" aria-hidden="true" />
					</Button>
				</div>
				<div className="relative">
					<Search
						className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground"
						aria-hidden="true"
					/>
					<Input
						value={jobQuery}
						onChange={(e) => onJobQueryChange(e.target.value)}
						placeholder="Tìm tên hoặc ID job…"
						aria-label="Tìm job trích xuất"
						className="h-8 pl-8 text-xs"
					/>
				</div>
				<div className="flex flex-wrap gap-1">
					{(
						[
							{ key: "all", label: "Tất cả" },
							{ key: "active", label: "Đang chạy" },
							{ key: "completed", label: "Hoàn tất" },
							{ key: "failed", label: "Lỗi/Hủy" },
						] as const
					).map((f) => (
						<button
							key={f.key}
							type="button"
							aria-pressed={jobStateFilter === f.key}
							onClick={() => onJobStateFilterChange(f.key)}
							className={`rounded-full border px-2 py-0.5 text-xs font-medium transition-colors cursor-pointer ${
								jobStateFilter === f.key
									? "border-brand-orange bg-brand-orange/15 text-foreground font-semibold"
									: "border-border text-muted-foreground hover:text-foreground"
							}`}
						>
							{f.label}
						</button>
					))}
				</div>
			</CardHeader>
			<CardContent className="space-y-2 max-h-[65dvh] overflow-y-auto pr-2">
				{filteredJobs.length === 0 ? (
					<p className="py-6 text-center text-xs text-muted-foreground">
						Không có job nào khớp bộ lọc.
					</p>
				) : (
					filteredJobs.map((j) => {
						const isSelected = j.job_id === activeJobId;
						return (
							<button
								key={j.job_id}
								type="button"
								onClick={() => onSelectJob(j.job_id)}
								className={`w-full text-left rounded-lg border p-3 transition-colors space-y-1.5 ${
									isSelected
										? "border-brand-orange bg-brand-orange/5"
										: "border-border hover:bg-muted/40"
								}`}
							>
								<div className="flex items-center justify-between gap-2">
									<span className="font-medium text-sm truncate">
										{j.name || j.job_id}
									</span>
									{renderJobStateBadge(j.state)}
								</div>
								<div className="flex flex-wrap gap-2 text-xs text-muted-foreground font-mono">
									<span>{j.job_id}</span>
									<span>
										•{" "}
										{j.totals?.pages_selected ??
											j.totals?.pages_eligible ??
											j.totals?.pages_total ??
											0}{" "}
										trang
									</span>
								</div>
							</button>
						);
					})
				)}
			</CardContent>
		</Card>
	);
};
