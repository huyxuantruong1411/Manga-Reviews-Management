import { Copy, FolderPlus, ListChecks, Plus, Trash2 } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { apiErrorMessage } from "@/api/client";
import {
	cloneMangaList,
	createMangaList,
	deleteMangaList,
	listMangaLists,
} from "@/api/mangaLists";
import { BlurredCover } from "@/components/ui/BlurredCover";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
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
import { PageHeader } from "@/components/ui/PageHeader";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useAlert } from "@/hooks/useAlert";
import { useConfirm } from "@/hooks/useConfirm";
import { useMangaBlur } from "@/hooks/useMangaBlur";
import type { MangaListSummary } from "@/types/mangaList";

export const ListsPage: React.FC = () => {
	const navigate = useNavigate();
	const { showToast } = useAlert();
	const { confirm } = useConfirm();
	const { shouldBlur } = useMangaBlur();

	const [lists, setLists] = useState<MangaListSummary[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");

	const [createOpen, setCreateOpen] = useState(false);
	const [newName, setNewName] = useState("");
	const [newDesc, setNewDesc] = useState("");
	const [creating, setCreating] = useState(false);

	const loadLists = useCallback(async (signal?: AbortSignal) => {
		setLoading(true);
		setError("");
		try {
			const data = await listMangaLists(signal);
			setLists(data);
		} catch (err) {
			if (!signal?.aborted) {
				setError(apiErrorMessage(err, "Không tải được danh sách manga."));
			}
		} finally {
			if (!signal?.aborted) setLoading(false);
		}
	}, []);

	useEffect(() => {
		const controller = new AbortController();
		loadLists(controller.signal);
		return () => controller.abort();
	}, [loadLists]);

	const handleCreate = async () => {
		if (!newName.trim()) return;
		setCreating(true);
		try {
			const created = await createMangaList({
				name: newName.trim(),
				description: newDesc.trim() || null,
			});
			setCreateOpen(false);
			setNewName("");
			setNewDesc("");
			showToast(`Đã tạo danh sách "${created.name}".`, "success");
			navigate(`/lists/${created._id}`);
		} catch (err) {
			showToast(apiErrorMessage(err, "Không tạo được danh sách."), "error");
		} finally {
			setCreating(false);
		}
	};

	const handleClone = async (item: MangaListSummary) => {
		try {
			const cloned = await cloneMangaList(item._id);
			showToast(`Đã nhân bản thành "${cloned.name}".`, "success");
			loadLists();
		} catch (err) {
			showToast(apiErrorMessage(err, "Không nhân bản được."), "error");
		}
	};

	const handleDelete = async (item: MangaListSummary) => {
		const ok = await confirm({
			title: "Xóa danh sách?",
			message: `Bạn có chắc muốn xóa "${item.name}" (${item.item_count} truyện)? Truyện trong thư viện sẽ không bị xóa.`,
			confirmLabel: "Xóa danh sách",
			variant: "danger",
		});
		if (!ok) return;
		try {
			await deleteMangaList(item._id);
			showToast(`Đã xóa "${item.name}".`, "success");
			setLists((prev) => prev.filter((l) => l._id !== item._id));
		} catch (err) {
			showToast(apiErrorMessage(err, "Không xóa được danh sách."), "error");
		}
	};

	return (
		<div className="w-full space-y-5">
			<PageHeader
				title="Danh sách Manga"
				description="Tạo bộ sưu tập tĩnh từ thư viện, bộ lọc, hoặc dán link để quản lý và dựng Tierlist."
				actions={
					<Button type="button" onClick={() => setCreateOpen(true)}>
						<Plus className="mr-1.5 size-4" aria-hidden="true" />
						Tạo danh sách
					</Button>
				}
			/>

			{loading ? (
				<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
					{Array.from({ length: 6 }).map((_, idx) => (
						<Card key={idx} className="overflow-hidden">
							<Skeleton className="h-36 w-full rounded-none" />
							<CardHeader>
								<Skeleton className="h-5 w-2/3" />
								<Skeleton className="h-4 w-1/3" />
							</CardHeader>
						</Card>
					))}
				</div>
			) : error ? (
				<Card className="p-8 text-center">
					<p className="mb-4 text-sm text-destructive">{error}</p>
					<Button type="button" variant="outline" onClick={() => loadLists()}>
						Thử lại
					</Button>
				</Card>
			) : lists.length === 0 ? (
				<Card className="flex flex-col items-center justify-center gap-3 p-12 text-center">
					<ListChecks
						className="size-10 text-muted-foreground"
						aria-hidden="true"
					/>
					<div className="space-y-1">
						<h2 className="text-base font-semibold text-foreground">
							Chưa có danh sách nào
						</h2>
						<p className="text-sm text-muted-foreground">
							Gom các bộ manga yêu thích, danh sách theo năm, hoặc danh sách chờ
							xếp hạng vào một nơi.
						</p>
					</div>
					<Button type="button" onClick={() => setCreateOpen(true)}>
						<FolderPlus className="mr-1.5 size-4" aria-hidden="true" />
						Tạo danh sách đầu tiên
					</Button>
				</Card>
			) : (
				<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
					{lists.map((item) => (
						<Card
							key={item._id}
							className="flex flex-col overflow-hidden transition hover:border-primary/40"
						>
							<Link
								to={`/lists/${item._id}`}
								aria-label={`Mở danh sách ${item.name}`}
								className="grid h-36 grid-cols-4 gap-0.5 bg-muted"
							>
								{Array.from({ length: 4 }).map((_, idx) => {
									const cover = item.cover_previews[idx];
									return (
										<div
											key={cover?.manga_id || `empty-${idx}`}
											className="h-full w-full overflow-hidden bg-muted/80"
										>
											{cover?.cover_url ? (
												<BlurredCover
													src={cover.cover_url}
													alt={cover.title}
													className="h-full w-full object-cover"
													censored={cover.cover_censored}
													contentRating={cover.content_rating}
													shouldBlur={
														Boolean(cover.cover_censored) ||
														shouldBlur({
															content_rating: cover.content_rating,
															tag_ids: cover.tag_ids,
														})
													}
												/>
											) : null}
										</div>
									);
								})}
							</Link>
							<CardHeader className="flex-1 pb-2">
								<CardTitle className="truncate text-base">
									<Link
										to={`/lists/${item._id}`}
										className="hover:text-primary"
									>
										{item.name}
									</Link>
								</CardTitle>
								<CardDescription className="line-clamp-2 text-xs">
									{item.description ||
										`${item.item_count} truyện · Cập nhật ${new Date(item.updated_at).toLocaleDateString("vi-VN")}`}
								</CardDescription>
							</CardHeader>
							<CardContent className="pb-2 pt-0 text-xs text-muted-foreground">
								{item.item_count} truyện ·{" "}
								{new Date(item.updated_at).toLocaleDateString("vi-VN")}
							</CardContent>
							<CardFooter className="flex items-center justify-between gap-2 border-t border-border pt-3">
								<Button asChild size="xs" variant="secondary">
									<Link to={`/lists/${item._id}`}>Mở danh sách</Link>
								</Button>
								<div className="flex items-center gap-1">
									<Button
										type="button"
										size="icon-xs"
										variant="ghost"
										aria-label={`Nhân bản ${item.name}`}
										onClick={() => handleClone(item)}
									>
										<Copy className="size-3.5" aria-hidden="true" />
									</Button>
									<Button
										type="button"
										size="icon-xs"
										variant="ghost"
										aria-label={`Xóa ${item.name}`}
										onClick={() => handleDelete(item)}
									>
										<Trash2
											className="size-3.5 text-destructive"
											aria-hidden="true"
										/>
									</Button>
								</div>
							</CardFooter>
						</Card>
					))}
				</div>
			)}

			<Dialog open={createOpen} onOpenChange={setCreateOpen}>
				<DialogContent className="sm:max-w-md">
					<DialogHeader>
						<DialogTitle>Tạo danh sách mới</DialogTitle>
						<DialogDescription>
							Đặt tên cho bộ sưu tập tĩnh của bạn.
						</DialogDescription>
					</DialogHeader>
					<div className="space-y-3 py-2">
						<div className="space-y-1">
							<Label htmlFor="new-list-name" className="text-xs font-semibold">
								Tên danh sách
							</Label>
							<Input
								id="new-list-name"
								value={newName}
								onChange={(e) => setNewName(e.target.value)}
								placeholder="Ví dụ: Top 2026..."
							/>
						</div>
						<div className="space-y-1">
							<Label htmlFor="new-list-desc" className="text-xs font-semibold">
								Mô tả (tùy chọn)
							</Label>
							<Textarea
								id="new-list-desc"
								rows={3}
								value={newDesc}
								onChange={(e) => setNewDesc(e.target.value)}
								placeholder="Ghi chú ngắn về danh sách..."
							/>
						</div>
					</div>
					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => setCreateOpen(false)}
						>
							Hủy
						</Button>
						<Button
							type="button"
							disabled={!newName.trim() || creating}
							onClick={handleCreate}
						>
							{creating ? "Đang tạo…" : "Tạo danh sách"}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
};

export default ListsPage;
