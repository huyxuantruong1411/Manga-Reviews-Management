import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Award, CheckCircle2, Play, Sparkles } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { apiErrorMessage } from "@/api/client";
import { semanticApi } from "@/api/semantic";
import { MangaThumb } from "@/components/semantic/MangaThumb";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";

export const GoldenSetPanel: React.FC = () => {
	const queryClient = useQueryClient();
	const [targetN, setTargetN] = useState(300);
	const [unseenRatio, setUnseenRatio] = useState(0.2);
	const [seed, setSeed] = useState(42);
	const [dryRun, setDryRun] = useState(true);
	const [previewSplit, setPreviewSplit] = useState<Record<
		string,
		unknown
	> | null>(null);

	const [pageUid, setPageUid] = useState("");
	const [mangaId, setMangaId] = useState("");
	const [labelLevel, setLabelLevel] = useState<"L1" | "L2" | "L3">("L1");
	const [splitKind, setSplitKind] = useState<"evaluation" | "calibration">(
		"evaluation",
	);
	const [stageKey, setStageKey] = useState("cin.shot_angle");
	const [annotator, setAnnotator] = useState("annotator-1");
	const [l1PanelCount, setL1PanelCount] = useState(4);
	const [l1ShotAngle, setL1ShotAngle] = useState("medium");
	const [l2Transcript, setL2Transcript] = useState("");
	const [l3Note, setL3Note] = useState("");

	const [trainHead, setTrainHead] = useState<"shot_angle" | "bubble">(
		"shot_angle",
	);
	const [opsOutput, setOpsOutput] = useState<string>("");
	const [feedback, setFeedback] = useState<string | null>(null);
	const [errMsg, setErrMsg] = useState<string | null>(null);

	const summaryQuery = useQuery({
		queryKey: ["semantic", "qa", "golden"],
		queryFn: semanticApi.getGoldenSummary,
	});

	const labelsQuery = useQuery({
		queryKey: ["semantic", "qa", "golden", "labels"],
		queryFn: () => semanticApi.listGoldenLabels({ limit: 50 }),
	});

	const trimmedPageUid = pageUid.trim();
	const thumbLookupQuery = useQuery({
		queryKey: ["semantic", "qa", "golden", "thumb", trimmedPageUid],
		queryFn: () =>
			semanticApi.listCurationPages({ q: trimmedPageUid, limit: 1 }),
		enabled: Boolean(trimmedPageUid),
	});
	const previewThumbUrl =
		thumbLookupQuery.data?.items.find((p) => p.page_uid === trimmedPageUid)
			?.thumb_url ??
		thumbLookupQuery.data?.items[0]?.thumb_url ??
		null;

	const buildMutation = useMutation({
		mutationFn: () =>
			semanticApi.buildGoldenSet({
				target_n: targetN,
				unseen_author_ratio: unseenRatio,
				seed,
				dry_run: dryRun,
			}),
		onSuccess: (res) => {
			setErrMsg(null);
			setPreviewSplit(res);
			setFeedback(
				res.persisted
					? `Đã tạo bộ vàng ${String(res.split_id)} và lưu vào CSDL.`
					: `Xem trước (dry-run) bộ vàng ${String(res.split_id)} (${String(res.target_n)} trang, chưa ghi DB).`,
			);
			if (res.persisted) {
				void queryClient.invalidateQueries({
					queryKey: ["semantic", "qa", "golden"],
				});
			}
		},
		onError: (err) =>
			setErrMsg(apiErrorMessage(err, "Không thể tạo bộ vàng đánh giá.")),
	});

	const labelMutation = useMutation({
		mutationFn: () => {
			const payload: Record<string, unknown> =
				labelLevel === "L1"
					? {
							panel_count: l1PanelCount,
							shot_angle: l1ShotAngle,
							eligible: true,
						}
					: labelLevel === "L2"
						? { ocr_transcript: l2Transcript.trim() }
						: { note: l3Note.trim() };
			return semanticApi.addGoldenLabel({
				page_uid: pageUid.trim(),
				manga_id: mangaId.trim(),
				label_level: labelLevel,
				stage_key: stageKey,
				annotator: annotator.trim() || "annotator-1",
				split: splitKind,
				payload,
			});
		},
		onSuccess: (created) => {
			setErrMsg(null);
			setFeedback(
				`Đã lưu nhãn ${created.label_level} cho ${created.page_uid}.`,
			);
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "qa", "golden"],
			});
			void queryClient.invalidateQueries({
				queryKey: ["semantic", "qa", "golden", "labels"],
			});
		},
		onError: (err) =>
			setErrMsg(apiErrorMessage(err, "Không thể lưu nhãn bộ vàng.")),
	});

	const opsMutation = useMutation({
		mutationFn: ({
			kind,
			params,
		}: {
			kind: string;
			params?: Record<string, unknown>;
		}) => semanticApi.createOpsTask({ kind, params }),
		onSuccess: async (task) => {
			setErrMsg(null);
			let latest = task;
			for (let i = 0; i < 6; i++) {
				if (latest.state === "succeeded" || latest.state === "failed") break;
				await new Promise((r) => setTimeout(r, 350));
				latest = await semanticApi.getOpsTask(task.task_id);
			}
			setOpsOutput(JSON.stringify(latest.result ?? latest, null, 2));
		},
		onError: (err) =>
			setErrMsg(apiErrorMessage(err, "Không thể chạy đánh giá bộ vàng.")),
	});

	if (summaryQuery.isLoading) {
		return <Skeleton className="h-64 w-full" />;
	}
	if (summaryQuery.isError) {
		return (
			<Card>
				<CardContent className="p-6 flex items-center justify-between">
					<p className="text-sm text-destructive">
						Không thể tải thông tin Bộ vàng (Golden Set).
					</p>
					<Button
						type="button"
						variant="outline"
						onClick={() => void summaryQuery.refetch()}
					>
						Thử lại
					</Button>
				</CardContent>
			</Card>
		);
	}

	const summary = summaryQuery.data;
	const labels = labelsQuery.data?.items ?? [];
	const selectedPages =
		(summary?.latest_split?.selected_pages ??
			(previewSplit?.selected_pages as
				| Array<{
						page_uid: string;
						manga_id: string;
						split?: string;
				  }>
				| undefined)) ||
		[];
	const l1Count = summary?.by_level.L1 ?? 0;
	const l1Pct = Math.min(100, Math.round((l1Count / 300) * 100));

	return (
		<div className="space-y-4">
			{errMsg && (
				<div
					role="alert"
					className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-red-700 dark:text-red-300"
				>
					{errMsg}
				</div>
			)}
			{feedback && (
				<div
					role="status"
					className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2"
				>
					<CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
					<span>{feedback}</span>
				</div>
			)}

			{/* KPI Strip */}
			<div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
				<Card>
					<CardContent className="p-3">
						<div className="text-muted-foreground">Tổng nhãn Bộ vàng</div>
						<div className="text-xl font-bold">
							{summary?.total_labels ?? 0}
						</div>
					</CardContent>
				</Card>
				<Card>
					<CardContent className="p-3">
						<div className="text-muted-foreground">Theo cấp (L1 / L2 / L3)</div>
						<div className="text-xl font-bold">
							{l1Count} / {summary?.by_level.L2 ?? 0} /{" "}
							{summary?.by_level.L3 ?? 0}
						</div>
					</CardContent>
				</Card>
				<Card>
					<CardContent className="p-3">
						<div className="text-muted-foreground">Cặp test–retest</div>
						<div className="text-xl font-bold">
							{summary?.double_annotated_pairs ?? 0}
						</div>
					</CardContent>
				</Card>
				<Card>
					<CardContent className="p-3">
						<div className="text-muted-foreground">Cohen&apos;s Kappa</div>
						<div className="text-xl font-bold">
							{summary?.test_retest_kappa !== null &&
							summary?.test_retest_kappa !== undefined
								? summary.test_retest_kappa.toFixed(3)
								: "—"}
						</div>
					</CardContent>
				</Card>
			</div>

			<div className="grid grid-cols-1 gap-4 lg:grid-cols-2 text-xs">
				{/* Build Golden Split */}
				<Card>
					<CardHeader className="pb-2">
						<CardTitle className="text-sm flex items-center gap-2">
							<Award className="h-4 w-4 text-brand-orange" />
							<span>
								Sinh Tập Đánh giá Bộ vàng (Stratified + Unseen-Author)
							</span>
						</CardTitle>
					</CardHeader>
					<CardContent className="space-y-3">
						<div className="grid grid-cols-3 gap-2">
							<div className="space-y-1">
								<label htmlFor="gold-target-n">Số trang</label>
								<Input
									id="gold-target-n"
									type="number"
									min={10}
									max={5000}
									value={targetN}
									onChange={(e) => setTargetN(Number(e.target.value) || 300)}
								/>
							</div>
							<div className="space-y-1">
								<label htmlFor="gold-unseen">Tỷ lệ Unseen-Author</label>
								<Input
									id="gold-unseen"
									type="number"
									step="0.05"
									min={0.05}
									max={0.5}
									value={unseenRatio}
									onChange={(e) =>
										setUnseenRatio(Number(e.target.value) || 0.2)
									}
								/>
							</div>
							<div className="space-y-1">
								<label htmlFor="gold-seed">Seed</label>
								<Input
									id="gold-seed"
									type="number"
									value={seed}
									onChange={(e) => setSeed(Number(e.target.value) || 42)}
								/>
							</div>
						</div>

						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="flex items-center gap-2">
								<Checkbox
									id="gold-dry-run"
									checked={dryRun}
									onCheckedChange={(c) => setDryRun(Boolean(c))}
								/>
								<label htmlFor="gold-dry-run" className="cursor-pointer">
									Chỉ xem trước (dry-run, chưa ghi DB)
								</label>
							</div>
							<Button
								type="button"
								size="sm"
								disabled={buildMutation.isPending}
								onClick={() => buildMutation.mutate()}
							>
								<Play className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
								{dryRun ? "Xem trước phân bổ" : "Tạo & Lưu Bộ vàng"}
							</Button>
						</div>

						{selectedPages.length > 0 && (
							<div className="space-y-1.5 pt-1">
								<p className="font-medium text-muted-foreground">
									Trang trong split ({selectedPages.length} trang) — bấm để gán
									nhãn:
								</p>
								<div className="flex flex-wrap gap-1.5">
									{selectedPages.slice(0, 20).map((sp) => (
										<Button
											key={sp.page_uid}
											type="button"
											size="sm"
											variant={pageUid === sp.page_uid ? "default" : "outline"}
											className="font-mono text-[11px] h-7"
											onClick={() => {
												setPageUid(sp.page_uid);
												setMangaId(sp.manga_id);
											}}
										>
											{sp.page_uid.slice(0, 12)} ({sp.split ?? "eval"})
										</Button>
									))}
								</div>
							</div>
						)}
					</CardContent>
				</Card>

				{/* Record L1-L3 Label */}
				<Card>
					<CardHeader className="pb-2">
						<CardTitle className="text-sm">
							Gán nhãn Bộ vàng (L1 / L2 / L3)
						</CardTitle>
					</CardHeader>
					<CardContent className="space-y-3">
						<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
							<div className="space-y-1">
								<label htmlFor="gold-page-uid">Page UID</label>
								<Input
									id="gold-page-uid"
									value={pageUid}
									onChange={(e) => setPageUid(e.target.value)}
									placeholder="uid trang…"
								/>
							</div>
							<div className="space-y-1">
								<label htmlFor="gold-manga-id">Manga ID</label>
								<Input
									id="gold-manga-id"
									value={mangaId}
									onChange={(e) => setMangaId(e.target.value)}
									placeholder="tùy chọn…"
								/>
							</div>
						</div>

						<div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
							<div className="space-y-1">
								<label htmlFor="gold-lvl">Cấp nhãn</label>
								<Select
									value={labelLevel}
									onValueChange={(v) => setLabelLevel(v as "L1" | "L2" | "L3")}
								>
									<SelectTrigger id="gold-lvl" aria-label="Cấp nhãn bộ vàng">
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="L1">L1 (Cấu trúc/Góc)</SelectItem>
										<SelectItem value="L2">L2 (Chép thoại OCR)</SelectItem>
										<SelectItem value="L3">L3 (Nhân vật/Ngữ cảnh)</SelectItem>
									</SelectContent>
								</Select>
							</div>
							<div className="space-y-1">
								<label htmlFor="gold-split">Tập (Split)</label>
								<Select
									value={splitKind}
									onValueChange={(v) =>
										setSplitKind(v as "evaluation" | "calibration")
									}
								>
									<SelectTrigger id="gold-split" aria-label="Tập nhãn bộ vàng">
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="evaluation">Evaluation</SelectItem>
										<SelectItem value="calibration">Calibration</SelectItem>
									</SelectContent>
								</Select>
							</div>
							<div className="space-y-1">
								<label htmlFor="gold-stage">Stage</label>
								<Input
									id="gold-stage"
									value={stageKey}
									onChange={(e) => setStageKey(e.target.value)}
								/>
							</div>
							<div className="space-y-1">
								<label htmlFor="gold-ann">Người gán</label>
								<Input
									id="gold-ann"
									value={annotator}
									onChange={(e) => setAnnotator(e.target.value)}
								/>
							</div>
						</div>

						{pageUid.trim() && (
							<div className="flex items-center gap-3">
								<div className="w-16 h-24 shrink-0 overflow-hidden rounded border border-border">
									<MangaThumb
										src={previewThumbUrl}
										alt={`Xem trước trang ${trimmedPageUid}`}
									/>
								</div>
								<div className="flex-1 space-y-2">
									{labelLevel === "L1" && (
										<div className="grid grid-cols-2 gap-2">
											<div className="space-y-1">
												<label htmlFor="gold-panels">Số khung</label>
												<Input
													id="gold-panels"
													type="number"
													value={l1PanelCount}
													onChange={(e) =>
														setL1PanelCount(Number(e.target.value) || 0)
													}
												/>
											</div>
											<div className="space-y-1">
												<label htmlFor="gold-shot">Góc máy</label>
												<Input
													id="gold-shot"
													value={l1ShotAngle}
													onChange={(e) => setL1ShotAngle(e.target.value)}
												/>
											</div>
										</div>
									)}
									{labelLevel === "L2" && (
										<div className="space-y-1">
											<label htmlFor="gold-ocr">Bản chép thoại chuẩn</label>
											<Input
												id="gold-ocr"
												value={l2Transcript}
												onChange={(e) => setL2Transcript(e.target.value)}
											/>
										</div>
									)}
									{labelLevel === "L3" && (
										<div className="space-y-1">
											<label htmlFor="gold-l3">Ghi chú nhân vật/cảnh</label>
											<Input
												id="gold-l3"
												value={l3Note}
												onChange={(e) => setL3Note(e.target.value)}
											/>
										</div>
									)}
								</div>
							</div>
						)}

						<div className="flex justify-end">
							<Button
								type="button"
								size="sm"
								disabled={!pageUid.trim() || labelMutation.isPending}
								onClick={() => labelMutation.mutate()}
							>
								Lưu nhãn Bộ vàng
							</Button>
						</div>
					</CardContent>
				</Card>
			</div>

			{/* Evaluation Gates & UP-11 Linear Heads */}
			<Card>
				<CardHeader className="pb-2">
					<CardTitle className="text-sm flex items-center gap-2">
						<Sparkles className="h-4 w-4 text-brand-orange" />
						<span>
							Đánh giá Release/Canary &amp; Tinh chỉnh Đầu tuyến tính (UP-11)
						</span>
					</CardTitle>
				</CardHeader>
				<CardContent className="space-y-3 text-xs">
					<div className="space-y-1">
						<div className="flex items-center justify-between">
							<span>Tiến độ nhãn L1 cho huấn luyện tuyến tính</span>
							<span className="font-mono">{l1Count} / 300</span>
						</div>
						<Progress value={l1Pct} aria-label="Tiến độ nhãn L1 cho UP-11" />
					</div>

					<div className="flex flex-wrap items-center gap-2">
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={opsMutation.isPending}
							onClick={() => opsMutation.mutate({ kind: "eval_canary" })}
						>
							Kiểm tra Canary Gate
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={opsMutation.isPending}
							onClick={() => opsMutation.mutate({ kind: "eval_release" })}
						>
							Kiểm tra Release Gate
						</Button>
						<Select
							value={trainHead}
							onValueChange={(v) => setTrainHead(v as "shot_angle" | "bubble")}
						>
							<SelectTrigger className="w-40" aria-label="Chọn đầu tuyến tính">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="shot_angle">shot_angle</SelectItem>
								<SelectItem value="bubble">bubble</SelectItem>
							</SelectContent>
						</Select>
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={opsMutation.isPending}
							onClick={() =>
								opsMutation.mutate({
									kind: "train_linear_heads",
									params: { head_name: trainHead },
								})
							}
						>
							Huấn luyện Linear Head
						</Button>
					</div>

					{opsOutput && (
						<pre className="whitespace-pre-wrap break-words rounded bg-muted/40 p-2 font-mono text-[11px]">
							{opsOutput}
						</pre>
					)}

					{labels.length > 0 && (
						<div className="pt-2 space-y-1">
							<p className="font-medium text-muted-foreground">
								Nhãn đã lưu ({labels.length}):
							</p>
							<div className="flex flex-wrap gap-1.5">
								{labels.slice(0, 12).map((lbl) => (
									<Badge
										key={lbl.label_id}
										variant="outline"
										className="font-mono"
									>
										{lbl.label_level} · {lbl.page_uid} ({lbl.split})
									</Badge>
								))}
							</div>
						</div>
					)}
				</CardContent>
			</Card>
		</div>
	);
};
