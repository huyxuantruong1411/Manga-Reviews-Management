import { Layers, Redo2, RotateCcw, Undo2 } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { BoardState } from "@/features/tierboard/model";
import {
	buildProtoContainers,
	buildSyntheticItems,
	loadProtoItems,
	PROTO_POOL_ID,
	PROTO_ROWS,
	type ProtoCardItem,
} from "@/features/tierboard/prototype/protoData";
import { TierBoard } from "@/features/tierboard/TierBoard";
import type {
	BoardCardItem,
	BoardViewSettings,
} from "@/features/tierboard/types";
import { useBoardHistory } from "@/features/tierboard/useBoardHistory";
import type { CardSize } from "@/types/tierlist";

function protoItemsToBoard(items: ProtoCardItem[]): {
	board: BoardState;
	itemsById: Map<string, BoardCardItem>;
} {
	const containers = buildProtoContainers(items);
	const itemsById = new Map<string, BoardCardItem>();
	for (const item of items) {
		itemsById.set(item.id, {
			manga_id: item.id,
			title: item.title,
			cover_url: item.coverUrl,
			default_cover_url: item.coverUrl,
			content_rating: item.contentRating,
			tag_ids: item.tagIds,
			cover_censored: item.coverCensored,
			personal_rating: item.personalRating,
			year: item.year,
		});
	}
	return {
		board: {
			rows: PROTO_ROWS.map((r) => ({
				id: r.id,
				label: r.label,
				colorKey: r.colorKey,
				description: null,
				itemIds: containers[r.id] ?? [],
			})),
			poolIds: containers[PROTO_POOL_ID] ?? [],
			excludedIds: [],
		},
		itemsById,
	};
}

export const TierboardPrototypePage: React.FC = () => {
	const [targetCount, setTargetCount] = useState<200 | 300>(200);
	const [realCount, setRealCount] = useState(0);
	const [commitCount, setCommitCount] = useState(0);
	const [settings, setSettings] = useState<BoardViewSettings>({
		card_aspect: "portrait",
		card_size: "normal",
		show_title: false,
		show_rating: false,
	});

	const initial = useMemo(
		() => protoItemsToBoard(buildSyntheticItems(200)),
		[],
	);
	const [itemsById, setItemsById] = useState<Map<string, BoardCardItem>>(
		initial.itemsById,
	);
	const history = useBoardHistory({ board: initial.board });

	useEffect(() => {
		let cancelled = false;
		loadProtoItems(targetCount).then(({ items, realCount: rc }) => {
			if (cancelled) return;
			const next = protoItemsToBoard(items);
			setRealCount(rc);
			setItemsById(next.itemsById);
			history.reset({ board: next.board });
			setCommitCount(0);
		});
		return () => {
			cancelled = true;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [targetCount, history.reset]);

	const handleCommitBoard = useCallback(
		(nextBoard: BoardState) => {
			if (history.commit(nextBoard)) {
				setCommitCount((c) => c + 1);
			}
		},
		[history],
	);

	const handleCardSizeChange = useCallback((size: CardSize) => {
		setSettings((prev) => ({ ...prev, card_size: size }));
	}, []);

	const handleReset = useCallback(() => {
		const synth = protoItemsToBoard(
			Array.from(itemsById.values()).map((it, idx) => ({
				id: it.manga_id,
				title: it.title,
				coverUrl: it.cover_url || "",
				contentRating: it.content_rating || "safe",
				tagIds: it.tag_ids || [],
				coverCensored: Boolean(it.cover_censored),
				personalRating: it.personal_rating ?? null,
				year: it.year ?? String(2005 + (idx % 22)),
			})),
		);
		history.reset({ board: synth.board });
		setCommitCount(0);
	}, [history, itemsById]);

	return (
		<div className="mx-auto max-w-7xl space-y-4 px-3 py-4 sm:px-6">
			<header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
				<div className="flex items-center gap-2.5">
					<Layers className="size-5 text-primary" aria-hidden="true" />
					<div>
						<h1 className="text-lg font-bold text-foreground">
							TierBoard Engine Testbed (WP1)
						</h1>
						<p className="text-xs text-muted-foreground">
							@dnd-kit/react 0.5.4 · {itemsById.size} thẻ ({realCount} bìa thật)
							· Phím 1–9 chuyển hàng, 0 về kho, X ẩn, Ctrl+Z / Ctrl+Shift+Z
						</p>
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<Badge variant="secondary" data-testid="proto-commits">
						Commits: {commitCount}
					</Badge>
					<div className="flex items-center gap-1 rounded-lg border border-border p-0.5">
						<Button
							type="button"
							size="sm"
							variant={targetCount === 200 ? "default" : "ghost"}
							onClick={() => setTargetCount(200)}
						>
							200
						</Button>
						<Button
							type="button"
							size="sm"
							variant={targetCount === 300 ? "default" : "ghost"}
							onClick={() => setTargetCount(300)}
						>
							300
						</Button>
					</div>
					<Button
						type="button"
						size="icon-sm"
						variant="outline"
						aria-label="Hoàn tác"
						disabled={!history.canUndo}
						onClick={() => history.undo()}
					>
						<Undo2 className="size-4" aria-hidden="true" />
					</Button>
					<Button
						type="button"
						size="icon-sm"
						variant="outline"
						aria-label="Làm lại"
						disabled={!history.canRedo}
						onClick={() => history.redo()}
					>
						<Redo2 className="size-4" aria-hidden="true" />
					</Button>
					<Button
						type="button"
						size="sm"
						variant="outline"
						onClick={handleReset}
					>
						<RotateCcw className="mr-1.5 size-3.5" aria-hidden="true" />
						Đặt lại
					</Button>
				</div>
			</header>

			<TierBoard
				board={history.board}
				itemsById={itemsById}
				settings={settings}
				onCommitBoard={handleCommitBoard}
				onUndo={() => history.undo()}
				onRedo={() => history.redo()}
				canUndo={history.canUndo}
				canRedo={history.canRedo}
				onCardSizeChange={handleCardSizeChange}
			/>
		</div>
	);
};

export default TierboardPrototypePage;
