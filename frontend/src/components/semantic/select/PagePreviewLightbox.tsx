import { ChevronLeft, ChevronRight } from "lucide-react";
import type React from "react";
import { OverrideMenu } from "@/components/semantic/curation/OverrideMenu";
import { MangaThumb } from "@/components/semantic/MangaThumb";
import { ReasonPopover } from "@/components/semantic/ReasonPopover";
import { CurationStatusBadge } from "@/components/semantic/StageBadge";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import type { CurationPageDTO, SelectionGridPageItem } from "@/types/semantic";

function toCurationPageDto(item: SelectionGridPageItem): CurationPageDTO {
	return {
		page_uid: item.page_uid,
		manga_id: item.manga_id,
		chapter_id: item.chapter_id,
		page_number: item.page_number,
		status: item.effective_status,
		effective_status: item.effective_status,
		effective_eligible: item.effective_eligible,
		eligibility_source: item.eligibility_source,
		flags: item.flags,
		reasons: item.reasons,
		override: null,
		thumb_url: item.thumb_url,
		is_stale: item.is_stale,
	};
}

interface PagePreviewLightboxProps {
	zoomItem: SelectionGridPageItem | null;
	zoomList: SelectionGridPageItem[];
	zoomIndex: number;
	canZoomPrev: boolean;
	canZoomNext: boolean;
	onSelectItem: (item: SelectionGridPageItem | null) => void;
	onOverridden: () => void;
}

export const PagePreviewLightbox: React.FC<PagePreviewLightboxProps> = ({
	zoomItem,
	zoomList,
	zoomIndex,
	canZoomPrev,
	canZoomNext,
	onSelectItem,
	onOverridden,
}) => {
	return (
		<Dialog
			open={Boolean(zoomItem)}
			onOpenChange={(open) => {
				if (!open) onSelectItem(null);
			}}
		>
			<DialogContent
				className="max-w-4xl"
				onKeyDown={(e) => {
					if (e.key === "ArrowLeft" && canZoomPrev) {
						e.preventDefault();
						onSelectItem(zoomList[zoomIndex - 1]);
					} else if (e.key === "ArrowRight" && canZoomNext) {
						e.preventDefault();
						onSelectItem(zoomList[zoomIndex + 1]);
					}
				}}
			>
				{zoomItem && (
					<>
						<DialogHeader>
							<div className="flex flex-wrap items-center justify-between gap-2 pr-8">
								<div>
									<DialogTitle>
										Chương {zoomItem.chapter_number} — Trang{" "}
										{zoomItem.page_number}
									</DialogTitle>
									<DialogDescription className="font-mono text-xs">
										{zoomItem.page_uid}
									</DialogDescription>
								</div>
								<div className="flex items-center gap-1.5">
									<Button
										type="button"
										size="sm"
										variant="outline"
										disabled={!canZoomPrev}
										onClick={() =>
											canZoomPrev && onSelectItem(zoomList[zoomIndex - 1])
										}
									>
										<ChevronLeft className="mr-1 h-4 w-4" aria-hidden="true" />
										Trang trước
									</Button>
									<Button
										type="button"
										size="sm"
										variant="outline"
										disabled={!canZoomNext}
										onClick={() =>
											canZoomNext && onSelectItem(zoomList[zoomIndex + 1])
										}
									>
										Trang sau
										<ChevronRight className="ml-1 h-4 w-4" aria-hidden="true" />
									</Button>
								</div>
							</div>
						</DialogHeader>
						<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 items-start">
							<MangaThumb
								src={zoomItem.thumb_url}
								alt={`Phóng to trang ${zoomItem.page_number}`}
								priority="high"
							/>
							<div className="space-y-3 text-xs">
								<div className="flex flex-wrap items-center gap-2">
									<CurationStatusBadge status={zoomItem.effective_status} />
									<ReasonPopover
										reasons={zoomItem.reasons}
										flags={zoomItem.flags}
									/>
								</div>
								<p className="text-muted-foreground">
									Nguồn trạng thái:{" "}
									<strong>
										{zoomItem.eligibility_source === "override"
											? "Ghi đè thủ công"
											: "Tính tự động"}
									</strong>
								</p>
								<OverrideMenu
									page={toCurationPageDto(zoomItem)}
									onUpdated={() => {
										onOverridden();
										onSelectItem(null);
									}}
								/>
							</div>
						</div>
					</>
				)}
			</DialogContent>
		</Dialog>
	);
};
