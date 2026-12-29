import {
	AlertTriangle,
	Award,
	Filter,
	RefreshCw,
	ShieldCheck,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { apiErrorMessage } from "@/api/client";
import { semanticApi } from "@/api/semantic";
import { ConfirmActionDialog } from "@/components/semantic/ConfirmActionDialog";
import { ReviewQueue } from "@/components/semantic/curation/ReviewQueue";
import { GoldenSetPanel } from "@/components/semantic/review/GoldenSetPanel";
import { HitlEditor } from "@/components/semantic/review/HitlEditor";
import { HitlQueue } from "@/components/semantic/review/HitlQueue";
import { QaOverview } from "@/components/semantic/review/QaOverview";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useHitl } from "@/hooks/useHitl";
import { useRegisterShortcuts, useShortcutScope } from "@/hooks/useShortcuts";

export type ReviewSubTabKey = "hitl" | "curation" | "golden";

interface ReviewTabProps {
	subTab?: string | null;
	onSubTabChange?: (next: ReviewSubTabKey) => void;
	initialMangaId?: string | null;
	initialMangaTitle?: string | null;
}

const VALID_REVIEW_SUBS = new Set<ReviewSubTabKey>([
	"hitl",
	"curation",
	"golden",
]);

export function ReviewTab({
	subTab,
	onSubTabChange,
	initialMangaId = null,
	initialMangaTitle = null,
}: ReviewTabProps) {
	const [localSubTab, setLocalSubTab] = useState<ReviewSubTabKey>("hitl");
	const activeSubTab: ReviewSubTabKey =
		subTab && VALID_REVIEW_SUBS.has(subTab as ReviewSubTabKey)
			? (subTab as ReviewSubTabKey)
			: localSubTab;
	const handleSubTabChange = (next: string) => {
		const normalized = VALID_REVIEW_SUBS.has(next as ReviewSubTabKey)
			? (next as ReviewSubTabKey)
			: "hitl";
		setLocalSubTab(normalized);
		onSubTabChange?.(normalized);
	};

	const [qaActionMsg, setQaActionMsg] = useState<string | null>(null);
	const [qaActionErr, setQaActionErr] = useState<string | null>(null);
	const [statusFilter, setStatusFilter] = useState("open");
	const [reasonFilter, setReasonFilter] = useState("all");
	const [pendingBulkDecision, setPendingBulkDecision] = useState<
		"accept" | "reject" | null
	>(null);
	const {
		summary,
		hitlList,
		calTables,
		drift,
		loading,
		busy,
		error,
		reload,
		resolveItem,
		undoItem,
		managePublishHold,
		bulkResolveByReason,
	} = useHitl(statusFilter, reasonFilter === "all" ? "" : reasonFilter);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const hitlListContainerRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		const items = hitlList?.items ?? [];
		if (items.length === 0) {
			setSelectedId(null);
			return;
		}
		if (!selectedId || !items.some((i) => i.item_id === selectedId)) {
			setSelectedId(items[0].item_id);
		}
	}, [hitlList, selectedId]);

	const hitlItems = hitlList?.items ?? [];
	const hitlActive = activeSubTab === "hitl" && hitlItems.length > 1;
	useShortcutScope("hitl", activeSubTab === "hitl");
	useRegisterShortcuts(
		[
			{
				id: "hitl.next",
				scope: "hitl",
				keys: "j",
				label: "Xuống mục sau",
				group: "Duyệt",
				allowRepeat: true,
				handler: (e) => {
					e.preventDefault();
					const idx = hitlItems.findIndex((i) => i.item_id === selectedId);
					const nextIdx =
						idx >= 0 ? Math.min(hitlItems.length - 1, idx + 1) : 0;
					setSelectedId(hitlItems[nextIdx].item_id);
				},
			},
			{
				id: "hitl.prev",
				scope: "hitl",
				keys: "k",
				label: "Lên mục trước",
				group: "Duyệt",
				allowRepeat: true,
				handler: (e) => {
					e.preventDefault();
					const idx = hitlItems.findIndex((i) => i.item_id === selectedId);
					const prevIdx = idx > 0 ? idx - 1 : 0;
					setSelectedId(hitlItems[prevIdx].item_id);
				},
			},
			{
				id: "hitl.arrow-down",
				scope: "hitl",
				keys: "arrowdown",
				label: "Xuống mục sau (trong danh sách)",
				group: "Duyệt",
				allowRepeat: true,
				handler: (e) => {
					if (
						!(e.target instanceof Node) ||
						!hitlListContainerRef.current?.contains(e.target)
					) {
						return;
					}
					e.preventDefault();
					const idx = hitlItems.findIndex((i) => i.item_id === selectedId);
					const nextIdx =
						idx >= 0 ? Math.min(hitlItems.length - 1, idx + 1) : 0;
					setSelectedId(hitlItems[nextIdx].item_id);
				},
			},
			{
				id: "hitl.arrow-up",
				scope: "hitl",
				keys: "arrowup",
				label: "Lên mục trước (trong danh sách)",
				group: "Duyệt",
				allowRepeat: true,
				handler: (e) => {
					if (
						!(e.target instanceof Node) ||
						!hitlListContainerRef.current?.contains(e.target)
					) {
						return;
					}
					e.preventDefault();
					const idx = hitlItems.findIndex((i) => i.item_id === selectedId);
					const prevIdx = idx > 0 ? idx - 1 : 0;
					setSelectedId(hitlItems[prevIdx].item_id);
				},
			},
		],
		hitlActive,
	);

	if (loading && !summary) {
		return (
			<div className="space-y-4">
				<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
					<Skeleton className="h-24 w-full" />
					<Skeleton className="h-24 w-full" />
					<Skeleton className="h-24 w-full" />
					<Skeleton className="h-24 w-full" />
				</div>
				<Skeleton className="h-72 w-full" />
			</div>
		);
	}

	if (error && !summary) {
		return (
			<Card>
				<CardContent className="flex flex-wrap items-center justify-between gap-3 p-6">
					<p className="text-sm text-destructive">{error}</p>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => void reload()}
					>
						Thử lại
					</Button>
				</CardContent>
			</Card>
		);
	}

	const selectedItem =
		hitlList?.items.find((i) => i.item_id === selectedId) ?? null;
	const openCount = hitlList?.open_count ?? summary?.hitl.open ?? 0;
	const maxOpen = Math.max(
		1,
		hitlList?.max_open ?? summary?.hitl.max_open ?? 50,
	);
	const capPct = Math.min(100, Math.round((openCount / maxOpen) * 100));
	const isOverflow = Boolean(
		hitlList?.queue_overflow || summary?.hitl.queue_overflow,
	);
	const staleHeldCount = hitlList?.stale_held_count ?? 0;
	const reasonsAvailable = hitlList?.reasons_available ?? [];
	const bulkTargetReason =
		reasonFilter !== "all" ? reasonFilter : (reasonsAvailable[0]?.reason ?? "");

	const handleFitCalibration = async (body: {
		stage_key: string;
		method: "temperature" | "platt" | "isotonic";
	}) => {
		try {
			setQaActionErr(null);
			await semanticApi.fitCalibration(body);
			setQaActionMsg(`Đã khớp bảng hiệu chuẩn cho stage ${body.stage_key}.`);
			await reload();
		} catch (err) {
			setQaActionErr(
				apiErrorMessage(err, "Chưa đủ nhãn chuẩn để khớp hiệu chuẩn."),
			);
		}
	};

	const handleCheckDrift = async (stageKey: string) => {
		try {
			setQaActionErr(null);
			const res = await semanticApi.checkDrift({
				stage_key: stageKey,
				bins: 10,
			});
			setQaActionMsg(
				`Kiểm tra drift ${stageKey}: PSI = ${Number(res.psi ?? 0).toFixed(4)} (${String(res.status ?? "done")}).`,
			);
			await reload();
		} catch (err) {
			setQaActionErr(
				apiErrorMessage(
					err,
					"Chưa đủ mẫu đặc trưng (cần >= 20 bản ghi) để kiểm tra drift PSI.",
				),
			);
		}
	};

	return (
		<Tabs
			value={activeSubTab}
			onValueChange={handleSubTabChange}
			className="flex-col gap-4"
		>
			<TabsList
				data-guide-id="semantic-review-subtabs"
				className="flex h-auto min-h-10 w-full flex-wrap items-center justify-start gap-1.5 p-1"
			>
				<TabsTrigger
					value="hitl"
					data-guide-id="semantic-review-hitl"
					className="min-h-8 gap-1.5 px-3 py-1"
				>
					<ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
					<span>Duyệt HITL</span>
				</TabsTrigger>
				<TabsTrigger
					value="curation"
					data-guide-id="semantic-review-curation"
					className="min-h-8 gap-1.5 px-3 py-1"
				>
					<Filter className="h-3.5 w-3.5" aria-hidden="true" />
					<span>Gán nhãn Tinh tuyển</span>
				</TabsTrigger>
				<TabsTrigger
					value="golden"
					data-guide-id="semantic-review-golden"
					className="min-h-8 gap-1.5 px-3 py-1"
				>
					<Award className="h-3.5 w-3.5" aria-hidden="true" />
					<span>Bộ vàng (Golden Set)</span>
				</TabsTrigger>
			</TabsList>

			<TabsContent value="hitl" className="space-y-4">
				{qaActionMsg && (
					<div
						role="status"
						className="rounded-lg border border-success-border bg-success-subtle p-3 text-xs text-success-foreground"
					>
						{qaActionMsg}
					</div>
				)}
				{qaActionErr && (
					<div
						role="alert"
						className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive-foreground"
					>
						{qaActionErr}
					</div>
				)}
				{summary && (
					<QaOverview
						summary={summary}
						calTables={calTables}
						drift={drift}
						busy={busy}
						onOverridePublishHold={(reason) =>
							managePublishHold("override", reason)
						}
						onFitCalibration={handleFitCalibration}
						onCheckDrift={handleCheckDrift}
					/>
				)}

				<Card
					className={
						isOverflow ? "border-destructive/50 bg-destructive/5" : undefined
					}
				>
					<CardContent className="p-3.5 space-y-2">
						<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
							<div className="flex flex-wrap items-center gap-2">
								<span className="font-medium">
									Trần hàng đợi HITL: {openCount} / {maxOpen} ({capPct}%)
								</span>
								{isOverflow && (
									<Badge
										variant="outline"
										className="gap-1 border-destructive/40 bg-destructive/10 text-destructive-foreground"
									>
										<AlertTriangle className="h-3 w-3" aria-hidden="true" />
										Vượt ngưỡng hàng đợi
									</Badge>
								)}
								{staleHeldCount > 0 && (
									<Badge
										variant="outline"
										className="gap-1 border-warning-border bg-warning-subtle text-warning-foreground"
									>
										Quá hạn &gt;{hitlList?.stale_threshold_days ?? 30} ngày:{" "}
										{staleHeldCount}
									</Badge>
								)}
							</div>
							<div className="flex flex-wrap items-center gap-2">
								{(hitlList?.queue_overflow_count ??
									summary?.hitl.queue_overflow_count ??
									0) > 0 && (
									<span className="text-destructive font-medium">
										Mục chờ tràn:{" "}
										{hitlList?.queue_overflow_count ??
											summary?.hitl.queue_overflow_count}
									</span>
								)}
								{bulkTargetReason &&
									(isOverflow ||
										staleHeldCount > 0 ||
										reasonFilter !== "all") && (
										<>
											<Button
												type="button"
												size="sm"
												variant="outline"
												disabled={busy || loading}
												onClick={() => setPendingBulkDecision("accept")}
											>
												Duyệt hàng loạt ({bulkTargetReason})
											</Button>
											<Button
												type="button"
												size="sm"
												variant="destructive"
												disabled={busy || loading}
												onClick={() => setPendingBulkDecision("reject")}
											>
												Từ chối hàng loạt ({bulkTargetReason})
											</Button>
										</>
									)}
							</div>
						</div>
						<Progress value={capPct} aria-label="Tỷ lệ trần hàng đợi HITL" />
					</CardContent>
				</Card>

				<ConfirmActionDialog
					open={pendingBulkDecision !== null}
					onOpenChange={(open) => {
						if (!open) setPendingBulkDecision(null);
					}}
					title={
						pendingBulkDecision === "reject"
							? `Từ chối hàng loạt theo lý do "${bulkTargetReason}"?`
							: `Duyệt hàng loạt theo lý do "${bulkTargetReason}"?`
					}
					description="Thao tác áp dụng cho tối đa 50 mục đang mở cùng lý do và tự động nạp tiếp các mục đang chờ tràn (nếu có)."
					confirmLabel={
						pendingBulkDecision === "reject"
							? "Xác nhận từ chối hàng loạt"
							: "Xác nhận duyệt hàng loạt"
					}
					destructive={pendingBulkDecision === "reject"}
					isPending={busy}
					onConfirm={async () => {
						if (!pendingBulkDecision || !bulkTargetReason) return;
						const decision = pendingBulkDecision;
						setPendingBulkDecision(null);
						try {
							setQaActionErr(null);
							const res = await bulkResolveByReason({
								reason: bulkTargetReason,
								decision,
							});
							setQaActionMsg(
								`Đã xử lý ${res.resolved_count} mục (${bulkTargetReason}), nạp thêm ${res.drained_overflow_count} mục từ hàng đợi tràn.`,
							);
						} catch (err) {
							setQaActionErr(
								apiErrorMessage(err, "Xử lý hàng loạt HITL thất bại."),
							);
						}
					}}
				/>

				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex flex-wrap items-center gap-2">
						<span className="text-sm font-medium">Lọc hàng đợi:</span>
						<Select value={statusFilter} onValueChange={setStatusFilter}>
							<SelectTrigger
								className="w-44"
								aria-label="Lọc trạng thái hàng đợi HITL"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="open">Chờ duyệt (open)</SelectItem>
								<SelectItem value="resolved">Đã duyệt (resolved)</SelectItem>
								<SelectItem value="rejected">Từ chối (rejected)</SelectItem>
							</SelectContent>
						</Select>
						<Select value={reasonFilter} onValueChange={setReasonFilter}>
							<SelectTrigger
								className="w-56"
								aria-label="Lọc theo lý do giữ HITL"
							>
								<SelectValue placeholder="Tất cả lý do" />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="all">Tất cả lý do</SelectItem>
								{reasonsAvailable.map((r) => (
									<SelectItem key={r.reason} value={r.reason}>
										{r.reason} ({r.count})
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={busy || loading}
						onClick={() => void reload()}
					>
						<RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
						Làm mới
					</Button>
				</div>

				{error && <p className="text-xs text-destructive">{error}</p>}

				<div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
					<div ref={hitlListContainerRef} className="lg:col-span-4">
						<HitlQueue
							items={hitlList?.items ?? []}
							selectedId={selectedId}
							onSelect={setSelectedId}
						/>
					</div>
					<div className="lg:col-span-8">
						{selectedItem ? (
							<HitlEditor
								item={selectedItem}
								busy={busy}
								onResolve={resolveItem}
								onUndo={undoItem}
							/>
						) : (
							<Card>
								<CardContent className="p-8 text-center text-sm text-muted-foreground">
									Chọn một mục trong hàng đợi HITL bên trái để kiểm tra và phê
									duyệt.
								</CardContent>
							</Card>
						)}
					</div>
				</div>
			</TabsContent>

			<TabsContent value="curation">
				<ReviewQueue
					initialMangaId={initialMangaId}
					initialMangaTitle={initialMangaTitle}
				/>
			</TabsContent>

			<TabsContent value="golden">
				<GoldenSetPanel />
			</TabsContent>
		</Tabs>
	);
}
