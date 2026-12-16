import {
	AlertCircle,
	Copy,
	Download,
	FolderHeart,
	GitMerge,
	Lock,
	RefreshCw,
	Trash2,
} from "lucide-react";
import type React from "react";
import { useState } from "react";
import { apiUrl } from "@/api/client";
import { ActionFeedbackBanner } from "@/components/semantic/ActionFeedbackBanner";
import { ConfirmActionDialog } from "@/components/semantic/ConfirmActionDialog";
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
import { useActionFeedback } from "@/hooks/useActionFeedback";
import type { PageSetDTO } from "@/types/semantic";

interface PageSetListProps {
	pageSets: PageSetDTO[];
	isLoading: boolean;
	isError: boolean;
	onRetry: () => void;
	onApplySet: (pageSet: PageSetDTO) => void;
	onFreeze: (setId: string) => Promise<void>;
	onDuplicate: (setId: string, name?: string) => Promise<void>;
	onCombine: (
		setId: string,
		op: "union" | "intersect" | "diff",
		otherSetId: string,
		name: string,
	) => Promise<void>;
	onDelete: (setId: string) => Promise<void>;
}

export const PageSetList: React.FC<PageSetListProps> = ({
	pageSets,
	isLoading,
	isError,
	onRetry,
	onApplySet,
	onFreeze,
	onDuplicate,
	onCombine,
	onDelete,
}) => {
	const [combineA, setCombineA] = useState("");
	const [combineB, setCombineB] = useState("");
	const [combineOp, setCombineOp] = useState<"union" | "intersect" | "diff">(
		"union",
	);
	const [combineName, setCombineName] = useState("");
	const [busyMsg, setBusyMsg] = useState<string | null>(null);
	const [errMsg, setErrMsg] = useState<string | null>(null);
	const [deleteTarget, setDeleteTarget] = useState<PageSetDTO | null>(null);
	const [isDeleting, setIsDeleting] = useState(false);
	const feedback = useActionFeedback();

	const handleConfirmDelete = async () => {
		if (!deleteTarget) return;
		const target = deleteTarget;
		setIsDeleting(true);
		try {
			await onDelete(target.set_id);
			setDeleteTarget(null);
			feedback.notifySuccess(`Đã xóa tập trang "${target.name}".`);
		} catch (err) {
			feedback.notifyError(
				err,
				`Không thể xóa tập trang "${target.name}".`,
				() => onDelete(target.set_id),
			);
			setDeleteTarget(null);
		} finally {
			setIsDeleting(false);
		}
	};

	const handleCombine = async (e: React.FormEvent) => {
		e.preventDefault();
		if (
			!combineA ||
			!combineB ||
			combineA === combineB ||
			!combineName.trim()
		) {
			setErrMsg("Hãy chọn hai tập trang khác nhau và nhập tên tập mới.");
			return;
		}
		setErrMsg(null);
		setBusyMsg("Đang ghép hai tập trang…");
		try {
			await onCombine(combineA, combineOp, combineB, combineName.trim());
			setCombineName("");
		} catch (err) {
			setErrMsg(
				err instanceof Error ? err.message : "Không thể ghép hai tập trang.",
			);
		} finally {
			setBusyMsg(null);
		}
	};

	if (isLoading) {
		return (
			<div className="space-y-3" role="status" aria-label="Đang tải tập trang">
				{["ps1", "ps2", "ps3"].map((slot) => (
					<Skeleton key={slot} className="h-24 w-full rounded-xl" />
				))}
			</div>
		);
	}

	if (isError) {
		return (
			<Card className="border-destructive/40">
				<CardContent className="flex items-center justify-between gap-3 py-6 text-sm text-destructive">
					<span className="flex items-center gap-2">
						<AlertCircle className="h-4 w-4" aria-hidden="true" />
						Không thể tải danh sách tập trang.
					</span>
					<Button type="button" size="sm" variant="outline" onClick={onRetry}>
						<RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
						Thử lại
					</Button>
				</CardContent>
			</Card>
		);
	}

	if (pageSets.length === 0) {
		return (
			<Card>
				<CardContent className="flex flex-col items-center justify-center gap-2 py-12 text-center">
					<FolderHeart
						className="h-10 w-10 text-muted-foreground"
						aria-hidden="true"
					/>
					<p className="text-sm font-semibold">
						Chưa có tập trang nào được lưu
					</p>
					<p className="text-xs text-muted-foreground">
						Chọn bộ manga hoặc tick trang trong lưới rồi bấm &quot;Lưu thành
						tập…&quot; ở giỏ lựa chọn.
					</p>
				</CardContent>
			</Card>
		);
	}

	return (
		<div className="space-y-4">
			<ActionFeedbackBanner
				inlineError={feedback.inlineError}
				undoState={feedback.undoState}
				onRetry={() => void feedback.retryLast()}
				onDismissError={feedback.clearError}
				onTriggerUndo={() => void feedback.triggerUndo()}
				onDismissUndo={feedback.dismissUndo}
			/>
			{errMsg && (
				<div
					role="alert"
					className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
				>
					{errMsg}
				</div>
			)}

			{busyMsg && (
				<div role="status" className="text-xs text-muted-foreground">
					{busyMsg}
				</div>
			)}

			<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
				{pageSets.map((ps) => (
					<Card key={ps.set_id}>
						<CardHeader className="pb-2">
							<div className="flex flex-wrap items-start justify-between gap-2">
								<div className="min-w-0">
									<CardTitle className="text-sm truncate">{ps.name}</CardTitle>
									{ps.description && (
										<p className="text-xs text-muted-foreground truncate">
											{ps.description}
										</p>
									)}
								</div>
								<div className="flex flex-wrap items-center gap-1">
									<Badge variant="outline">{ps.kind}</Badge>
									{ps.frozen && (
										<Badge variant="secondary" className="gap-1">
											<Lock className="h-3 w-3" aria-hidden="true" />
											Đóng băng
										</Badge>
									)}
								</div>
							</div>
						</CardHeader>
						<CardContent className="space-y-3 text-xs">
							<div className="flex flex-wrap gap-2 text-muted-foreground">
								<span>Khả dụng: {ps.counts.selectable ?? 0}</span>
								<span>Cần duyệt: {ps.counts.review ?? 0}</span>
								<span>Đã loại: {ps.counts.blocked ?? 0}</span>
							</div>

							<div className="flex flex-wrap gap-1.5">
								<Button
									type="button"
									size="sm"
									variant="default"
									onClick={() => onApplySet(ps)}
								>
									Đưa vào giỏ
								</Button>
								{!ps.frozen && (
									<Button
										type="button"
										size="sm"
										variant="outline"
										onClick={() => void onFreeze(ps.set_id)}
									>
										<Lock className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
										Đóng băng
									</Button>
								)}
								<Button
									type="button"
									size="sm"
									variant="outline"
									onClick={() => void onDuplicate(ps.set_id)}
								>
									<Copy className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
									Nhân bản
								</Button>
								<Button type="button" size="sm" variant="outline" asChild>
									<a
										href={apiUrl(
											`/api/semantic/page-sets/${ps.set_id}/export?format=csv`,
										)}
										download
									>
										<Download className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
										CSV
									</a>
								</Button>
								<Button
									type="button"
									size="sm"
									variant="ghost"
									className="text-destructive hover:text-destructive"
									onClick={() => setDeleteTarget(ps)}
								>
									<Trash2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
									Xóa
								</Button>
							</div>
						</CardContent>
					</Card>
				))}
			</div>

			{pageSets.length >= 2 && (
				<Card>
					<CardHeader className="pb-2">
						<CardTitle className="flex items-center gap-2 text-sm">
							<GitMerge className="h-4 w-4" aria-hidden="true" />
							Phép toán tập trang (Hợp / Giao / Hiệu)
						</CardTitle>
					</CardHeader>
					<CardContent>
						<form
							onSubmit={(e) => void handleCombine(e)}
							className="grid grid-cols-1 gap-2 sm:grid-cols-5"
						>
							<Select value={combineA} onValueChange={setCombineA}>
								<SelectTrigger aria-label="Tập nguồn A">
									<SelectValue placeholder="Tập A" />
								</SelectTrigger>
								<SelectContent>
									{pageSets.map((ps) => (
										<SelectItem key={`a-${ps.set_id}`} value={ps.set_id}>
											{ps.name}
										</SelectItem>
									))}
								</SelectContent>
							</Select>

							<Select
								value={combineOp}
								onValueChange={(v) =>
									setCombineOp(v as "union" | "intersect" | "diff")
								}
							>
								<SelectTrigger aria-label="Phép toán">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="union">Hợp (Union)</SelectItem>
									<SelectItem value="intersect">Giao (Intersect)</SelectItem>
									<SelectItem value="diff">Hiệu (A - B)</SelectItem>
								</SelectContent>
							</Select>

							<Select value={combineB} onValueChange={setCombineB}>
								<SelectTrigger aria-label="Tập nguồn B">
									<SelectValue placeholder="Tập B" />
								</SelectTrigger>
								<SelectContent>
									{pageSets.map((ps) => (
										<SelectItem key={`b-${ps.set_id}`} value={ps.set_id}>
											{ps.name}
										</SelectItem>
									))}
								</SelectContent>
							</Select>

							<Input
								value={combineName}
								onChange={(e) => setCombineName(e.target.value)}
								placeholder="Tên tập kết quả…"
								aria-label="Tên tập kết quả"
							/>

							<Button type="submit">Tạo tập ghép</Button>
						</form>
					</CardContent>
				</Card>
			)}
			<ConfirmActionDialog
				open={Boolean(deleteTarget)}
				onOpenChange={(open) => {
					if (!open) setDeleteTarget(null);
				}}
				title={`Xóa tập trang "${deleteTarget?.name ?? ""}"?`}
				description="Tập trang này sẽ bị gỡ khỏi danh sách PageSet. Dữ liệu đặc trưng đã trích xuất của các trang không bị xóa."
				consequence={`Gồm ${deleteTarget?.counts?.total ?? deleteTarget?.counts?.selectable ?? 0} trang đã cấu hình (${deleteTarget?.frozen ? "đang khóa cứng" : "tập động"}).`}
				confirmLabel="Xóa tập trang"
				destructive
				isPending={isDeleting}
				onConfirm={() => void handleConfirmDelete()}
			/>
		</div>
	);
};
