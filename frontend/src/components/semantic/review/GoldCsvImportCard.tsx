import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, FileSpreadsheet, Play, Upload } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { apiErrorMessage } from "@/api/client";
import { semanticApi } from "@/api/semantic";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { formatViDateTime } from "@/lib/semanticFormat";
import type { GoldLabelType } from "@/types/semantic";

const LABEL_TYPE_OPTIONS: Array<{ value: GoldLabelType; label: string }> = [
	{ value: "gold_panels", label: "gold_panels (Số khung)" },
	{ value: "gold_text", label: "gold_text (OCR)" },
	{ value: "gold_emotion", label: "gold_emotion (Cảm xúc)" },
	{ value: "gold_speaker", label: "gold_speaker (Người nói)" },
];

function fmtPct(val: number | null | undefined): string {
	if (val === null || val === undefined || Number.isNaN(val)) return "—";
	return `${(val * 100).toFixed(1)}%`;
}

export const GoldCsvImportCard: React.FC = () => {
	const queryClient = useQueryClient();
	const [labelType, setLabelType] = useState<GoldLabelType>("gold_panels");
	const [splitKind, setSplitKind] = useState<"evaluation" | "calibration">(
		"evaluation",
	);
	const [annotator, setAnnotator] = useState("user");
	const [csvText, setCsvText] = useState("");
	const [selectedExportId, setSelectedExportId] = useState("");
	const [feedback, setFeedback] = useState<string | null>(null);
	const [errMsg, setErrMsg] = useState<string | null>(null);

	const exportsQuery = useQuery({
		queryKey: ["semantic", "exports", "for-gold-score"],
		queryFn: () => semanticApi.listExports(),
	});

	const evalRunsQuery = useQuery({
		queryKey: ["semantic", "qa", "gold", "eval-runs"],
		queryFn: () => semanticApi.listGoldEvalRuns({ limit: 20 }),
	});

	const importMutation = useMutation({
		mutationFn: () =>
			semanticApi.importGoldCsv({
				label_type: labelType,
				csv_text: csvText,
				split: splitKind,
				annotator: annotator.trim() || "user",
			}),
		onSuccess: (res) => {
			setErrMsg(null);
			setFeedback(
				`Đã nhập ${res.label_type} (${res.split}): mới ${res.imported}, cập nhật ${res.updated}, bỏ qua trống ${res.skipped_empty} (tổng ${res.total_for_type}).`,
			);
			setCsvText("");
		},
		onError: (err) =>
			setErrMsg(apiErrorMessage(err, "Không thể nhập tệp CSV nhãn vàng.")),
	});

	const scoreMutation = useMutation({
		mutationFn: () =>
			semanticApi.scoreGoldExport({
				export_id: selectedExportId,
				split: splitKind,
			}),
		onSuccess: (run) => {
			setErrMsg(null);
			setFeedback(`Đã chấm điểm export ${run.export_id} → ${run.eval_id}.`);
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "qa", "gold", "eval-runs"],
			});
		},
		onError: (err) =>
			setErrMsg(apiErrorMessage(err, "Không thể chấm điểm export.")),
	});

	const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		if (!file) return;
		const reader = new FileReader();
		reader.onload = () => {
			setCsvText(String(reader.result ?? ""));
		};
		reader.readAsText(file, "utf-8");
	};

	const exportsList = exportsQuery.data?.items ?? [];
	const evalRuns = evalRunsQuery.data?.items ?? [];

	return (
		<Card>
			<CardHeader className="pb-2">
				<CardTitle className="text-sm flex items-center gap-2">
					<FileSpreadsheet
						className="h-4 w-4 text-brand-orange"
						aria-hidden={true}
					/>
					<span>Nhập nhãn vàng từ CSV &amp; Chấm điểm (NX-03)</span>
				</CardTitle>
			</CardHeader>
			<CardContent className="space-y-4 text-xs">
				{errMsg ? (
					<div
						role="alert"
						className="rounded-lg border border-destructive-border bg-destructive-subtle p-2.5 text-destructive-foreground"
					>
						{errMsg}
					</div>
				) : null}
				{feedback ? (
					<div
						role="status"
						className="rounded-lg border border-success-border bg-success-subtle p-2.5 text-success-foreground flex items-center gap-2"
					>
						<CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden={true} />
						<span>{feedback}</span>
					</div>
				) : null}

				<div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
					<div className="space-y-2.5 rounded-md border border-border/70 bg-muted/20 p-3">
						<p className="font-medium text-foreground">
							1. Nhập nhãn vàng từ CSV
						</p>
						<div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
							<div className="space-y-1">
								<label htmlFor="gold-csv-type">Loại nhãn</label>
								<Select
									value={labelType}
									onValueChange={(v) => setLabelType(v as GoldLabelType)}
								>
									<SelectTrigger
										id="gold-csv-type"
										aria-label="Chọn loại nhãn vàng"
									>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										{LABEL_TYPE_OPTIONS.map((opt) => (
											<SelectItem key={opt.value} value={opt.value}>
												{opt.label}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>
							<div className="space-y-1">
								<label htmlFor="gold-csv-split">Tập (Split)</label>
								<Select
									value={splitKind}
									onValueChange={(v) =>
										setSplitKind(v as "evaluation" | "calibration")
									}
								>
									<SelectTrigger
										id="gold-csv-split"
										aria-label="Chọn tập dữ liệu nhãn vàng"
									>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="evaluation">evaluation</SelectItem>
										<SelectItem value="calibration">calibration</SelectItem>
									</SelectContent>
								</Select>
							</div>
							<div className="space-y-1">
								<label htmlFor="gold-csv-ann">Người gán</label>
								<Input
									id="gold-csv-ann"
									value={annotator}
									onChange={(e) => setAnnotator(e.target.value)}
									placeholder="user"
								/>
							</div>
						</div>

						<div className="space-y-1">
							<label htmlFor="gold-csv-file">Tệp CSV (UTF-8)</label>
							<Input
								id="gold-csv-file"
								type="file"
								accept=".csv,text/csv"
								onChange={handleFileChange}
							/>
						</div>

						<div className="space-y-1">
							<label htmlFor="gold-csv-text">Hoặc dán nội dung CSV</label>
							<textarea
								id="gold-csv-text"
								value={csvText}
								onChange={(e) => setCsvText(e.target.value)}
								rows={3}
								placeholder="page_number,page_uid,predicted_panels,gold_panels,notes"
								className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
							/>
						</div>

						<div className="flex justify-end">
							<Button
								type="button"
								size="sm"
								disabled={!csvText.trim() || importMutation.isPending}
								onClick={() => importMutation.mutate()}
							>
								<Upload className="mr-1.5 h-3.5 w-3.5" aria-hidden={true} />
								Nhập nhãn vàng từ CSV
							</Button>
						</div>
					</div>

					<div className="space-y-2.5 rounded-md border border-border/70 bg-muted/20 p-3">
						<p className="font-medium text-foreground">
							2. Chấm điểm một gói export
						</p>
						{exportsQuery.isLoading ? (
							<Skeleton className="h-9 w-full" />
						) : exportsQuery.isError ? (
							<div className="flex items-center justify-between gap-2 text-destructive-foreground">
								<span>Không thể tải danh sách export.</span>
								<Button
									type="button"
									size="sm"
									variant="outline"
									onClick={() => void exportsQuery.refetch()}
								>
									Thử lại
								</Button>
							</div>
						) : (
							<div className="flex flex-wrap items-end gap-2">
								<div className="flex-1 min-w-44 space-y-1">
									<label htmlFor="gold-score-export">Gói Export</label>
									<Select
										value={selectedExportId}
										onValueChange={setSelectedExportId}
									>
										<SelectTrigger
											id="gold-score-export"
											aria-label="Chọn gói export để chấm điểm"
										>
											<SelectValue placeholder="Chọn export…" />
										</SelectTrigger>
										<SelectContent>
											{exportsList.map((exp) => (
												<SelectItem key={exp.export_id} value={exp.export_id}>
													{exp.export_id} ({exp.record_count} trang)
												</SelectItem>
											))}
										</SelectContent>
									</Select>
								</div>
								<Button
									type="button"
									size="sm"
									disabled={!selectedExportId || scoreMutation.isPending}
									onClick={() => scoreMutation.mutate()}
								>
									<Play className="mr-1.5 h-3.5 w-3.5" aria-hidden={true} />
									Chấm điểm
								</Button>
							</div>
						)}

						<p className="text-muted-foreground leading-relaxed">
							Tạo mẫu CSV bằng:{" "}
							<code className="rounded bg-muted px-1 py-0.5 font-mono">
								python scripts/semantic/make_gold_template.py records.jsonl
								--out .local/gold-template
							</code>
							. Dòng trống trong CSV sẽ tự động bỏ qua và file CSV nhãn vàng
							không bao giờ được commit.
						</p>
					</div>
				</div>

				<div className="space-y-2">
					<div className="flex items-center justify-between">
						<span className="font-medium text-foreground">
							Lịch sử chấm điểm (`sf_eval_runs`)
						</span>
						<Badge variant="outline">{evalRuns.length} lần chạy</Badge>
					</div>

					{evalRunsQuery.isLoading ? (
						<Skeleton className="h-24 w-full" />
					) : evalRunsQuery.isError ? (
						<div className="flex items-center justify-between rounded-md border border-destructive-border bg-destructive-subtle p-3 text-destructive-foreground">
							<span>Không thể tải lịch sử chấm điểm.</span>
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => void evalRunsQuery.refetch()}
							>
								Thử lại
							</Button>
						</div>
					) : evalRuns.length === 0 ? (
						<div className="rounded-md border border-dashed border-border p-4 text-center text-muted-foreground">
							Chưa có lần chấm điểm nào. Nhập CSV nhãn vàng (bước 1) rồi bấm
							&ldquo;Chấm điểm&rdquo; (bước 2).
						</div>
					) : (
						<div className="overflow-x-auto rounded-md border border-border/60 bg-background">
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead className="text-xs">Eval ID</TableHead>
										<TableHead className="text-xs">Export</TableHead>
										<TableHead className="text-xs">
											Khung (Exact / MAE)
										</TableHead>
										<TableHead className="text-xs">OCR (CER / WER)</TableHead>
										<TableHead className="text-xs">
											Cảm xúc vs Majority
										</TableHead>
										<TableHead className="text-xs">
											Người nói (Top-1/3)
										</TableHead>
										<TableHead className="text-xs">Thời gian</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{evalRuns.map((r) => (
										<TableRow key={r.eval_id}>
											<TableCell className="font-mono text-xs whitespace-nowrap">
												{r.eval_id}
											</TableCell>
											<TableCell className="font-mono text-xs whitespace-nowrap">
												{r.export_id}
											</TableCell>
											<TableCell className="font-mono text-xs whitespace-nowrap">
												{r.metrics.panels
													? `${fmtPct(r.metrics.panels.exact)} / ${r.metrics.panels.mae.toFixed(2)} (n=${r.metrics.panels.n})`
													: "—"}
											</TableCell>
											<TableCell className="font-mono text-xs whitespace-nowrap">
												{r.metrics.ocr
													? `${fmtPct(r.metrics.ocr.cer)} / ${fmtPct(r.metrics.ocr.wer)} (n=${r.metrics.ocr.n})`
													: "—"}
											</TableCell>
											<TableCell className="font-mono text-xs whitespace-nowrap">
												{r.metrics.emotion
													? `${fmtPct(r.metrics.emotion.accuracy_on_non_unknown)} vs ${fmtPct(r.metrics.emotion.majority_class_baseline)} (n=${r.metrics.emotion.n_labeled})`
													: "—"}
											</TableCell>
											<TableCell className="font-mono text-xs whitespace-nowrap">
												{r.metrics.speaker
													? `${fmtPct(r.metrics.speaker.top1)} / ${fmtPct(r.metrics.speaker.top3)} (n=${r.metrics.speaker.n})`
													: "—"}
											</TableCell>
											<TableCell className="text-xs text-muted-foreground whitespace-nowrap">
												{formatViDateTime(r.created_at)}
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</div>
					)}
				</div>
			</CardContent>
		</Card>
	);
};
