import { Calendar, ChevronDown, ChevronUp } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	formatPeriodRangeSummary,
	PERIOD_PRESET_OPTIONS,
	resolvePeriodPreset,
} from "@/lib/periodRange";
import type { MangaListSummary } from "@/types/mangaList";
import type { ActivityKind, PeriodPreset, PoolFilter } from "@/types/tierboard";
import { type TagOption, TriStateTagPicker } from "./TriStateTagPicker";

const ACTIVITY_OPTIONS: Array<{ value: ActivityKind; label: string }> = [
	{ value: "completed", label: "Completed" },
	{ value: "reading", label: "Reading" },
	{ value: "re_reading", label: "Re-reading" },
	{ value: "dropped", label: "Dropped" },
	{ value: "on_hold", label: "On hold" },
];

const CONTENT_RATINGS = ["safe", "suggestive", "erotica", "pornographic"];
const DEMOGRAPHICS = ["shounen", "seinen", "shoujo", "josei"];
const PUB_STATUSES = ["ongoing", "completed", "hiatus", "cancelled"];
const LANGUAGES = [
	{ value: "ja", label: "JA" },
	{ value: "ko", label: "KO" },
	{ value: "zh", label: "ZH" },
	{ value: "en", label: "EN" },
	{ value: "vi", label: "VI" },
];

function toggleArrayItem<T extends string>(arr: T[], value: T): T[] {
	return arr.includes(value) ? arr.filter((x) => x !== value) : [...arr, value];
}

interface PoolFilterFieldsProps {
	value: PoolFilter;
	onChange: (next: PoolFilter) => void;
	tags: TagOption[];
	lists: MangaListSummary[];
	defaultAdvancedOpen?: boolean;
}

export const PoolFilterFields: React.FC<PoolFilterFieldsProps> = ({
	value,
	onChange,
	tags,
	lists,
	defaultAdvancedOpen = false,
}) => {
	const [showAdvanced, setShowAdvanced] = useState(defaultAdvancedOpen);

	const handlePreset = (preset: PeriodPreset) => {
		onChange({
			...value,
			period:
				preset === "custom"
					? { ...value.period, preset: "custom" }
					: resolvePeriodPreset(preset, new Date(), value.period.timezone),
		});
	};

	const toggleActivity = (act: ActivityKind) => {
		const has = value.activities.includes(act);
		if (has && value.activities.length === 1) return; // keep at least 1 activity
		onChange({
			...value,
			activities: toggleArrayItem(value.activities, act),
		});
	};

	return (
		<div className="space-y-5">
			{/* Period presets */}
			<div className="space-y-2.5">
				<Label className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
					<Calendar className="size-3.5 text-primary" aria-hidden="true" />
					Khoảng thời gian
				</Label>
				<div className="flex flex-wrap gap-1.5">
					{PERIOD_PRESET_OPTIONS.map((opt) => (
						<Button
							key={opt.value}
							type="button"
							size="xs"
							variant={
								value.period.preset === opt.value ? "default" : "outline"
							}
							onClick={() => handlePreset(opt.value)}
						>
							{opt.label}
						</Button>
					))}
				</div>
				<p className="text-xs text-muted-foreground">
					Đang chọn:{" "}
					<span className="font-medium text-foreground">
						{formatPeriodRangeSummary(value.period)}
					</span>
				</p>
				{value.period.preset === "custom" && (
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<div className="space-y-1">
							<Label htmlFor="pf-date-from" className="text-xs">
								Từ ngày
							</Label>
							<Input
								id="pf-date-from"
								type="date"
								value={value.period.date_from || ""}
								onChange={(e) =>
									onChange({
										...value,
										period: {
											...value.period,
											preset: "custom",
											date_from: e.target.value || null,
										},
									})
								}
							/>
						</div>
						<div className="space-y-1">
							<Label htmlFor="pf-date-to" className="text-xs">
								Đến ngày
							</Label>
							<Input
								id="pf-date-to"
								type="date"
								value={value.period.date_to || ""}
								onChange={(e) =>
									onChange({
										...value,
										period: {
											...value.period,
											preset: "custom",
											date_to: e.target.value || null,
										},
									})
								}
							/>
						</div>
					</div>
				)}
			</div>

			{/* Activities */}
			<div className="space-y-2">
				<Label className="text-xs font-semibold text-foreground">
					Hoạt động tính là đã đọc
				</Label>
				<div className="flex flex-wrap gap-3">
					{ACTIVITY_OPTIONS.map((opt) => {
						const checked = value.activities.includes(opt.value);
						return (
							<label
								key={opt.value}
								className="flex cursor-pointer items-center gap-2 text-xs text-foreground"
							>
								<Checkbox
									checked={checked}
									onCheckedChange={() => toggleActivity(opt.value)}
								/>
								<span>{opt.label}</span>
							</label>
						);
					})}
				</div>
			</div>

			{/* Tri-state tags */}
			<TriStateTagPicker
				tags={tags}
				includeTags={value.include_tags}
				excludeTags={value.exclude_tags}
				includeMode={value.include_tag_mode}
				onChange={(next) =>
					onChange({
						...value,
						include_tags: next.includeTags,
						exclude_tags: next.excludeTags,
						include_tag_mode: next.includeMode,
					})
				}
			/>

			{/* Advanced collapsible */}
			<div className="rounded-lg border border-border bg-card/50 p-3">
				<Button
					type="button"
					variant="ghost"
					size="sm"
					className="w-full justify-between px-1"
					onClick={() => setShowAdvanced((prev) => !prev)}
					aria-expanded={showAdvanced}
				>
					<span className="text-xs font-semibold">Lọc nâng cao</span>
					{showAdvanced ? (
						<ChevronUp className="size-4" aria-hidden="true" />
					) : (
						<ChevronDown className="size-4" aria-hidden="true" />
					)}
				</Button>

				{showAdvanced && (
					<div className="mt-4 space-y-4 border-t border-border pt-4">
						<div className="space-y-1.5">
							<Label className="text-xs">Mức nội dung</Label>
							<div className="flex flex-wrap gap-1.5">
								{CONTENT_RATINGS.map((cr) => (
									<Button
										key={cr}
										type="button"
										size="xs"
										variant={
											value.content_ratings.includes(cr) ? "default" : "outline"
										}
										onClick={() =>
											onChange({
												...value,
												content_ratings: toggleArrayItem(
													value.content_ratings,
													cr,
												),
											})
										}
									>
										{cr}
									</Button>
								))}
							</div>
						</div>

						<div className="space-y-1.5">
							<Label className="text-xs">Đối tượng (Demographic)</Label>
							<div className="flex flex-wrap gap-1.5">
								{DEMOGRAPHICS.map((dem) => (
									<Button
										key={dem}
										type="button"
										size="xs"
										variant={
											value.demographics.includes(dem) ? "default" : "outline"
										}
										onClick={() =>
											onChange({
												...value,
												demographics: toggleArrayItem(value.demographics, dem),
											})
										}
									>
										{dem}
									</Button>
								))}
							</div>
						</div>

						<div className="space-y-1.5">
							<Label className="text-xs">Ngôn ngữ gốc</Label>
							<div className="flex flex-wrap gap-1.5">
								{LANGUAGES.map((lang) => (
									<Button
										key={lang.value}
										type="button"
										size="xs"
										variant={
											value.original_languages.includes(lang.value)
												? "default"
												: "outline"
										}
										onClick={() =>
											onChange({
												...value,
												original_languages: toggleArrayItem(
													value.original_languages,
													lang.value,
												),
											})
										}
									>
										{lang.label}
									</Button>
								))}
							</div>
						</div>

						<div className="space-y-1.5">
							<Label className="text-xs">Tình trạng phát hành</Label>
							<div className="flex flex-wrap gap-1.5">
								{PUB_STATUSES.map((st) => (
									<Button
										key={st}
										type="button"
										size="xs"
										variant={
											value.publication_statuses.includes(st)
												? "default"
												: "outline"
										}
										onClick={() =>
											onChange({
												...value,
												publication_statuses: toggleArrayItem(
													value.publication_statuses,
													st,
												),
											})
										}
									>
										{st}
									</Button>
								))}
							</div>
						</div>

						<div className="grid grid-cols-2 gap-3">
							<div className="space-y-1">
								<Label htmlFor="pf-year-start" className="text-xs">
									Từ năm
								</Label>
								<Input
									id="pf-year-start"
									type="text"
									inputMode="numeric"
									placeholder="2020"
									value={value.year_start || ""}
									onChange={(e) =>
										onChange({ ...value, year_start: e.target.value || null })
									}
								/>
							</div>
							<div className="space-y-1">
								<Label htmlFor="pf-year-end" className="text-xs">
									Đến năm
								</Label>
								<Input
									id="pf-year-end"
									type="text"
									inputMode="numeric"
									placeholder="2026"
									value={value.year_end || ""}
									onChange={(e) =>
										onChange({ ...value, year_end: e.target.value || null })
									}
								/>
							</div>
						</div>

						<div className="grid grid-cols-2 gap-3">
							<div className="space-y-1">
								<Label htmlFor="pf-rating-min" className="text-xs">
									Điểm tối thiểu
								</Label>
								<Input
									id="pf-rating-min"
									type="number"
									min={0}
									max={10}
									step={0.5}
									placeholder="0"
									value={value.rating_min ?? ""}
									onChange={(e) =>
										onChange({
											...value,
											rating_min:
												e.target.value === "" ? null : Number(e.target.value),
										})
									}
								/>
							</div>
							<div className="space-y-1">
								<Label htmlFor="pf-rating-max" className="text-xs">
									Điểm tối đa
								</Label>
								<Input
									id="pf-rating-max"
									type="number"
									min={0}
									max={10}
									step={0.5}
									placeholder="10"
									value={value.rating_max ?? ""}
									onChange={(e) =>
										onChange({
											...value,
											rating_max:
												e.target.value === "" ? null : Number(e.target.value),
										})
									}
								/>
							</div>
						</div>

						{lists.length > 0 && (
							<div className="space-y-3">
								<div className="space-y-1.5">
									<Label className="text-xs">Chỉ lấy trong danh sách</Label>
									<div className="flex flex-wrap gap-1.5">
										{lists.map((l) => (
											<Button
												key={l._id}
												type="button"
												size="xs"
												variant={
													value.include_list_ids.includes(l._id)
														? "default"
														: "outline"
												}
												onClick={() =>
													onChange({
														...value,
														include_list_ids: toggleArrayItem(
															value.include_list_ids,
															l._id,
														),
													})
												}
											>
												{l.name}
											</Button>
										))}
									</div>
								</div>
								<div className="space-y-1.5">
									<Label className="text-xs">Bỏ truyện trong danh sách</Label>
									<div className="flex flex-wrap gap-1.5">
										{lists.map((l) => (
											<Button
												key={l._id}
												type="button"
												size="xs"
												variant={
													value.exclude_list_ids.includes(l._id)
														? "destructive"
														: "outline"
												}
												onClick={() =>
													onChange({
														...value,
														exclude_list_ids: toggleArrayItem(
															value.exclude_list_ids,
															l._id,
														),
													})
												}
											>
												{l.name}
											</Button>
										))}
									</div>
								</div>
							</div>
						)}
					</div>
				)}
			</div>
		</div>
	);
};
