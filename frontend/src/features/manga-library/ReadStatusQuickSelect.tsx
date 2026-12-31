import { ChevronDown } from "lucide-react";
import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { getReadStatusMeta, READ_STATUS_OPTIONS } from "./types";

export interface ReadStatusQuickSelectProps {
	value: string;
	onChange: (nextStatus: string) => void;
	compact?: boolean;
	fullWidth?: boolean;
	mangaTitle?: string;
}

const stopPropagation = (
	e: React.MouseEvent | React.PointerEvent | React.KeyboardEvent,
) => {
	e.stopPropagation();
};

/**
 * Inline accessible Radix Select for updating manga read status cleanly
 * outside cover artwork without navigating the parent card or row.
 * Lazily mounts the Radix Select subtree on first user interaction so large
 * library pages switch view modes smoothly without mount spikes.
 */
export const ReadStatusQuickSelect: React.FC<ReadStatusQuickSelectProps> =
	React.memo(
		({ value, onChange, compact = false, fullWidth = false, mangaTitle }) => {
			const [activated, setActivated] = useState(false);
			const [open, setOpen] = useState(false);
			const meta = getReadStatusMeta(value);
			const ariaLabel = mangaTitle
				? `Trạng thái đọc của ${mangaTitle}`
				: "Trạng thái đọc";

			const wrapperClassName = fullWidth
				? "prevent-nav flex w-full min-w-0"
				: "prevent-nav inline-flex shrink-0";

			const triggerClassName = fullWidth
				? `w-full min-w-0 justify-between rounded-lg px-2.5 text-xs font-semibold @[740px]:text-sm ${meta.pillClass} dark:hover:brightness-110`
				: compact
					? `rounded-md px-2.5 text-xs font-semibold ${meta.pillClass} dark:hover:brightness-110`
					: `rounded-lg px-3 text-sm font-semibold ${meta.pillClass} dark:hover:brightness-110`;

			const handleActivate = (e: React.MouseEvent) => {
				e.stopPropagation();
				setActivated(true);
				setOpen(true);
			};

			const handleInactiveKeyDown = (e: React.KeyboardEvent) => {
				e.stopPropagation();
				if (
					e.key === "Enter" ||
					e.key === " " ||
					e.key === "ArrowDown" ||
					e.key === "ArrowUp"
				) {
					e.preventDefault();
					setActivated(true);
					setOpen(true);
				}
			};

			if (!activated) {
				return (
					<div
						className={wrapperClassName}
						onClick={stopPropagation}
						onPointerDown={stopPropagation}
						onKeyDown={stopPropagation}
					>
						<Button
							type="button"
							variant="outline"
							size={compact ? "xs" : "sm"}
							aria-haspopup="listbox"
							aria-expanded={false}
							aria-label={ariaLabel}
							data-testid="status-select"
							data-slot="select-trigger"
							data-size={compact ? "sm" : "default"}
							onClick={handleActivate}
							onKeyDown={handleInactiveKeyDown}
							className={`gap-1.5 border ${compact ? "h-7" : "h-8"} ${triggerClassName}`}
						>
							<span className="inline-flex min-w-0 items-center gap-1.5">
								<span
									className={`size-2 shrink-0 rounded-full ${meta.dotClass}`}
									aria-hidden="true"
								/>
								<span className="truncate">
									{compact ? meta.shortLabel : meta.label}
								</span>
							</span>
							<ChevronDown
								className="pointer-events-none size-4 shrink-0 text-muted-foreground"
								aria-hidden="true"
							/>
						</Button>
					</div>
				);
			}

			return (
				<div
					className={wrapperClassName}
					onClick={stopPropagation}
					onPointerDown={stopPropagation}
					onKeyDown={stopPropagation}
				>
					<Select
						value={meta.value}
						open={open}
						onOpenChange={setOpen}
						onValueChange={(next) => {
							setOpen(false);
							onChange(next);
						}}
					>
						<SelectTrigger
							size={compact ? "sm" : "default"}
							aria-label={ariaLabel}
							data-testid="status-select"
							className={triggerClassName}
						>
							<span className="inline-flex min-w-0 items-center gap-1.5">
								<span
									className={`size-2 shrink-0 rounded-full ${meta.dotClass}`}
									aria-hidden="true"
								/>
								<SelectValue>
									<span className="truncate">
										{compact ? meta.shortLabel : meta.label}
									</span>
								</SelectValue>
							</span>
						</SelectTrigger>
						<SelectContent
							position="popper"
							align="start"
							className="z-50 min-w-40"
						>
							{READ_STATUS_OPTIONS.map((opt) => (
								<SelectItem
									key={opt.value}
									value={opt.value}
									className="text-sm"
								>
									<span className="flex items-center gap-2">
										<span
											className={`size-2 shrink-0 rounded-full ${opt.dotClass}`}
											aria-hidden="true"
										/>
										<span>{opt.label}</span>
									</span>
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
			);
		},
	);

ReadStatusQuickSelect.displayName = "ReadStatusQuickSelect";
