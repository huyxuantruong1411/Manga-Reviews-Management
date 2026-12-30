import {
	Check,
	Copy,
	FileUp,
	Filter,
	Search,
	Upload,
	Users,
} from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
import client, { apiErrorMessage } from "@/api/client";
import {
	addMangaListItems,
	addMangaListItemsFromFilter,
	getMangaList,
	resolveMangaListInputs,
} from "@/api/mangaLists";
import { previewTierboardPool } from "@/api/tierboards";
import { BlurredCover } from "@/components/ui/BlurredCover";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useAlert } from "@/hooks/useAlert";
import { useMangaBlur } from "@/hooks/useMangaBlur";
import { createDefaultPoolFilter } from "@/lib/periodRange";
import type {
	MangaListResolveResponse,
	MangaListSummary,
} from "@/types/mangaList";
import type { PoolFilter } from "@/types/tierboard";
import { PoolFilterFields } from "./PoolFilterFields";
import type { TagOption } from "./TriStateTagPicker";

interface SearchMangaItem {
	_id: string;
	title: string;
	cover_url?: string | null;
	cover_censored?: boolean;
	content_rating?: string;
	tag_ids?: string[];
	year?: string;
}

interface AddMangaToListDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	listId: string;
	existingMangaIds: Set<string>;
	tags: TagOption[];
	allLists: MangaListSummary[];
	onAdded: () => void;
}

export const AddMangaToListDialog: React.FC<AddMangaToListDialogProps> = ({
	open,
	onOpenChange,
	listId,
	existingMangaIds,
	tags,
	allLists,
	onAdded,
}) => {
	const { showToast } = useAlert();
	const { shouldBlur } = useMangaBlur();

	const [tab, setTab] = useState("search");
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState("");

	// Tab 1: Library search
	const [searchQuery, setSearchQuery] = useState("");
	const [searchResults, setSearchResults] = useState<SearchMangaItem[]>([]);
	const [searchLoading, setSearchLoading] = useState(false);
	const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

	// Tab 2: From filter
	const [poolFilter, setPoolFilter] = useState<PoolFilter>(() =>
		createDefaultPoolFilter("this_year"),
	);
	const [previewCount, setPreviewCount] = useState<number | null>(null);
	const [previewLoading, setPreviewLoading] = useState(false);

	// Tab 3: Import (paste / file / other lists)
	const [pasteText, setPasteText] = useState("");
	const [resolveResult, setResolveResult] =
		useState<MangaListResolveResponse | null>(null);
	const [resolving, setResolving] = useState(false);
	const [checkedMatchedIds, setCheckedMatchedIds] = useState<Set<string>>(
		new Set(),
	);
	const [ambiguousChoices, setAmbiguousChoices] = useState<
		Record<string, string>
	>({});
	const [copyListIds, setCopyListIds] = useState<Set<string>>(new Set());

	const otherLists = useMemo(
		() => allLists.filter((l) => l._id !== listId),
		[allLists, listId],
	);

	// Reset state on close
	useEffect(() => {
		if (!open) {
			setError("");
			setSelectedIds(new Set());
			setResolveResult(null);
			setAmbiguousChoices({});
			setCheckedMatchedIds(new Set());
			setCopyListIds(new Set());
		}
	}, [open]);

	// Debounced library search
	useEffect(() => {
		if (!open || tab !== "search") return;
		const controller = new AbortController();
		const timer = window.setTimeout(() => {
			setSearchLoading(true);
			client
				.get<{ items: SearchMangaItem[] }>("/api/manga/", {
					params: { search: searchQuery.trim() || undefined, limit: 30 },
					signal: controller.signal,
				})
				.then((res) => setSearchResults(res.data.items || []))
				.catch(() => {})
				.finally(() => {
					if (!controller.signal.aborted) setSearchLoading(false);
				});
		}, 250);
		return () => {
			window.clearTimeout(timer);
			controller.abort();
		};
	}, [open, tab, searchQuery]);

	// Debounced pool preview
	useEffect(() => {
		if (!open || tab !== "filter") return;
		const controller = new AbortController();
		const timer = window.setTimeout(() => {
			setPreviewLoading(true);
			previewTierboardPool(poolFilter, controller.signal)
				.then((res) => setPreviewCount(res.total))
				.catch(() => {
					if (!controller.signal.aborted) setPreviewCount(null);
				})
				.finally(() => {
					if (!controller.signal.aborted) setPreviewLoading(false);
				});
		}, 300);
		return () => {
			window.clearTimeout(timer);
			controller.abort();
		};
	}, [open, tab, poolFilter]);

	const toggleSelect = (id: string) => {
		if (existingMangaIds.has(id)) return;
		setSelectedIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	const handleAddSelected = async () => {
		if (selectedIds.size === 0) return;
		setSubmitting(true);
		setError("");
		try {
			const res = await addMangaListItems(
				listId,
				Array.from(selectedIds),
				"manual",
			);
			showToast(`Đã thêm ${res.added} truyện vào danh sách.`, "success");
			onAdded();
			onOpenChange(false);
		} catch (err) {
			setError(apiErrorMessage(err, "Không thêm được truyện."));
		} finally {
			setSubmitting(false);
		}
	};

	const handleAddFromFilter = async () => {
		setSubmitting(true);
		setError("");
		try {
			const res = await addMangaListItemsFromFilter(listId, {
				pool_filter: poolFilter,
			});
			showToast(
				`Đã thêm ${res.added} truyện${res.skipped_duplicates > 0 ? ` (bỏ qua ${res.skipped_duplicates} trùng)` : ""}.`,
				"success",
			);
			onAdded();
			onOpenChange(false);
		} catch (err) {
			setError(apiErrorMessage(err, "Không thêm được theo bộ lọc."));
		} finally {
			setSubmitting(false);
		}
	};

	const handleResolveLines = async () => {
		if (!pasteText.trim()) return;
		setResolving(true);
		setError("");
		try {
			const res = await resolveMangaListInputs({
				text: pasteText,
				format: "lines",
			});
			setResolveResult(res);
			setCheckedMatchedIds(
				new Set(
					res.matched
						.map((m) => m.manga_id)
						.filter((id) => !existingMangaIds.has(id)),
				),
			);
			setAmbiguousChoices({});
		} catch (err) {
			setError(apiErrorMessage(err, "Không phân tích được văn bản nhập."));
		} finally {
			setResolving(false);
		}
	};

	const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		if (!file) return;
		setResolving(true);
		setError("");
		try {
			const content = await file.text();
			const format = file.name.toLowerCase().endsWith(".csv") ? "csv" : "json";
			const res = await resolveMangaListInputs({ content, format });
			setResolveResult(res);
			setCheckedMatchedIds(
				new Set(
					res.matched
						.map((m) => m.manga_id)
						.filter((id) => !existingMangaIds.has(id)),
				),
			);
			setAmbiguousChoices({});
		} catch (err) {
			setError(apiErrorMessage(err, "Không đọc được file nhập."));
		} finally {
			setResolving(false);
			e.target.value = "";
		}
	};

	const handleConfirmImport = async () => {
		setSubmitting(true);
		setError("");
		try {
			const idsToAdd = new Set<string>(checkedMatchedIds);
			for (const chosenId of Object.values(ambiguousChoices)) {
				if (chosenId) idsToAdd.add(chosenId);
			}
			for (const srcListId of copyListIds) {
				const detail = await getMangaList(srcListId);
				for (const item of detail.items) {
					if (!existingMangaIds.has(item.manga_id)) {
						idsToAdd.add(item.manga_id);
					}
				}
			}
			if (idsToAdd.size === 0) {
				setError("Chưa chọn truyện nào để thêm.");
				setSubmitting(false);
				return;
			}
			const source = copyListIds.size > 0 ? "list" : "paste";
			const res = await addMangaListItems(listId, Array.from(idsToAdd), source);
			showToast(
				`Đã thêm ${res.added} truyện${res.skipped_duplicates > 0 ? ` (bỏ qua ${res.skipped_duplicates} trùng)` : ""}.`,
				"success",
			);
			onAdded();
			onOpenChange(false);
		} catch (err) {
			setError(apiErrorMessage(err, "Không nhập được danh sách."));
		} finally {
			setSubmitting(false);
		}
	};

	const copyNotFound = async () => {
		if (!resolveResult?.not_found.length) return;
		await navigator.clipboard.writeText(resolveResult.not_found.join("\n"));
		showToast("Đã sao chép danh sách chưa tìm thấy.", "success");
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="flex max-h-[88vh] flex-col sm:max-w-3xl">
				<DialogHeader>
					<DialogTitle>Thêm truyện vào danh sách</DialogTitle>
					<DialogDescription>
						Chọn từ thư viện, theo bộ lọc thời gian/thể loại, hoặc nhập từ văn
						bản / file / danh sách khác.
					</DialogDescription>
				</DialogHeader>

				<Tabs
					value={tab}
					onValueChange={setTab}
					className="flex min-h-0 flex-1 flex-col"
				>
					<TabsList className="grid w-full grid-cols-3">
						<TabsTrigger value="search" className="gap-1.5 text-xs">
							<Search className="size-3.5" aria-hidden="true" />
							Tìm thư viện
						</TabsTrigger>
						<TabsTrigger value="filter" className="gap-1.5 text-xs">
							<Filter className="size-3.5" aria-hidden="true" />
							Từ bộ lọc
						</TabsTrigger>
						<TabsTrigger value="import" className="gap-1.5 text-xs">
							<Upload className="size-3.5" aria-hidden="true" />
							Nhập / File
						</TabsTrigger>
					</TabsList>

					{/* Tab 1: Library Search */}
					<TabsContent
						value="search"
						className="mt-3 flex min-h-0 flex-1 flex-col gap-3"
					>
						<div className="relative">
							<Search
								className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground"
								aria-hidden="true"
							/>
							<Input
								value={searchQuery}
								onChange={(e) => setSearchQuery(e.target.value)}
								placeholder="Nhập tên truyện, tác giả..."
								className="pl-8"
							/>
						</div>
						<ScrollArea className="h-80 rounded-lg border border-border p-2">
							{searchLoading ? (
								<div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
									{Array.from({ length: 6 }).map((_, idx) => (
										<Skeleton key={idx} className="h-16 w-full rounded-lg" />
									))}
								</div>
							) : searchResults.length === 0 ? (
								<p className="py-10 text-center text-xs text-muted-foreground">
									Không tìm thấy truyện phù hợp.
								</p>
							) : (
								<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
									{searchResults.map((m) => {
										const alreadyIn = existingMangaIds.has(m._id);
										const isChecked = alreadyIn || selectedIds.has(m._id);
										return (
											<Button
												key={m._id}
												type="button"
												variant={
													isChecked && !alreadyIn ? "secondary" : "outline"
												}
												disabled={alreadyIn}
												onClick={() => toggleSelect(m._id)}
												className="h-auto justify-start gap-2.5 p-2 text-left"
											>
												<div className="h-12 w-9 shrink-0 overflow-hidden rounded bg-muted">
													{m.cover_url ? (
														<BlurredCover
															src={m.cover_url}
															alt={m.title}
															className="h-full w-full object-cover"
															censored={m.cover_censored}
															contentRating={m.content_rating}
															shouldBlur={
																Boolean(m.cover_censored) || shouldBlur(m)
															}
														/>
													) : null}
												</div>
												<div className="min-w-0 flex-1">
													<p className="truncate text-xs font-semibold">
														{m.title}
													</p>
													<p className="text-xs text-muted-foreground">
														{alreadyIn
															? "Đã có trong danh sách"
															: m.year || "—"}
													</p>
												</div>
												{isChecked && (
													<Check
														className="size-4 shrink-0 text-primary"
														aria-hidden="true"
													/>
												)}
											</Button>
										);
									})}
								</div>
							)}
						</ScrollArea>
					</TabsContent>

					{/* Tab 2: From Filter */}
					<TabsContent value="filter" className="mt-3 min-h-0 flex-1">
						<ScrollArea className="h-96 pr-3">
							<div className="space-y-4">
								<div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
									<span>Kết quả khớp bộ lọc hiện tại</span>
									<Badge variant="secondary">
										{previewLoading
											? "Đang tính…"
											: `${previewCount ?? 0} truyện`}
									</Badge>
								</div>
								<PoolFilterFields
									value={poolFilter}
									onChange={setPoolFilter}
									tags={tags}
									lists={allLists}
								/>
							</div>
						</ScrollArea>
					</TabsContent>

					{/* Tab 3: Import */}
					<TabsContent value="import" className="mt-3 min-h-0 flex-1">
						<ScrollArea className="h-96 pr-3">
							<div className="space-y-4">
								{otherLists.length > 0 && (
									<div className="space-y-2">
										<Label className="flex items-center gap-1.5 text-xs font-semibold">
											<Users className="size-3.5" aria-hidden="true" />
											Gộp từ danh sách khác
										</Label>
										<div className="flex flex-wrap gap-1.5">
											{otherLists.map((l) => {
												const active = copyListIds.has(l._id);
												return (
													<Button
														key={l._id}
														type="button"
														size="xs"
														variant={active ? "default" : "outline"}
														onClick={() =>
															setCopyListIds((prev) => {
																const next = new Set(prev);
																if (next.has(l._id)) next.delete(l._id);
																else next.add(l._id);
																return next;
															})
														}
													>
														{l.name} ({l.item_count})
													</Button>
												);
											})}
										</div>
									</div>
								)}

								<div className="space-y-2">
									<div className="flex flex-wrap items-center justify-between gap-2">
										<Label
											htmlFor="imp-paste"
											className="text-xs font-semibold"
										>
											Dán danh sách (mỗi dòng: tên truyện, /manga/id, MangaDex
											URL/UUID)
										</Label>
										<label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium hover:bg-accent">
											<FileUp className="size-3.5" aria-hidden="true" />
											Chọn file JSON/CSV
											<Input
												type="file"
												accept=".json,.csv,application/json,text/csv"
												onChange={handleFileUpload}
												className="hidden"
											/>
										</label>
									</div>
									<Textarea
										id="imp-paste"
										rows={4}
										value={pasteText}
										onChange={(e) => setPasteText(e.target.value)}
										placeholder="https://mangadex.org/title/...\nFrieren\nVagabond"
									/>
									<Button
										type="button"
										size="sm"
										variant="secondary"
										disabled={!pasteText.trim() || resolving}
										onClick={handleResolveLines}
									>
										{resolving ? "Đang đối chiếu…" : "Xem trước đối chiếu"}
									</Button>
								</div>

								{resolveResult && (
									<div className="space-y-3 rounded-lg border border-border p-3 text-xs">
										<div className="space-y-1.5">
											<p className="font-semibold text-emerald-700 dark:text-emerald-400">
												Đã khớp ({resolveResult.matched.length})
											</p>
											{resolveResult.matched.length === 0 ? (
												<p className="text-muted-foreground">
													Không có mục nào.
												</p>
											) : (
												<div className="space-y-1">
													{resolveResult.matched.map((item) => {
														const alreadyIn = existingMangaIds.has(
															item.manga_id,
														);
														const checked =
															!alreadyIn &&
															checkedMatchedIds.has(item.manga_id);
														return (
															<label
																key={item.manga_id}
																className="flex items-center gap-2 rounded px-1.5 py-1 hover:bg-muted/50"
															>
																<Checkbox
																	disabled={alreadyIn}
																	checked={checked}
																	onCheckedChange={() => {
																		setCheckedMatchedIds((prev) => {
																			const next = new Set(prev);
																			if (next.has(item.manga_id))
																				next.delete(item.manga_id);
																			else next.add(item.manga_id);
																			return next;
																		});
																	}}
																/>
																<span className="flex-1 truncate font-medium">
																	{item.title}
																</span>
																{alreadyIn && (
																	<Badge variant="outline">Đã có</Badge>
																)}
															</label>
														);
													})}
												</div>
											)}
										</div>

										{resolveResult.duplicate_inputs.length > 0 && (
											<div className="space-y-1">
												<p className="font-semibold text-muted-foreground">
													Trùng trong dữ liệu nhập (
													{resolveResult.duplicate_inputs.length})
												</p>
												<p className="text-muted-foreground">
													{resolveResult.duplicate_inputs.join(", ")}
												</p>
											</div>
										)}

										{resolveResult.ambiguous.length > 0 && (
											<div className="space-y-2">
												<p className="font-semibold text-amber-700 dark:text-amber-400">
													Mơ hồ — cần bạn chọn ({resolveResult.ambiguous.length}
													)
												</p>
												{resolveResult.ambiguous.map((entry) => (
													<div
														key={entry.raw}
														className="space-y-1.5 rounded border border-amber-500/30 bg-amber-500/5 p-2"
													>
														<p className="font-medium">“{entry.raw}”</p>
														<div className="flex flex-wrap gap-1.5">
															{entry.candidates.map((cand) => {
																const selected =
																	ambiguousChoices[entry.raw] === cand.manga_id;
																return (
																	<Button
																		key={cand.manga_id}
																		type="button"
																		size="xs"
																		variant={selected ? "default" : "outline"}
																		onClick={() =>
																			setAmbiguousChoices((prev) => ({
																				...prev,
																				[entry.raw]: selected
																					? ""
																					: cand.manga_id,
																			}))
																		}
																	>
																		{cand.title}
																	</Button>
																);
															})}
														</div>
													</div>
												))}
											</div>
										)}

										{resolveResult.not_found.length > 0 && (
											<div className="space-y-1.5">
												<div className="flex items-center justify-between">
													<p className="font-semibold text-destructive">
														Không tìm thấy ({resolveResult.not_found.length})
													</p>
													<Button
														type="button"
														size="xs"
														variant="outline"
														onClick={copyNotFound}
													>
														<Copy className="mr-1 size-3" aria-hidden="true" />
														Sao chép
													</Button>
												</div>
												<ul className="list-inside list-disc text-muted-foreground">
													{resolveResult.not_found.map((line) => (
														<li key={line}>{line}</li>
													))}
												</ul>
											</div>
										)}
									</div>
								)}
							</div>
						</ScrollArea>
					</TabsContent>
				</Tabs>

				{error && (
					<p className="text-xs text-destructive" role="alert">
						{error}
					</p>
				)}

				<DialogFooter>
					<Button
						type="button"
						variant="outline"
						onClick={() => onOpenChange(false)}
					>
						Hủy
					</Button>
					{tab === "search" && (
						<Button
							type="button"
							disabled={selectedIds.size === 0 || submitting}
							onClick={handleAddSelected}
						>
							{submitting
								? "Đang thêm…"
								: `Thêm ${selectedIds.size} truyện đã chọn`}
						</Button>
					)}
					{tab === "filter" && (
						<Button
							type="button"
							disabled={!previewCount || submitting}
							onClick={handleAddFromFilter}
						>
							{submitting
								? "Đang thêm…"
								: `Thêm ${previewCount ?? 0} truyện từ bộ lọc`}
						</Button>
					)}
					{tab === "import" && (
						<Button
							type="button"
							disabled={submitting}
							onClick={handleConfirmImport}
						>
							{submitting ? "Đang nhập…" : "Xác nhận thêm"}
						</Button>
					)}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
