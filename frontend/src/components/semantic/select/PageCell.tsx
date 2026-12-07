import { Check, Lock, Maximize2 } from "lucide-react";
import type React from "react";
import { memo } from "react";
import { OverrideMenu } from "@/components/semantic/curation/OverrideMenu";
import { MangaThumb } from "@/components/semantic/MangaThumb";
import { ReasonPopover } from "@/components/semantic/ReasonPopover";
import { CurationStatusBadge } from "@/components/semantic/StageBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { isPageSelectable } from "@/lib/semanticSpec";
import type { CurationPageDTO, SelectionGridPageItem } from "@/types/semantic";

interface PageCellProps {
	item: SelectionGridPageItem;
	selected: boolean;
	focused: boolean;
	includeReview: boolean;
	onToggle: (item: SelectionGridPageItem, shiftKey: boolean) => void;
	onFocus: (pageUid: string) => void;
	onZoom: (item: SelectionGridPageItem) => void;
	onOverridden: () => void;
}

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

export const PageCell: React.FC<PageCellProps> = memo(
	({
		item,
		selected,
		focused,
		includeReview,
		onToggle,
		onFocus,
		onZoom,
		onOverridden,
	}) => {
		const selectable = isPageSelectable(item, includeReview);
		const extractedEntries = Object.entries(item.extracted ?? {});

		return (
			<div
				data-slot="page-cell"
				role="option"
				tabIndex={-1}
				aria-selected={selectable ? selected : false}
				aria-disabled={!selectable}
				data-page-uid={item.page_uid}
				data-locked={!selectable ? "true" : "false"}
				className={`group relative flex cursor-default flex-col overflow-hidden rounded-xl border bg-card transition-colors ${
					!selectable
						? "border-destructive/30 opacity-75"
						: selected
							? "border-brand-orange ring-2 ring-brand-orange/40"
							: "border-border hover:border-foreground/30"
				} ${focused ? "outline-2 outline-ring outline-offset-2" : ""}`}
			>
				<button
					type="button"
					disabled={!selectable}
					aria-label={
						selectable
							? `Chọn trang ${item.page_number} chương ${item.chapter_number}`
							: `Trang ${item.page_number} đã khóa (${item.effective_status})`
					}
					onClick={(e) => {
						onFocus(item.page_uid);
						if (!selectable) return;
						onToggle(item, e.shiftKey);
					}}
					className={`relative aspect-[3/4] w-full text-left focus-visible:outline-none ${
						selectable ? "cursor-pointer" : "cursor-not-allowed"
					}`}
				>
					<MangaThumb
						src={item.thumb_url}
						alt={`Ch.${item.chapter_number} - Tr.${item.page_number}`}
						className="h-full w-full rounded-none"
					/>

					<div className="absolute left-2 top-2 flex flex-wrap gap-1">
						<CurationStatusBadge
							status={item.effective_status}
							compact
							onImage
						/>
					</div>

					<div className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-md border border-white/15 bg-zinc-900/85 text-white shadow-md backdrop-blur-sm">
						{!selectable ? (
							<Lock
								className="h-3.5 w-3.5 text-destructive"
								aria-hidden="true"
							/>
						) : selected ? (
							<Check className="h-4 w-4 text-brand-orange" aria-hidden="true" />
						) : null}
					</div>

					{!selectable && (
						<div className="absolute inset-x-0 bottom-0 bg-background/85 px-2 py-1 text-[10px] font-medium text-muted-foreground backdrop-blur-xs">
							{item.effective_status === "REVIEW"
								? "Cần bật 'Bao gồm REVIEW' để chọn"
								: item.effective_status === "PENDING"
									? "Chưa quét curation"
									: "Đã khóa theo kết quả curation"}
						</div>
					)}
				</button>

				<div className="flex flex-col gap-1.5 p-2 text-xs">
					<div className="flex items-center justify-between gap-1">
						<span className="font-semibold truncate">
							Ch.{item.chapter_number} · Tr.{item.page_number}
						</span>
						<Button
							type="button"
							variant="ghost"
							size="icon-sm"
							aria-label={`Phóng to trang ${item.page_number}`}
							onClick={() => onZoom(item)}
						>
							<Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
						</Button>
					</div>

					{extractedEntries.length > 0 && (
						<div className="flex flex-wrap gap-1">
							{extractedEntries.map(([stageKey, state]) => (
								<Badge
									key={stageKey}
									variant="outline"
									className={`px-1.5 py-0 text-[10px] ${
										state === "has_current"
											? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300"
											: "border-amber-500/40 text-amber-800 dark:text-amber-300"
									}`}
								>
									{stageKey}
								</Badge>
							))}
						</div>
					)}

					<div className="flex flex-wrap items-center justify-between gap-1 pt-0.5">
						<ReasonPopover reasons={item.reasons} flags={item.flags} />
						<OverrideMenu
							page={toCurationPageDto(item)}
							onUpdated={() => onOverridden()}
							compact
						/>
					</div>
				</div>
			</div>
		);
	},
);

PageCell.displayName = "PageCell";
