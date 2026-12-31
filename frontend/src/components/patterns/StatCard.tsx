import { cn } from "cn";
import type React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export interface StatCardProps {
	label: string;
	value: React.ReactNode;
	hint?: string;
	delta?: React.ReactNode;
	icon?: React.ReactNode;
	accent?:
		| "default"
		| "primary"
		| "success"
		| "warning"
		| "destructive"
		| "info";
	onClick?: () => void;
	className?: string;
}

const ACCENT_ICON_CLASS: Record<
	NonNullable<StatCardProps["accent"]>,
	string
> = {
	default: "bg-muted text-foreground",
	primary: "bg-primary/15 text-primary",
	success: "bg-success-subtle text-success-foreground",
	warning: "bg-warning-subtle text-warning-foreground",
	destructive: "bg-destructive-subtle text-destructive-foreground",
	info: "bg-info-subtle text-info-foreground",
};

export const StatCard: React.FC<StatCardProps> = ({
	label,
	value,
	hint,
	delta,
	icon,
	accent = "default",
	onClick,
	className,
}) => {
	const content = (
		<Card
			className={cn(
				"transition-[border-color,background-color,box-shadow] duration-200 ease-out",
				onClick && "cursor-pointer hover:border-primary/50 hover:bg-accent/40",
				className,
			)}
		>
			<CardContent className="flex items-start justify-between gap-3 p-4">
				<div className="min-w-0 space-y-1">
					<p className="truncate text-xs font-medium text-muted-foreground">
						{label}
					</p>
					<div className="flex flex-wrap items-baseline gap-2">
						<span className="font-heading text-2xl font-bold tracking-tight text-foreground">
							{value}
						</span>
						{delta}
					</div>
					{hint && (
						<p className="truncate text-xs text-muted-foreground">{hint}</p>
					)}
				</div>
				{icon && (
					<div
						className={cn(
							"flex size-10 shrink-0 items-center justify-center rounded-xl",
							ACCENT_ICON_CLASS[accent],
						)}
					>
						{icon}
					</div>
				)}
			</CardContent>
		</Card>
	);

	if (onClick) {
		return (
			<Button
				type="button"
				variant="ghost"
				onClick={onClick}
				className="h-auto w-full rounded-xl p-0 text-left font-normal hover:bg-transparent"
			>
				{content}
			</Button>
		);
	}

	return content;
};
