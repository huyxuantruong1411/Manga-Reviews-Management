import { Check, Copy, FileUp, Search, Upload, Users } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import client, { apiErrorMessage } from "@/api/client";
import {
	getMangaList,
	listMangaLists,
	resolveMangaListInputs,
} from "@/api/mangaLists";
import { importTierboardItems, previewTierboardImport } from "@/api/tierboards";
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
import type {
	MangaListResolveResponse,
	MangaListSummary,
} from "@/types/mangaList";
import type {
	MemberOrigin,
	TierboardDetail,
	TierboardImportPreviewResponse,
} from "@/types/tierboard";

interface SearchMangaItem {
	_id: string;
	title: string;
	cover_url?: string | null;
	cover_censored?: boolean;
	content_rating?: string;
	tag_ids?: string[];
	year?: string;
}

interface TierboardImportDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	boardId: string;
	expectedRevision: number;
	beforeCommit?: () => Promise<number | null>;
	onImported: (updated: TierboardDetail) => void;
}

export const TierboardImportDialog: React.FC<TierboardImportDialogProps> = ({
	open,
	onOpenChange,
	boardId,
	expectedRevision,
	beforeCommit,
	onImported,
}) => {
	const { showToast } = useAlert();
	const { shouldBlur } = useMangaBlur();

	const [tab, setTab] = useState("search");
	const [error, setError] = useState("");
	const [submitting, setSubmitting] = useState(false);

	// Step 1: Collect candidates
	const [searchQuery, setSearchQuery] = useState("");
	const [searchResults, setSearchResults] = useState<SearchMangaItem[]>([]);
	const [searchLoading, setSearchLoading] = useState(false);
	const [selectedSearchIds, setSelectedSearchIds] = useState<Set<string>>(
		new Set(),
	);

	const [lists, setLists] = useState<MangaListSummary[]>([]);
	const [selectedListIds, setSelectedListIds] = useState<Set<string>>(
		new Set(),
	);

	const [pasteText, setPasteText] = useState("");
	const [resolving, setResolving] = useState(false);
	const [resolveResult, setResolveResult] =
		useState<MangaListResolveResponse | null>(null);
	const [ambiguousChoices, setAmbiguousChoices] = useState<
		Record<string, string>
	>({});
	const [candidateOrigin, setCandidateOrigin] =
		useState<MemberOrigin>("manual");

	// Step 2: Duplicate preview against this board
	const [preview, setPreview] = useState<TierboardImportPreviewResponse | null>(
		null,
	);
	const [checkedNewIds, setCheckedNewIds] = useState<Set<string>>(new Set());
	const [restoreIds, setRestoreIds] = useState<Set<string>>(new Set());
	const [previewing, setPreviewing] = useState(false);

	useEffect(() => {
		if (!open) {
			setError("");
			setPreview(null);
			setSelectedSearchIds(new Set());
			setSelectedListIds(new Set());
			setResolveResult(null);
			setAmbiguousChoices({});
			setCheckedNewIds(new Set());
			setRestoreIds(new Set());
			return;
		}
		const controller = new AbortController();
		listMangaLists(controller.signal)
			.then((data) => setLists(data))
			.catch(() => {});
		return () => controller.abort();
	}, [open]);

	useEffect(() => {
		if (!open || tab !== "search" || preview) return;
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
	}, [open, tab, searchQuery, preview]);

	const runDuplicatePreview = async (ids: string[], origin: MemberOrigin) => {
		if (ids.length === 0) {
			setError("Chưa có truyện nào được chọn để kiểm tra.");
			return;
		}
		setPreviewing(true);
		setError("");
		try {
			const res = await previewTierboardImport(boardId, ids);
			setCandidateOrigin(origin);
			setPreview(res);
			setCheckedNewIds(new Set(res.new.map((i) => i.manga_id)));
			setRestoreIds(new Set());
		} catch (err) {
			setError(apiErrorMessage(err, "Không kiểm tra được trùng lặp."));
		} finally {
			setPreviewing(false);
		}
	};

	const handleCheckFromSearch = async () => {
		await runDuplicatePreview(Array.from(selectedSearchIds), "manual");
	};

	const handleCheckFromLists = async () => {
		if (selectedListIds.size === 0) return;
		setPreviewing(true);
		setError("");
		try {
			const collected = new Set<string>();
			for (const lid of selectedListIds) {
				const detail = await getMangaList(lid);
				for (const item of detail.items) collected.add(item.manga_id);
			}
			await runDuplicatePreview(Array.from(collected), "list");
		} catch (err) {
			setError(apiErrorMessage(err, "Không tải được danh sách đã chọn."));
			setPreviewing(false);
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
			setAmbiguousChoices({});
			setCandidateOrigin("paste");
		} catch (err) {
			setError(apiErrorMessage(err, "Không phân tích được văn bản."));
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
			setAmbiguousChoices({});
			setCandidateOrigin("file");
		} catch (err) {
			setError(apiErrorMessage(err, "Không đọc được file."));
		} finally {
			setResolving(false);
			e.target.value = "";
		}
	};

	const handleCheckFromResolve = async () => {
		if (!resolveResult) return;
		const ids = new Set(resolveResult.matched.map((m) => m.manga_id));
		for (const chosen of Object.values(ambiguousChoices)) {
			if (chosen) ids.add(chosen);
		}
		await runDuplicatePreview(Array.from(ids), candidateOrigin);
	};

	const handleCommit = async () => {
		if (!preview) return;
		setSubmitting(true);
		setError("");
		try {
			const latestRev = beforeCommit ? await beforeCommit() : expectedRevision;
			const revToUse = latestRev ?? expectedRevision;
			const updated = await importTierboardItems(boardId, {
				add_ids: Array.from(checkedNewIds),
				restore_ids: Array.from(restoreIds),
				origin: candidateOrigin,
				expected_revision: revToUse,
			});
			showToast(
				`Đã thêm ${checkedNewIds.size} truyện${restoreIds.size > 0 ? ` và khôi phục ${restoreIds.size} truyện ẩn` : ""}.`,
				"success",
			);
			onImported(updated);
			onOpenChange(false);
		} catch (err) {
			setError(apiErrorMessage(err, "Không thêm được truyện vào bảng."));
		} finally {
			setSubmitting(false);
		}
	};

	const copyListText = async (lines: string[]) => {
		if (!lines.length) return;
		await navigator.clipboard.writeText(lines.join("\n"));
		showToast("Đã sao chép.", "success");
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="flex max-h-[88vh] flex-col sm:max-w-3xl">
				<DialogHeader>
					<DialogTitle>Thêm truyện vào bảng</DialogTitle>
					<DialogDescription>
						{preview
							? "Xem trước kiểm tra trùng lặp trước khi thêm. Thứ hạng hiện tại không bị thay đổi."
							: "Chọn nguồn để đối chiếu và thêm truyện vào pool chưa xếp."}
					</DialogDescription>
				</DialogHeader>

				{preview ? (
					<ScrollArea className="h-96 pr-3">
						<div className="space-y-4 text-xs">
							<div className="space-y-2 rounded-lg border border-border p-3">
								<p className="font-semibold text-emerald-700 dark:text-emerald-400">
									Mới ({preview.new.length}) — sẽ thêm vào pool
								</p>
								{preview.new.length === 0 ? (
									<p className="text-muted-foreground">Không có truyện mới.</p>
								) : (
									<div className="space-y-1.5">
										{preview.new.map((item) => {
											const checked = checkedNewIds.has(item.manga_id);
											return (
												<label
													key={item.manga_id}
													className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-muted/50"
												>
													<Checkbox
														checked={checked}
														onCheckedChange={() =>
															setCheckedNewIds((prev) => {
																const next = new Set(prev);
																if (next.has(item.manga_id))
																	next.delete(item.manga_id);
																else next.add(item.manga_id);
																return next;
															})
														}
													/>
													<span className="flex-1 truncate font-medium">
														{item.title}
													</span>
													<span className="text-muted-foreground">
														{item.year || "—"}
													</span>
												</label>
											);
										})}
									</div>
								)}
							</div>

							{preview.already.length > 0 && (
								<div className="space-y-2 rounded-lg border border-border p-3">
									<p className="font-semibold text-muted-foreground">
										Đã có trong bảng ({preview.already.length}) — bỏ qua
									</p>
									<div className="space-y-1">
										{preview.already.map((entry) => (
											<div
												key={entry.item.manga_id}
												className="flex items-center justify-between gap-2 px-1.5 py-1"
											>
												<span className="truncate font-medium">
													{entry.item.title}
												</span>
												<Badge variant="outline">
													{entry.row_label
														? `Đang ở hàng ${entry.row_label}`
														: "Chưa xếp"}
												</Badge>
											</div>
										))}
									</div>
								</div>
							)}

							{preview.excluded.length > 0 && (
								<div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
									<p className="font-semibold text-amber-700 dark:text-amber-400">
										Đang ẩn ({preview.excluded.length}) — mặc định giữ ẩn
									</p>
									<div className="space-y-1.5">
										{preview.excluded.map((item) => {
											const checked = restoreIds.has(item.manga_id);
											return (
												<label
													key={item.manga_id}
													className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-muted/40"
												>
													<Checkbox
														checked={checked}
														onCheckedChange={() =>
															setRestoreIds((prev) => {
																const next = new Set(prev);
																if (next.has(item.manga_id))
																	next.delete(item.manga_id);
																else next.add(item.manga_id);
																return next;
															})
														}
													/>
													<span className="flex-1 truncate font-medium">
														{item.title}
													</span>
													<Badge variant="secondary">Khôi phục</Badge>
												</label>
											);
										})}
									</div>
								</div>
							)}

							{preview.missing.length > 0 && (
								<div className="space-y-1.5 rounded-lg border border-destructive/30 bg-destructive/5 p-3">
									<div className="flex items-center justify-between">
										<p className="font-semibold text-destructive">
											Không tìm thấy ({preview.missing.length})
										</p>
										<Button
											type="button"
											size="xs"
											variant="outline"
											onClick={() => copyListText(preview.missing)}
										>
											<Copy className="mr-1 size-3" aria-hidden="true" />
											Sao chép
										</Button>
									</div>
									<p className="text-muted-foreground">
										{preview.missing.join(", ")}
									</p>
								</div>
							)}
						</div>
					</ScrollArea>
				) : (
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
							<TabsTrigger value="lists" className="gap-1.5 text-xs">
								<Users className="size-3.5" aria-hidden="true" />
								Từ danh sách
							</TabsTrigger>
							<TabsTrigger value="paste" className="gap-1.5 text-xs">
								<Upload className="size-3.5" aria-hidden="true" />
								Dán / File
							</TabsTrigger>
						</TabsList>

						<TabsContent value="search" className="mt-3 space-y-3">
							<div className="relative">
								<Search
									className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground"
									aria-hidden="true"
								/>
								<Input
									value={searchQuery}
									onChange={(e) => setSearchQuery(e.target.value)}
									placeholder="Tìm theo tên truyện, tác giả..."
									className="pl-8"
								/>
							</div>
							<ScrollArea className="h-72 rounded-lg border border-border p-2">
								{searchLoading ? (
									<div className="grid grid-cols-2 gap-2">
										{["s1", "s2", "s3", "s4"].map((k) => (
											<Skeleton key={k} className="h-16 w-full rounded-lg" />
										))}
									</div>
								) : searchResults.length === 0 ? (
									<p className="py-10 text-center text-xs text-muted-foreground">
										Không tìm thấy truyện phù hợp.
									</p>
								) : (
									<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
										{searchResults.map((m) => {
											const isChecked = selectedSearchIds.has(m._id);
											return (
												<Button
													key={m._id}
													type="button"
													variant={isChecked ? "secondary" : "outline"}
													onClick={() =>
														setSelectedSearchIds((prev) => {
															const next = new Set(prev);
															if (next.has(m._id)) next.delete(m._id);
															else next.add(m._id);
															return next;
														})
													}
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
															{m.year || "—"}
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

						<TabsContent value="lists" className="mt-3">
							<ScrollArea className="h-80 rounded-lg border border-border p-2">
								{lists.length === 0 ? (
									<p className="py-10 text-center text-xs text-muted-foreground">
										Chưa có danh sách nào.
									</p>
								) : (
									<div className="space-y-1.5">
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
							</ScrollArea>
						</TabsContent>

						<TabsContent value="paste" className="mt-3">
							<ScrollArea className="h-80 pr-2">
								<div className="space-y-3 text-xs">
									<div className="flex flex-wrap items-center justify-between gap-2">
										<Label htmlFor="tb-imp-paste" className="font-semibold">
											Dán tên, /manga/id hoặc link MangaDex (mỗi dòng 1 mục)
										</Label>
										<label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 font-medium hover:bg-accent">
											<FileUp className="size-3.5" aria-hidden="true" />
											Tải file JSON/CSV
											<Input
												type="file"
												accept=".json,.csv,application/json,text/csv"
												onChange={handleFileUpload}
												className="hidden"
											/>
										</label>
									</div>
									<Textarea
										id="tb-imp-paste"
										rows={4}
										value={pasteText}
										onChange={(e) => setPasteText(e.target.value)}
										placeholder="https://mangadex.org/title/...\nFrieren"
									/>
									<Button
										type="button"
										size="sm"
										variant="secondary"
										disabled={!pasteText.trim() || resolving}
										onClick={handleResolveLines}
									>
										{resolving ? "Đang đối chiếu…" : "Phân tích văn bản"}
									</Button>

									{resolveResult && (
										<div className="space-y-2 rounded-lg border border-border p-3">
											<p className="font-semibold text-emerald-700 dark:text-emerald-400">
												Khớp chính xác: {resolveResult.matched.length}
											</p>
											{resolveResult.duplicate_inputs.length > 0 && (
												<p className="text-muted-foreground">
													Trùng trong dữ liệu nhập:{" "}
													{resolveResult.duplicate_inputs.length}
												</p>
											)}
											{resolveResult.ambiguous.length > 0 && (
												<div className="space-y-2">
													<p className="font-semibold text-amber-700 dark:text-amber-400">
														Mơ hồ — chọn ứng viên (
														{resolveResult.ambiguous.length})
													</p>
													{resolveResult.ambiguous.map((entry) => (
														<div
															key={entry.raw}
															className="space-y-1.5 rounded border border-amber-500/30 bg-amber-500/5 p-2"
														>
															<p className="font-medium">“{entry.raw}”</p>
															<div className="flex flex-wrap gap-1.5">
																{entry.candidates.map((cand) => {
																	const active =
																		ambiguousChoices[entry.raw] ===
																		cand.manga_id;
																	return (
																		<Button
																			key={cand.manga_id}
																			type="button"
																			size="xs"
																			variant={active ? "default" : "outline"}
																			onClick={() =>
																				setAmbiguousChoices((prev) => ({
																					...prev,
																					[entry.raw]: active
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
												<div className="space-y-1">
													<div className="flex items-center justify-between">
														<p className="font-semibold text-destructive">
															Không tìm thấy ({resolveResult.not_found.length})
														</p>
														<Button
															type="button"
															size="xs"
															variant="outline"
															onClick={() =>
																copyListText(resolveResult.not_found)
															}
														>
															<Copy
																className="mr-1 size-3"
																aria-hidden="true"
															/>
															Sao chép
														</Button>
													</div>
													<p className="text-muted-foreground">
														{resolveResult.not_found.join(", ")}
													</p>
												</div>
											)}
										</div>
									)}
								</div>
							</ScrollArea>
						</TabsContent>
					</Tabs>
				)}

				{error && (
					<p className="text-xs text-destructive" role="alert">
						{error}
					</p>
				)}

				<DialogFooter>
					{preview ? (
						<>
							<Button
								type="button"
								variant="outline"
								onClick={() => setPreview(null)}
							>
								Quay lại
							</Button>
							<Button
								type="button"
								disabled={
									submitting ||
									(checkedNewIds.size === 0 && restoreIds.size === 0)
								}
								onClick={handleCommit}
							>
								{submitting
									? "Đang thêm…"
									: `Xác nhận (${checkedNewIds.size} mới${restoreIds.size > 0 ? `, ${restoreIds.size} khôi phục` : ""})`}
							</Button>
						</>
					) : (
						<>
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
									disabled={selectedSearchIds.size === 0 || previewing}
									onClick={handleCheckFromSearch}
								>
									{previewing ? "Đang kiểm tra…" : "Kiểm tra trùng lặp"}
								</Button>
							)}
							{tab === "lists" && (
								<Button
									type="button"
									disabled={selectedListIds.size === 0 || previewing}
									onClick={handleCheckFromLists}
								>
									{previewing ? "Đang kiểm tra…" : "Kiểm tra trùng lặp"}
								</Button>
							)}
							{tab === "paste" && (
								<Button
									type="button"
									disabled={!resolveResult || previewing}
									onClick={handleCheckFromResolve}
								>
									{previewing ? "Đang kiểm tra…" : "Kiểm tra trùng lặp"}
								</Button>
							)}
						</>
					)}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
