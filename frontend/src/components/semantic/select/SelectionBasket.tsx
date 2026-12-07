import {
	AlertTriangle,
	ArrowRight,
	BookmarkPlus,
	Code2,
	Loader2,
	ShoppingBasket,
	Trash2,
} from "lucide-react";
import type React from "react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
	Drawer,
	DrawerContent,
	DrawerDescription,
	DrawerHeader,
	DrawerTitle,
} from "@/components/ui/drawer";
import { Separator } from "@/components/ui/separator";
import type {
	SelectionPreviewResponse,
	SelectionSpecV1,
} from "@/types/semantic";
import { PageSetDialog } from "./PageSetDialog";
import { SelectionSpecDialog } from "./SelectionSpecDialog";

interface SelectionBasketProps {
	spec: SelectionSpecV1;
	preview: SelectionPreviewResponse | null;
	isLoading: boolean;
	error: string | null;
	maxPages: number;
	desktopVisible?: boolean;
	onClearAll: () => void;
	onSavePageSet: (payload: {
		name: string;
		description: string;
		kind: "static" | "dynamic";
		spec: SelectionSpecV1;
		page_uids?: string[];
		freeze: boolean;
	}) => Promise<void>;
	onProceedExtract: () => void;
}

export const SelectionBasket: React.FC<SelectionBasketProps> = ({
	spec,
	preview,
	isLoading,
	error,
	maxPages,
	desktopVisible = true,
	onClearAll,
	onSavePageSet,
	onProceedExtract,
}) => {
	const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
	const [saveDialogOpen, setSaveDialogOpen] = useState(false);
	const [specDialogOpen, setSpecDialogOpen] = useState(false);

	const selectableCount = preview?.totals.selectable ?? 0;
	const matchedCount = preview?.totals.matched ?? 0;
	const blockedCount = preview?.totals.blocked ?? 0;
	const reviewCount = preview?.totals.review ?? 0;
	const notCuratedCount = preview?.totals.not_curated ?? 0;
	const hitsCap = selectableCount >= maxPages;

	const renderBody = () => (
		<div className="space-y-4 text-xs">
			{isLoading && (
				<div className="flex items-center gap-2 text-muted-foreground">
					<Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
					<span>Đang tính phân hoạch từ máy chủ…</span>
				</div>
			)}

			{error && (
				<div
					role="alert"
					className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-destructive"
				>
					{error}
				</div>
			)}

			{!preview && !isLoading ? (
				<p className="text-muted-foreground">
					Chưa có quy tắc hoặc trang nào được chọn.
				</p>
			) : (
				preview && (
					<>
						<div className="grid grid-cols-2 gap-2">
							<div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-2.5">
								<div className="text-muted-foreground">Khả dụng trích xuất</div>
								<div
									data-testid="basket-selectable-count"
									className="text-lg font-bold text-emerald-700 dark:text-emerald-300"
								>
									{selectableCount.toLocaleString()}
								</div>
							</div>
							<div className="rounded-lg border border-border p-2.5">
								<div className="text-muted-foreground">Tổng khớp nguồn</div>
								<div className="text-lg font-bold">
									{matchedCount.toLocaleString()}
								</div>
							</div>
							<div className="rounded-lg border border-destructive/30 bg-destructive/5 p-2.5">
								<div className="text-destructive">Bị khóa / Loại</div>
								<div
									data-testid="basket-blocked-count"
									className="text-base font-semibold text-destructive"
								>
									{blockedCount.toLocaleString()}
								</div>
							</div>
							<div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-2.5">
								<div className="text-amber-800 dark:text-amber-300">
									Cần duyệt / Chưa quét
								</div>
								<div className="text-base font-semibold text-amber-800 dark:text-amber-300">
									{(reviewCount + notCuratedCount).toLocaleString()}
								</div>
							</div>
						</div>

						{hitsCap && (
							<div
								role="note"
								className="flex items-start gap-2 rounded-lg border border-amber-500/50 bg-amber-500/10 p-2.5 text-amber-900 dark:text-amber-200"
							>
								<AlertTriangle
									className="mt-0.5 h-4 w-4 shrink-0"
									aria-hidden="true"
								/>
								<span>
									Đã chạm giới hạn tối đa {maxPages.toLocaleString()} trang mỗi
									tác vụ. Hãy thu hẹp quy tắc hoặc chia thành nhiều tập.
								</span>
							</div>
						)}

						{preview.hint && (
							<p className="rounded-md bg-muted/40 p-2 text-muted-foreground">
								{preview.hint}
							</p>
						)}

						{preview.by_manga.length > 0 && (
							<div className="space-y-1.5">
								<div className="font-semibold">Theo bộ manga</div>
								<ul className="space-y-1 max-h-36 overflow-y-auto">
									{preview.by_manga.map((m) => (
										<li
											key={m.manga_id}
											className="flex items-center justify-between gap-2 rounded border border-border px-2 py-1"
										>
											<span className="truncate">{m.title}</span>
											<Badge variant="outline" className="shrink-0">
												{m.selectable}/{m.matched}
											</Badge>
										</li>
									))}
								</ul>
							</div>
						)}
					</>
				)
			)}

			<Separator />

			<div className="flex flex-col gap-2">
				<Button
					type="button"
					disabled={selectableCount === 0}
					onClick={onProceedExtract}
				>
					<span>Tiếp tục → Trích xuất</span>
					<ArrowRight className="ml-1.5 h-4 w-4" aria-hidden="true" />
				</Button>
				<Button
					type="button"
					variant="outline"
					disabled={selectableCount === 0}
					onClick={() => setSaveDialogOpen(true)}
				>
					<BookmarkPlus className="mr-1.5 h-4 w-4" aria-hidden="true" />
					Lưu thành tập…
				</Button>
				<div className="grid grid-cols-2 gap-2">
					<Button
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setSpecDialogOpen(true)}
					>
						<Code2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
						Xem spec JSON
					</Button>
					<Button
						type="button"
						variant="ghost"
						size="sm"
						disabled={spec.includes.length === 0}
						onClick={onClearAll}
					>
						<Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
						Xóa chọn
					</Button>
				</div>
			</div>
		</div>
	);

	return (
		<>
			{desktopVisible && (
				<Card className="hidden xl:block sticky top-4">
					<CardHeader className="pb-3">
						<CardTitle className="flex items-center justify-between gap-2 text-sm">
							<span className="flex items-center gap-2">
								<ShoppingBasket className="h-4 w-4" aria-hidden="true" />
								Giỏ trang đã chọn
							</span>
							<Badge variant="secondary">
								{selectableCount.toLocaleString()} hợp lệ
							</Badge>
						</CardTitle>
					</CardHeader>
					<CardContent>{renderBody()}</CardContent>
				</Card>
			)}

			<div
				className={`fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 p-3 backdrop-blur-xs ${
					desktopVisible ? "xl:hidden" : ""
				}`}
			>
				<div className="flex items-center justify-between gap-3 max-w-screen-md mx-auto">
					<div className="text-xs">
						<div className="font-semibold">
							{selectableCount.toLocaleString()} trang khả dụng
						</div>
						<div className="text-muted-foreground">
							{matchedCount.toLocaleString()} khớp ·{" "}
							{blockedCount.toLocaleString()} khóa
						</div>
					</div>
					<Button
						type="button"
						className="min-h-11"
						onClick={() => setMobileDrawerOpen(true)}
					>
						<ShoppingBasket className="mr-1.5 h-4 w-4" aria-hidden="true" />
						Mở giỏ lựa chọn
					</Button>
				</div>
			</div>

			<Drawer open={mobileDrawerOpen} onOpenChange={setMobileDrawerOpen}>
				<DrawerContent side="bottom" className="max-h-[85vh]">
					<DrawerHeader className="border-b border-border pb-3 pr-10">
						<DrawerTitle>Giỏ trang đã chọn</DrawerTitle>
						<DrawerDescription>
							Tóm tắt phân hoạch do máy chủ xác thực theo SelectionSpec v1.
						</DrawerDescription>
					</DrawerHeader>
					<div className="overflow-y-auto p-4">{renderBody()}</div>
				</DrawerContent>
			</Drawer>

			<PageSetDialog
				open={saveDialogOpen}
				onOpenChange={setSaveDialogOpen}
				spec={preview?.spec_normalized ?? spec}
				selectablePageUids={preview?.selectable_page_uids ?? []}
				onSave={onSavePageSet}
			/>

			<SelectionSpecDialog
				open={specDialogOpen}
				onOpenChange={setSpecDialogOpen}
				spec={preview?.spec_normalized ?? spec}
				specHash={preview?.spec_hash}
			/>
		</>
	);
};
