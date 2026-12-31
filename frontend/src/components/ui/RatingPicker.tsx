import { Check, ChevronDown, RotateCcw, Star } from "lucide-react";
import React, { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import {
	formatRatingScore,
	getRatingMeta,
	RATING_INTEGER_ROWS,
} from "@/lib/ratingScale";

export type RatingPickerVariant =
	| "hero"
	| "hero-banner"
	| "cover-overlay"
	| "table-cell"
	| "inline-badge";

export interface RatingPickerProps {
	value: number | null;
	onChange: (value: number | null) => void;
	variant?: RatingPickerVariant;
	hidden?: boolean;
	disabled?: boolean;
	align?: "start" | "center" | "end";
	fullWidth?: boolean;
	ariaLabel?: string;
	testId?: string;
}

const STAR_INDICES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

interface InactiveTriggerHandlers {
	onClick: (e: React.MouseEvent) => void;
	ariaExpanded: false;
	ariaHasPopup: "dialog";
}

export const RatingPicker: React.FC<RatingPickerProps> = React.memo(
	({
		value,
		onChange,
		variant = "hero",
		hidden = false,
		disabled = false,
		align = "start",
		fullWidth = false,
		ariaLabel = "Chấm điểm cá nhân",
		testId,
	}) => {
		const [activated, setActivated] = useState(false);
		const [open, setOpen] = useState(false);
		const [hoveredValue, setHoveredValue] = useState<number | null>(null);

		const committedMeta = getRatingMeta(value);
		const displayValue = hoveredValue ?? value;
		const displayMeta = getRatingMeta(displayValue);

		const stopBubble = (e: React.SyntheticEvent) => {
			e.stopPropagation();
		};

		const commitScore = (next: number | null) => {
			setOpen(false);
			setHoveredValue(null);
			if (next === value) return;
			onChange(next);
		};

		const handleStarBarKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
			const base = hoveredValue ?? value ?? 0;
			if (e.key === "ArrowRight" || e.key === "ArrowUp") {
				e.preventDefault();
				setHoveredValue(Math.min(10, Math.round((base + 0.5) * 2) / 2));
			} else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
				e.preventDefault();
				setHoveredValue(Math.max(0, Math.round((base - 0.5) * 2) / 2));
			} else if (e.key === "Enter" || e.key === " ") {
				e.preventDefault();
				commitScore(hoveredValue ?? value);
			} else if (e.key === "Home") {
				e.preventDefault();
				setHoveredValue(0);
			} else if (e.key === "End") {
				e.preventDefault();
				setHoveredValue(10);
			}
		};

		const renderTrigger = (inactiveHandlers?: InactiveTriggerHandlers) => {
			const hasRating = value !== null && committedMeta !== null;
			const formatted = value !== null ? formatRatingScore(value) : "";

			if (variant === "hero-banner") {
				return (
					<Button
						type="button"
						variant="ghost"
						size="sm"
						disabled={disabled}
						data-testid={testId}
						aria-label={ariaLabel}
						onClick={inactiveHandlers?.onClick}
						aria-expanded={inactiveHandlers?.ariaExpanded}
						aria-haspopup={inactiveHandlers?.ariaHasPopup}
						className="h-8 gap-1.5 rounded-full border border-white/20 bg-ocr-surface/90 px-3 text-xs font-bold text-ocr-foreground backdrop-blur-sm hover:bg-ocr-surface hover:text-ocr-foreground"
					>
						<Star
							className={`size-3.5 shrink-0 ${
								hasRating
									? "fill-amber-400 text-amber-400"
									: "text-ocr-foreground/80"
							}`}
							aria-hidden="true"
						/>
						{hasRating ? (
							<span className="inline-flex items-center gap-1 whitespace-nowrap">
								<span className="tabular-nums">{formatted}</span>
								<span>/10</span>
								<span className="hidden opacity-60 sm:inline">·</span>
								<span className="hidden font-semibold sm:inline">
									{committedMeta.shortLabel}
								</span>
							</span>
						) : (
							<span className="whitespace-nowrap">Chấm điểm</span>
						)}
						<ChevronDown
							className="size-3.5 shrink-0 opacity-70"
							aria-hidden="true"
						/>
					</Button>
				);
			}

			if (variant === "cover-overlay") {
				return (
					<Button
						type="button"
						variant="ghost"
						size="xs"
						disabled={disabled}
						data-testid={testId}
						aria-label={ariaLabel}
						onClick={inactiveHandlers?.onClick}
						aria-expanded={inactiveHandlers?.ariaExpanded}
						aria-haspopup={inactiveHandlers?.ariaHasPopup}
						className="h-6 gap-1 rounded-md border border-white/15 bg-ocr-surface/90 px-2 text-xs font-bold text-ocr-foreground backdrop-blur-sm hover:bg-ocr-surface hover:text-ocr-foreground"
					>
						<Star
							className={`size-3 shrink-0 ${
								hasRating
									? "fill-amber-400 text-amber-400"
									: "text-ocr-foreground/75"
							}`}
							aria-hidden="true"
						/>
						<span className="whitespace-nowrap tabular-nums">
							{hasRating ? formatted : "Chấm"}
						</span>
					</Button>
				);
			}

			if (variant === "table-cell") {
				return (
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={disabled}
						data-testid={testId}
						aria-label={ariaLabel}
						onClick={inactiveHandlers?.onClick}
						aria-expanded={inactiveHandlers?.ariaExpanded}
						aria-haspopup={inactiveHandlers?.ariaHasPopup}
						className={`h-8 gap-1.5 rounded-lg px-2.5 text-sm font-bold tabular-nums ${
							hasRating
								? committedMeta.badgeClass
								: "border-border bg-background text-muted-foreground hover:text-foreground"
						}`}
					>
						<Star
							className={`size-3.5 shrink-0 ${
								hasRating ? committedMeta.starClass : "text-muted-foreground"
							}`}
							aria-hidden="true"
						/>
						<span className="whitespace-nowrap">
							{hasRating ? formatted : "—"}
						</span>
					</Button>
				);
			}

			if (variant === "inline-badge") {
				if (fullWidth) {
					return (
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={disabled}
							data-testid={testId}
							aria-label={ariaLabel}
							onClick={inactiveHandlers?.onClick}
							aria-expanded={inactiveHandlers?.ariaExpanded}
							aria-haspopup={inactiveHandlers?.ariaHasPopup}
							className={`h-8 w-full min-w-0 justify-between gap-1.5 rounded-lg px-2.5 text-xs font-semibold @[740px]:text-sm ${
								hasRating
									? committedMeta.badgeClass
									: "border-border bg-background text-muted-foreground hover:text-foreground"
							}`}
						>
							<span className="inline-flex min-w-0 items-center gap-1.5 truncate">
								<Star
									className={`size-3.5 shrink-0 ${
										hasRating
											? committedMeta.starClass
											: "text-muted-foreground"
									}`}
									aria-hidden="true"
								/>
								{hasRating ? (
									<span className="inline-flex min-w-0 items-center gap-1 truncate whitespace-nowrap">
										<span className="tabular-nums">{formatted}</span>
										<span>/10</span>
										<span className="opacity-60">·</span>
										<span className="truncate">{committedMeta.shortLabel}</span>
									</span>
								) : (
									<span className="truncate whitespace-nowrap">Chưa chấm</span>
								)}
							</span>
							<ChevronDown
								className="size-3.5 shrink-0 opacity-70"
								aria-hidden="true"
							/>
						</Button>
					);
				}
				return (
					<Button
						type="button"
						variant="outline"
						size="xs"
						disabled={disabled}
						data-testid={testId}
						aria-label={ariaLabel}
						onClick={inactiveHandlers?.onClick}
						aria-expanded={inactiveHandlers?.ariaExpanded}
						aria-haspopup={inactiveHandlers?.ariaHasPopup}
						className={`h-7 gap-1.5 rounded-lg px-2.5 text-xs font-semibold ${
							hasRating
								? committedMeta.badgeClass
								: "border-border bg-background text-muted-foreground hover:text-foreground"
						}`}
					>
						<Star
							className={`size-3 shrink-0 ${
								hasRating ? committedMeta.starClass : "text-muted-foreground"
							}`}
							aria-hidden="true"
						/>
						{hasRating ? (
							<span className="inline-flex items-center gap-1 whitespace-nowrap">
								<span className="tabular-nums">{formatted}</span>
								<span>/10</span>
								<span className="opacity-60">·</span>
								<span>{committedMeta.shortLabel}</span>
							</span>
						) : (
							<span className="whitespace-nowrap">Chưa chấm</span>
						)}
					</Button>
				);
			}

			// Default: "hero"
			return (
				<Button
					type="button"
					variant="outline"
					size="sm"
					disabled={disabled}
					data-testid={testId}
					aria-label={ariaLabel}
					onClick={inactiveHandlers?.onClick}
					aria-expanded={inactiveHandlers?.ariaExpanded}
					aria-haspopup={inactiveHandlers?.ariaHasPopup}
					className={`h-8 gap-1.5 rounded-full px-3 text-xs font-bold ${
						hasRating
							? committedMeta.badgeClass
							: "border-border bg-background text-foreground hover:bg-muted"
					}`}
				>
					<Star
						className={`size-3.5 shrink-0 ${
							hasRating ? committedMeta.starClass : "text-muted-foreground"
						}`}
						aria-hidden="true"
					/>
					{hasRating ? (
						<span className="inline-flex items-center gap-1 whitespace-nowrap">
							<span className="tabular-nums">{formatted}</span>
							<span>/10</span>
							<span className="opacity-60">·</span>
							<span>{committedMeta.shortLabel}</span>
						</span>
					) : (
						<span className="whitespace-nowrap">Chấm điểm</span>
					)}
					<ChevronDown
						className="size-3.5 shrink-0 opacity-70"
						aria-hidden="true"
					/>
				</Button>
			);
		};

		const wrapperClassName = `${
			fullWidth
				? "flex w-full min-w-0 items-center"
				: "inline-flex items-center"
		} ${hidden ? "pointer-events-none select-none blur-[4px]" : ""}`;

		if (!activated) {
			return (
				<span
					onClick={stopBubble}
					onMouseDown={stopBubble}
					onPointerDown={stopBubble}
					className={wrapperClassName}
				>
					{renderTrigger({
						onClick: (e) => {
							e.stopPropagation();
							setActivated(true);
							setOpen(true);
						},
						ariaExpanded: false,
						ariaHasPopup: "dialog",
					})}
				</span>
			);
		}

		return (
			<span
				onClick={stopBubble}
				onMouseDown={stopBubble}
				onPointerDown={stopBubble}
				className={wrapperClassName}
			>
				<Popover
					open={open}
					onOpenChange={(next) => {
						setOpen(next);
						if (!next) setHoveredValue(null);
					}}
				>
					<PopoverTrigger asChild>{renderTrigger()}</PopoverTrigger>

					<PopoverContent
						align={align}
						sideOffset={6}
						data-testid="rating-picker-popover"
						onOpenAutoFocus={(e) => {
							e.preventDefault();
							(e.currentTarget as HTMLElement | null)?.focus();
						}}
						onClick={stopBubble}
						onMouseDown={stopBubble}
						onPointerDown={stopBubble}
						onMouseLeave={() => setHoveredValue(null)}
						className="w-76 rounded-2xl border border-border/80 shadow-2xl"
					>
						{/* Live Score Preview Header & Interactive 10-Star Half-Step Bar */}
						<div className="space-y-2.5 rounded-xl border border-border/70 bg-muted/40 p-3">
							<div
								data-testid="rating-live-preview"
								className="flex items-center justify-between gap-2"
							>
								<div className="flex items-baseline gap-1">
									<span
										className={`font-heading text-2xl leading-none font-extrabold tabular-nums ${
											displayMeta?.textClass ?? "text-foreground"
										}`}
									>
										{displayValue !== null
											? formatRatingScore(displayValue)
											: "—"}
									</span>
									<span className="text-xs font-medium text-muted-foreground">
										/ 10
									</span>
								</div>
								<Badge
									variant="outline"
									className={`font-semibold ${
										displayMeta?.badgeClass ??
										"border-border bg-background text-muted-foreground"
									}`}
								>
									{displayMeta?.label ?? "Chưa chấm"}
								</Badge>
							</div>

							{/* 10-Star Half-Step Interactive Bar */}
							<div
								role="group"
								aria-label="Chọn điểm từ 0 đến 10 theo bước 0.5"
								onKeyDown={handleStarBarKeyDown}
								className="flex items-center justify-between gap-0.5 rounded-lg py-0.5"
							>
								{STAR_INDICES.map((starIndex) => {
									const filledScore = displayValue ?? 0;
									const isFull = filledScore >= starIndex;
									const isHalf = !isFull && filledScore >= starIndex - 0.5;
									const starFillClass =
										displayMeta?.starClass ?? "fill-primary text-primary";

									return (
										<div
											key={starIndex}
											className="relative inline-flex size-6 items-center justify-center"
										>
											<Star
												className="size-4 text-muted-foreground/45"
												aria-hidden="true"
											/>
											{isFull && (
												<Star
													className={`pointer-events-none absolute size-4 ${starFillClass}`}
													aria-hidden="true"
												/>
											)}
											{isHalf && (
												<span className="pointer-events-none absolute inset-y-0 left-0 flex w-1/2 items-center overflow-hidden pl-1">
													<Star
														className={`size-4 shrink-0 ${starFillClass}`}
														aria-hidden="true"
													/>
												</span>
											)}
											<button
												type="button"
												tabIndex={-1}
												aria-label={`${starIndex - 0.5} điểm`}
												onMouseEnter={() => setHoveredValue(starIndex - 0.5)}
												onClick={() => commitScore(starIndex - 0.5)}
												className="absolute inset-y-0 left-0 w-1/2 cursor-pointer"
											/>
											<button
												type="button"
												tabIndex={-1}
												aria-label={`${starIndex} điểm`}
												onMouseEnter={() => setHoveredValue(starIndex)}
												onClick={() => commitScore(starIndex)}
												className="absolute inset-y-0 right-0 w-1/2 cursor-pointer"
											/>
										</div>
									);
								})}
							</div>
						</div>

						{/* MangaDex-Style Ranked Tier List with Inline .5 Precision Pills */}
						<div className="max-h-88 space-y-0.5 overflow-y-auto pr-0.5">
							{RATING_INTEGER_ROWS.map((row) => {
								const isSelected = value === row.score;
								const isHalfSelected =
									row.halfScore !== null && value === row.halfScore;
								const rowMeta = getRatingMeta(row.score);
								const halfMeta =
									row.halfScore !== null ? getRatingMeta(row.halfScore) : null;

								return (
									<div key={row.score} className="flex items-center gap-1">
										<Button
											type="button"
											variant="ghost"
											size="sm"
											data-rating-option={String(row.score)}
											aria-pressed={isSelected}
											onMouseEnter={() => setHoveredValue(row.score)}
											onFocus={() => setHoveredValue(row.score)}
											onClick={() => commitScore(row.score)}
											className={`h-8 flex-1 justify-start gap-2 rounded-lg px-2.5 text-xs ${
												isSelected && rowMeta
													? `border font-bold ${rowMeta.badgeClass}`
													: "font-medium text-foreground hover:bg-muted"
											}`}
										>
											<span className="w-8 shrink-0 text-left font-mono font-bold tabular-nums opacity-80">
												({row.score})
											</span>
											<span className="flex-1 truncate text-left">
												{row.label}
											</span>
											{isSelected && (
												<Check
													className="size-3.5 shrink-0"
													aria-hidden="true"
												/>
											)}
										</Button>

										{row.halfScore !== null && (
											<Button
												type="button"
												variant="ghost"
												size="xs"
												data-rating-option={String(row.halfScore)}
												aria-pressed={isHalfSelected}
												title={`${formatRatingScore(row.halfScore)} — ${row.halfLabel ?? ""}`}
												onMouseEnter={() => setHoveredValue(row.halfScore)}
												onFocus={() => setHoveredValue(row.halfScore)}
												onClick={() => commitScore(row.halfScore)}
												className={`h-7 w-11 shrink-0 rounded-md px-0 font-mono text-xs font-semibold tabular-nums ${
													isHalfSelected && halfMeta
														? `border font-bold ${halfMeta.badgeClass}`
														: "text-muted-foreground hover:bg-muted hover:text-foreground"
												}`}
											>
												{formatRatingScore(row.halfScore)}
											</Button>
										)}
									</div>
								);
							})}
						</div>

						{/* Footer: Edge scores (0.5 / 0.0) & Clear Rating */}
						<div className="flex items-center justify-between gap-2 border-t border-border/70 pt-2">
							<div className="flex items-center gap-1">
								{[0.5, 0].map((edge) => {
									const isEdgeSelected = value === edge;
									const edgeMeta = getRatingMeta(edge);
									return (
										<Button
											key={edge}
											type="button"
											variant="ghost"
											size="xs"
											data-rating-option={String(edge)}
											aria-pressed={isEdgeSelected}
											onMouseEnter={() => setHoveredValue(edge)}
											onFocus={() => setHoveredValue(edge)}
											onClick={() => commitScore(edge)}
											className={`h-7 rounded-md px-2 font-mono text-xs font-semibold tabular-nums ${
												isEdgeSelected && edgeMeta
													? `border font-bold ${edgeMeta.badgeClass}`
													: "text-muted-foreground hover:bg-muted hover:text-foreground"
											}`}
										>
											{formatRatingScore(edge)}
										</Button>
									);
								})}
							</div>

							<Button
								type="button"
								variant="ghost"
								size="xs"
								disabled={value === null}
								onClick={() => commitScore(null)}
								className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-destructive-foreground disabled:opacity-40"
							>
								<RotateCcw className="size-3" aria-hidden="true" />
								<span>Xóa điểm</span>
							</Button>
						</div>
					</PopoverContent>
				</Popover>
			</span>
		);
	},
);

RatingPicker.displayName = "RatingPicker";

export default RatingPicker;
