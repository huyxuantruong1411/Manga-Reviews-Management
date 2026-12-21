import { cn } from "cn";
import { AlertCircle, Inbox, RefreshCw } from "lucide-react";
import type React from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export interface DataStateProps {
	isLoading?: boolean;
	isError?: boolean;
	error?: unknown;
	isEmpty?: boolean;
	onRetry?: () => void;
	retryLabel?: string;
	loadingFallback?: React.ReactNode;
	loadingRows?: number;
	emptyIcon?: React.ReactNode;
	emptyTitle?: string;
	emptyDescription?: string;
	emptyAction?: React.ReactNode;
	errorTitle?: string;
	className?: string;
	children: React.ReactNode;
}

function getErrorMessage(error: unknown): string {
	if (!error) return "Đã xảy ra lỗi không xác định. Vui lòng thử lại.";
	if (typeof error === "string") return error;
	if (error instanceof Error) return error.message;
	if (typeof error === "object" && "message" in error) {
		const msg = (error as { message?: unknown }).message;
		if (typeof msg === "string" && msg.trim()) return msg;
	}
	return "Không thể tải dữ liệu từ máy chủ.";
}

export const DataState: React.FC<DataStateProps> = ({
	isLoading = false,
	isError = false,
	error,
	isEmpty = false,
	onRetry,
	retryLabel = "Thử lại",
	loadingFallback,
	loadingRows = 4,
	emptyIcon,
	emptyTitle = "Chưa có dữ liệu",
	emptyDescription = "Hãy thay đổi bộ lọc hoặc thêm mục mới để bắt đầu.",
	emptyAction,
	errorTitle = "Không thể tải dữ liệu",
	className,
	children,
}) => {
	if (isLoading) {
		if (loadingFallback) {
			return (
				<output
					aria-live="polite"
					aria-label="Đang tải dữ liệu"
					className={cn("block", className)}
				>
					{loadingFallback}
				</output>
			);
		}
		return (
			<output
				aria-live="polite"
				aria-label="Đang tải dữ liệu"
				className={cn("block space-y-3", className)}
			>
				{Array.from({ length: loadingRows }, (_, i) => i + 1).map((rowNum) => (
					<div
						key={`ds-skel-${rowNum}`}
						className="flex items-center gap-3 rounded-xl border border-border bg-card p-4"
					>
						<Skeleton className="size-10 shrink-0 rounded-lg" />
						<div className="flex-1 space-y-2">
							<Skeleton className="h-4 w-2/5" />
							<Skeleton className="h-3 w-3/5" />
						</div>
					</div>
				))}
			</output>
		);
	}

	if (isError) {
		return (
			<div className={cn("py-2", className)}>
				<Alert variant="destructive">
					<AlertCircle className="size-4" />
					<AlertTitle>{errorTitle}</AlertTitle>
					<AlertDescription className="mt-1 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
						<span>{getErrorMessage(error)}</span>
						{onRetry && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={onRetry}
								className="shrink-0"
							>
								<RefreshCw className="size-3.5" />
								<span>{retryLabel}</span>
							</Button>
						)}
					</AlertDescription>
				</Alert>
			</div>
		);
	}

	if (isEmpty) {
		return (
			<div
				data-slot="empty-state"
				className={cn(
					"flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/60 px-6 py-12 text-center",
					className,
				)}
			>
				<div className="mb-3 flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
					{emptyIcon ?? <Inbox className="size-6" />}
				</div>
				<h3 className="font-heading text-base font-semibold text-foreground">
					{emptyTitle}
				</h3>
				{emptyDescription && (
					<p className="mt-1 max-w-md text-sm text-muted-foreground">
						{emptyDescription}
					</p>
				)}
				{emptyAction && <div className="mt-4">{emptyAction}</div>}
			</div>
		);
	}

	return <>{children}</>;
};
