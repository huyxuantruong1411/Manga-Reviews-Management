import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardCheck, LayoutList } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { semanticApi } from "@/api/semantic";
import { Button } from "@/components/ui/button";
import type { CurationPageDTO } from "@/types/semantic";
import { CurationList } from "./CurationList";
import { CurationOverview } from "./CurationOverview";
import { ReviewQueue } from "./ReviewQueue";

export const CurationTab: React.FC = () => {
	const queryClient = useQueryClient();
	const [viewMode, setViewMode] = useState<"list" | "review">("list");
	const [selectedMangaId, setSelectedMangaId] = useState("all");
	const [statusFilter, setStatusFilter] = useState("all");
	const [flagFilter, setFlagFilter] = useState("all");
	const [searchText, setSearchText] = useState("");
	const [extraPages, setExtraPages] = useState<CurationPageDTO[]>([]);
	const [nextCursor, setNextCursor] = useState<string | null>(null);
	const [loadingMore, setLoadingMore] = useState(false);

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
				onSelectMangaId={(val) => {
					setSelectedMangaId(val);
					setExtraPages([]);
				}}
				onRetry={() => void summaryQuery.refetch()}
				onScanFinished={refreshCuration}
			/>

			<div className="flex flex-wrap items-center gap-2">
				<Button
					type="button"
					size="sm"
					variant={viewMode === "list" ? "default" : "outline"}
					onClick={() => setViewMode("list")}
				>
					<LayoutList className="mr-1.5 h-4 w-4" aria-hidden="true" />
					Danh sách trang
				</Button>
				<Button
					type="button"
					size="sm"
					variant={viewMode === "review" ? "default" : "outline"}
					onClick={() => setViewMode("review")}
				>
					<ClipboardCheck className="mr-1.5 h-4 w-4" aria-hidden="true" />
					Hàng đợi duyệt nhanh (REVIEW)
				</Button>
			</div>

			{viewMode === "review" ? (
				<ReviewQueue />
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
		</div>
	);
};
