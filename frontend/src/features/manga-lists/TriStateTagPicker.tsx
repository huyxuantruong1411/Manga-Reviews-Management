import { Check, Minus, Search, X } from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";

export interface TagOption {
	_id: string;
	name: { en: string; vi?: string | null };
	group?: string;
	color?: string;
}

interface TriStateTagPickerProps {
	tags: TagOption[];
	includeTags: string[];
	excludeTags: string[];
	includeMode: "any" | "all";
	onChange: (next: {
		includeTags: string[];
		excludeTags: string[];
		includeMode: "any" | "all";
	}) => void;
}

const GROUP_LABELS: Record<string, string> = {
	genre: "Thể loại (Genre)",
	theme: "Chủ đề (Theme)",
	format: "Định dạng (Format)",
	content: "Nội dung",
	custom: "Tự tạo",
};

export const TriStateTagPicker: React.FC<TriStateTagPickerProps> = ({
	tags,
	includeTags,
	excludeTags,
	includeMode,
	onChange,
}) => {
	const [query, setQuery] = useState("");

	const includeSet = useMemo(() => new Set(includeTags), [includeTags]);
	const excludeSet = useMemo(() => new Set(excludeTags), [excludeTags]);

	const grouped = useMemo(() => {
		const q = query.trim().toLowerCase();
		const map = new Map<string, TagOption[]>();
		for (const tag of tags) {
			const labelVi = tag.name?.vi || "";
			const labelEn = tag.name?.en || "";
			if (
				q &&
				!labelEn.toLowerCase().includes(q) &&
				!labelVi.toLowerCase().includes(q)
			) {
				continue;
			}
			const g = tag.group || "custom";
			const list = map.get(g) ?? [];
			list.push(tag);
			map.set(g, list);
		}
		return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
	}, [tags, query]);

	const cycleTag = (tagId: string) => {
		if (includeSet.has(tagId)) {
			onChange({
				includeTags: includeTags.filter((id) => id !== tagId),
				excludeTags: [...excludeTags, tagId],
				includeMode,
			});
		} else if (excludeSet.has(tagId)) {
			onChange({
				includeTags,
				excludeTags: excludeTags.filter((id) => id !== tagId),
				includeMode,
			});
		} else {
			onChange({
				includeTags: [...includeTags, tagId],
				excludeTags: excludeTags.filter((id) => id !== tagId),
				includeMode,
			});
		}
	};

	const clearAll = () => {
		onChange({ includeTags: [], excludeTags: [], includeMode });
	};

	return (
		<div className="space-y-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<Label className="text-xs font-semibold text-foreground">
					Thể loại & Thẻ (bấm xoay vòng: bỏ qua → + → −)
				</Label>
				<div className="flex items-center gap-1.5">
					<Button
						type="button"
						size="xs"
						variant={includeMode === "any" ? "default" : "outline"}
						onClick={() =>
							onChange({ includeTags, excludeTags, includeMode: "any" })
						}
					>
						Có một trong
					</Button>
					<Button
						type="button"
						size="xs"
						variant={includeMode === "all" ? "default" : "outline"}
						onClick={() =>
							onChange({ includeTags, excludeTags, includeMode: "all" })
						}
					>
						Có tất cả
					</Button>
					{(includeTags.length > 0 || excludeTags.length > 0) && (
						<Button type="button" size="xs" variant="ghost" onClick={clearAll}>
							<X className="size-3.5" aria-hidden="true" />
							Xóa
						</Button>
					)}
				</div>
			</div>

			<div className="relative">
				<Search
					className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground"
					aria-hidden="true"
				/>
				<Input
					value={query}
					onChange={(e) => setQuery(e.target.value)}
					placeholder="Tìm thẻ thể loại..."
					className="pl-8"
					aria-label="Tìm thẻ thể loại"
				/>
			</div>

			{(includeTags.length > 0 || excludeTags.length > 0) && (
				<div className="flex flex-wrap gap-1.5 text-xs">
					{includeTags.length > 0 && (
						<Badge className="bg-emerald-700 text-primary-foreground">
							<Check className="mr-1 size-3" aria-hidden="true" />
							Bao gồm: {includeTags.length}
						</Badge>
					)}
					{excludeTags.length > 0 && (
						<Badge variant="destructive">
							<Minus className="mr-1 size-3" aria-hidden="true" />
							Loại trừ: {excludeTags.length}
						</Badge>
					)}
				</div>
			)}

			<ScrollArea className="h-44 rounded-lg border border-border bg-background/50 p-2.5">
				{grouped.length === 0 ? (
					<p className="py-6 text-center text-xs text-muted-foreground">
						Không tìm thấy thẻ phù hợp.
					</p>
				) : (
					<div className="space-y-3">
						{grouped.map(([groupKey, groupTags]) => (
							<div key={groupKey} className="space-y-1.5">
								<p className="text-xs font-semibold text-muted-foreground">
									{GROUP_LABELS[groupKey] || groupKey}
								</p>
								<div className="flex flex-wrap gap-1.5">
									{groupTags.map((tag) => {
										const isInc = includeSet.has(tag._id);
										const isExc = excludeSet.has(tag._id);
										const displayName = tag.name?.vi || tag.name?.en || tag._id;
										return (
											<Button
												key={tag._id}
												type="button"
												size="xs"
												variant={
													isInc ? "default" : isExc ? "destructive" : "outline"
												}
												aria-pressed={isInc ? true : isExc ? "mixed" : false}
												onClick={() => cycleTag(tag._id)}
												className={
													isInc
														? "bg-emerald-700 text-primary-foreground hover:bg-emerald-800"
														: undefined
												}
											>
												{isInc && (
													<Check className="mr-1 size-3" aria-hidden="true" />
												)}
												{isExc && (
													<Minus className="mr-1 size-3" aria-hidden="true" />
												)}
												{displayName}
											</Button>
										);
									})}
								</div>
							</div>
						))}
					</div>
				)}
			</ScrollArea>
		</div>
	);
};
