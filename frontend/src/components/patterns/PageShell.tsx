import { cn } from "cn";
import type React from "react";
import { PageHeader, type PageHeaderProps } from "@/components/ui/PageHeader";

export interface PageShellProps extends PageHeaderProps {
	density?: "comfortable" | "compact";
	maxWidthClass?: string;
	children: React.ReactNode;
}

export const PageShell: React.FC<PageShellProps> = ({
	density = "comfortable",
	maxWidthClass = "",
	children,
	className,
	...headerProps
}) => {
	return (
		<div
			data-slot="page-shell"
			data-density={density}
			className={cn(
				"w-full space-y-5",
				maxWidthClass && ["mx-auto", maxWidthClass],
				className,
			)}
		>
			<PageHeader {...headerProps} />
			{children}
		</div>
	);
};
