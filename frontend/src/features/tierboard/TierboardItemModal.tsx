import { Check, ImageIcon } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { fetchMangaCoverOptions } from "@/api/tierlists";
import { BlurredCover } from "@/components/ui/BlurredCover";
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
import { useMangaBlur } from "@/hooks/useMangaBlur";
import type { MangaCoverOption } from "@/types/tierlist";
import type { ItemCustomization } from "./adapters";
import type { BoardCardItem } from "./types";

interface TierboardItemModalProps {
	item: BoardCardItem | null;
	current: ItemCustomization | undefined;
	onClose: () => void;
	onSave: (mangaId: string, next: ItemCustomization) => void;
}

export const TierboardItemModal: React.FC<TierboardItemModalProps> = ({
	item,
	current,
	onClose,
	onSave,
}) => {
	const { shouldBlur } = useMangaBlur();
	const [note, setNote] = useState("");
	const [selectedKey, setSelectedKey] = useState<string | null>(null);
	const [selectedArtId, setSelectedArtId] = useState<string | null>(null);
	const [covers, setCovers] = useState<MangaCoverOption[]>([]);
	const [loading, setLoading] = useState(false);

	useEffect(() => {
		if (!item) return;
		setNote(current?.note ?? item.note ?? "");
		setSelectedKey(
			current?.selected_minio_key ?? item.selected_minio_key ?? null,
		);
		setSelectedArtId(
			current?.selected_cover_art_id ?? item.selected_cover_art_id ?? null,
		);
		setLoading(true);
		fetchMangaCoverOptions(item.manga_id)
			.then((data) => setCovers(data))
			.catch(() => setCovers([]))
			.finally(() => setLoading(false));
	}, [item, current]);

	if (!item) return null;

	const isBlurred = Boolean(item.cover_censored) || shouldBlur(item);

	return (
		<Dialog open={Boolean(item)} onOpenChange={(open) => !open && onClose()}>
			<DialogContent className="sm:max-w-lg">
				<DialogHeader>
					<DialogTitle className="flex items-center gap-2">
						<ImageIcon className="size-4 text-primary" aria-hidden="true" />
						Tùy chỉnh: {item.title}
					</DialogTitle>
					<DialogDescription>
						Thêm ghi chú ngắn hoặc chọn ảnh bìa volume khác cho riêng bảng này.
					</DialogDescription>
				</DialogHeader>

				<div className="space-y-4 py-2">
					<div className="space-y-1.5">
						<Label htmlFor="tb-item-note" className="text-xs font-semibold">
							Ghi chú ngắn
						</Label>
						<Input
							id="tb-item-note"
							value={note}
							maxLength={40}
							onChange={(e) => setNote(e.target.value)}
							placeholder="Ví dụ: Đọc lại lần 2..."
						/>
					</div>

					<div className="space-y-1.5">
						<Label className="text-xs font-semibold">Chọn ảnh bìa</Label>
						{loading ? (
							<div className="grid grid-cols-4 gap-2">
								{["c1", "c2", "c3", "c4"].map((k) => (
									<Skeleton key={k} className="aspect-[2/3] w-full rounded" />
								))}
							</div>
						) : covers.length === 0 ? (
							<p className="text-xs text-muted-foreground">
								Chỉ có ảnh bìa mặc định.
							</p>
						) : (
							<ScrollArea className="h-52 rounded-lg border border-border p-2">
								<div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
									{covers.map((cov) => {
										const active =
											(selectedKey && selectedKey === cov.minio_key) ||
											(!selectedKey && cov.is_default);
										return (
											<Button
												key={cov.minio_key}
												type="button"
												variant="ghost"
												onClick={() => {
													setSelectedKey(cov.is_default ? null : cov.minio_key);
													setSelectedArtId(cov.cover_art_id ?? null);
												}}
												className={`relative h-auto overflow-hidden rounded-lg border p-0 ${
													active
														? "border-primary ring-2 ring-primary/40"
														: "border-border"
												}`}
											>
												<div className="aspect-[2/3] w-full bg-muted">
													<BlurredCover
														src={cov.cover_url}
														alt={
															cov.is_default
																? `Bìa mặc định của ${item.title}`
																: `Tập ${cov.volume || "?"} của ${item.title}`
														}
														className="h-full w-full object-cover"
														censored={cov.cover_censored ?? item.cover_censored}
														contentRating={item.content_rating}
														shouldBlur={isBlurred}
													/>
												</div>
												{active && (
													<span className="absolute right-1 top-1 rounded-full bg-primary p-0.5 text-primary-foreground">
														<Check className="size-3" aria-hidden="true" />
													</span>
												)}
											</Button>
										);
									})}
								</div>
							</ScrollArea>
						)}
					</div>
				</div>

				<DialogFooter>
					<Button type="button" variant="outline" onClick={onClose}>
						Hủy
					</Button>
					<Button
						type="button"
						onClick={() => {
							onSave(item.manga_id, {
								note: note.trim() || null,
								selected_minio_key: selectedKey,
								selected_cover_art_id: selectedArtId,
							});
							onClose();
						}}
					>
						Lưu tùy chỉnh
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
