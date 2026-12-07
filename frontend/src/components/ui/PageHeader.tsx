import { cn } from "cn";
import type React from "react";

interface PageHeaderProps {
	icon?: React.ReactNode;
	title: string;
	description?: string;
	badges?: React.ReactNode;
	actions?: React.ReactNode;
	className?: string;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
	icon,
	title,
	description,
	badges,
	actions,
	className,
}) => {
	return (
		<div
			className={cn(
				"flex flex-col gap-4 border-b border-[var(--border-primary)] pb-5 sm:flex-row sm:items-center sm:justify-between",
				className,
			)}
		>
			<div className="flex items-start gap-3.5 min-w-0">
				{icon && (
					<div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-tr from-[var(--brand-orange)] to-[var(--brand-coral)] text-white shadow-sm">
						{icon}
					</div>
				)}
				<div className="min-w-0 space-y-1">
					<div className="flex flex-wrap items-center gap-2.5">
						<h1 className="font-spartan text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--text-primary)]">
							{title}
						</h1>
						{badges}
					</div>
					{description && (
						<p className="text-sm text-[var(--text-secondary)] leading-relaxed">
							{description}
						</p>
					)}
				</div>
			</div>
			{actions && (
				<div className="flex flex-wrap items-center gap-2.5 shrink-0">
					{actions}
				</div>
			)}
		</div>
	);
};

export default PageHeader;
