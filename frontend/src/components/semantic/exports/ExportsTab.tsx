import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	AlertCircle,
	Check,
	Copy,
	Download,
	FileJson,
	PackagePlus,
	RefreshCw,
} from "lucide-react";
import type React from "react";
import { useState } from "react";
import { semanticApi } from "@/api/semantic";
import { ActionFeedbackBanner } from "@/components/semantic/ActionFeedbackBanner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useActionFeedback } from "@/hooks/useActionFeedback";
import type { CoordMode, ExportFormat } from "@/types/semantic";

export const ExportsTab: React.FC = () => {
	const queryClient = useQueryClient();
	const [sourceType, setSourceType] = useState<"set" | "job">("set");
	const [selectedSetId, setSelectedSetId] = useState("");
	const [selectedJobId, setSelectedJobId] = useState("");
	const [format, setFormat] = useState<ExportFormat>("jsonl");
	const [coords, setCoords] = useState<CoordMode>("normalized");
	const [copiedExportId, setCopiedExportId] = useState<string | null>(null);
	const feedback = useActionFeedback();

	const exportsQuery = useQuery({
		queryKey: ["semantic", "exports"],
		queryFn: semanticApi.listExports,
	});
	const setsQuery = useQuery({
		queryKey: ["semantic", "page-sets"],
		queryFn: semanticApi.listPageSets,
	});
	const jobsQuery = useQuery({
		queryKey: ["semantic", "jobs"],
		queryFn: () => semanticApi.listJobs({ limit: 30 }),
	});

	const sets = setsQuery.data ?? [];
	const jobs = jobsQuery.data?.items ?? [];
	const effSetId = selectedSetId || sets[0]?.set_id || "";
	const effJobId = selectedJobId || jobs[0]?.job_id || "";

	const createMutation = useMutation({
		mutationFn: async () => {
			return semanticApi.createExport({
				set_id: sourceType === "set" ? effSetId : undefined,
				job_id: sourceType === "job" ? effJobId : undefined,
				format,
				coords,
			});
		},
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["semantic", "exports"] });
			feedback.notifySuccess("Đã đóng gói dữ liệu xuất bản thành công.");
		},
		onError: (err) => {
			feedback.notifyError(err, "Không thể tạo gói xuất bản dữ liệu.", () =>
				createMutation.mutateAsync(),
			);
		},
	});

	const handleCopyManifest = async (
		exportId: string,
		manifest: Record<string, unknown>,
	) => {
		try {
			await navigator.clipboard.writeText(JSON.stringify(manifest, null, 2));
			setCopiedExportId(exportId);
			setTimeout(() => setCopiedExportId(null), 1800);
		} catch {
			// Ignore clipboard permission failure
		}
	};

	const canCreate =
		(sourceType === "set" ? Boolean(effSetId) : Boolean(effJobId)) &&
		!createMutation.isPending;

	return (
		<div className="space-y-6">
			<ActionFeedbackBanner
				inlineError={feedback.inlineError}
				undoState={feedback.undoState}
				onRetry={() => void feedback.retryLast()}
				onDismissError={feedback.clearError}
				onTriggerUndo={() => void feedback.triggerUndo()}
				onDismissUndo={feedback.dismissUndo}
			/>
			{/* Export Builder */}
			<Card>
				<CardHeader className="pb-3">
					<CardTitle className="text-base flex items-center gap-2">
						<PackagePlus
							className="h-4 w-4 text-brand-orange"
							aria-hidden="true"
						/>
						<span>Đóng gói xuất bản dữ liệu (JSONL + Manifest)</span>
					</CardTitle>
				</CardHeader>
				<CardContent className="space-y-4">
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
						<div className="space-y-1">
							<span className="text-xs font-medium text-muted-foreground">
								Loại nguồn
							</span>
							<Select
								value={sourceType}
								onValueChange={(v) => setSourceType(v as "set" | "job")}
							>
								<SelectTrigger
									aria-label="Loại nguồn xuất bản"
									className="w-full min-w-0"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="set">Từ Tập trang (PageSet)</SelectItem>
									<SelectItem value="job">Từ Job đã chạy</SelectItem>
								</SelectContent>
							</Select>
						</div>

						<div className="space-y-1">
							<span className="text-xs font-medium text-muted-foreground">
								{sourceType === "set" ? "Chọn tập trang" : "Chọn job"}
							</span>
							{sourceType === "set" ? (
								<Select value={effSetId} onValueChange={setSelectedSetId}>
									<SelectTrigger
										aria-label="Chọn tập trang để xuất"
										className="w-full min-w-0"
									>
										<SelectValue placeholder="Chưa có tập trang" />
									</SelectTrigger>
									<SelectContent>
										{sets.map((s) => (
											<SelectItem key={s.set_id} value={s.set_id}>
												{s.name}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							) : (
								<Select value={effJobId} onValueChange={setSelectedJobId}>
									<SelectTrigger
										aria-label="Chọn job để xuất"
										className="w-full min-w-0"
									>
										<SelectValue placeholder="Chưa có job" />
									</SelectTrigger>
									<SelectContent>
										{jobs.map((j) => (
											<SelectItem key={j.job_id} value={j.job_id}>
												{j.name || j.job_id}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							)}
						</div>

						<div className="space-y-1">
							<span className="text-xs font-medium text-muted-foreground">
								Định dạng gói
							</span>
							<Select
								value={format}
								onValueChange={(v) => setFormat(v as ExportFormat)}
							>
								<SelectTrigger
									aria-label="Định dạng gói xuất bản"
									className="w-full min-w-0"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="jsonl">JSONL + manifest.json</SelectItem>
									<SelectItem value="jsonl+npy">
										JSONL + Vector (.npy)
									</SelectItem>
									<SelectItem value="parquet">
										Parquet (Snappy) + manifest.json
									</SelectItem>
								</SelectContent>
							</Select>
						</div>

						<div className="space-y-1">
							<span className="text-xs font-medium text-muted-foreground">
								Hệ tọa độ xuất ra
							</span>
							<Select
								value={coords}
								onValueChange={(v) => setCoords(v as CoordMode)}
							>
								<SelectTrigger
									aria-label="Hệ tọa độ xuất bản"
									className="w-full min-w-0"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="normalized">Chuẩn hóa [0..1]</SelectItem>
									<SelectItem value="pixel">Pixel gốc</SelectItem>
									<SelectItem value="lmm_1000">LMM [0..1000]</SelectItem>
								</SelectContent>
							</Select>
						</div>
					</div>

					<div className="flex justify-end">
						<Button
							type="button"
							disabled={!canCreate}
							onClick={() => createMutation.mutate()}
						>
							<Download className="mr-2 h-4 w-4" aria-hidden="true" />
							{createMutation.isPending
								? "Đang tạo gói xuất bản..."
								: "Tạo gói xuất bản"}
						</Button>
					</div>
				</CardContent>
			</Card>

			{/* Exports List */}
			{exportsQuery.isLoading ? (
				<div
					className="space-y-3"
					role="status"
					aria-label="Đang tải danh sách gói xuất"
				>
					<Skeleton className="h-24 w-full" />
					<Skeleton className="h-24 w-full" />
				</div>
			) : exportsQuery.isError ? (
				<Card className="border-destructive/40">
					<CardContent className="py-8 flex flex-col items-center gap-3 text-center">
						<AlertCircle
							className="h-8 w-8 text-destructive"
							aria-hidden="true"
						/>
						<p className="text-sm text-muted-foreground">
							Không tải được danh sách gói xuất bản.
						</p>
						<Button type="button" onClick={() => void exportsQuery.refetch()}>
							<RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
							Thử lại
						</Button>
					</CardContent>
				</Card>
			) : (exportsQuery.data?.items.length ?? 0) === 0 ? (
				<Card>
					<CardContent className="py-10 text-center space-y-2">
						<FileJson
							className="mx-auto h-10 w-10 text-muted-foreground"
							aria-hidden="true"
						/>
						<p className="text-sm font-medium">Chưa có gói xuất bản nào</p>
						<p className="text-xs text-muted-foreground">
							Chọn Tập trang hoặc Job ở biểu mẫu phía trên và nhấn &ldquo;Tạo
							gói xuất bản&rdquo; để sinh tệp JSONL kèm manifest SHA-256.
						</p>
					</CardContent>
				</Card>
			) : (
				<div className="space-y-3">
					{exportsQuery.data?.items.map((exp) => (
						<Card key={exp.export_id}>
							<CardContent className="py-4 space-y-3">
								<div className="flex flex-wrap items-center justify-between gap-2">
									<div className="flex flex-wrap items-center gap-2">
										<span className="font-mono text-sm font-semibold">
											{exp.export_id}
										</span>
										<Badge variant="secondary">
											{exp.record_count} bản ghi
										</Badge>
										<Badge variant="outline">Tọa độ: {exp.coords}</Badge>
									</div>
									<Button
										type="button"
										size="sm"
										variant="outline"
										onClick={() =>
											void handleCopyManifest(exp.export_id, exp.manifest)
										}
									>
										{copiedExportId === exp.export_id ? (
											<>
												<Check
													className="mr-1.5 h-3.5 w-3.5 text-success"
													aria-hidden="true"
												/>
												Đã sao chép
											</>
										) : (
											<>
												<Copy
													className="mr-1.5 h-3.5 w-3.5"
													aria-hidden="true"
												/>
												Sao chép manifest.json
											</>
										)}
									</Button>
								</div>

								<div className="flex flex-wrap gap-2">
									{exp.files.map((file) => (
										<Button
											key={file.name}
											type="button"
											size="sm"
											variant="secondary"
											asChild
										>
											<a
												href={semanticApi.getExportDownloadUrl(
													exp.export_id,
													file.name,
												)}
												download={file.name}
											>
												<Download
													className="mr-1.5 h-3.5 w-3.5"
													aria-hidden="true"
												/>
												<span>
													{file.name} ({file.bytes} B •{" "}
													{file.sha256.slice(0, 8)}…)
												</span>
											</a>
										</Button>
									))}
								</div>
							</CardContent>
						</Card>
					))}
				</div>
			)}
		</div>
	);
};
