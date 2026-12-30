import { ListPlus, Plus } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "@/api/client";
import {
	addMangaListItems,
	addMangaListItemsFromFilter,
	createMangaList,
	listMangaLists,
} from "@/api/mangaLists";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { useAlert } from "@/hooks/useAlert";
import type { LibraryQueryParams, MangaListSummary } from "@/types/mangaList";

interface SaveFilterToListDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** Save a single manga (from MangaDetailPage) */
	singleMangaId?: string;
	singleMangaTitle?: string;
	/** Or save ALL results matching the current library query (from MangaListPage) */
	libraryQuery?: LibraryQueryParams;
	estimatedTotal?: number;
}

export const SaveFilterToListDialog: React.FC<SaveFilterToListDialogProps> = ({
	open,
	onOpenChange,
	singleMangaId,
	singleMangaTitle,
	libraryQuery,
	estimatedTotal,
}) => {
	const { showToast } = useAlert();
	const [lists, setLists] = useState<MangaListSummary[]>([]);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");
	const [selectedListId, setSelectedListId] = useState<string>("");
	const [newName, setNewName] = useState("");
	const [submitting, setSubmitting] = useState(false);

	useEffect(() => {
		if (!open) return;
		const controller = new AbortController();
		setLoading(true);
		setError("");
		listMangaLists(controller.signal)
			.then((data) => {
				setLists(data);
				if (data.length > 0) setSelectedListId(data[0]._id);
			})
			.catch((err) => {
				if (!controller.signal.aborted) {
					setError(apiErrorMessage(err, "Không tải được danh sách."));
				}
			})
			.finally(() => {
				if (!controller.signal.aborted) setLoading(false);
			});
		return () => controller.abort();
	}, [open]);

	const handleSubmit = async () => {
		setSubmitting(true);
		setError("");
		try {
			let targetId = selectedListId;
			let targetName = lists.find((l) => l._id === targetId)?.name || "";
			if (newName.trim()) {
				const created = await createMangaList({ name: newName.trim() });
				targetId = created._id;
				targetName = created.name;
			}
			if (!targetId) {
				setError("Hãy chọn một danh sách hoặc nhập tên danh sách mới.");
				setSubmitting(false);
				return;
			}
			if (singleMangaId) {
				const res = await addMangaListItems(
					targetId,
					[singleMangaId],
					"manual",
				);
				showToast(
					res.added > 0
						? `Đã thêm vào "${targetName}".`
						: `Truyện đã có trong "${targetName}".`,
					"success",
				);
			} else if (libraryQuery) {
				const res = await addMangaListItemsFromFilter(targetId, {
					library_query: libraryQuery,
				});
				showToast(
					`Đã thêm ${res.added} truyện vào "${targetName}"${res.skipped_duplicates > 0 ? ` (bỏ qua ${res.skipped_duplicates} trùng)` : ""}.`,
					"success",
				);
			}
			setNewName("");
			onOpenChange(false);
		} catch (err) {
			setError(apiErrorMessage(err, "Không lưu được vào danh sách."));
		} finally {
			setSubmitting(false);
		}
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle className="flex items-center gap-2">
						<ListPlus className="size-4 text-primary" aria-hidden="true" />
						{singleMangaId ? "Thêm vào danh sách" : "Lưu kết quả lọc vào list"}
					</DialogTitle>
					<DialogDescription>
						{singleMangaId
							? `Chọn danh sách cho "${singleMangaTitle || "truyện này"}".`
							: `Áp dụng cho toàn bộ ${estimatedTotal ?? "các"} kết quả khớp bộ lọc hiện tại (không chỉ trang đang xem).`}
					</DialogDescription>
				</DialogHeader>

				<div className="space-y-4 py-2">
					<div className="space-y-1.5">
						<Label htmlFor="sftl-new-name" className="text-xs font-semibold">
							Tạo danh sách mới
						</Label>
						<Input
							id="sftl-new-name"
							value={newName}
							onChange={(e) => setNewName(e.target.value)}
							placeholder="Ví dụ: Top Seinen 2026..."
						/>
					</div>

					<div className="space-y-1.5">
						<Label className="text-xs font-semibold">
							Hoặc chọn danh sách sẵn có
						</Label>
						{loading ? (
							<div className="space-y-2">
								<Skeleton className="h-9 w-full" />
								<Skeleton className="h-9 w-full" />
							</div>
						) : lists.length === 0 ? (
							<p className="rounded-lg border border-dashed border-border p-3 text-center text-xs text-muted-foreground">
								Chưa có danh sách nào. Nhập tên ở trên để tạo mới.
							</p>
						) : (
							<ScrollArea className="max-h-48 rounded-lg border border-border p-1.5">
								<div className="space-y-1">
									{lists.map((item) => {
										const active =
											!newName.trim() && selectedListId === item._id;
										return (
											<Button
												key={item._id}
												type="button"
												variant={active ? "secondary" : "ghost"}
												className="w-full justify-between"
												onClick={() => {
													setNewName("");
													setSelectedListId(item._id);
												}}
											>
												<span className="truncate">{item.name}</span>
												<span className="text-xs text-muted-foreground">
													{item.item_count} truyện
												</span>
											</Button>
										);
									})}
								</div>
							</ScrollArea>
						)}
					</div>

					{error && (
						<p className="text-xs text-destructive" role="alert">
							{error}
						</p>
					)}
				</div>

				<DialogFooter>
					<Button
						type="button"
						variant="outline"
						onClick={() => onOpenChange(false)}
					>
						Hủy
					</Button>
					<Button type="button" onClick={handleSubmit} disabled={submitting}>
						<Plus className="mr-1.5 size-4" aria-hidden="true" />
						{submitting ? "Đang lưu…" : "Lưu vào list"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
