import {
	ArrowLeft,
	Check,
	Download,
	Edit3,
	LayoutGrid,
	List,
	ListPlus,
	Search,
	Trash2,
	Trophy,
} from "lucide-react";
import { LayoutGroup } from "motion/react";
import type React from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import client, { apiErrorMessage } from "@/api/client";
import {
	downloadMangaListExport,
	getMangaList,
	listMangaLists,
	removeMangaListItems,
	updateMangaList,
} from "@/api/mangaLists";
import {
	MangaGridSkeleton,
	MangaListRowsSkeleton,
} from "@/components/loading/PageSkeletons";
import {
	AnimatedTabPill,
	AnimatedViewSwitcher,
} from "@/components/motion/MotionPrimitives";
import { BlurredCover } from "@/components/ui/BlurredCover";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/PageHeader";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { AddMangaToListDialog } from "@/features/manga-lists/AddMangaToListDialog";
import type { TagOption } from "@/features/manga-lists/TriStateTagPicker";
import { useAlert } from "@/hooks/useAlert";
import { useConfirm } from "@/hooks/useConfirm";
import { useDeferredSwitch } from "@/hooks/useDeferredSwitch";
import { useMangaBlur } from "@/hooks/useMangaBlur";
import type { MangaListDetail, MangaListSummary } from "@/types/mangaList";

export const ListDetailPage: React.FC = () => {
	const { id } = useParams<{ id: string }>();
	const navigate = useNavigate();
	const { showToast } = useAlert();
	const { confirm } = useConfirm();
	const { shouldBlur, settings } = useMangaBlur();
	const hideRating = settings.enabled && settings.hideRating;

	const [detail, setDetail] = useState<MangaListDetail | null>(null);
	const [allLists, setAllLists] = useState<MangaListSummary[]>([]);
	const [tags, setTags] = useState<TagOption[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");

	const [search, setSearch] = useState("");
	const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
	const [addOpen, setAddOpen] = useState(false);
	const [viewMode, setViewMode] = useState<"grid" | "list">(() => {
		const saved = localStorage.getItem("list_detail_view_mode");
		return saved === "list" ? "list" : "grid";
	});

	useEffect(() => {
		localStorage.setItem("list_detail_view_mode", viewMode);
	}, [viewMode]);

	const [editingName, setEditingName] = useState(false);
	const [nameDraft, setNameDraft] = useState("");

	const loadDetail = useCallback(
		async (signal?: AbortSignal) => {
			if (!id) return;
			setLoading(true);
			setError("");
			try {
				const [listData, listsData, tagsRes] = await Promise.all([
					getMangaList(id, signal),
					listMangaLists(signal),
					client.get<TagOption[]>("/api/tags/", { signal }),
				]);
				setDetail(listData);
				setNameDraft(listData.name);
				setAllLists(listsData);
				setTags(tagsRes.data || []);
			} catch (err) {
				if (!signal?.aborted) {
					setError(apiErrorMessage(err, "Không tải được chi tiết danh sách."));
				}
			} finally {
				if (!signal?.aborted) setLoading(false);
			}
		},
		[id],
	);

	useEffect(() => {
		const controller = new AbortController();
		loadDetail(controller.signal);
		return () => controller.abort();
	}, [loadDetail]);

	const existingMangaIds = useMemo(
		() => new Set((detail?.items || []).map((i) => i.manga_id)),
		[detail?.items],
	);

	const filteredItems = useMemo(() => {
		const q = search.trim().toLowerCase();
		if (!detail) return [];
		if (!q) return detail.items;
		return detail.items.filter((i) => i.title.toLowerCase().includes(q));
	}, [detail, search]);

	const { renderedKey: renderedViewMode, isSwitching: isViewSwitching } =
		useDeferredSwitch(viewMode, {
			enabled: filteredItems.length > 0,
			minSkeletonMs: 85,
		});

	const toggleSelect = (mangaId: string) => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			if (next.has(mangaId)) next.delete(mangaId);
			else next.add(mangaId);
			return next;
		});
	};

	const handleSaveName = async () => {
		if (!detail || !id) return;
		const trimmed = nameDraft.trim();
		if (!trimmed || trimmed === detail.name) {
			setEditingName(false);
			setNameDraft(detail.name);
			return;
		}
		try {
			const updated = await updateMangaList(id, {
				name: trimmed,
				expected_revision: detail.revision,
			});
			setDetail(updated);
			setEditingName(false);
			showToast("Đã cập nhật tên danh sách.", "success");
		} catch (err) {
			showToast(apiErrorMessage(err, "Không đổi tên được."), "error");
		}
	};

	const handleBulkRemove = async () => {
		if (!detail || !id || selectedIds.size === 0) return;
		const ok = await confirm({
			title: `Gỡ ${selectedIds.size} truyện khỏi danh sách?`,
			message:
				"Truyện chỉ bị gỡ khỏi danh sách này, vẫn giữ nguyên trong thư viện.",
			confirmLabel: "Gỡ khỏi list",
			variant: "danger",
		});
		if (!ok) return;
		try {
			await removeMangaListItems(id, Array.from(selectedIds), detail.revision);
			showToast(`Đã gỡ ${selectedIds.size} truyện.`, "success");
			setSelectedIds(new Set());
			loadDetail();
		} catch (err) {
			showToast(apiErrorMessage(err, "Không gỡ được truyện."), "error");
		}
	};

	const handleExport = async (format: "json" | "csv") => {
		if (!detail || !id) return;
		try {
			await downloadMangaListExport(id, format, detail.name);
			showToast(`Đã xuất file ${format.toUpperCase()}.`, "success");
		} catch (err) {
			showToast(apiErrorMessage(err, "Không xuất được file."), "error");
		}
	};

	if (loading) {
		return (
			<div className="w-full space-y-5">
				<Skeleton className="h-10 w-64" />
				<div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-8">
					{Array.from({ length: 10 }).map((_, idx) => (
						<Skeleton key={idx} className="aspect-[2/3] w-full rounded-xl" />
					))}
				</div>
			</div>
		);
	}

	if (error || !detail) {
		return (
			<div className="w-full">
				<Card className="space-y-4 p-8 text-center">
					<p className="text-sm text-destructive">
						{error || "Không tìm thấy danh sách."}
					</p>
					<div className="flex justify-center gap-2">
						<Button asChild variant="outline">
							<Link to="/lists">Quay lại danh sách</Link>
						</Button>
						<Button type="button" onClick={() => loadDetail()}>
							Thử lại
						</Button>
					</div>
				</Card>
			</div>
		);
	}

	return (
		<div className="w-full space-y-5">
			<div className="flex items-center gap-2">
				<Button asChild variant="ghost" size="sm">
					<Link to="/lists">
						<ArrowLeft className="mr-1 size-4" aria-hidden="true" />
						Danh sách
					</Link>
				</Button>
			</div>

			<PageHeader
				title={detail.name}
				description={
					detail.description ||
					`${detail.item_count} truyện · Revision ${detail.revision}`
				}
				actions={
					<div className="flex flex-wrap items-center gap-2">
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => setEditingName((prev) => !prev)}
						>
							<Edit3 className="mr-1.5 size-4" aria-hidden="true" />
							Đổi tên
						</Button>
						<Button type="button" onClick={() => setAddOpen(true)}>
							<ListPlus className="mr-1.5 size-4" aria-hidden="true" />
							Thêm truyện
						</Button>
						<Button
							type="button"
							variant="secondary"
							onClick={() => navigate(`/tierlists/new?listId=${detail._id}`)}
						>
							<Trophy className="mr-1.5 size-4" aria-hidden="true" />
							Tạo Tierlist từ list này
						</Button>
						<Popover>
							<PopoverTrigger asChild>
								<Button type="button" variant="outline">
									<Download className="mr-1.5 size-4" aria-hidden="true" />
									Xuất
								</Button>
							</PopoverTrigger>
							<PopoverContent className="w-40 p-1.5" align="end">
								<div className="flex flex-col gap-1">
									<Button
										type="button"
										size="sm"
										variant="ghost"
										className="justify-start"
										onClick={() => handleExport("json")}
									>
										Xuất JSON
									</Button>
									<Button
										type="button"
										size="sm"
										variant="ghost"
										className="justify-start"
										onClick={() => handleExport("csv")}
									>
										Xuất CSV
									</Button>
								</div>
							</PopoverContent>
						</Popover>
					</div>
				}
			/>

			<div className="flex flex-wrap items-center justify-between gap-3">
				{editingName && (
					<div className="flex w-full flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3">
						<Input
							value={nameDraft}
							onChange={(e) => setNameDraft(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter") handleSaveName();
								if (e.key === "Escape") {
									setEditingName(false);
									setNameDraft(detail.name);
								}
							}}
							aria-label="Tên danh sách mới"
							className="h-9 max-w-sm"
						/>
						<Button type="button" size="sm" onClick={handleSaveName}>
							<Check className="mr-1 size-4" aria-hidden="true" />
							Lưu
						</Button>
						<Button
							type="button"
							size="sm"
							variant="ghost"
							onClick={() => {
								setEditingName(false);
								setNameDraft(detail.name);
							}}
						>
							Hủy
						</Button>
					</div>
				)}
				<div className="relative w-full max-w-xs">
					<Search
						className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground"
						aria-hidden="true"
					/>
					<Input
						value={search}
						onChange={(e) => setSearch(e.target.value)}
						placeholder="Tìm trong danh sách..."
						className="pl-8"
					/>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					{selectedIds.size > 0 && (
						<>
							<Badge variant="secondary">Đã chọn {selectedIds.size}</Badge>
							<Button
								type="button"
								size="sm"
								variant="destructive"
								onClick={handleBulkRemove}
							>
								<Trash2 className="mr-1.5 size-4" aria-hidden="true" />
								Gỡ khỏi list
							</Button>
						</>
					)}
					<LayoutGroup id="list-detail-view-mode">
						<div
							role="group"
							aria-label="Chế độ hiển thị danh sách truyện"
							className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-card p-0.5"
						>
							<Button
								type="button"
								variant="ghost"
								size="xs"
								aria-pressed={viewMode === "grid"}
								onClick={() => setViewMode("grid")}
								className={`relative whitespace-nowrap transition-none hover:bg-transparent ${
									viewMode === "grid"
										? "text-foreground"
										: "text-muted-foreground hover:text-foreground"
								}`}
							>
								{viewMode === "grid" && (
									<AnimatedTabPill
										layoutId="list-detail-view-pill"
										className="rounded-md border border-primary/40 bg-primary/14 shadow-xs"
									/>
								)}
								<LayoutGrid
									className="relative z-10 size-3.5"
									aria-hidden="true"
								/>
								<span className="relative z-10">Grid</span>
							</Button>
							<Button
								type="button"
								variant="ghost"
								size="xs"
								aria-pressed={viewMode === "list"}
								onClick={() => setViewMode("list")}
								className={`relative whitespace-nowrap transition-none hover:bg-transparent ${
									viewMode === "list"
										? "text-foreground"
										: "text-muted-foreground hover:text-foreground"
								}`}
							>
								{viewMode === "list" && (
									<AnimatedTabPill
										layoutId="list-detail-view-pill"
										className="rounded-md border border-primary/40 bg-primary/14 shadow-xs"
									/>
								)}
								<List className="relative z-10 size-3.5" aria-hidden="true" />
								<span className="relative z-10">List</span>
							</Button>
						</div>
					</LayoutGroup>
				</div>
			</div>

			{filteredItems.length === 0 ? (
				<Card className="flex flex-col items-center gap-3 p-12 text-center">
					<p className="text-sm text-muted-foreground">
						{detail.items.length === 0
							? "Danh sách này đang trống."
							: "Không tìm thấy truyện khớp từ khóa."}
					</p>
					{detail.items.length === 0 && (
						<Button type="button" onClick={() => setAddOpen(true)}>
							<ListPlus className="mr-1.5 size-4" aria-hidden="true" />
							Thêm truyện ngay
						</Button>
					)}
				</Card>
			) : isViewSwitching ? (
				<AnimatedViewSwitcher viewKey={`skeleton-${viewMode}`}>
					{viewMode === "list" ? (
						<MangaListRowsSkeleton count={Math.min(filteredItems.length, 8)} />
					) : (
						<MangaGridSkeleton count={Math.min(filteredItems.length, 10)} />
					)}
				</AnimatedViewSwitcher>
			) : (
				<AnimatedViewSwitcher viewKey={`content-${renderedViewMode}`}>
					{renderedViewMode === "list" ? (
						<div
							data-testid="list-detail-rows"
							className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card"
						>
							<div className="hidden items-center gap-x-4 bg-muted/40 px-4 py-2.5 text-xs font-semibold text-muted-foreground md:grid md:grid-cols-[1.75rem_minmax(0,2.2fr)_minmax(4.5rem,0.5fr)_minmax(5rem,0.55fr)_auto]">
								<div />
								<div>Truyện</div>
								<div className="text-right">Năm</div>
								<div className="text-right">Điểm</div>
								<div className="text-right">Thao tác</div>
							</div>
							{filteredItems.map((item) => {
								const checked = selectedIds.has(item.manga_id);
								return (
									<div
										key={item.manga_id}
										className={`flex items-center gap-3 px-4 py-2.5 transition-colors md:grid md:grid-cols-[1.75rem_minmax(0,2.2fr)_minmax(4.5rem,0.5fr)_minmax(5rem,0.55fr)_auto] md:gap-x-4 ${
											checked ? "bg-primary/5" : "hover:bg-muted/35"
										}`}
									>
										<Checkbox
											checked={checked}
											aria-label={`Chọn ${item.title}`}
											onCheckedChange={() => toggleSelect(item.manga_id)}
										/>
										<Link
											to={`/manga/${item.manga_id}`}
											className="flex min-w-0 flex-1 items-center gap-3"
										>
											<div className="h-12 w-8 shrink-0 overflow-hidden rounded-md border border-border bg-muted">
												{item.cover_url ? (
													<BlurredCover
														src={item.cover_url}
														alt={item.title}
														className="h-full w-full object-cover"
														censored={item.cover_censored}
														contentRating={item.content_rating}
														showCensoredTitle={false}
														shouldBlur={
															Boolean(item.cover_censored) ||
															shouldBlur({
																content_rating: item.content_rating,
																tag_ids: item.tag_ids,
															})
														}
													/>
												) : null}
											</div>
											<div className="min-w-0">
												<p
													className="truncate text-sm font-semibold text-foreground hover:text-primary"
													title={item.title}
												>
													{item.title}
												</p>
												<p className="text-xs text-muted-foreground md:hidden">
													{item.year || "—"}
													{!hideRating && item.personal_rating != null
														? ` · ★ ${item.personal_rating}`
														: ""}
												</p>
											</div>
										</Link>
										<div className="hidden text-right text-xs text-muted-foreground tabular-nums md:block">
											{item.year || "—"}
										</div>
										<div className="hidden text-right text-xs font-semibold text-foreground tabular-nums md:block">
											{!hideRating && item.personal_rating != null
												? `★ ${item.personal_rating}`
												: "—"}
										</div>
										<div className="shrink-0 text-right">
											<Button
												asChild
												variant="outline"
												size="sm"
												className="whitespace-nowrap border-primary/40 bg-primary/10 font-semibold text-primary hover:border-primary hover:bg-primary hover:text-primary-foreground"
											>
												<Link to={`/manga/${item.manga_id}`}>Mở</Link>
											</Button>
										</div>
									</div>
								);
							})}
						</div>
					) : (
						<div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-8">
							{filteredItems.map((item) => {
								const checked = selectedIds.has(item.manga_id);
								return (
									<div
										key={item.manga_id}
										className={`group relative overflow-hidden rounded-xl border bg-card transition ${
											checked
												? "border-primary ring-2 ring-primary/30"
												: "border-border"
										}`}
									>
										<div className="absolute left-2 top-2 z-10">
											<Checkbox
												checked={checked}
												aria-label={`Chọn ${item.title}`}
												onCheckedChange={() => toggleSelect(item.manga_id)}
												className="bg-background/90"
											/>
										</div>
										<Link
											to={`/manga/${item.manga_id}`}
											className="block aspect-[2/3] w-full overflow-hidden bg-muted"
										>
											{item.cover_url ? (
												<BlurredCover
													src={item.cover_url}
													alt={item.title}
													className="h-full w-full object-cover"
													censored={item.cover_censored}
													contentRating={item.content_rating}
													shouldBlur={
														Boolean(item.cover_censored) ||
														shouldBlur({
															content_rating: item.content_rating,
															tag_ids: item.tag_ids,
														})
													}
												/>
											) : null}
										</Link>
										<div className="space-y-0.5 p-2">
											<Link
												to={`/manga/${item.manga_id}`}
												className="block truncate text-xs font-semibold text-foreground hover:text-primary"
												title={item.title}
											>
												{item.title}
											</Link>
											<p className="text-xs text-muted-foreground">
												{item.year || "—"}
												{!hideRating && item.personal_rating != null
													? ` · ★ ${item.personal_rating}`
													: ""}
											</p>
										</div>
									</div>
								);
							})}
						</div>
					)}
				</AnimatedViewSwitcher>
			)}

			<AddMangaToListDialog
				open={addOpen}
				onOpenChange={setAddOpen}
				listId={detail._id}
				existingMangaIds={existingMangaIds}
				tags={tags}
				allLists={allLists}
				onAdded={() => loadDetail()}
			/>
		</div>
	);
};

export default ListDetailPage;
