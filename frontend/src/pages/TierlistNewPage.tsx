import {
	AlertTriangle,
	ArrowLeft,
	EyeOff,
	Filter,
	LayoutGrid,
	ListChecks,
	Trophy,
} from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import client, { apiErrorMessage } from "@/api/client";
import { getMangaList, listMangaLists } from "@/api/mangaLists";
import { createTierboard, previewTierboardPool } from "@/api/tierboards";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { BlurredCover } from "@/components/ui/BlurredCover";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui/PageHeader";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { PoolFilterFields } from "@/features/manga-lists/PoolFilterFields";
import type { TagOption } from "@/features/manga-lists/TriStateTagPicker";
import { useAlert } from "@/hooks/useAlert";
import { useMangaBlur } from "@/hooks/useMangaBlur";
import {
	createDefaultPoolFilter,
	suggestTierboardTitle,
} from "@/lib/periodRange";
import type { MangaListSummary } from "@/types/mangaList";
import type { PoolFilter, TierboardHydratedItem } from "@/types/tierboard";
import type { PresetKind } from "@/types/tierlist";

type SourceMode = "filter" | "list" | "empty";

const PRESET_OPTIONS: Array<{
	value: PresetKind;
	label: string;
	desc: string;
}> = [
	{ value: "standard", label: "S – D", desc: "5 hàng cổ điển" },
	{ value: "critic", label: "Đánh giá", desc: "Tuyệt tác → Gây thất vọng" },
	{ value: "score_based", label: "Theo điểm", desc: "9–10 đến < 5.0" },
	{ value: "empty", label: "Trống", desc: "1 hàng S tự dựng" },
];

export const TierlistNewPage: React.FC = () => {
	const navigate = useNavigate();
	const [searchParams] = useSearchParams();
	const initialListId = searchParams.get("listId");
	const { showToast } = useAlert();
	const { shouldBlur } = useMangaBlur();

	const [sourceMode, setSourceMode] = useState<SourceMode>(
		initialListId ? "list" : "filter",
	);
	const [preset, setPreset] = useState<PresetKind>("standard");
	const [poolFilter, setPoolFilter] = useState<PoolFilter>(() =>
		createDefaultPoolFilter("this_year"),
	);
	const [selectedListIds, setSelectedListIds] = useState<Set<string>>(
		() => new Set(initialListId ? [initialListId] : []),
	);

	const [tags, setTags] = useState<TagOption[]>([]);
	const [lists, setLists] = useState<MangaListSummary[]>([]);
	const [titleEdited, setTitleEdited] = useState(false);
	const [title, setTitle] = useState(() =>
		suggestTierboardTitle(
			initialListId ? "list" : "filter",
			createDefaultPoolFilter("this_year").period,
		),
	);

	const [previewItems, setPreviewItems] = useState<TierboardHydratedItem[]>([]);
	const [undatedCount, setUndatedCount] = useState(0);
	const [previewLoading, setPreviewLoading] = useState(false);
	const [previewError, setPreviewError] = useState("");
	const [excludedIds, setExcludedIds] = useState<Set<string>>(new Set());
	const [creating, setCreating] = useState(false);

	// Load tags and lists
	useEffect(() => {
		const controller = new AbortController();
		Promise.all([
			client.get<TagOption[]>("/api/tags/", { signal: controller.signal }),
			listMangaLists(controller.signal),
		])
			.then(([tagsRes, listsRes]) => {
				setTags(tagsRes.data || []);
				setLists(listsRes || []);
			})
			.catch(() => {});
		return () => controller.abort();
	}, []);

	// Auto-suggest title until user edits manually
	useEffect(() => {
		if (titleEdited) return;
		const names = lists
			.filter((l) => selectedListIds.has(l._id))
			.map((l) => l.name);
		setTitle(suggestTierboardTitle(sourceMode, poolFilter.period, names));
	}, [sourceMode, poolFilter.period, selectedListIds, lists, titleEdited]);

	// Debounced live preview
	useEffect(() => {
		if (sourceMode === "empty") {
			setPreviewItems([]);
			setUndatedCount(0);
			setPreviewError("");
			setPreviewLoading(false);
			return;
		}
		const controller = new AbortController();
		const timer = window.setTimeout(async () => {
			setPreviewLoading(true);
			setPreviewError("");
			try {
				if (sourceMode === "filter") {
					const res = await previewTierboardPool(poolFilter, controller.signal);
					setPreviewItems(res.items);
					setUndatedCount(res.undated_completed_count);
				} else {
					const ids = Array.from(selectedListIds);
					if (ids.length === 0) {
						setPreviewItems([]);
						setUndatedCount(0);
					} else {
						const details = await Promise.all(
							ids.map((lid) => getMangaList(lid, controller.signal)),
						);
						const map = new Map<string, TierboardHydratedItem>();
						for (const d of details) {
							for (const it of d.items) {
								if (!map.has(it.manga_id)) {
									map.set(it.manga_id, {
										manga_id: it.manga_id,
										title: it.title,
										cover_url: it.cover_url,
										default_cover_url: it.default_cover_url,
										cover_censored: it.cover_censored,
										personal_rating: it.personal_rating,
										read_status: it.read_status,
										year: it.year,
										status: it.status,
										content_rating: it.content_rating,
										tag_ids: it.tag_ids,
										creator_role: "both",
										is_newly_discovered: false,
									});
								}
							}
						}
						setPreviewItems(Array.from(map.values()));
						setUndatedCount(0);
					}
				}
			} catch (err) {
				if (!controller.signal.aborted) {
					setPreviewError(
						apiErrorMessage(err, "Không tải được bản xem trước."),
					);
				}
			} finally {
				if (!controller.signal.aborted) setPreviewLoading(false);
			}
		}, 300);

		return () => {
			window.clearTimeout(timer);
			controller.abort();
		};
	}, [sourceMode, poolFilter, selectedListIds]);

	const activeCount = useMemo(() => {
		if (sourceMode === "empty") return 0;
		return previewItems.filter((i) => !excludedIds.has(i.manga_id)).length;
	}, [sourceMode, previewItems, excludedIds]);

	const canCreate =
		title.trim().length > 0 && (sourceMode === "empty" || activeCount > 0);

	const toggleExclude = (mangaId: string) => {
		setExcludedIds((prev) => {
			const next = new Set(prev);
			if (next.has(mangaId)) next.delete(mangaId);
			else next.add(mangaId);
			return next;
		});
	};

	const handleCreate = async () => {
		if (!canCreate) return;
		setCreating(true);
		try {
			const validExcluded = previewItems
				.map((i) => i.manga_id)
				.filter((id) => excludedIds.has(id));
			const created = await createTierboard({
				title: title.trim(),
				filter: sourceMode === "filter" ? poolFilter : null,
				list_ids: sourceMode === "list" ? Array.from(selectedListIds) : [],
				excluded_ids: sourceMode === "empty" ? [] : validExcluded,
				preset,
			});
			showToast(`Đã tạo "${created.title}".`, "success");
			navigate(`/tierlists/${created._id}`);
		} catch (err) {
			showToast(apiErrorMessage(err, "Không tạo được bảng xếp hạng."), "error");
		} finally {
			setCreating(false);
		}
	};

	return (
		<div className="w-full space-y-5">
			<div className="flex items-center gap-2">
				<Button asChild variant="ghost" size="sm">
					<Link to="/tierlists">
						<ArrowLeft className="mr-1 size-4" aria-hidden="true" />
						Tierlist Studio
					</Link>
				</Button>
			</div>

			<PageHeader
				title="Tạo bảng xếp hạng mới"
				description="Chọn nguồn truyện và lọc ngay bên trái, xem trước và bấm vào bìa bên phải để ẩn truyện không muốn xếp."
				actions={
					<Button
						type="button"
						disabled={!canCreate || creating}
						onClick={handleCreate}
					>
						<Trophy className="mr-1.5 size-4" aria-hidden="true" />
						{creating ? "Đang tạo…" : "Tạo bảng xếp hạng"}
					</Button>
				}
			/>

			<div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
				{/* Left: Source + Title + Filter */}
				<div className="space-y-5 lg:col-span-5 xl:col-span-4">
					<Card>
						<CardHeader className="pb-3">
							<CardTitle className="text-sm">
								1. Nguồn dữ liệu & Tên bảng
							</CardTitle>
						</CardHeader>
						<CardContent className="space-y-4">
							<div className="grid grid-cols-3 gap-2">
								<Button
									type="button"
									size="sm"
									variant={sourceMode === "filter" ? "default" : "outline"}
									onClick={() => setSourceMode("filter")}
								>
									<Filter className="mr-1 size-3.5" aria-hidden="true" />
									Theo kỳ
								</Button>
								<Button
									type="button"
									size="sm"
									variant={sourceMode === "list" ? "default" : "outline"}
									onClick={() => setSourceMode("list")}
								>
									<ListChecks className="mr-1 size-3.5" aria-hidden="true" />
									Từ list
								</Button>
								<Button
									type="button"
									size="sm"
									variant={sourceMode === "empty" ? "default" : "outline"}
									onClick={() => setSourceMode("empty")}
								>
									<LayoutGrid className="mr-1 size-3.5" aria-hidden="true" />
									Trống
								</Button>
							</div>

							<div className="space-y-1.5">
								<Label htmlFor="tb-new-title" className="text-xs font-semibold">
									Tên bảng xếp hạng
								</Label>
								<Input
									id="tb-new-title"
									value={title}
									onChange={(e) => {
										setTitleEdited(true);
										setTitle(e.target.value);
									}}
									placeholder="Tier list 2026"
								/>
							</div>

							<div className="space-y-1.5">
								<Label className="text-xs font-semibold">
									Mẫu hàng ban đầu
								</Label>
								<div className="grid grid-cols-2 gap-2">
									{PRESET_OPTIONS.map((p) => (
										<Button
											key={p.value}
											type="button"
											size="sm"
											variant={preset === p.value ? "default" : "outline"}
											className="h-auto flex-col items-start py-2 text-left"
											onClick={() => setPreset(p.value)}
										>
											<span className="text-xs font-semibold">{p.label}</span>
											<span
												className={`text-xs font-normal ${preset === p.value ? "text-primary-foreground" : "text-muted-foreground"}`}
											>
												{p.desc}
											</span>
										</Button>
									))}
								</div>
							</div>
						</CardContent>
					</Card>

					{sourceMode === "filter" && (
						<Card>
							<CardHeader className="pb-3">
								<CardTitle className="text-sm">2. Bộ lọc truyện</CardTitle>
							</CardHeader>
							<CardContent>
								<PoolFilterFields
									value={poolFilter}
									onChange={setPoolFilter}
									tags={tags}
									lists={lists}
								/>
							</CardContent>
						</Card>
					)}

					{sourceMode === "list" && (
						<Card>
							<CardHeader className="pb-3">
								<CardTitle className="text-sm">
									2. Chọn danh sách nguồn
								</CardTitle>
							</CardHeader>
							<CardContent>
								{lists.length === 0 ? (
									<div className="space-y-2 py-4 text-center text-xs text-muted-foreground">
										<p>Chưa có danh sách manga nào.</p>
										<Button asChild size="xs" variant="outline">
											<Link to="/lists">Tới trang Danh sách</Link>
										</Button>
									</div>
								) : (
									<div className="space-y-2">
										{lists.map((l) => {
											const checked = selectedListIds.has(l._id);
											return (
												<label
													key={l._id}
													className="flex cursor-pointer items-center justify-between rounded-lg border border-border px-3 py-2 text-xs hover:bg-muted/40"
												>
													<div className="flex items-center gap-2">
														<Checkbox
															checked={checked}
															onCheckedChange={() =>
																setSelectedListIds((prev) => {
																	const next = new Set(prev);
																	if (next.has(l._id)) next.delete(l._id);
																	else next.add(l._id);
																	return next;
																})
															}
														/>
														<span className="font-medium">{l.name}</span>
													</div>
													<Badge variant="outline">{l.item_count} truyện</Badge>
												</label>
											);
										})}
									</div>
								)}
							</CardContent>
						</Card>
					)}
				</div>

				{/* Right: Live Preview */}
				<div className="lg:col-span-7 xl:col-span-8">
					<Card className="lg:sticky lg:top-20">
						<CardHeader className="pb-3">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<CardTitle className="text-sm">Xem trước trực tiếp</CardTitle>
								<div className="flex items-center gap-2">
									{excludedIds.size > 0 && sourceMode !== "empty" && (
										<Badge variant="outline" className="gap-1">
											<EyeOff className="size-3" aria-hidden="true" />
											Đã ẩn {excludedIds.size}
										</Badge>
									)}
									<Badge variant="secondary">
										{sourceMode === "empty"
											? "Bảng trống"
											: previewLoading
												? "Đang lọc…"
												: `${activeCount} truyện sẽ đưa vào bảng`}
									</Badge>
								</div>
							</div>
							{sourceMode !== "empty" && (
								<p className="text-xs text-muted-foreground">
									Bấm vào ảnh bìa để tạm ẩn khỏi bảng trước khi tạo (có thể khôi
									phục sau).
								</p>
							)}
						</CardHeader>
						<CardContent className="space-y-4">
							{undatedCount > 0 && sourceMode === "filter" && (
								<Alert>
									<AlertTriangle className="size-4" aria-hidden="true" />
									<AlertDescription className="text-xs">
										Có <strong>{undatedCount}</strong> truyện Completed chưa có
										ngày hoàn thành nên không thể khớp bộ lọc theo kỳ thời gian.
									</AlertDescription>
								</Alert>
							)}

							{sourceMode === "empty" ? (
								<div className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
									Bảng trống sẽ được tạo ngay. Sau đó bạn có thể dùng nút{" "}
									<strong>“+ Thêm truyện”</strong> để thêm dần từ thư viện hoặc
									danh sách.
								</div>
							) : previewLoading ? (
								<div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
									{[
										"p1",
										"p2",
										"p3",
										"p4",
										"p5",
										"p6",
										"p7",
										"p8",
										"p9",
										"p10",
									].map((k) => (
										<Skeleton
											key={k}
											className="aspect-[2/3] w-full rounded-lg"
										/>
									))}
								</div>
							) : previewError ? (
								<div className="rounded-lg border border-destructive/40 bg-destructive/5 p-6 text-center text-xs text-destructive">
									{previewError}
								</div>
							) : previewItems.length === 0 ? (
								<div className="space-y-2 rounded-lg border border-dashed border-border p-8 text-center">
									<p className="text-sm font-semibold text-foreground">
										Không có truyện nào khớp điều kiện
									</p>
									<p className="text-xs text-muted-foreground">
										Gợi ý: thử nới khoảng ngày, tick thêm trạng thái đọc
										(Reading / Re-reading), bỏ bớt thẻ loại trừ, hoặc chuyển
										sang “Bảng trống”.
									</p>
								</div>
							) : (
								<ScrollArea className="h-[520px] pr-2">
									<div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-8">
										{previewItems.map((item) => {
											const isExcluded = excludedIds.has(item.manga_id);
											return (
												<Button
													key={item.manga_id}
													type="button"
													variant="ghost"
													aria-pressed={isExcluded}
													data-preview-card={item.manga_id}
													onClick={() => toggleExclude(item.manga_id)}
													className={`group relative h-auto flex-col items-stretch overflow-hidden rounded-lg border p-0 text-left ${
														isExcluded
															? "border-destructive/60 opacity-45"
															: "border-border hover:border-primary"
													}`}
												>
													<div className="aspect-[2/3] w-full overflow-hidden bg-muted">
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
													</div>
													<span className="truncate px-1.5 py-1 text-xs font-medium text-foreground">
														{item.title}
													</span>
													{isExcluded && (
														<span className="absolute right-1 top-1 rounded bg-destructive px-1.5 py-0.5 text-xs font-semibold text-destructive-foreground">
															Đã ẩn
														</span>
													)}
												</Button>
											);
										})}
									</div>
								</ScrollArea>
							)}
						</CardContent>
					</Card>
				</div>
			</div>
		</div>
	);
};

export default TierlistNewPage;
