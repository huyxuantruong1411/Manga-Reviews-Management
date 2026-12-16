import { CheckCircle2, Cpu, Play, ShieldAlert, Sparkles } from "lucide-react";
import type React from "react";
import { GlossaryTerm } from "@/components/semantic/GlossaryTerm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import type {
	CapabilitiesResponse,
	SemanticWorkerStatusDTO,
} from "@/types/semantic";

interface CapabilityBarProps {
	capabilities: CapabilitiesResponse;
	workerStatus?: SemanticWorkerStatusDTO | null;
	startingWorker?: boolean;
	onStartWorker?: () => void;
	onOpenRuntimeSettings?: () => void;
}

export const CapabilityBar: React.FC<CapabilityBarProps> = ({
	capabilities,
	workerStatus,
	startingWorker = false,
	onStartWorker,
	onOpenRuntimeSettings,
}) => {
	const readyCount = capabilities.stages.filter(
		(s) => s.status === "ready" || s.status === "degraded",
	).length;
	const vlmOff =
		capabilities.policy.vlm_backend === "off" ||
		!capabilities.policy.external_vlm_allowed;

	return (
		<div className="flex items-center gap-1.5 overflow-x-auto flex-nowrap py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
			<Badge variant="secondary" className="gap-1.5 shrink-0">
				<Cpu className="h-3.5 w-3.5" aria-hidden="true" />
				<span>Hồ sơ: {capabilities.profile}</span>
			</Badge>
			<Badge variant="outline" className="gap-1.5 shrink-0">
				<Sparkles
					className="h-3.5 w-3.5 text-brand-orange"
					aria-hidden="true"
				/>
				<span>
					{readyCount}/{capabilities.stages.length} bước sẵn sàng
				</span>
			</Badge>

			{workerStatus && (
				<Popover>
					<PopoverTrigger asChild>
						<button
							type="button"
							className={`inline-flex min-h-10 sm:min-h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer ${
								workerStatus.effective_running
									? "border-success-border bg-success-subtle text-success-foreground hover:bg-success/15"
									: "border-warning-border bg-warning-subtle text-warning-foreground hover:bg-warning/15"
							}`}
						>
							{workerStatus.effective_running ? (
								<CheckCircle2
									className="h-3.5 w-3.5 shrink-0"
									aria-hidden="true"
								/>
							) : (
								<ShieldAlert
									className="h-3.5 w-3.5 shrink-0"
									aria-hidden="true"
								/>
							)}
							<span>
								{workerStatus.effective_running
									? "Worker nền: Đang chạy"
									: "Worker nền: Đang tắt"}
							</span>
						</button>
					</PopoverTrigger>
					<PopoverContent className="w-80 text-xs space-y-2.5">
						<div className="flex items-center justify-between gap-2">
							<span className="font-semibold">
								Trạng thái tiến trình xử lý nền
							</span>
							<GlossaryTerm
								term="arq:semantic"
								displayLabel="Chi tiết"
								showCode
							/>
						</div>
						<p className="text-muted-foreground leading-relaxed">
							{workerStatus.effective_running
								? `Tiến trình nền đang hoạt động (${workerStatus.queues?.jobs_running ?? 0} job đang chạy, ${workerStatus.queues?.curation_active ?? 0} lượt tinh tuyển).`
								: "Tiến trình nền chưa bật — cần khởi động để chạy quét tinh tuyển và trích xuất."}
						</p>
						<div className="flex flex-wrap gap-2">
							{!workerStatus.effective_running && onStartWorker && (
								<Button
									type="button"
									size="sm"
									disabled={startingWorker}
									onClick={onStartWorker}
								>
									<Play className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
									{startingWorker ? "Đang khởi động…" : "Khởi động Worker"}
								</Button>
							)}
							{onOpenRuntimeSettings && (
								<Button
									type="button"
									size="sm"
									variant="outline"
									onClick={onOpenRuntimeSettings}
								>
									Mở Cài đặt › Worker
								</Button>
							)}
						</div>
					</PopoverContent>
				</Popover>
			)}

			{workerStatus && !workerStatus.effective_running && onStartWorker && (
				<Button
					type="button"
					size="sm"
					variant="outline"
					disabled={startingWorker}
					onClick={onStartWorker}
					className="min-h-10 sm:min-h-7 h-auto shrink-0 border-warning-border bg-warning-subtle px-2.5 text-xs text-warning-foreground hover:bg-warning/15"
				>
					<Play className="mr-1 h-3 w-3" aria-hidden="true" />
					{startingWorker ? "Đang khởi động…" : "Khởi động Worker"}
				</Button>
			)}

			{vlmOff && (
				<Badge
					variant="outline"
					className="gap-1.5 shrink-0 border-warning-border text-warning-foreground"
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
							className="inline-flex min-h-10 sm:min-h-7 shrink-0 items-center gap-1 rounded-md border border-border px-2.5 py-0.5 text-xs font-medium text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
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
