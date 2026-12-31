import {
	Award,
	BookOpen,
	ExternalLink,
	RefreshCw,
	Star,
	Wrench,
} from "lucide-react";
import React from "react";
import { Link } from "react-router-dom";
import { ReliabilityBadge } from "@/components/insights/shared/ReliabilityBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { labelFieldVi } from "@/config/insights/insightTemplates";
import type { UpdateMangaActionInput } from "@/hooks/useInsightActions";
import { parseFitReason } from "@/lib/insightScoring";
import { getRatingMeta } from "@/lib/ratingScale";
import type { ActionQueueId, MangaInsightProfileRow } from "@/types/insights";

export interface ActionRowCardProps {
	manga: MangaInsightProfileRow;
	queue: ActionQueueId;
	subLens: string;
	displayScore: number | null;
	busy: boolean;
	draftRating: number;
	onDraftRatingChange: (mangaId: string, val: number) => void;
	onExecuteSingle: (input: UpdateMangaActionInput) => Promise<unknown>;
	onMarkDone: (mangaId: string) => void;
}

const LENGTH_LABEL_VI: Record<string, string> = {
	"00_oneshot": "Oneshot",
	"01_1_to_15": "1–15 ch",
	"02_16_to_50": "16–50 ch",
	"03_51_to_150": "51–150 ch",
	"04_151_plus": "151+ ch",
	missing_or_ongoing: "Đang ra / thiếu ch",
};

export const ActionRowCard: React.FC<ActionRowCardProps> = React.memo(
	({
		manga: m,
		queue,
		subLens,
		displayScore,
		busy,
		draftRating,
		onDraftRatingChange,
		onExecuteSingle,
		onMarkDone,
	}) => {
		const reasons = [m.fit_reason_1, m.fit_reason_2, m.fit_reason_3]
			.map(parseFitReason)
			.filter((r): r is NonNullable<typeof r> => r !== null);

		const realReasons = (m.real_metadata_gap_reasons_csv ?? "")
			.split(",")
			.filter(Boolean);
		const legacyMissingFields = (m.missing_key_fields_csv ?? "")
			.split(",")
			.filter(Boolean);
		const metaBadges =
			realReasons.length > 0 ? realReasons : legacyMissingFields;

		const isReviewSub = subLens === "high_rated_review";

		return (
			<div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3.5 md:flex-row md:items-center md:justify-between">
				<div className="min-w-0 flex-1 space-y-1.5">
					<div className="flex flex-wrap items-center gap-2">
						<Link
							to={`/manga/${encodeURIComponent(m.manga_id)}`}
							className="truncate font-heading text-sm font-bold text-foreground hover:text-primary"
						>
							{m.manga_title}
						</Link>
						<Badge variant="outline" className="text-xs">
							{m.read_status}
						</Badge>
						{m.publication_status && (
							<Badge variant="outline" className="text-xs">
								PB: {m.publication_status}
							</Badge>
						)}
						{displayScore !== null &&
							(queue === "next_read" ||
								(queue === "stale_backlog" && subLens === "low_fit") ||
								(queue === "tracker_enrichment" && subLens === "high_fit")) && (
								<Badge variant="secondary" className="text-xs tabular-nums">
									Dự đoán {displayScore.toFixed(2)}/10
								</Badge>
							)}
						{queue === "next_read" && (
							<ReliabilityBadge status={m.fit_confidence} />
						)}
						{m.personal_rating !== null &&
							(queue === "completed_unrated" ||
								queue === "tracker_enrichment") && (
								<Badge variant="secondary" className="text-xs tabular-nums">
									★ {m.personal_rating.toFixed(1)}/10
								</Badge>
							)}
						{m.length_tier_non_oneshot &&
							queue === "next_read" &&
							LENGTH_LABEL_VI[m.length_tier_non_oneshot] && (
								<Badge variant="outline" className="text-xs tabular-nums">
									{LENGTH_LABEL_VI[m.length_tier_non_oneshot]}
								</Badge>
							)}
						{m.is_award_winning && (
							<Badge variant="outline" className="text-xs">
								<Award className="mr-1 size-3" />
								Đạt giải
							</Badge>
						)}
						{m.is_fav_creator_work && queue === "next_read" && (
							<Badge variant="secondary" className="text-xs">
								Tác giả ruột
							</Badge>
						)}
						{m.is_reviewed_unrated && queue === "completed_unrated" && (
							<Badge variant="outline" className="text-xs">
								Đã có review ({m.review_count ?? 1})
							</Badge>
						)}
						{m.has_draft_review && isReviewSub && (
							<Badge variant="outline" className="text-xs">
								Review bản nháp
							</Badge>
						)}
						{(m.downloaded_chapters ?? 0) > 0 && queue === "stale_backlog" && (
							<Badge variant="outline" className="text-xs tabular-nums">
								Đã tải {m.downloaded_chapters} ch
							</Badge>
						)}
						{m.backlog_age_days !== null && queue === "stale_backlog" && (
							<Badge variant="outline" className="text-xs tabular-nums">
								{m.backlog_age_days} ngày
							</Badge>
						)}
					</div>

					<div className="flex flex-wrap gap-1.5">
						{queue === "metadata_fix" ? (
							metaBadges.map((f) => (
								<Badge
									key={f}
									variant="outline"
									className="text-xs text-warning-foreground"
								>
									{labelFieldVi(f)}
								</Badge>
							))
						) : queue === "tracker_enrichment" ? (
							<>
								{m.has_mal_link && (
									<Badge variant="outline" className="text-xs">
										Có link MAL
									</Badge>
								)}
								{m.has_anilist_link && (
									<Badge variant="outline" className="text-xs">
										Có link AniList
									</Badge>
								)}
								{m.has_stale_tracker && (
									<Badge
										variant="outline"
										className="text-xs text-warning-foreground"
									>
										Tracker cũ &gt;30 ngày
									</Badge>
								)}
							</>
						) : (
							reasons.map((rs) => (
								<Badge
									key={`${rs.kind}:${rs.label}`}
									variant="outline"
									className="text-xs tabular-nums"
								>
									{rs.liftText} · {rs.label}
								</Badge>
							))
						)}
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					{queue === "next_read" && (
						<Button
							type="button"
							size="sm"
							disabled={busy}
							onClick={() =>
								void onExecuteSingle({
									kind: "status",
									manga: m,
									targetStatus: "reading",
								})
							}
						>
							<BookOpen className="size-3.5" />
							<span>Bắt đầu đọc</span>
						</Button>
					)}

					{queue === "completed_unrated" &&
						(isReviewSub ? (
							<Button asChild size="sm" variant="outline">
								<Link to={`/manga/${encodeURIComponent(m.manga_id)}`}>
									<Star className="size-3.5" />
									<span>
										{m.has_draft_review ? "Hoàn thiện review" : "Viết review"}
									</span>
								</Link>
							</Button>
						) : (
							<div className="flex flex-wrap items-center gap-2">
								<div className="w-28">
									<Slider
										min={0}
										max={10}
										step={0.5}
										value={[draftRating]}
										onValueChange={([v]) =>
											onDraftRatingChange(m.manga_id, v ?? 7.5)
										}
										aria-label={`Điểm cho ${m.manga_title}`}
									/>
								</div>
								<Input
									type="number"
									min={0}
									max={10}
									step={0.5}
									value={draftRating}
									onChange={(e) => {
										const num = Number.parseFloat(e.target.value);
										if (Number.isFinite(num)) {
											onDraftRatingChange(
												m.manga_id,
												Math.max(0, Math.min(10, num)),
											);
										}
									}}
									aria-label={`Nhập điểm cho ${m.manga_title}`}
									className="h-8 w-16 text-xs tabular-nums"
								/>
								{getRatingMeta(draftRating) && (
									<Badge
										variant="outline"
										className={`whitespace-nowrap font-semibold ${getRatingMeta(draftRating)?.badgeClass}`}
									>
										{getRatingMeta(draftRating)?.shortLabel}
									</Badge>
								)}
								<Button
									type="button"
									size="sm"
									disabled={busy}
									onClick={() =>
										void onExecuteSingle({
											kind: "rating",
											manga: m,
											targetRating: draftRating,
										})
									}
								>
									<Star className="size-3.5" />
									<span>Lưu điểm</span>
								</Button>
							</div>
						))}

					{queue === "stale_backlog" && (
						<>
							{m.is_on_hold_pub_completed && (
								<Button
									type="button"
									size="sm"
									disabled={busy}
									onClick={() =>
										void onExecuteSingle({
											kind: "status",
											manga: m,
											targetStatus: "reading",
										})
									}
								>
									Đọc tiếp
								</Button>
							)}
							{m.is_downloaded_unread && (
								<Button
									type="button"
									size="sm"
									disabled={busy}
									onClick={() =>
										void onExecuteSingle({
											kind: "status",
											manga: m,
											targetStatus: "reading",
										})
									}
								>
									Bắt đầu đọc
								</Button>
							)}
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={busy}
								onClick={() =>
									void onExecuteSingle({
										kind: "status",
										manga: m,
										targetStatus: "on_hold",
									})
								}
							>
								Tạm dừng
							</Button>
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={busy}
								onClick={() =>
									void onExecuteSingle({
										kind: "status",
										manga: m,
										targetStatus: "dropped",
									})
								}
							>
								Bỏ
							</Button>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								disabled={busy}
								onClick={() => onMarkDone(m.manga_id)}
							>
								Giữ
							</Button>
						</>
					)}

					{queue === "metadata_fix" && (
						<>
							{m.has_mangadex_id && (
								<Button
									type="button"
									size="sm"
									disabled={busy}
									onClick={() =>
										void onExecuteSingle({ kind: "sync", manga: m })
									}
								>
									<RefreshCw className="size-3.5" />
									<span>Đồng bộ MangaDex</span>
								</Button>
							)}
							<Button asChild size="sm" variant="outline">
								<Link to={`/manga/${encodeURIComponent(m.manga_id)}`}>
									<Wrench className="size-3.5" />
									<span>Mở để sửa</span>
								</Link>
							</Button>
						</>
					)}

					{queue === "tracker_enrichment" && (
						<Button
							type="button"
							size="sm"
							disabled={busy}
							onClick={() => void onExecuteSingle({ kind: "enrich", manga: m })}
						>
							<RefreshCw className="size-3.5" />
							<span>Đồng bộ MAL/AniList</span>
						</Button>
					)}

					<Button
						asChild
						variant="ghost"
						size="icon-sm"
						aria-label={`Mở ${m.manga_title}`}
					>
						<Link to={`/manga/${encodeURIComponent(m.manga_id)}`}>
							<ExternalLink className="size-3.5" />
						</Link>
					</Button>
				</div>
			</div>
		);
	},
);

ActionRowCard.displayName = "ActionRowCard";
