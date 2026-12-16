import { SlidersHorizontal } from "lucide-react";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import type {
	ChapterRuleMode,
	MangaSelectionDraft,
	PageRuleMode,
} from "@/lib/semanticSpec";

interface SourceTreeRuleEditorProps {
	focusedDraft: MangaSelectionDraft;
	onUpdateMangaDraft: (
		mangaId: string,
		updater: (prev: MangaSelectionDraft) => MangaSelectionDraft,
	) => void;
}

export const SourceTreeRuleEditor: React.FC<SourceTreeRuleEditorProps> = ({
	focusedDraft,
	onUpdateMangaDraft,
}) => {
	return (
		<div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3 text-xs">
			<div className="flex items-center justify-between gap-2">
				<span className="font-semibold flex items-center gap-1.5">
					<SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
					Quy tắc bộ đang xem
				</span>
				<Badge variant="outline" className="truncate max-w-36">
					{focusedDraft.title}
				</Badge>
			</div>

			<div className="space-y-1.5">
				<label htmlFor="sel-chapter-mode" className="text-muted-foreground">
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
					<SelectTrigger id="sel-chapter-mode" className="w-full min-w-0">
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
				<label htmlFor="sel-page-mode" className="text-muted-foreground">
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
						<SelectItem value="ranges">Khoảng trang (VD 2-8)</SelectItem>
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
										pageOffset: Math.max(0, Number(e.target.value) || 0),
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
	);
};
