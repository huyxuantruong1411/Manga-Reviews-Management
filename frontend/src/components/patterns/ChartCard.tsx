import { cn } from "cn";
import type React from "react";
import {
	Card,
	CardAction,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { DataState } from "./DataState";

export interface ChartCardProps {
	title: string;
	description?: string;
	actions?: React.ReactNode;
	isLoading?: boolean;
	isError?: boolean;
	error?: unknown;
	isEmpty?: boolean;
	emptyTitle?: string;
	emptyDescription?: string;
	onRetry?: () => void;
	heightClass?: string;
	className?: string;
	children: React.ReactNode;
}

export const ChartCard: React.FC<ChartCardProps> = ({
	title,
	description,
	actions,
	isLoading = false,
	isError = false,
	error,
	isEmpty = false,
	emptyTitle = "Chưa đủ dữ liệu biểu đồ",
	emptyDescription = "Thêm manga hoặc điều chỉnh bộ lọc để hiển thị phân bố.",
	onRetry,
	heightClass = "min-h-[260px]",
	className,
	children,
}) => {
	return (
		<Card className={cn("overflow-hidden", className)}>
			<CardHeader className="border-b border-border/60 pb-3">
				<CardTitle className="font-heading text-base font-bold text-foreground">
					{title}
				</CardTitle>
				{description && <CardDescription>{description}</CardDescription>}
				{actions && <CardAction>{actions}</CardAction>}
			</CardHeader>
			<CardContent className={cn("pt-4", heightClass)}>
				<DataState
					isLoading={isLoading}
					isError={isError}
					error={error}
					isEmpty={isEmpty}
					onRetry={onRetry}
					emptyTitle={emptyTitle}
					emptyDescription={emptyDescription}
					loadingFallback={
						<div className="space-y-3">
							<Skeleton className="h-44 w-full rounded-xl" />
							<div className="flex gap-2">
								<Skeleton className="h-3 w-20" />
								<Skeleton className="h-3 w-24" />
								<Skeleton className="h-3 w-16" />
							</div>
						</div>
					}
				>
					{children}
				</DataState>
			</CardContent>
		</Card>
	);
};
