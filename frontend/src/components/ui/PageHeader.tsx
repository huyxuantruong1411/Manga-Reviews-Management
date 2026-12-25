import { cn } from "cn";
import type React from "react";

export interface PageHeaderProps {
	icon?: React.ReactNode;
	title: string;
	description?: string;
	eyebrow?: string;
	badges?: React.ReactNode;
	actions?: React.ReactNode;
	className?: string;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
	icon,
	title,
	description,
	eyebrow,
	badges,
	actions,
	className,
}) => {
	return (
		<div
			data-slot="page-header"
			className={cn(
				"flex flex-col gap-4 border-b border-border pb-5 lg:flex-row lg:items-center lg:justify-between",
				className,
			)}
		>
			<div className="flex min-w-0 items-start gap-3.5">
				{icon && (
					<div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-sm">
						{icon}
					</div>
				)}
				<div className="min-w-0 space-y-1">
					{eyebrow && (
						<p className="text-xs font-semibold tracking-wider text-primary uppercase">
							{eyebrow}
						</p>
					)}
					<div className="flex flex-wrap items-center gap-2.5">
						<h1 className="font-heading text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
							{title}
						</h1>
						{badges}
					</div>
					{description && (
						<p className="text-sm leading-relaxed text-muted-foreground">
							{description}
						</p>
					)}
				</div>
			</div>
			{actions && (
				<div className="flex min-w-0 max-w-full flex-wrap items-center gap-2.5 lg:shrink-0">
					{actions}
				</div>
			)}
		</div>
	);
};

export default PageHeader;
