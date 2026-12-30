import { Copy, Filter, Plus, Trash2, Trophy } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { apiErrorMessage } from "@/api/client";
import {
	cloneTierboard,
	deleteTierboard,
	listTierboards,
} from "@/api/tierboards";
import { BlurredCover } from "@/components/ui/BlurredCover";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { PageHeader } from "@/components/ui/PageHeader";
import { Skeleton } from "@/components/ui/skeleton";
import { useAlert } from "@/hooks/useAlert";
import { useConfirm } from "@/hooks/useConfirm";
import { useMangaBlur } from "@/hooks/useMangaBlur";
import type { TierboardSummaryItem } from "@/types/tierboard";

export const TierlistsPage: React.FC = () => {
	const navigate = useNavigate();
	const { showToast } = useAlert();
	const { confirm } = useConfirm();
	const { shouldBlur } = useMangaBlur();

	const [boards, setBoards] = useState<TierboardSummaryItem[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");

	const loadBoards = useCallback(async (signal?: AbortSignal) => {
		setLoading(true);
		setError("");
		try {
			const data = await listTierboards(signal);
			setBoards(data);
		} catch (err) {
			if (!signal?.aborted) {
				setError(apiErrorMessage(err, "Không tải được danh sách tier list."));
			}
		} finally {
			if (!signal?.aborted) setLoading(false);
		}
	}, []);

	useEffect(() => {
		const controller = new AbortController();
		loadBoards(controller.signal);
		return () => controller.abort();
	}, [loadBoards]);

	const handleClone = async (board: TierboardSummaryItem) => {
		try {
			const cloned = await cloneTierboard(board._id);
			showToast(`Đã nhân bản thành "${cloned.title}".`, "success");
			loadBoards();
		} catch (err) {
			showToast(apiErrorMessage(err, "Không nhân bản được bảng."), "error");
		}
	};

	const handleDelete = async (board: TierboardSummaryItem) => {
		const ok = await confirm({
			title: "Xóa bảng xếp hạng?",
			message: `Bạn có chắc muốn xóa "${board.title}"? Truyện trong thư viện sẽ không bị ảnh hưởng.`,
			confirmLabel: "Xóa bảng",
			variant: "danger",
		});
		if (!ok) return;
		try {
			await deleteTierboard(board._id);
			showToast(`Đã xóa "${board.title}".`, "success");
			setBoards((prev) => prev.filter((b) => b._id !== board._id));
		} catch (err) {
			showToast(apiErrorMessage(err, "Không xóa được bảng."), "error");
		}
	};

	return (
		<div className="w-full space-y-5">
			<PageHeader
				title="Tierlist Studio"
				description="Tạo bảng xếp hạng theo thời gian đọc, thể loại, hoặc từ danh sách manga tĩnh."
				actions={
					<Button type="button" onClick={() => navigate("/tierlists/new")}>
						<Plus className="mr-1.5 size-4" aria-hidden="true" />
						Tạo Tierlist mới
					</Button>
				}
			/>

			{loading ? (
				<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
					{["b1", "b2", "b3", "b4", "b5", "b6"].map((k) => (
						<Card key={k} className="overflow-hidden">
							<Skeleton className="h-36 w-full rounded-none" />
							<CardHeader>
								<Skeleton className="h-5 w-2/3" />
								<Skeleton className="h-4 w-1/3" />
							</CardHeader>
						</Card>
					))}
				</div>
			) : error ? (
				<Card className="space-y-4 p-8 text-center">
					<p className="text-sm text-destructive">{error}</p>
					<Button type="button" variant="outline" onClick={() => loadBoards()}>
						Thử lại
					</Button>
				</Card>
			) : boards.length === 0 ? (
				<Card className="flex flex-col items-center justify-center gap-3 p-12 text-center">
					<Trophy
						className="size-10 text-muted-foreground"
						aria-hidden="true"
					/>
					<div className="space-y-1">
						<h2 className="text-base font-semibold text-foreground">
							Chưa có bảng xếp hạng nào
						</h2>
						<p className="text-sm text-muted-foreground">
							Lọc truyện đã đọc trong năm 2026 hoặc chọn một danh sách có sẵn để
							bắt đầu xếp hạng.
						</p>
					</div>
					<Button type="button" onClick={() => navigate("/tierlists/new")}>
						<Plus className="mr-1.5 size-4" aria-hidden="true" />
						Tạo bảng xếp hạng đầu tiên
					</Button>
				</Card>
			) : (
				<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
					{boards.map((board) => (
						<Card
							key={board._id}
							className="flex flex-col overflow-hidden transition hover:border-primary/40"
						>
							<Link
								to={`/tierlists/${board._id}`}
								aria-label={`Mở bảng ${board.title}`}
								className="grid h-36 grid-cols-4 gap-0.5 bg-muted"
							>
								{["c0", "c1", "c2", "c3"].map((slot, idx) => {
									const cover = board.cover_previews[idx];
									return (
										<div
											key={cover?.manga_id || slot}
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
								<div className="flex items-start justify-between gap-2">
									<CardTitle className="truncate text-base">
										<Link
											to={`/tierlists/${board._id}`}
											className="hover:text-primary"
										>
											{board.title}
										</Link>
									</CardTitle>
									{board.has_filter && (
										<Badge variant="outline" className="shrink-0 gap-1 text-xs">
											<Filter className="size-3" aria-hidden="true" />
											Lọc
										</Badge>
									)}
								</div>
								<CardDescription className="line-clamp-2 text-xs">
									{board.description ||
										`Đã xếp ${board.ranked_count}/${board.member_count} truyện · ${board.tier_count} hàng`}
								</CardDescription>
							</CardHeader>
							<CardContent className="pb-2 pt-0 text-xs text-muted-foreground">
								{board.ranked_count}/{board.member_count} đã xếp · Cập nhật{" "}
								{new Date(board.updated_at).toLocaleDateString("vi-VN")}
							</CardContent>
							<CardFooter className="flex items-center justify-between gap-2 border-t border-border pt-3">
								<Button asChild size="xs" variant="secondary">
									<Link to={`/tierlists/${board._id}`}>Mở bàn xếp hạng</Link>
								</Button>
								<div className="flex items-center gap-1">
									<Button
										type="button"
										size="icon-xs"
										variant="ghost"
										aria-label={`Nhân bản ${board.title}`}
										onClick={() => handleClone(board)}
									>
										<Copy className="size-3.5" aria-hidden="true" />
									</Button>
									<Button
										type="button"
										size="icon-xs"
										variant="ghost"
										aria-label={`Xóa ${board.title}`}
										onClick={() => handleDelete(board)}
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
		</div>
	);
};

export default TierlistsPage;
