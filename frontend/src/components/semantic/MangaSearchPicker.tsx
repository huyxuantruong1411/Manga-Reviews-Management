import {
	AlertCircle,
	Check,
	ChevronsUpDown,
	Loader2,
	RefreshCw,
	Search,
	X,
} from "lucide-react";
import type React from "react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { semanticApi } from "@/api/semantic";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { MangaListItem } from "@/types/semantic";

export interface MangaSearchPickerProps {
	value: string;
	onChange: (mangaId: string, manga?: MangaListItem | null) => void;
	ariaLabel: string;
	selectedTitleHint?: string | null;
	allLabel?: string;
	className?: string;
	placeholder?: string;
	testId?: string;
}

type PickerOption =
	| { kind: "all"; id: "all"; title: string }
	| { kind: "manga"; id: string; title: string; original_language?: string };

const HEX_OBJECT_ID_RE = /^[a-f0-9]{24}$/i;

export const MangaSearchPicker: React.FC<MangaSearchPickerProps> = ({
	value,
	onChange,
	ariaLabel,
	selectedTitleHint = null,
	allLabel = "Tất cả manga",
	className = "w-full sm:w-64",
	placeholder = "Tìm tên hoặc dán ID manga…",
	testId,
}) => {
	const listboxId = useId();
	const inputRef = useRef<HTMLInputElement | null>(null);
	const hasFetchedListRef = useRef(false);
	const [open, setOpen] = useState(false);
	const [search, setSearch] = useState("");
	const [items, setItems] = useState<MangaListItem[]>([]);
	const [totalMatches, setTotalMatches] = useState(0);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [retryTick, setRetryTick] = useState(0);
	const [activeIndex, setActiveIndex] = useState(0);
	const [selectedItem, setSelectedItem] = useState<MangaListItem | null>(null);

	useEffect(() => {
		if (!value || value === "all") {
			setSelectedItem(null);
			return;
		}
		if (selectedItem?.id === value) {
			if (
				selectedTitleHint &&
				selectedItem.title === value &&
				selectedTitleHint !== value
			) {
				setSelectedItem({ ...selectedItem, title: selectedTitleHint });
			}
			return;
		}
		const fromList = items.find((m) => m.id === value);
		if (fromList) {
			setSelectedItem(fromList);
			return;
		}
		if (selectedTitleHint) {
			setSelectedItem({ id: value, title: selectedTitleHint });
			return;
		}
		let cancelled = false;
		semanticApi
			.getMangaById(value)
			.then((found) => {
				if (!cancelled && found) {
					setSelectedItem(found);
				}
			})
			.catch(() => {
				// Fallback cleanly to displaying raw ID if lookup fails
			});
		return () => {
			cancelled = true;
		};
	}, [value, selectedTitleHint, items, selectedItem]);

	useEffect(() => {
		if (!open) {
			setSearch("");
			setError(null);
			setActiveIndex(0);
			return;
		}

		const trimmed = search.trim();
		const delay =
			!trimmed && !hasFetchedListRef.current && retryTick === 0 ? 0 : 200;
		let cancelled = false;

		const timer = setTimeout(() => {
			setLoading(true);
			setError(null);

			semanticApi
				.listMangas(trimmed, 50)
				.then(async (res) => {
					if (cancelled) return;
					hasFetchedListRef.current = true;
					let nextItems = res.items;
					let nextTotal = res.total;
					if (nextItems.length === 0 && HEX_OBJECT_ID_RE.test(trimmed)) {
						try {
							const byId = await semanticApi.getMangaById(trimmed);
							if (!cancelled && byId) {
								nextItems = [byId];
								nextTotal = 1;
							}
						} catch {
							// Keep empty list when ID does not match any manga
						}
					}
					if (!cancelled) {
						setItems(nextItems);
						setTotalMatches(nextTotal);
						setActiveIndex(0);
					}
				})
				.catch((err) => {
					if (!cancelled) {
						setError(
							err instanceof Error
								? err.message
								: "Không thể tải danh sách manga.",
						);
					}
				})
				.finally(() => {
					if (!cancelled) setLoading(false);
				});
		}, delay);

		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [open, search, retryTick]);

	const trimmedSearch = search.trim();

	const options = useMemo<PickerOption[]>(() => {
		if (trimmedSearch.length > 0) {
			return items.map((m) => ({
				kind: "manga",
				id: m.id,
				title: m.title,
				original_language: m.original_language,
			}));
		}
		const list: PickerOption[] = [{ kind: "all", id: "all", title: allLabel }];
		if (
			value &&
			value !== "all" &&
			selectedItem &&
			selectedItem.id === value &&
			!items.some((m) => m.id === value)
		) {
			list.push({
				kind: "manga",
				id: selectedItem.id,
				title: selectedItem.title,
				original_language: selectedItem.original_language,
			});
		}
		for (const m of items) {
			list.push({
				kind: "manga",
				id: m.id,
				title: m.title,
				original_language: m.original_language,
			});
		}
		return list;
	}, [trimmedSearch, items, allLabel, value, selectedItem]);

	const clampedActiveIndex =
		options.length > 0 ? Math.min(activeIndex, options.length - 1) : 0;

	const selectOption = (opt: PickerOption) => {
		if (opt.kind === "all") {
			setSelectedItem(null);
			onChange("all", null);
		} else {
			const item: MangaListItem = {
				id: opt.id,
				title: opt.title,
				original_language: opt.original_language,
			};
			setSelectedItem(item);
			onChange(opt.id, item);
		}
		setOpen(false);
	};

	const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
		if (options.length === 0) return;
		if (e.key === "ArrowDown") {
			e.preventDefault();
			setActiveIndex((prev) => (prev + 1) % options.length);
		} else if (e.key === "ArrowUp") {
			e.preventDefault();
			setActiveIndex((prev) => (prev - 1 + options.length) % options.length);
		} else if (e.key === "Enter") {
			const target = options[clampedActiveIndex];
			if (target) {
				e.preventDefault();
				selectOption(target);
			}
		}
	};

	const displayLabel =
		!value || value === "all"
			? allLabel
			: selectedItem?.id === value
				? selectedItem.title
				: selectedTitleHint || value;

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<Button
					type="button"
					variant="outline"
					role="combobox"
					aria-expanded={open}
					aria-haspopup="listbox"
					aria-controls={open ? listboxId : undefined}
					aria-label={ariaLabel}
					data-testid={testId}
					className={`justify-between gap-2 min-w-0 font-normal ${className}`}
				>
					<span className="truncate">{displayLabel}</span>
					<ChevronsUpDown
						className="h-4 w-4 shrink-0 opacity-70"
						aria-hidden="true"
					/>
				</Button>
			</PopoverTrigger>
			<PopoverContent
				align="start"
				collisionPadding={12}
				onOpenAutoFocus={(e) => {
					e.preventDefault();
					inputRef.current?.focus();
				}}
				className="w-[min(26rem,calc(100vw-2rem))] p-2.5 flex flex-col gap-2 overflow-hidden"
			>
				<div className="relative shrink-0">
					<Search
						className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-foreground/60"
						aria-hidden="true"
					/>
					<Input
						ref={inputRef}
						value={search}
						onChange={(e) => {
							setSearch(e.target.value);
							setActiveIndex(0);
						}}
						onKeyDown={handleInputKeyDown}
						placeholder={placeholder}
						aria-label="Tìm kiếm bộ manga"
						className="h-9 pl-8 pr-8 text-xs"
					/>
					{search.length > 0 && (
						<button
							type="button"
							onClick={() => {
								setSearch("");
								setActiveIndex(0);
								inputRef.current?.focus();
							}}
							aria-label="Xóa từ khóa tìm kiếm"
							className="absolute right-1.5 top-1.5 inline-flex h-6 w-6 items-center justify-center rounded text-foreground/70 hover:bg-muted hover:text-foreground cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)]"
						>
							<X className="h-3.5 w-3.5" aria-hidden="true" />
						</button>
					)}
				</div>

				{value !== "all" && (
					<div className="shrink-0 flex items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-2 py-1 text-[11px]">
						<span className="truncate text-foreground/90">
							Đang lọc:{" "}
							<strong className="font-semibold text-foreground">
								{displayLabel}
							</strong>
						</span>
						<button
							type="button"
							onClick={() =>
								selectOption({ kind: "all", id: "all", title: allLabel })
							}
							className="shrink-0 font-semibold text-foreground underline underline-offset-2 hover:text-brand-orange cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)] rounded"
						>
							Đặt lại: {allLabel}
						</button>
					</div>
				)}

				{loading && items.length === 0 ? (
					<div className="flex items-center gap-2 px-2 py-4 text-xs text-foreground/85">
						<Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
						<span>Đang tìm bộ manga…</span>
					</div>
				) : error !== null ? (
					<div
						role="alert"
						className="space-y-2 rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive"
					>
						<div className="flex items-center gap-1.5">
							<AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
							<span>{error}</span>
						</div>
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={() => setRetryTick((t) => t + 1)}
						>
							<RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							Thử lại
						</Button>
					</div>
				) : options.length === 0 ? (
					<div className="space-y-1 px-2 py-4 text-center text-xs text-foreground/85">
						<p className="font-medium text-foreground">
							Không tìm thấy bộ manga phù hợp.
						</p>
						<p>Thử từ khóa khác hoặc dán mã ID 24 ký tự.</p>
					</div>
				) : (
					<ScrollArea className="max-h-64 min-h-0">
						<div
							id={listboxId}
							role="listbox"
							aria-label={ariaLabel}
							className="space-y-0.5 py-0.5 pr-2.5"
						>
							{options.map((opt, idx) => {
								const isSelected =
									opt.kind === "all"
										? !value || value === "all"
										: value === opt.id;
								const isActive = idx === clampedActiveIndex;
								return (
									<button
										key={opt.kind === "all" ? "__all__" : opt.id}
										type="button"
										role="option"
										aria-selected={isSelected}
										onMouseEnter={() => setActiveIndex(idx)}
										onClick={() => selectOption(opt)}
										className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)] ${
											isSelected
												? "bg-muted font-semibold text-foreground"
												: isActive
													? "bg-muted/70 text-foreground"
													: "text-foreground hover:bg-muted/60"
										}`}
									>
										<span className="flex min-w-0 items-center gap-2">
											<Check
												className={`h-3.5 w-3.5 shrink-0 ${
													isSelected ? "opacity-100" : "opacity-0"
												}`}
												aria-hidden="true"
											/>
											<span className="truncate">{opt.title}</span>
										</span>
										{opt.kind === "manga" && opt.original_language && (
											<span className="shrink-0 rounded border border-border px-1.5 py-0.5 font-mono text-[10px] uppercase text-foreground/85">
												{opt.original_language}
											</span>
										)}
									</button>
								);
							})}
						</div>
					</ScrollArea>
				)}

				{!loading && !error && totalMatches > items.length && (
					<p className="shrink-0 border-t border-border pt-1.5 text-[11px] text-foreground/85">
						Đang hiển thị {items.length.toLocaleString()} /{" "}
						{totalMatches.toLocaleString()} bộ — nhập từ khóa để thu hẹp.
					</p>
				)}
			</PopoverContent>
		</Popover>
	);
};
