import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type React from "react";

const statusBadgeVariants = cva(
	"inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap transition-colors",
	{
		variants: {
			tone: {
				neutral: "border-border bg-muted text-muted-foreground",
				primary: "border-primary/30 bg-primary/10 text-primary",
				success:
					"border-success-border bg-success-subtle text-success-foreground",
				warning:
					"border-warning-border bg-warning-subtle text-warning-foreground",
				destructive:
					"border-destructive-border bg-destructive-subtle text-destructive-foreground",
				info: "border-info-border bg-info-subtle text-info-foreground",
			},
		},
		defaultVariants: {
			tone: "neutral",
		},
	},
);

const dotColors: Record<
	NonNullable<VariantProps<typeof statusBadgeVariants>["tone"]>,
	string
> = {
	neutral: "bg-muted-foreground",
	primary: "bg-primary",
	success: "bg-success",
	warning: "bg-warning",
	destructive: "bg-destructive",
	info: "bg-info",
};

export interface StatusBadgeProps
	extends React.HTMLAttributes<HTMLSpanElement>,
		VariantProps<typeof statusBadgeVariants> {
	dot?: boolean;
	pulse?: boolean;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
	tone = "neutral",
	dot = false,
	pulse = false,
	className,
	children,
	...props
}) => {
	const resolvedTone = tone ?? "neutral";
	return (
		<span
			data-slot="status-badge"
			data-tone={resolvedTone}
			className={cn(statusBadgeVariants({ tone: resolvedTone }), className)}
			{...props}
		>
			{dot && (
				<span
					aria-hidden="true"
					className={cn(
						"size-1.5 shrink-0 rounded-full",
						dotColors[resolvedTone],
						pulse && "animate-pulse",
					)}
				/>
			)}
			{children}
		</span>
	);
};
