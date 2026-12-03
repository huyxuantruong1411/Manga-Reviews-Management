import { AlertCircle, Columns2, Eye, ImageOff, Search } from "lucide-react";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { SemanticSearchHitDTO } from "@/types/semantic";

interface SimilarGridProps {
	hits: SemanticSearchHitDTO[] | undefined;
	vectorTable: string | null | undefined;
	isLoading: boolean;
	isError: boolean;
	hasSearched: boolean;
	onRetry: () => void;
	onOpenPage: (pageUid: string) => void;
	onComparePage: (pageUid: string) => void;
}

export const SimilarGrid: React.FC<SimilarGridProps> = ({
	hits,
	vectorTable,
	isLoading,
	isError,
	hasSearched,
	onRetry,
	onOpenPage,
	onComparePage,
}) => {
	if (!hasSearched && !isLoading) {
		return null;
	}

	if (isLoading) {
		return (
			<Card>
				<CardHeader className="pb-2">
					<CardTitle className="text-sm flex items-center gap-2">
						<Search className="h-4 w-4 text-brand-orange" aria-hidden="true" />
						<span>Đang tìm kiếm kết quả tương đồng…</span>
					</CardTitle>
				</CardHeader>
				<CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
					<Skeleton className="h-44 w-full" />
					<Skeleton className="h-44 w-full" />
					<Skeleton className="h-44 w-full" />
					<Skeleton className="h-44 w-full" />
				</CardContent>
			</Card>
		);
	}

	if (isError) {
		return (
			<Card className="border-destructive/40">
				<CardContent className="py-6 flex flex-col items-center gap-3 text-center">
					<AlertCircle
						className="h-6 w-6 text-destructive"
						aria-hidden="true"
					/>
					<p className="text-sm text-muted-foreground">
						Không thực hiện được truy vấn tìm kiếm đặc trưng.
					</p>
					<Button type="button" size="sm" onClick={onRetry}>
						Thử lại
					</Button>
				</CardContent>
			</Card>
		);
	}

	const list = hits ?? [];

	return (
		<Card>
			<CardHeader className="pb-2">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<CardTitle className="text-sm flex items-center gap-2">
						<Search className="h-4 w-4 text-brand-orange" aria-hidden="true" />
						<span>Kết quả tìm kiếm ({list.length})</span>
					</CardTitle>
					{vectorTable && (
						<Badge variant="outline" className="font-mono text-[10px]">
							{vectorTable}
						</Badge>
					)}
				</div>
			</CardHeader>
			<CardContent>
				{list.length === 0 ? (
					<div className="py-6 text-center text-xs text-muted-foreground space-y-2">
						<p>Không tìm thấy trang phù hợp với truy vấn hiện tại.</p>
					</div>
				) : (
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
						{list.map((hit) => (
							<div
								key={`${hit.page_uid}-${hit.panel ?? "page"}`}
								className="rounded-lg border border-border p-2.5 space-y-2 flex flex-col justify-between bg-card"
							>
								<div className="space-y-2">
									<div className="aspect-[3/4] rounded bg-muted overflow-hidden flex items-center justify-center">
										{hit.thumb_url ? (
											<img
												src={hit.thumb_url}
												alt={`Trang ${hit.page_number} ${hit.manga_title}`}
												loading="lazy"
												decoding="async"
												className="h-full w-full object-cover"
											/>
										) : (
											<ImageOff
												className="h-6 w-6 text-muted-foreground"
												aria-hidden="true"
											/>
										)}
									</div>
									<div className="flex items-center justify-between gap-1 text-xs">
										<span className="font-semibold truncate">
											{hit.manga_title || "Manga"} • Ch.{hit.chapter_number} #
											{hit.page_number}
										</span>
										<Badge
											variant="secondary"
											className="text-[10px] font-mono"
										>
											{(hit.score * 100).toFixed(1)}%
										</Badge>
									</div>
									{hit.why[0] && (
										<p className="text-[11px] text-muted-foreground line-clamp-2">
											{hit.why[0]}
										</p>
									)}
									{hit.matched_tags.length > 0 && (
										<div className="flex flex-wrap gap-1">
											{hit.matched_tags.slice(0, 4).map((t) => (
												<Badge
													key={t}
													variant="outline"
													className="text-[10px]"
												>
													{t}
												</Badge>
											))}
										</div>
									)}
								</div>
								<div className="flex flex-wrap gap-1.5 pt-1">
									<Button
										type="button"
										size="sm"
										variant="outline"
										className="flex-1 h-8 text-xs"
										onClick={() => onOpenPage(hit.page_uid)}
									>
										<Eye className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
										Mở
									</Button>
									<Button
										type="button"
										size="sm"
										variant="secondary"
										className="flex-1 h-8 text-xs"
										onClick={() => onComparePage(hit.page_uid)}
									>
										<Columns2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
										So sánh
									</Button>
								</div>
							</div>
						))}
					</div>
				)}
			</CardContent>
		</Card>
	);
};
