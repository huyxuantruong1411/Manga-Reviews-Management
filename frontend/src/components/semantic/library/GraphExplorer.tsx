import { useQuery } from "@tanstack/react-query";
import { Network, RefreshCw, Users } from "lucide-react";
import { memo, useEffect, useState } from "react";
import { semanticApi } from "@/api/semantic";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import type { MnkgNodeDTO } from "@/types/semantic";

interface GraphExplorerProps {
	mangaId?: string;
	onOpenPage?: (pageUid: string) => void;
}

const CharacterNodeButton = memo(function CharacterNodeButton({
	node,
	selected,
	onSelect,
}: {
	node: MnkgNodeDTO;
	selected: boolean;
	onSelect: (nodeId: string) => void;
}) {
	return (
		<button
			type="button"
			onClick={() => onSelect(node.node_id)}
			className={`w-full rounded-md border p-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 ${
				selected
					? "border-primary bg-primary/5"
					: "border-border bg-card hover:bg-muted/50"
			}`}
		>
			<div className="flex items-center justify-between gap-2">
				<span className="text-xs font-mono font-semibold truncate">
					{node.label}
				</span>
				<Badge variant="outline" className="text-[10px]">
					{node.page_uids?.length ?? 0} trang
				</Badge>
			</div>
			<p className="text-[11px] text-muted-foreground mt-0.5 truncate">
				{node.members?.length ?? 0} lần xuất hiện
			</p>
		</button>
	);
});

export function GraphExplorer({ mangaId, onOpenPage }: GraphExplorerProps) {
	const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
	const [hops, setHops] = useState<string>("1");

	const charsQuery = useQuery({
		queryKey: ["semantic", "graph", "characters", mangaId ?? "all"],
		queryFn: () =>
			semanticApi.listGraphCharacters({ manga_id: mangaId, limit: 100 }),
	});

	const characters = charsQuery.data?.items ?? [];

	useEffect(() => {
		if (characters.length === 0) {
			setSelectedNodeId(null);
			return;
		}
		if (
			!selectedNodeId ||
			!characters.some((c) => c.node_id === selectedNodeId)
		) {
			setSelectedNodeId(characters[0].node_id);
		}
	}, [characters, selectedNodeId]);

	const neighborsQuery = useQuery({
		queryKey: ["semantic", "graph", "neighbors", selectedNodeId, hops],
		queryFn: () =>
			semanticApi.getGraphNeighbors({
				node_id: selectedNodeId ?? "",
				hops: Number(hops),
				limit: 200,
			}),
		enabled: Boolean(selectedNodeId),
	});

	return (
		<Card>
			<CardHeader className="pb-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<CardTitle className="flex items-center gap-2 text-base">
						<Network className="h-4 w-4" aria-hidden="true" />
						Đồ thị tri thức tự sự (MNKG) &amp; Nhân vật
					</CardTitle>
					<div className="flex flex-wrap items-center gap-2">
						<Select value={hops} onValueChange={setHops}>
							<SelectTrigger
								className="w-32"
								aria-label="Chọn độ sâu bước nhảy đồ thị"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="1">1 bước (hop)</SelectItem>
								<SelectItem value="2">2 bước (hops)</SelectItem>
							</SelectContent>
						</Select>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => void charsQuery.refetch()}
						>
							<RefreshCw className="h-3.5 w-3.5 mr-1.5" />
							Làm mới đồ thị
						</Button>
					</div>
				</div>
			</CardHeader>

			<CardContent>
				{charsQuery.isLoading ? (
					<Skeleton className="h-40 w-full" />
				) : charsQuery.isError ? (
					<div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 p-4">
						<p className="text-sm text-destructive">
							Không thể tải danh sách nhân vật MNKG.
						</p>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => void charsQuery.refetch()}
						>
							Thử lại
						</Button>
					</div>
				) : characters.length === 0 ? (
					<div className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
						<Users className="h-6 w-6" aria-hidden="true" />
						<span>
							Chưa có nút đồ thị MNKG cho bộ truyện này. Chạy `seq.mnkg` để khám
							phá quan hệ nhân vật.
						</span>
					</div>
				) : (
					<div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
						<div className="space-y-2 lg:col-span-4">
							<p className="text-xs font-medium text-muted-foreground">
								Cụm nhân vật ({characters.length})
							</p>
							{characters.map((ch) => (
								<CharacterNodeButton
									key={ch.node_id}
									node={ch}
									selected={ch.node_id === selectedNodeId}
									onSelect={setSelectedNodeId}
								/>
							))}
						</div>

						<div className="lg:col-span-8 space-y-2">
							<p className="text-xs font-medium text-muted-foreground">
								Cạnh lân cận ({neighborsQuery.data?.edges.length ?? 0})
							</p>
							{neighborsQuery.isLoading ? (
								<Skeleton className="h-32 w-full" />
							) : neighborsQuery.isError ? (
								<p className="text-xs text-destructive">
									Lỗi tải vùng lân cận đồ thị.
								</p>
							) : (neighborsQuery.data?.edges.length ?? 0) === 0 ? (
								<p className="text-xs text-muted-foreground">
									Không có cạnh liên kết nào ở độ sâu {hops}.
								</p>
							) : (
								<div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
									{neighborsQuery.data?.edges.map((ed) => (
										<div
											key={ed.edge_id}
											className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-muted/20 px-3 py-2 text-xs"
										>
											<div className="flex flex-wrap items-center gap-1.5 min-w-0">
												<span className="font-mono font-medium truncate">
													{ed.src_id}
												</span>
												<Badge variant="secondary" className="text-[10px]">
													{ed.relation}
												</Badge>
												<span className="font-mono truncate">{ed.dst_id}</span>
											</div>
											{ed.page_uid && onOpenPage && (
												<Button
													type="button"
													variant="ghost"
													size="sm"
													onClick={() => onOpenPage(ed.page_uid as string)}
												>
													Mở trang {ed.page_uid}
												</Button>
											)}
										</div>
									))}
								</div>
							)}
						</div>
					</div>
				)}
			</CardContent>
		</Card>
	);
}
