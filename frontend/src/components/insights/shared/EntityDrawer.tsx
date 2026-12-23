import { ArrowUpRight, BookOpen, ExternalLink } from "lucide-react";
import type React from "react";
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from "@/components/ui/sheet";
import {
	labelAspectVi,
	labelFieldVi,
} from "@/config/insights/insightTemplates";
import { parseFitReason } from "@/lib/insightScoring";
import type {
	CreatorConsistencyRow,
	FocusTarget,
	MangaInsightProfileRow,
	ReviewAspectRow,
	TagSynergyRow,
	TasteCalibrationRow,
} from "@/types/insights";
import { ReliabilityBadge } from "./ReliabilityBadge";

export interface EntityDrawerProps {
	focus: FocusTarget | null;
	onClose: () => void;
	tasteRows?: TasteCalibrationRow[];
	synergyRows?: TagSynergyRow[];
	creatorRows?: CreatorConsistencyRow[];
	mangaRows?: MangaInsightProfileRow[];
	aspectRows?: ReviewAspectRow[];
	onOpenExplorer?: (
		presetId: string,
		focusCol: string,
		focusVal: string,
	) => void;
}

export const EntityDrawer: React.FC<EntityDrawerProps> = ({
	focus,
	onClose,
	tasteRows = [],
	synergyRows = [],
	creatorRows = [],
	mangaRows = [],
	aspectRows = [],
	onOpenExplorer,
}) => {
	const content = useMemo(() => {
		if (!focus) return null;

		if (focus.type === "tag") {
			const tagRow =
				tasteRows.find(
					(r) =>
						r.dimension_type === "tag" &&
						r.cohort_scope === "all_library" &&
						(r.dimension_entity_id === focus.key ||
							r.dimension_value === focus.key),
				) ?? null;
			const tagId = tagRow?.dimension_entity_id ?? focus.key;
			const tagLabel = tagRow?.dimension_value ?? focus.key;

			const paired = synergyRows
				.filter((s) => s.tag_id_a === tagId || s.tag_id_b === tagId)
				.sort((a, b) => (b.smoothed_pmi ?? -99) - (a.smoothed_pmi ?? -99))
				.slice(0, 5);

			const backlog = mangaRows
				.filter(
					(m) =>
						(m.read_status === "unread" || m.read_status === "plan_to_read") &&
						(m.tag_ids_csv ?? "").split(",").includes(tagId),
				)
				.sort((a, b) => (b.predicted_rating ?? -1) - (a.predicted_rating ?? -1))
				.slice(0, 10);

			return {
				title: `Tag: ${tagLabel}`,
				description:
					"Chi tiết hiệu ứng gu đọc, tag kết hợp và backlog liên quan.",
				body: (
					<div className="space-y-5 text-xs">
						{tagRow ? (
							<div className="space-y-2 rounded-xl border border-border bg-muted/30 p-3">
								<div className="flex flex-wrap items-center justify-between gap-2">
									<ReliabilityBadge
										status={tagRow.reliability_status}
										n={tagRow.rated_manga_count}
										showCount
									/>
									{tagRow.passes_fdr && tagRow.fdr_q_value !== null && (
										<Badge variant="outline">
											FDR q={tagRow.fdr_q_value.toFixed(3)}
										</Badge>
									)}
								</div>
								<div className="grid grid-cols-2 gap-2 tabular-nums">
									<div>
										<p className="text-muted-foreground">Shrunk Mean</p>
										<p className="font-heading text-base font-bold">
											{tagRow.shrunk_mean_personal_rating?.toFixed(2) ?? "—"}
										</p>
									</div>
									<div>
										<p className="text-muted-foreground">Raw Mean</p>
										<p className="font-heading text-base font-bold">
											{tagRow.raw_mean_personal_rating?.toFixed(2) ?? "—"}
										</p>
									</div>
									<div>
										<p className="text-muted-foreground">Tổng manga</p>
										<p className="font-semibold">{tagRow.total_manga_count}</p>
									</div>
									<div>
										<p className="text-muted-foreground">Shrunk Lift</p>
										<p className="font-semibold">
											{tagRow.shrunk_lift_vs_baseline !== null
												? `${tagRow.shrunk_lift_vs_baseline >= 0 ? "+" : ""}${tagRow.shrunk_lift_vs_baseline.toFixed(2)}`
												: "—"}
										</p>
									</div>
								</div>
							</div>
						) : (
							<p className="text-muted-foreground">
								Không tìm thấy dòng chi tiết trong mart hiện tại.
							</p>
						)}

						<div className="flex flex-wrap gap-2">
							<Button asChild size="sm">
								<Link
									to={`/?selectedTags=${encodeURIComponent(tagId)}&readStatuses=unread,plan_to_read`}
								>
									<ExternalLink className="size-3.5" />
									<span>Xem backlog trong thư viện</span>
								</Link>
							</Button>
							{onOpenExplorer && (
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={() =>
										onOpenExplorer(
											"taste-calibration",
											"dimension_entity_id",
											tagId,
										)
									}
								>
									<ArrowUpRight className="size-3.5" />
									<span>Mở Explorer</span>
								</Button>
							)}
						</div>

						{paired.length > 0 && (
							<div className="space-y-2">
								<p className="font-heading text-sm font-bold">
									Top 5 tag kết hợp
								</p>
								<div className="space-y-1.5">
									{paired.map((p) => {
										const other =
											p.tag_id_a === tagId ? p.tag_label_b : p.tag_label_a;
										return (
											<div
												key={p.mart_row_key}
												className="flex items-center justify-between rounded-lg border border-border px-2.5 py-1.5 tabular-nums"
											>
												<span className="font-medium">{other}</span>
												<span className="text-muted-foreground">
													PMI {p.smoothed_pmi?.toFixed(2) ?? "—"} · n=
													{p.co_occurrence_count}
												</span>
											</div>
										);
									})}
								</div>
							</div>
						)}

						{backlog.length > 0 && (
							<div className="space-y-2">
								<p className="font-heading text-sm font-bold">
									Backlog gợi ý thuộc tag
								</p>
								<div className="space-y-1.5">
									{backlog.map((m) => (
										<Link
											key={m.manga_id}
											to={`/manga/${encodeURIComponent(m.manga_id)}`}
											className="flex items-center justify-between gap-2 rounded-lg border border-border px-2.5 py-2 hover:bg-accent/50"
										>
											<span className="truncate font-medium text-foreground">
												{m.manga_title}
											</span>
											<Badge
												variant="outline"
												className="shrink-0 tabular-nums"
											>
												{m.predicted_rating?.toFixed(1) ?? "—"}
											</Badge>
										</Link>
									))}
								</div>
							</div>
						)}
					</div>
				),
			};
		}

		if (focus.type === "pair") {
			const pair =
				synergyRows.find((s) => s.mart_row_key === focus.key) ?? null;
			const matchingBacklog = pair
				? mangaRows
						.filter((m) => {
							const tags = (m.tag_ids_csv ?? "").split(",");
							return (
								(m.read_status === "unread" ||
									m.read_status === "plan_to_read") &&
								tags.includes(pair.tag_id_a) &&
								tags.includes(pair.tag_id_b)
							);
						})
						.slice(0, 10)
				: [];

			return {
				title: pair
					? `${pair.tag_label_a} × ${pair.tag_label_b}`
					: `Cặp tag: ${focus.key}`,
				description:
					"Phân tích đồng xuất hiện (support, confidence, PMI, excess lift).",
				body: pair ? (
					<div className="space-y-4 text-xs">
						<div className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-muted/30 p-3 tabular-nums">
							<div>
								<p className="text-muted-foreground">Số lần cùng xuất hiện</p>
								<p className="font-bold">{pair.co_occurrence_count}</p>
							</div>
							<div>
								<p className="text-muted-foreground">Smoothed PMI</p>
								<p className="font-bold">
									{pair.smoothed_pmi?.toFixed(2) ?? "—"}
								</p>
							</div>
							<div>
								<p className="text-muted-foreground">Confidence A→B</p>
								<p className="font-bold">
									{pair.confidence_a_to_b !== null
										? `${Math.round(pair.confidence_a_to_b * 100)}%`
										: "—"}
								</p>
							</div>
							<div>
								<p className="text-muted-foreground">Confidence B→A</p>
								<p className="font-bold">
									{pair.confidence_b_to_a !== null
										? `${Math.round(pair.confidence_b_to_a * 100)}%`
										: "—"}
								</p>
							</div>
							<div>
								<p className="text-muted-foreground">Shrunk Rating Lift</p>
								<p className="font-bold">
									{pair.shrunk_rating_lift?.toFixed(2) ?? "—"}
								</p>
							</div>
							<div>
								<p className="text-muted-foreground">Synergy Excess Lift</p>
								<p className="font-bold">
									{pair.synergy_excess_lift?.toFixed(2) ?? "—"}
								</p>
							</div>
						</div>
						<Button asChild size="sm">
							<Link
								to={`/?selectedTags=${encodeURIComponent(`${pair.tag_id_a},${pair.tag_id_b}`)}&tagMode=all`}
							>
								<ExternalLink className="size-3.5" />
								<span>Xem trong thư viện (cả 2 tag)</span>
							</Link>
						</Button>
						{matchingBacklog.length > 0 && (
							<div className="space-y-1.5">
								<p className="font-heading text-sm font-bold">
									Backlog chứa cả 2 tag
								</p>
								{matchingBacklog.map((m) => (
									<Link
										key={m.manga_id}
										to={`/manga/${encodeURIComponent(m.manga_id)}`}
										className="block truncate rounded-lg border border-border px-2.5 py-2 font-medium hover:bg-accent/50"
									>
										{m.manga_title}
									</Link>
								))}
							</div>
						)}
					</div>
				) : (
					<p className="text-xs text-muted-foreground">
						Không tìm thấy cặp tag trong release hiện tại.
					</p>
				),
			};
		}

		if (focus.type === "creator") {
			const creator =
				creatorRows.find(
					(c) => c.creator_id === focus.key || c.mart_row_key === focus.key,
				) ?? null;
			const works = creator
				? mangaRows
						.filter((m) =>
							(m.canonical_creator_ids_csv ?? "")
								.split(",")
								.includes(creator.creator_id),
						)
						.sort(
							(a, b) => (b.personal_rating ?? -1) - (a.personal_rating ?? -1),
						)
						.slice(0, 20)
				: [];
			const authorHref = creator?.creator_slug
				? `/author/${encodeURIComponent(creator.creator_id)}/${encodeURIComponent(creator.creator_slug)}`
				: creator
					? `/author/${encodeURIComponent(creator.creator_name)}`
					: null;

			return {
				title: creator
					? `${creator.creator_name} (${creator.role})`
					: `Tác giả: ${focus.key}`,
				description:
					"Hồ sơ nhất quán điểm cá nhân và danh mục tác phẩm trong thư viện.",
				body: creator ? (
					<div className="space-y-4 text-xs">
						<div className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-muted/30 p-3 tabular-nums">
							<div>
								<p className="text-muted-foreground">Shrunk Mean</p>
								<p className="font-bold">
									{creator.shrunk_mean_rating?.toFixed(2) ?? "—"}
								</p>
							</div>
							<div>
								<p className="text-muted-foreground">Độ lệch chuẩn (σ)</p>
								<p className="font-bold">
									{creator.rating_stddev?.toFixed(2) ?? "—"}
								</p>
							</div>
							<div>
								<p className="text-muted-foreground">Đã chấm / Tổng</p>
								<p className="font-bold">
									{creator.rated_work_count} / {creator.distinct_manga_count}
								</p>
							</div>
							<div>
								<p className="text-muted-foreground">Chưa đọc</p>
								<p className="font-bold">{creator.backlog_work_count ?? "—"}</p>
							</div>
						</div>
						{authorHref && (
							<Button asChild size="sm">
								<Link to={authorHref}>
									<ExternalLink className="size-3.5" />
									<span>Mở trang tác giả</span>
								</Link>
							</Button>
						)}
						{works.length > 0 && (
							<div className="space-y-1.5">
								<p className="font-heading text-sm font-bold">
									Tác phẩm trong thư viện
								</p>
								{works.map((w) => (
									<Link
										key={w.manga_id}
										to={`/manga/${encodeURIComponent(w.manga_id)}`}
										className="flex items-center justify-between gap-2 rounded-lg border border-border px-2.5 py-2 hover:bg-accent/50"
									>
										<span className="truncate font-medium">
											{w.manga_title}
										</span>
										<span className="shrink-0 text-muted-foreground tabular-nums">
											{w.personal_rating !== null
												? `${w.personal_rating}/10`
												: w.read_status}
										</span>
									</Link>
								))}
							</div>
						)}
					</div>
				) : (
					<p className="text-xs text-muted-foreground">
						Không tìm thấy tác giả trong mart hiện tại.
					</p>
				),
			};
		}

		if (focus.type === "manga") {
			const m = mangaRows.find((r) => r.manga_id === focus.key) ?? null;
			const reasons = m
				? [m.fit_reason_1, m.fit_reason_2, m.fit_reason_3]
						.map(parseFitReason)
						.filter((r): r is NonNullable<typeof r> => r !== null)
				: [];

			return {
				title: m?.manga_title ?? `Manga: ${focus.key}`,
				description:
					"Giải thích điểm Taste-Fit (Leave-One-Out) & trạng thái metadata.",
				body: m ? (
					<div className="space-y-4 text-xs">
						<div className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-muted/30 p-3 tabular-nums">
							<div>
								<p className="text-muted-foreground">Trạng thái</p>
								<p className="font-bold">{m.read_status}</p>
							</div>
							<div>
								<p className="text-muted-foreground">Dự đoán</p>
								<p className="font-bold">
									{m.predicted_rating?.toFixed(2) ?? "—"}
								</p>
							</div>
							<div>
								<p className="text-muted-foreground">Điểm cá nhân</p>
								<p className="font-bold">{m.personal_rating ?? "Chưa chấm"}</p>
							</div>
							<div>
								<p className="text-muted-foreground">Tuổi backlog</p>
								<p className="font-bold">
									{m.backlog_age_days !== null
										? `${m.backlog_age_days} ngày`
										: "—"}
								</p>
							</div>
						</div>
						{reasons.length > 0 && (
							<div className="space-y-1.5">
								<p className="font-heading text-sm font-bold">Lý do chính</p>
								<div className="flex flex-wrap gap-1.5">
									{reasons.map((rs) => (
										<Badge
											key={`${rs.kind}:${rs.label}`}
											variant="outline"
											className="tabular-nums"
										>
											{rs.liftText} · {rs.label}
										</Badge>
									))}
								</div>
							</div>
						)}
						<Button asChild size="sm">
							<Link to={`/manga/${encodeURIComponent(m.manga_id)}`}>
								<BookOpen className="size-3.5" />
								<span>Mở trang manga</span>
							</Link>
						</Button>
					</div>
				) : (
					<p className="text-xs text-muted-foreground">
						Không tìm thấy thông tin manga trong snapshot.
					</p>
				),
			};
		}

		if (focus.type === "field") {
			const missing = mangaRows
				.filter((m) =>
					(m.missing_key_fields_csv ?? "").split(",").includes(focus.key),
				)
				.slice(0, 30);
			return {
				title: `Thiếu trường: ${labelFieldVi(focus.key)}`,
				description: "Danh sách mẫu manga đang thiếu trường metadata này.",
				body: (
					<div className="space-y-2 text-xs">
						{missing.length === 0 ? (
							<p className="text-muted-foreground">
								Không có manga nào thiếu trường này trong mart hiện tại.
							</p>
						) : (
							missing.map((m) => (
								<Link
									key={m.manga_id}
									to={`/manga/${encodeURIComponent(m.manga_id)}`}
									className="flex items-center justify-between gap-2 rounded-lg border border-border px-2.5 py-2 hover:bg-accent/50"
								>
									<span className="truncate font-medium">{m.manga_title}</span>
									<Badge variant="outline" className="shrink-0">
										Thiếu {m.missing_key_fields_count} trường
									</Badge>
								</Link>
							))
						)}
					</div>
				),
			};
		}

		const aspRows = aspectRows.filter(
			(a) => a.review_cohort === "all_active" && a.aspect === focus.key,
		);
		return {
			title: `Khía cạnh: ${labelAspectVi(focus.key)}`,
			description:
				"Tần suất nhắc tới theo band điểm (không phân tích cảm xúc).",
			body: (
				<div className="space-y-2 text-xs tabular-nums">
					{aspRows.map((a) => (
						<div
							key={a.mart_row_key}
							className="flex items-center justify-between rounded-lg border border-border px-3 py-2"
						>
							<span>{a.rating_band}</span>
							<span className="font-semibold">
								{a.aspect_mention_rate !== null
									? `${(a.aspect_mention_rate * 100).toFixed(1)}%`
									: "—"}{" "}
								(n={a.active_review_count})
							</span>
						</div>
					))}
				</div>
			),
		};
	}, [
		focus,
		tasteRows,
		synergyRows,
		creatorRows,
		mangaRows,
		aspectRows,
		onOpenExplorer,
	]);

	return (
		<Sheet open={Boolean(focus)} onOpenChange={(open) => !open && onClose()}>
			<SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
				{content && (
					<>
						<SheetHeader>
							<SheetTitle>{content.title}</SheetTitle>
							<SheetDescription>{content.description}</SheetDescription>
						</SheetHeader>
						<div className="px-4 pb-8 pt-2">{content.body}</div>
					</>
				)}
			</SheetContent>
		</Sheet>
	);
};
