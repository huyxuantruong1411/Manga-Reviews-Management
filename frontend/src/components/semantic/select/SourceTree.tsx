import {
	ChevronDown,
	ChevronRight,
	FolderOpen,
	Search,
	SlidersHorizontal,
	X,
} from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { semanticApi } from "@/api/semantic";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import type {
	ChapterRuleMode,
	MangaSelectionDraft,
	PageRuleMode,
	SampleDraft,
} from "@/lib/semanticSpec";
import type {
	ChapterListItem,
	MangaListItem,
	PageSetDTO,
} from "@/types/semantic";

interface SourceTreeProps {
	mangaDrafts: Record<string, MangaSelectionDraft>;
	focusedMangaId: string | null;
	focusedChapterId: string | null;
	pinnedManga?: MangaListItem | null;
	autoExpandMangaId?: string | null;
	includeReview: boolean;
	sample: SampleDraft;
	selectedPageSetIds: string[];
	pageSets: PageSetDTO[];
	onToggleManga: (manga: MangaListItem, checked: boolean) => void;
	onUpdateMangaDraft: (
		mangaId: string,
		updater: (prev: MangaSelectionDraft) => MangaSelectionDraft,
	) => void;
	onFocusManga: (manga: MangaListItem, chapterId?: string | null) => void;
	onIncludeReviewChange: (checked: boolean) => void;
	onSampleChange: (sample: SampleDraft) => void;
	onTogglePageSet: (setId: string, checked: boolean) => void;
}

export const SourceTree: React.FC<SourceTreeProps> = ({
	mangaDrafts,
	focusedMangaId,
	focusedChapterId,
	pinnedManga = null,
	autoExpandMangaId = null,
	includeReview,
	sample,
	selectedPageSetIds,
	pageSets,
	onToggleManga,
	onUpdateMangaDraft,
	onFocusManga,
	onIncludeReviewChange,
	onSampleChange,
	onTogglePageSet,
}) => {
	const autoExpandedRef = useRef<string | null>(null);
	const [searchQuery, setSearchQuery] = useState("");
	const [onlyChecked, setOnlyChecked] = useState(false);
	const [mangas, setMangas] = useState<MangaListItem[]>([]);
	const [totalMangas, setTotalMangas] = useState(0);
	const [loadingMangas, setLoadingMangas] = useState(false);
	const [expandedMangas, setExpandedMangas] = useState<Record<string, boolean>>(
		{},
	);
	const [chaptersByManga, setChaptersByManga] = useState<
		Record<string, ChapterListItem[]>
	>({});

	const checkedCount = Object.keys(mangaDrafts).length;

	const displayedMangas = useMemo(() => {
		const base =
			!searchQuery.trim() &&
			pinnedManga &&
			!mangas.some((m) => m.id === pinnedManga.id)
				? [pinnedManga, ...mangas]
				: mangas;
		if (onlyChecked) {
			return base.filter((m) => Boolean(mangaDrafts[m.id]));
		}
		return base;
	}, [searchQuery, pinnedManga, mangas, onlyChecked, mangaDrafts]);

	useEffect(() => {
		if (
			!autoExpandMangaId ||
			pinnedManga?.id !== autoExpandMangaId ||
			autoExpandedRef.current === autoExpandMangaId
		) {
			return;
		}
		autoExpandedRef.current = autoExpandMangaId;
		setExpandedMangas((prev) => ({ ...prev, [autoExpandMangaId]: true }));
		if (chaptersByManga[autoExpandMangaId]) return;
		let cancelled = false;
		semanticApi
			.listMangaChapters(autoExpandMangaId)
			.then((chaps) => {
				if (!cancelled) {
					setChaptersByManga((prev) => ({
						...prev,
						[autoExpandMangaId]: chaps,
					}));
				}
			})
			.catch(() => {
				if (!cancelled) {
					setChaptersByManga((prev) => ({ ...prev, [autoExpandMangaId]: [] }));
				}
			});
		return () => {
			cancelled = true;
		};
	}, [autoExpandMangaId, pinnedManga, chaptersByManga]);

	useEffect(() => {
		let cancelled = false;
		const timer = setTimeout(() => {
			setLoadingMangas(true);
			semanticApi
				.listMangas(searchQuery.trim(), 80)
				.then((res) => {
					if (!cancelled) {
						setMangas(res.items);
						setTotalMangas(res.total);
					}
				})
				.catch(() => {
					if (!cancelled) {
						setMangas([]);
						setTotalMangas(0);
					}
				})
				.finally(() => {
					if (!cancelled) setLoadingMangas(false);
				});
		}, 180);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [searchQuery]);

	const handleExpand = async (manga: MangaListItem) => {
		const isOpen = Boolean(expandedMangas[manga.id]);
		setExpandedMangas((prev) => ({ ...prev, [manga.id]: !isOpen }));
		onFocusManga(manga, null);
		if (!isOpen && !chaptersByManga[manga.id]) {
			try {
				const chaps = await semanticApi.listMangaChapters(manga.id);
				setChaptersByManga((prev) => ({ ...prev, [manga.id]: chaps }));
			} catch {
				setChaptersByManga((prev) => ({ ...prev, [manga.id]: [] }));
			}
		}
	};

	const focusedDraft = focusedMangaId ? mangaDrafts[focusedMangaId] : undefined;

	return (
		<div className="space-y-4">
			<Card>
				<CardHeader className="pb-3">
					<CardTitle className="flex items-center gap-2 text-sm">
						<FolderOpen className="h-4 w-4" aria-hidden="true" />
						<span>Nguồn chọn (Manga &amp; Chương)</span>
					</CardTitle>
				</CardHeader>
				<CardContent className="space-y-3">
					<div className="relative">
						<Search
							className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground"
							aria-hidden="true"
						/>
						<Input
							value={searchQuery}
							onChange={(e) => setSearchQuery(e.target.value)}
							placeholder="Tìm tên bộ truyện…"
							className="pl-8 pr-8"
							aria-label="Tìm manga trong cây nguồn"
						/>
						{searchQuery.length > 0 && (
							<button
								type="button"
								onClick={() => setSearchQuery("")}
								aria-label="Xóa từ khóa cây nguồn"
								className="absolute right-1.5 top-1.5 inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
							>
								<X className="h-3.5 w-3.5" aria-hidden="true" />
							</button>
						)}
					</div>

					<div className="flex items-center justify-between gap-2 text-[11px]">
						<div className="inline-flex items-center gap-1">
							<button
								type="button"
								aria-pressed={!onlyChecked}
								onClick={() => setOnlyChecked(false)}
								className={`rounded-full border px-2 py-0.5 transition-colors cursor-pointer ${
									!onlyChecked
										? "border-brand-orange bg-brand-orange/15 font-semibold text-foreground"
										: "border-border text-muted-foreground hover:text-foreground"
								}`}
							>
								Tất cả
							</button>
							<button
								type="button"
								aria-pressed={onlyChecked}
								onClick={() => setOnlyChecked(true)}
								className={`rounded-full border px-2 py-0.5 transition-colors cursor-pointer ${
									onlyChecked
										? "border-brand-orange bg-brand-orange/15 font-semibold text-foreground"
										: "border-border text-muted-foreground hover:text-foreground"
								}`}
							>
								Đã chọn ({checkedCount})
							</button>
						</div>
						{totalMangas > 0 && (
							<span className="tabular-nums text-muted-foreground">
								{displayedMangas.length}/{totalMangas.toLocaleString()}
							</span>
						)}
					</div>

					<ScrollArea className="h-[clamp(280px,48dvh,500px)] rounded-md border border-border">
						{loadingMangas && displayedMangas.length === 0 ? (
							<p className="p-3 text-xs text-muted-foreground">
								Đang tải danh sách bộ truyện…
							</p>
						) : displayedMangas.length === 0 ? (
							<p className="p-3 text-xs text-muted-foreground">
								{onlyChecked
									? "Chưa tick chọn bộ manga nào."
									: "Không tìm thấy bộ manga phù hợp."}
							</p>
						) : (
							<ul className="space-y-1 p-2 pr-3">
								{displayedMangas.map((manga) => {
									const isChecked = Boolean(mangaDrafts[manga.id]);
									const isFocused = focusedMangaId === manga.id;
									const isOpen = Boolean(expandedMangas[manga.id]);
									const chapters = chaptersByManga[manga.id] ?? [];
									const draft = mangaDrafts[manga.id];

									return (
										<li key={manga.id} className="space-y-1">
											<div
												className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-xs ${
													isFocused
														? "bg-muted font-semibold"
														: "hover:bg-muted/60"
												}`}
											>
												<Checkbox
													aria-label={`Chọn bộ ${manga.title}`}
													checked={isChecked}
													onCheckedChange={(checked) =>
														onToggleManga(manga, checked === true)
													}
												/>
												<button
													type="button"
													onClick={() => void handleExpand(manga)}
													className="flex flex-1 min-w-0 items-center justify-between gap-1 text-left"
												>
													<span className="truncate">{manga.title}</span>
													{isOpen ? (
														<ChevronDown
															className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
															aria-hidden="true"
														/>
													) : (
														<ChevronRight
															className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
															aria-hidden="true"
														/>
													)}
												</button>
											</div>

											{isOpen && (
												<ul className="ml-6 space-y-0.5 border-l border-border pl-2">
													{chapters.length === 0 ? (
														<li className="py-1 text-[11px] text-muted-foreground">
															Chưa có chương nào
														</li>
													) : (
														chapters.map((ch) => {
															const chapChecked = Boolean(
																draft &&
																	(draft.chapterMode === "all" ||
																		(draft.chapterMode === "ids" &&
																			draft.chapterIds.includes(ch.id))),
															);
															return (
																<li
																	key={ch.id}
																	className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-[11px] ${
																		focusedChapterId === ch.id
																			? "bg-muted font-medium"
																			: "hover:bg-muted/50"
																	}`}
																>
																	<Checkbox
																		aria-label={`Chọn chương ${ch.chapter_number}`}
																		checked={chapChecked}
																		onCheckedChange={(checked) => {
																			if (!isChecked) {
																				onToggleManga(manga, true);
																			}
																			onUpdateMangaDraft(manga.id, (prev) => {
																				const nextIds = new Set(
																					prev.chapterIds,
																				);
																				if (checked === true) {
																					nextIds.add(ch.id);
																				} else {
																					nextIds.delete(ch.id);
																				}
																				return {
																					...prev,
																					chapterMode: "ids",
																					chapterIds: Array.from(nextIds),
																				};
																			});
																		}}
																	/>
																	<button
																		type="button"
																		onClick={() => onFocusManga(manga, ch.id)}
																		className="flex-1 truncate text-left"
																	>
																		Ch. {ch.chapter_number}
																		{ch.language ? ` [${ch.language}]` : ""}
																	</button>
																</li>
															);
														})
													)}
												</ul>
											)}
										</li>
									);
								})}
							</ul>
						)}
					</ScrollArea>

					{focusedDraft && (
						<div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3 text-xs">
							<div className="flex items-center justify-between gap-2">
								<span className="font-semibold flex items-center gap-1.5">
									<SlidersHorizontal
										className="h-3.5 w-3.5"
										aria-hidden="true"
									/>
									Quy tắc bộ đang xem
								</span>
								<Badge variant="outline" className="truncate max-w-36">
									{focusedDraft.title}
								</Badge>
							</div>

							<div className="space-y-1.5">
								<label
									htmlFor="sel-chapter-mode"
									className="text-muted-foreground"
								>
									Chế độ chọn chương
								</label>
								<Select
									value={focusedDraft.chapterMode}
									onValueChange={(val) =>
										onUpdateMangaDraft(focusedDraft.mangaId, (prev) => ({
											...prev,
											chapterMode: val as ChapterRuleMode,
										}))
									}
								>
									<SelectTrigger
										id="sel-chapter-mode"
										className="w-full min-w-0"
									>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="all">Tất cả chương</SelectItem>
										<SelectItem value="ids">Chương tick trên cây</SelectItem>
										<SelectItem value="range">Khoảng số chương</SelectItem>
										<SelectItem value="numbers">Danh sách số chương</SelectItem>
										<SelectItem value="volumes">Theo tập (Volumes)</SelectItem>
										<SelectItem value="language">Theo ngôn ngữ</SelectItem>
										<SelectItem value="group">Theo nhóm dịch</SelectItem>
									</SelectContent>
								</Select>

								{focusedDraft.chapterMode === "range" && (
									<div className="grid grid-cols-2 gap-2 pt-1">
										<Input
											type="number"
											aria-label="Từ chương"
											value={focusedDraft.chapterRangeFrom}
											onChange={(e) =>
												onUpdateMangaDraft(focusedDraft.mangaId, (prev) => ({
													...prev,
													chapterRangeFrom: Number(e.target.value) || 0,
												}))
											}
										/>
										<Input
											type="number"
											aria-label="Đến chương"
											value={focusedDraft.chapterRangeTo}
											onChange={(e) =>
												onUpdateMangaDraft(focusedDraft.mangaId, (prev) => ({
													...prev,
													chapterRangeTo: Number(e.target.value) || 0,
												}))
											}
										/>
									</div>
								)}

								{(focusedDraft.chapterMode === "numbers" ||
									focusedDraft.chapterMode === "volumes" ||
									focusedDraft.chapterMode === "language" ||
									focusedDraft.chapterMode === "group") && (
									<Input
										aria-label="Giá trị lọc chương"
										placeholder="VD: 1, 2, 10 hoặc en, vi"
										value={focusedDraft.chapterTextList}
										onChange={(e) =>
											onUpdateMangaDraft(focusedDraft.mangaId, (prev) => ({
												...prev,
												chapterTextList: e.target.value,
											}))
										}
									/>
								)}
							</div>

							<div className="space-y-1.5">
								<label
									htmlFor="sel-page-mode"
									className="text-muted-foreground"
								>
									Chế độ chọn trang trong chương
								</label>
								<Select
									value={focusedDraft.pageMode}
									onValueChange={(val) =>
										onUpdateMangaDraft(focusedDraft.mangaId, (prev) => ({
											...prev,
											pageMode: val as PageRuleMode,
										}))
									}
								>
									<SelectTrigger id="sel-page-mode" className="w-full min-w-0">
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="all">Tất cả trang</SelectItem>
										<SelectItem value="first_n">N trang đầu</SelectItem>
										<SelectItem value="last_n">N trang cuối</SelectItem>
										<SelectItem value="every_nth">Mỗi trang thứ N</SelectItem>
										<SelectItem value="random">Ngẫu nhiên (Seed)</SelectItem>
										<SelectItem value="numbers">Danh sách số trang</SelectItem>
										<SelectItem value="ranges">
											Khoảng trang (VD 2-8)
										</SelectItem>
									</SelectContent>
								</Select>

								{(focusedDraft.pageMode === "first_n" ||
									focusedDraft.pageMode === "last_n" ||
									focusedDraft.pageMode === "every_nth" ||
									focusedDraft.pageMode === "random") && (
									<div className="grid grid-cols-2 gap-2 pt-1">
										<Input
											type="number"
											min={1}
											aria-label="Số N trang"
											value={focusedDraft.pageN}
											onChange={(e) =>
												onUpdateMangaDraft(focusedDraft.mangaId, (prev) => ({
													...prev,
													pageN: Math.max(1, Number(e.target.value) || 1),
												}))
											}
										/>
										{focusedDraft.pageMode === "random" && (
											<Input
												type="number"
												aria-label="Seed ngẫu nhiên"
												value={focusedDraft.pageSeed}
												onChange={(e) =>
													onUpdateMangaDraft(focusedDraft.mangaId, (prev) => ({
														...prev,
														pageSeed: Number(e.target.value) || 0,
													}))
												}
											/>
										)}
										{focusedDraft.pageMode === "every_nth" && (
											<Input
												type="number"
												min={0}
												aria-label="Độ lệch offset"
												value={focusedDraft.pageOffset}
												onChange={(e) =>
													onUpdateMangaDraft(focusedDraft.mangaId, (prev) => ({
														...prev,
														pageOffset: Math.max(
															0,
															Number(e.target.value) || 0,
														),
													}))
												}
											/>
										)}
									</div>
								)}

								{(focusedDraft.pageMode === "numbers" ||
									focusedDraft.pageMode === "ranges") && (
									<Input
										aria-label="Số hoặc khoảng trang"
										placeholder={
											focusedDraft.pageMode === "ranges"
												? "VD: 2-8, 12-15"
												: "VD: 1, 3, 5"
										}
										value={focusedDraft.pageTextList}
										onChange={(e) =>
											onUpdateMangaDraft(focusedDraft.mangaId, (prev) => ({
												...prev,
												pageTextList: e.target.value,
											}))
										}
									/>
								)}
							</div>

							<div className="flex items-center gap-2 pt-1">
								<Checkbox
									id={`ex-dup-${focusedDraft.mangaId}`}
									checked={focusedDraft.excludeDuplicates}
									onCheckedChange={(checked) =>
										onUpdateMangaDraft(focusedDraft.mangaId, (prev) => ({
											...prev,
											excludeDuplicates: checked === true,
										}))
									}
								/>
								<label
									htmlFor={`ex-dup-${focusedDraft.mangaId}`}
									className="cursor-pointer"
								>
									Loại trang trùng cross-chapter
								</label>
							</div>
						</div>
					)}

					<Separator />

					<div className="space-y-2.5 text-xs">
						<div className="flex items-center gap-2">
							<Checkbox
								id="sel-include-review"
								checked={includeReview}
								onCheckedChange={(checked) =>
									onIncludeReviewChange(checked === true)
								}
							/>
							<label
								htmlFor="sel-include-review"
								className="cursor-pointer font-medium"
							>
								Bao gồm trang Cần duyệt (REVIEW)
							</label>
						</div>

						<div className="flex items-center gap-2">
							<Checkbox
								id="sel-sample-enable"
								checked={sample.enabled}
								onCheckedChange={(checked) =>
									onSampleChange({ ...sample, enabled: checked === true })
								}
							/>
							<label htmlFor="sel-sample-enable" className="cursor-pointer">
								Lấy mẫu phân tầng (Seed tất định)
							</label>
						</div>

						{sample.enabled && (
							<div className="grid grid-cols-3 gap-2">
								<Select
									value={sample.per}
									onValueChange={(val) =>
										onSampleChange({
											...sample,
											per: val as SampleDraft["per"],
										})
									}
								>
									<SelectTrigger
										aria-label="Phạm vi mẫu"
										className="w-full min-w-0"
									>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="manga">Mỗi manga</SelectItem>
										<SelectItem value="chapter">Mỗi chương</SelectItem>
										<SelectItem value="all">Toàn bộ</SelectItem>
									</SelectContent>
								</Select>
								<Input
									type="number"
									min={1}
									aria-label="Số lượng mẫu"
									value={sample.n}
									onChange={(e) =>
										onSampleChange({
											...sample,
											n: Math.max(1, Number(e.target.value) || 1),
										})
									}
								/>
								<Input
									type="number"
									aria-label="Seed lấy mẫu"
									value={sample.seed}
									onChange={(e) =>
										onSampleChange({
											...sample,
											seed: Number(e.target.value) || 0,
										})
									}
								/>
							</div>
						)}
					</div>

					{pageSets.length > 0 && (
						<>
							<Separator />
							<div className="space-y-1.5 text-xs">
								<div className="font-semibold">Gộp thêm tập trang đã lưu</div>
								<div className="space-y-1 max-h-28 overflow-y-auto">
									{pageSets.map((ps) => (
										<div key={ps.set_id} className="flex items-center gap-2">
											<Checkbox
												id={`tree-ps-${ps.set_id}`}
												checked={selectedPageSetIds.includes(ps.set_id)}
												onCheckedChange={(checked) =>
													onTogglePageSet(ps.set_id, checked === true)
												}
											/>
											<label
												htmlFor={`tree-ps-${ps.set_id}`}
												className="truncate cursor-pointer"
											>
												{ps.name} ({ps.counts.selectable ?? 0})
											</label>
										</div>
									))}
								</div>
							</div>
						</>
					)}
				</CardContent>
			</Card>
		</div>
	);
};
