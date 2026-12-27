import { AlertTriangle, EyeOff, ShieldCheck } from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
import client, { apiUrl } from "@/api/client";
import {
	type CoverAbstractionStyle,
	type StreamModeLevels,
	type StreamModeRules,
	strengthToLevel,
} from "@/api/streamMode";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { BlurredCover } from "@/components/ui/BlurredCover";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { GroupedTagSelector } from "@/components/ui/GroupedTagSelector";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import type { BlurTag } from "@/hooks/useMangaBlur";
import {
	encodeCoverKeyRef,
	extractStorageCoverKey,
	getSyntheticStylePreviewUrl,
	SAFE_COVER_PATH,
} from "@/lib/coverSafety";

export interface StreamModeSettingsFieldsProps {
	draft: StreamModeRules;
	onChange: (next: StreamModeRules) => void;
	hideRating: boolean;
	onHideRatingChange: (next: boolean) => void;
	allTags: BlurTag[];
	idPrefix: string;
	compact?: boolean;
}

const PRESET_STRENGTHS: Array<{ value: number; label: string }> = [
	{ value: 0, label: "0% Tắt" },
	{ value: 20, label: "20% Rất nhẹ" },
	{ value: 35, label: "35% Nhẹ" },
	{ value: 60, label: "60% Vừa" },
	{ value: 90, label: "90% Mạnh" },
];

const RATING_ROWS: Array<{
	key: keyof StreamModeLevels;
	label: string;
	hint: string;
}> = [
	{ key: "suggestive", label: "Suggestive", hint: "Gợi cảm nhẹ" },
	{ key: "erotica", label: "Erotica", hint: "18+ vừa" },
	{ key: "pornographic", label: "Pornographic", hint: "18+ nặng" },
	{ key: "unknown", label: "Chưa phân loại", hint: "Mặc định che an toàn" },
];

const STYLE_OPTIONS: Array<{
	value: CoverAbstractionStyle;
	label: string;
	hint: string;
}> = [
	{
		value: "mesh",
		label: "Làm mờ mượt (Khuyến nghị)",
		hint: "Giữ rõ bố cục, không vỡ mảng",
	},
	{
		value: "cutout",
		label: "Mảng cắt giấy",
		hint: "Poster trừu tượng",
	},
	{ value: "mosaic", label: "Kính màu", hint: "Ô Voronoi có viền" },
	{
		value: "bands",
		label: "Dải bảng màu",
		hint: "Kín nhất, chỉ giữ tỷ lệ màu",
	},
];

function describeStrength(value: number): string {
	const v = Math.min(Math.max(Math.round(value), 0), 100);
	if (v === 0) return "0% · Tắt";
	if (v <= 29) return `${v}% · Rất nhẹ`;
	if (v <= 55) return `${v}% · Nhẹ`;
	if (v <= 79) return `${v}% · Vừa`;
	if (v <= 99) return `${v}% · Mạnh`;
	return "100% · Dải màu";
}

function strengthsToLevels(strengths: StreamModeLevels): StreamModeLevels {
	return {
		suggestive: strengthToLevel(strengths.suggestive),
		erotica: strengthToLevel(strengths.erotica),
		pornographic: strengthToLevel(strengths.pornographic),
		unknown: strengthToLevel(strengths.unknown),
	};
}

export const StreamModeSettingsFields: React.FC<
	StreamModeSettingsFieldsProps
> = ({
	draft,
	onChange,
	hideRating,
	onHideRatingChange,
	allTags,
	idPrefix,
}) => {
	const [sampleSafeKey, setSampleSafeKey] = useState<string | null>(null);
	const [sampleSafeUrl, setSampleSafeUrl] = useState<string | null>(null);

	const hasActiveTagRules =
		draft.tag_groups.length > 0 || draft.tag_ids.length > 0;
	const activeRatingStrengths = Object.values(draft.strengths).filter(
		(v) => v > 0,
	);
	const effectiveMaxStrength = Math.max(
		0,
		...activeRatingStrengths,
		hasActiveTagRules ? draft.tag_strength : 0,
	);
	const activeStrengthValues = [
		...activeRatingStrengths,
		...(hasActiveTagRules ? [draft.tag_strength] : []),
	];

	const [previewStrength, setPreviewStrength] = useState<number>(
		() => effectiveMaxStrength,
	);
	const [debouncedPreviewStrength, setDebouncedPreviewStrength] =
		useState<number>(() => effectiveMaxStrength);

	useEffect(() => {
		setPreviewStrength(effectiveMaxStrength);
	}, [effectiveMaxStrength]);

	useEffect(() => {
		const timer = window.setTimeout(() => {
			setDebouncedPreviewStrength(previewStrength);
		}, 150);
		return () => window.clearTimeout(timer);
	}, [previewStrength]);

	useEffect(() => {
		let active = true;
		client
			.get("/api/manga/", { params: { limit: 20 } })
			.then((res) => {
				if (!active) return;
				const items = Array.isArray(res.data?.items)
					? res.data.items
					: Array.isArray(res.data)
						? res.data
						: [];
				const safeItem = items.find(
					(m: {
						content_rating?: string | null;
						minio_cover_key?: string | null;
						cover_url?: string | null;
					}) =>
						(m.content_rating || "").toLowerCase() === "safe" &&
						Boolean(m.minio_cover_key || extractStorageCoverKey(m.cover_url)),
				);
				if (safeItem) {
					const key =
						safeItem.minio_cover_key ||
						extractStorageCoverKey(safeItem.cover_url);
					if (
						key &&
						(key.startsWith("covers/") || key.startsWith("cover-arts/"))
					) {
						setSampleSafeKey(key);
						if (typeof safeItem.cover_url === "string" && safeItem.cover_url) {
							setSampleSafeUrl(safeItem.cover_url);
						}
					}
				}
			})
			.catch(() => {
				// Offline or mocked test: use synthetic preview
			});
		return () => {
			active = false;
		};
	}, []);

	const safeTags = Array.isArray(allTags) ? allTags : [];
	const uniqueTagGroups = useMemo(
		() =>
			Array.from(
				new Set(safeTags.map((t) => t.group).filter(Boolean) as string[]),
			).sort(),
		[safeTags],
	);

	const syntheticFallback = useMemo(
		() => getSyntheticStylePreviewUrl(draft.style, draft.mute_skin),
		[draft.style, draft.mute_skin],
	);
	const previewSrc = useMemo(() => {
		if (!sampleSafeKey) return syntheticFallback;
		if (debouncedPreviewStrength <= 0 && sampleSafeUrl) {
			return sampleSafeUrl;
		}
		const token = encodeCoverKeyRef(sampleSafeKey);
		const safeStrength = Math.min(Math.max(debouncedPreviewStrength, 1), 100);
		const level = Math.max(1, strengthToLevel(safeStrength));
		const skinParam = draft.mute_skin ? "&skin=1" : "";
		return apiUrl(
			`${SAFE_COVER_PATH}?ref=${encodeURIComponent(token)}&level=${level}&strength=${safeStrength}&style=${draft.style}${skinParam}`,
		);
	}, [
		sampleSafeKey,
		sampleSafeUrl,
		debouncedPreviewStrength,
		draft.style,
		draft.mute_skin,
		syntheticFallback,
	]);

	const updateStrength = (key: keyof StreamModeLevels, raw: number) => {
		const nextVal = Math.min(Math.max(Math.round(raw), 0), 100);
		const nextStrengths: StreamModeLevels = {
			...draft.strengths,
			[key]: nextVal,
		};
		onChange({
			...draft,
			strengths: nextStrengths,
			levels: strengthsToLevels(nextStrengths),
		});
		setPreviewStrength(nextVal);
	};

	const updateTagStrength = (raw: number) => {
		const nextVal = Math.min(Math.max(Math.round(raw), 0), 100);
		onChange({
			...draft,
			tag_strength: nextVal,
			tag_level: Math.max(1, strengthToLevel(nextVal)),
		});
		setPreviewStrength(nextVal);
	};

	const applyQuickStrength = (rawTarget: number, immediate = false) => {
		const target = Math.min(Math.max(Math.round(rawTarget), 0), 100);
		if (target === 0) {
			const zeroed: StreamModeLevels = {
				suggestive: 0,
				erotica: 0,
				pornographic: 0,
				unknown: 0,
			};
			onChange({
				...draft,
				strengths: zeroed,
				levels: zeroed,
				tag_strength: 0,
				tag_level: 1,
			});
			setPreviewStrength(0);
			if (immediate) setDebouncedPreviewStrength(0);
			return;
		}
		const hasAnyActiveRating = Object.values(draft.strengths).some(
			(v) => v > 0,
		);
		const nextStrengths: StreamModeLevels =
			hasAnyActiveRating || hasActiveTagRules
				? {
						suggestive: draft.strengths.suggestive > 0 ? target : 0,
						erotica: draft.strengths.erotica > 0 ? target : 0,
						pornographic: draft.strengths.pornographic > 0 ? target : 0,
						unknown: draft.strengths.unknown > 0 ? target : 0,
					}
				: {
						suggestive: 0,
						erotica: target,
						pornographic: target,
						unknown: target,
					};
		onChange({
			...draft,
			strengths: nextStrengths,
			levels: strengthsToLevels(nextStrengths),
			tag_strength: target,
			tag_level: Math.max(1, strengthToLevel(target)),
		});
		setPreviewStrength(target);
		if (immediate) setDebouncedPreviewStrength(target);
	};

	const overriddenRatings =
		hasActiveTagRules && draft.tag_strength > 0
			? RATING_ROWS.filter(
					(row) => draft.strengths[row.key] < draft.tag_strength,
				)
			: [];
	const activeTagSummary = [
		draft.tag_groups.length > 0
			? `nhóm ${draft.tag_groups.map((g) => g.toUpperCase()).join(", ")}`
			: "",
		draft.tag_ids.length > 0 ? `${draft.tag_ids.length} thẻ cụ thể` : "",
	]
		.filter(Boolean)
		.join(" và ");

	const activeStyleLabel =
		STYLE_OPTIONS.find((s) => s.value === draft.style)?.label ?? draft.style;

	return (
		<div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_272px] lg:items-start">
			{/* Left Main Controls Column */}
			<div className="min-w-0 space-y-4">
				{/* Card 1: Quick Toggles */}
				<div className="grid gap-3 sm:grid-cols-2">
					<div className="flex items-start justify-between gap-3 rounded-xl border border-border bg-muted/20 p-3.5">
						<div className="min-w-0 space-y-1">
							<Label
								htmlFor={`${idPrefix}-stream-enabled`}
								className="text-sm font-semibold"
							>
								Chế độ Stream (Server)
							</Label>
							<p className="text-xs leading-relaxed text-muted-foreground">
								Che bìa nhạy cảm ở server và xuất PNG an toàn.
							</p>
						</div>
						<Switch
							id={`${idPrefix}-stream-enabled`}
							checked={draft.enabled}
							onCheckedChange={(checked) =>
								onChange({ ...draft, enabled: checked })
							}
							className="mt-0.5 shrink-0"
						/>
					</div>

					<div className="flex items-start justify-between gap-3 rounded-xl border border-border bg-muted/20 p-3.5">
						<div className="min-w-0 space-y-1">
							<Label
								htmlFor={`${idPrefix}-hide-rating`}
								className="text-sm font-semibold"
							>
								Ẩn điểm cá nhân
							</Label>
							<p className="text-xs leading-relaxed text-muted-foreground">
								Làm mờ điểm đánh giá trên máy này khi chia sẻ màn hình.
							</p>
						</div>
						<Switch
							id={`${idPrefix}-hide-rating`}
							checked={hideRating}
							onCheckedChange={onHideRatingChange}
							className="mt-0.5 shrink-0"
						/>
					</div>
				</div>

				{/* Card 2: Master Strength & Style */}
				<div className="space-y-4 rounded-xl border border-border bg-muted/20 p-4">
					<div className="space-y-3">
						<div className="flex items-center justify-between gap-2">
							<Label
								htmlFor={`${idPrefix}-master-strength`}
								className="text-sm font-semibold text-foreground"
							>
								Độ làm mờ chung (0% – 100%)
							</Label>
							<Badge
								variant="secondary"
								className="shrink-0 font-mono tabular-nums"
							>
								{describeStrength(effectiveMaxStrength)}
							</Badge>
						</div>

						<Slider
							id={`${idPrefix}-master-strength`}
							data-testid={`${idPrefix}-master-strength`}
							min={0}
							max={100}
							step={1}
							value={[effectiveMaxStrength]}
							aria-label="Độ làm mờ chung"
							onValueChange={([v]) => applyQuickStrength(v)}
						/>

						<div
							data-testid="stream-level-presets"
							className="grid grid-cols-2 gap-1.5 sm:grid-cols-5"
						>
							{PRESET_STRENGTHS.map((preset) => {
								const isActive =
									preset.value === 0
										? effectiveMaxStrength === 0 && draft.tag_strength === 0
										: activeStrengthValues.length > 0 &&
											effectiveMaxStrength === preset.value &&
											activeStrengthValues.every((v) => v === preset.value);
								return (
									<Button
										key={preset.value}
										type="button"
										size="sm"
										variant={isActive ? "default" : "outline"}
										data-testid={`preset-strength-${preset.value}`}
										aria-pressed={isActive}
										className="h-8 w-full justify-center px-2 text-xs tabular-nums"
										onClick={() => applyQuickStrength(preset.value, true)}
									>
										{preset.label}
									</Button>
								);
							})}
						</div>
					</div>

					<Separator />

					<div className="grid gap-3 sm:grid-cols-2 sm:items-end">
						<div className="min-w-0 space-y-1.5">
							<Label
								htmlFor={`${idPrefix}-style`}
								className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
							>
								Kiểu vẽ / làm mờ
							</Label>
							<Select
								value={draft.style}
								onValueChange={(val) =>
									onChange({
										...draft,
										style: val as CoverAbstractionStyle,
									})
								}
							>
								<SelectTrigger id={`${idPrefix}-style`} className="h-9 w-full">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{STYLE_OPTIONS.map((opt) => (
										<SelectItem key={opt.value} value={opt.value}>
											{opt.label} — {opt.hint}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>

						<div className="flex min-h-9 items-center justify-between gap-3 rounded-lg border border-border bg-card/60 px-3 py-2">
							<div className="min-w-0 space-y-0.5">
								<Label
									htmlFor={`${idPrefix}-mute-skin`}
									className="text-xs font-semibold"
								>
									Trung hoà tông màu da
								</Label>
								<p className="text-xs text-muted-foreground">
									Đổi màu da sang xám lạnh
								</p>
							</div>
							<Switch
								id={`${idPrefix}-mute-skin`}
								checked={draft.mute_skin}
								onCheckedChange={(checked) =>
									onChange({ ...draft, mute_skin: checked })
								}
								className="shrink-0"
							/>
						</div>
					</div>
				</div>

				{/* Card 3: Fine-grained Rating Sliders */}
				<div className="space-y-3">
					<span className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
						Chỉnh riêng theo phân loại (0% – 100%)
					</span>
					<div className="grid gap-3 sm:grid-cols-2">
						{RATING_ROWS.map((row) => {
							const val = draft.strengths[row.key];
							return (
								<div
									key={row.key}
									className="space-y-3 rounded-xl border border-border bg-muted/20 p-3.5"
								>
									<div className="flex items-start justify-between gap-2">
										<div className="min-w-0">
											<Label
												htmlFor={`${idPrefix}-strength-${row.key}`}
												className="text-xs font-semibold"
											>
												{row.label}
											</Label>
											<p className="text-xs text-muted-foreground">
												{row.hint}
											</p>
										</div>
										<Badge
											variant="secondary"
											className="shrink-0 font-mono tabular-nums"
										>
											{describeStrength(val)}
										</Badge>
									</div>
									<Slider
										id={`${idPrefix}-strength-${row.key}`}
										data-testid={`${idPrefix}-strength-${row.key}`}
										min={0}
										max={100}
										step={1}
										value={[val]}
										aria-label={`Độ làm mờ cho ${row.label}`}
										onValueChange={([v]) => updateStrength(row.key, v)}
									/>
								</div>
							);
						})}
					</div>
				</div>

				{/* Card 4: Tag Group & Tag Rules */}
				<div className="space-y-3.5 rounded-xl border border-border bg-muted/20 p-4">
					<div className="space-y-3">
						<div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
							<div className="space-y-0.5">
								<span className="block text-xs font-semibold uppercase tracking-wider text-foreground">
									Che theo nhóm thẻ &amp; thẻ cụ thể
								</span>
								<p className="text-xs leading-relaxed text-muted-foreground">
									Độ làm mờ tối thiểu áp dụng cho mọi truyện khớp thẻ hoặc nhóm
									thẻ đã chọn. Đặt 0% để không ép che theo thẻ.
								</p>
							</div>
							<Badge
								variant="secondary"
								className="w-fit shrink-0 font-mono tabular-nums"
							>
								{describeStrength(draft.tag_strength)}
							</Badge>
						</div>
						<Slider
							id={`${idPrefix}-tag-strength`}
							data-testid={`${idPrefix}-tag-strength`}
							min={0}
							max={100}
							step={1}
							value={[draft.tag_strength]}
							aria-label="Độ làm mờ tối thiểu theo thẻ"
							onValueChange={([v]) => updateTagStrength(v)}
						/>
					</div>

					{overriddenRatings.length > 0 && (
						<Alert
							data-testid="tag-level-override-warning"
							className="border-warning-border bg-warning-subtle text-warning-foreground"
						>
							<AlertTriangle className="size-4" aria-hidden="true" />
							<AlertTitle className="text-xs font-semibold">
								Quy tắc thẻ đang ghi đè mức phân loại thấp hơn
							</AlertTitle>
							<AlertDescription className="text-xs text-warning-foreground/90">
								Đang bật che theo {activeTagSummary} ở {draft.tag_strength}%.
								Mọi truyện gắn các thẻ này sẽ luôn bị làm mờ tối thiểu ở{" "}
								{draft.tag_strength}% dù phân loại (
								{overriddenRatings.map((r) => r.label).join(", ")}) đặt thấp
								hơn. Hãy kéo thanh thẻ xuống thấp hơn (hoặc 0%) nếu muốn dùng
								mức nhẹ hơn.
							</AlertDescription>
						</Alert>
					)}

					{uniqueTagGroups.length > 0 && (
						<div className="space-y-2">
							<span className="block text-xs font-semibold text-muted-foreground">
								Che cả nhóm thẻ
							</span>
							<div className="flex flex-wrap gap-2">
								{uniqueTagGroups.map((g) => {
									const lower = g.toLowerCase();
									const selected = draft.tag_groups.includes(lower);
									return (
										<Button
											key={lower}
											type="button"
											size="xs"
											variant={selected ? "default" : "outline"}
											onClick={() =>
												onChange({
													...draft,
													tag_groups: selected
														? draft.tag_groups.filter((x) => x !== lower)
														: [...draft.tag_groups, lower],
												})
											}
										>
											{g}
										</Button>
									);
								})}
							</div>
						</div>
					)}

					{safeTags.length > 0 && (
						<div className="space-y-2">
							<span className="block text-xs font-semibold text-muted-foreground">
								Che theo thẻ cụ thể
							</span>
							<GroupedTagSelector
								allTags={safeTags}
								selectedTags={draft.tag_ids}
								onChange={(tags) => onChange({ ...draft, tag_ids: tags })}
								placeholder="Chọn thẻ cần che..."
							/>
						</div>
					)}
				</div>
			</div>

			{/* Right Sticky Live Preview Panel */}
			<aside className="order-first space-y-3.5 rounded-2xl border border-border bg-card p-4 shadow-xs lg:order-last lg:sticky lg:top-0">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<Badge
						variant={draft.enabled ? "default" : "secondary"}
						className="gap-1"
					>
						{draft.enabled ? (
							<ShieldCheck className="size-3.5" aria-hidden="true" />
						) : (
							<EyeOff className="size-3.5" aria-hidden="true" />
						)}
						<span>{draft.enabled ? "Đang BẬT" : "Đang TẮT"}</span>
					</Badge>
					<Badge variant="outline">
						{sampleSafeKey ? "Bìa safe mẫu" : "Hình minh hoạ"}
					</Badge>
				</div>

				<div className="relative mx-auto aspect-[2/3] w-36 overflow-hidden rounded-xl border border-border bg-muted shadow-sm sm:w-40 lg:w-44">
					<BlurredCover
						src={previewSrc}
						fallbackSrc={syntheticFallback}
						alt="Xem thử"
						censored={debouncedPreviewStrength > 0}
						shouldBlur={false}
						showCensoredTitle={false}
						className="h-full w-full object-cover"
					/>
				</div>

				<div className="space-y-2.5 text-xs">
					<p className="text-center leading-relaxed text-muted-foreground">
						Kiểu <strong className="text-foreground">{activeStyleLabel}</strong>{" "}
						·{" "}
						{debouncedPreviewStrength <= 0
							? "0% (không làm mờ)"
							: draft.mute_skin
								? "Bật trung hoà da"
								: "Giữ màu gốc"}
					</p>

					<p
						data-testid="effective-level-summary"
						className="rounded-lg border border-border/70 bg-muted/40 px-3 py-2 leading-relaxed text-muted-foreground"
					>
						{hasActiveTagRules
							? `Đang áp dụng cho ${activeTagSummary}: ${describeStrength(draft.tag_strength)}`
							: effectiveMaxStrength > 0
								? `Độ mờ cao nhất đang bật: ${describeStrength(effectiveMaxStrength)}`
								: "Tất cả phân loại và thẻ đang ở 0% (không làm mờ)"}
						{draft.mute_skin
							? " · Trung hoà da đang BẬT (chuyển tông da sang xám)"
							: ""}
					</p>

					{(draft.style === "cutout" || draft.mute_skin) && (
						<p className="rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 leading-relaxed text-muted-foreground">
							Gợi ý: chọn kiểu &quot;Làm mờ mượt&quot; và tắt &quot;Trung hoà
							màu da&quot; để giữ rõ bố cục &amp; màu gốc.
						</p>
					)}
				</div>
			</aside>
		</div>
	);
};
