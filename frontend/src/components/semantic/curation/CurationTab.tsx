import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardCheck, LayoutList } from "lucide-react";
import type React from "react";
import { startTransition, useCallback, useEffect, useState } from "react";
import { semanticApi } from "@/api/semantic";
import {
	AnimatedTabPanel,
	AnimatedTabPill,
} from "@/components/motion/MotionPrimitives";
import type { CurationPageDTO } from "@/types/semantic";
import { CurationList } from "./CurationList";
import { CurationOverview } from "./CurationOverview";
import { ReviewQueue } from "./ReviewQueue";

export interface CurationTabProps {
	initialMangaId?: string | null;
	initialMangaTitle?: string | null;
	onMangaScopeChange?: (mangaId: string, mangaTitle?: string | null) => void;
	onGoSelect?: () => void;
	onOpenAutoPipeline?: () => void;
}

export const CurationTab: React.FC<CurationTabProps> = ({
	initialMangaId = null,
	initialMangaTitle = null,
	onMangaScopeChange,
	onGoSelect,
	onOpenAutoPipeline,
}) => {
	const queryClient = useQueryClient();
	const [viewMode, setViewMode] = useState<"list" | "review">("list");
	const [selectedMangaId, setSelectedMangaId] = useState(() =>
		initialMangaId && initialMangaId !== "all" ? initialMangaId : "all",
	);
	const [selectedMangaTitle, setSelectedMangaTitle] = useState<string | null>(
		initialMangaTitle ?? null,
	);
	const [statusFilter, setStatusFilter] = useState("all");
	const [flagFilter, setFlagFilter] = useState("all");
	const [searchText, setSearchText] = useState("");
	const [extraPages, setExtraPages] = useState<CurationPageDTO[]>([]);
	const [nextCursor, setNextCursor] = useState<string | null>(null);
	const [loadingMore, setLoadingMore] = useState(false);

	useEffect(() => {
		const nextId =
			initialMangaId && initialMangaId !== "all" ? initialMangaId : "all";
		setSelectedMangaId((prev) => {
			if (prev !== nextId) {
				setExtraPages([]);
			}
			return nextId;
		});
		setSelectedMangaTitle(initialMangaTitle ?? null);
	}, [initialMangaId, initialMangaTitle]);

	const summaryQuery = useQuery({
		queryKey: ["semantic", "curation", "summary", selectedMangaId],
		queryFn: () =>
			semanticApi.getCurationSummary(
				selectedMangaId !== "all" ? selectedMangaId : null,
			),
	});

	const pagesQuery = useQuery({
		queryKey: [
			"semantic",
			"curation",
			"pages",
			selectedMangaId,
			statusFilter,
			flagFilter,
			searchText,
		],
		queryFn: () =>
			semanticApi.listCurationPages({
				manga_id: selectedMangaId !== "all" ? selectedMangaId : undefined,
				status: statusFilter !== "all" ? statusFilter : undefined,
				flag: flagFilter !== "all" ? flagFilter : undefined,
				q: searchText.trim() || undefined,
				limit: 24,
			}),
	});

	useEffect(() => {
		setExtraPages([]);
		setNextCursor(pagesQuery.data?.next_cursor ?? null);
	}, [pagesQuery.data]);

	const refreshCuration = useCallback(() => {
		void queryClient.invalidateQueries({ queryKey: ["semantic", "curation"] });
		void queryClient.invalidateQueries({ queryKey: ["semantic", "selection"] });
	}, [queryClient]);

	const handleLoadMore = async () => {
		if (!nextCursor || loadingMore) return;
		setLoadingMore(true);
		try {
			const res = await semanticApi.listCurationPages({
				manga_id: selectedMangaId !== "all" ? selectedMangaId : undefined,
				status: statusFilter !== "all" ? statusFilter : undefined,
				flag: flagFilter !== "all" ? flagFilter : undefined,
				q: searchText.trim() || undefined,
				limit: 24,
				cursor: nextCursor,
			});
			setExtraPages((prev) => [...prev, ...res.items]);
			setNextCursor(res.next_cursor);
		} finally {
			setLoadingMore(false);
		}
	};

	const handleQuickScanFromEmpty = async () => {
		await semanticApi.startCurationScan({
			manga_ids: selectedMangaId !== "all" ? [selectedMangaId] : undefined,
			force: false,
		});
		refreshCuration();
	};

	const allItems = [...(pagesQuery.data?.items ?? []), ...extraPages];
	const dedupedItems = Array.from(
		new Map(allItems.map((item) => [item.page_uid, item])).values(),
	);

	return (
		<div className="space-y-6">
			<CurationOverview
				summary={summaryQuery.data}
				isLoading={summaryQuery.isLoading}
				isError={summaryQuery.isError}
				selectedMangaId={selectedMangaId}
				selectedMangaTitle={selectedMangaTitle}
				onSelectMangaId={(val, title) => {
					setSelectedMangaId(val);
					setSelectedMangaTitle(title ?? null);
					setExtraPages([]);
					onMangaScopeChange?.(val, title ?? null);
				}}
				onRetry={() => void summaryQuery.refetch()}
				onScanFinished={refreshCuration}
				onGoSelect={onGoSelect}
				onOpenAutoPipeline={onOpenAutoPipeline}
			/>

			<div
				role="group"
				aria-label="Chế độ xem tinh tuyển"
				className="inline-flex flex-wrap items-center gap-1 rounded-2xl border border-[var(--border-primary)] bg-[var(--bg-card)] p-1 shadow-xs"
			>
				<button
					type="button"
					aria-pressed={viewMode === "list"}
					onClick={() => startTransition(() => setViewMode("list"))}
					className={`relative inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)] ${
						viewMode === "list"
							? "text-white dark:text-zinc-950"
							: "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
					}`}
				>
					{viewMode === "list" && (
						<AnimatedTabPill
							layoutId="curation-subtab"
							className="rounded-xl bg-zinc-900 dark:bg-zinc-100 shadow-sm"
						/>
					)}
					<LayoutList className="relative z-10 h-4 w-4" aria-hidden="true" />
					<span className="relative z-10">Danh sách trang</span>
				</button>
				<button
					type="button"
					aria-pressed={viewMode === "review"}
					onClick={() => startTransition(() => setViewMode("review"))}
					className={`relative inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)] ${
						viewMode === "review"
							? "text-white dark:text-zinc-950"
							: "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
					}`}
				>
					{viewMode === "review" && (
						<AnimatedTabPill
							layoutId="curation-subtab"
							className="rounded-xl bg-zinc-900 dark:bg-zinc-100 shadow-sm"
						/>
					)}
					<ClipboardCheck
						className="relative z-10 h-4 w-4"
						aria-hidden="true"
					/>
					<span className="relative z-10">Hàng đợi duyệt nhanh (REVIEW)</span>
				</button>
			</div>

			<AnimatedTabPanel tabKey={viewMode}>
				{viewMode === "review" ? (
					<ReviewQueue
						initialMangaId={selectedMangaId !== "all" ? selectedMangaId : null}
						initialMangaTitle={selectedMangaTitle}
					/>
				) : (
					<CurationList
						items={dedupedItems}
						total={pagesQuery.data?.total ?? 0}
						nextCursor={nextCursor}
						isLoading={pagesQuery.isLoading || loadingMore}
						isError={pagesQuery.isError}
						statusFilter={statusFilter}
						flagFilter={flagFilter}
						searchText={searchText}
						onStatusFilterChange={setStatusFilter}
						onFlagFilterChange={setFlagFilter}
						onSearchTextChange={setSearchText}
						onLoadMore={() => void handleLoadMore()}
						onRetry={() => void pagesQuery.refetch()}
						onEmptyScanCta={() => void handleQuickScanFromEmpty()}
						onPageUpdated={() => refreshCuration()}
					/>
				)}
			</AnimatedTabPanel>
		</div>
	);
};
