import { cn } from "cn";
import { Loader2 } from "lucide-react";
import type React from "react";

export interface ShimmerStatusTextProps {
	children: React.ReactNode;
	className?: string;
	showSpinner?: boolean;
}

/**
 * Claude-style subtle shimmer sweep text for AI/long-running status indicators.
 * Automatically falls back to static high-contrast text when `data-motion="off"`.
 */
export const ShimmerStatusText: React.FC<ShimmerStatusTextProps> = ({
	children,
	className,
	showSpinner = true,
}) => {
	return (
		<span
			role="status"
			aria-live="polite"
			className={cn(
				"inline-flex items-center gap-2 text-sm font-medium",
				className,
			)}
		>
			{showSpinner && (
				<Loader2
					className="size-4 shrink-0 spinner-icon text-primary"
					aria-hidden="true"
				/>
			)}
			<span className="shimmer-status-text">{children}</span>
		</span>
	);
};
