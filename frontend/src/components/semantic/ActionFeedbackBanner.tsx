import { AlertCircle, RefreshCw, RotateCcw, X } from "lucide-react";
import type React from "react";
import { Button } from "@/components/ui/button";
import type {
	ActionErrorState,
	ActionUndoState,
} from "@/hooks/useActionFeedback";

interface ActionFeedbackBannerProps {
	inlineError: ActionErrorState | null;
	undoState?: ActionUndoState | null;
	onRetry?: () => unknown;
	onDismissError: () => void;
	onTriggerUndo?: () => unknown;
	onDismissUndo?: () => void;
}

export const ActionFeedbackBanner: React.FC<ActionFeedbackBannerProps> = ({
	inlineError,
	undoState,
	onRetry,
	onDismissError,
	onTriggerUndo,
	onDismissUndo,
}) => {
	if (!inlineError && !undoState) return null;

	return (
		<div className="space-y-2" data-slot="action-feedback">
			{inlineError && (
				<div
					role="alert"
					className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-destructive-border bg-destructive-subtle p-3 text-xs text-destructive-foreground"
				>
					<div className="flex items-start gap-2 min-w-0 flex-1">
						<AlertCircle
							className="h-4 w-4 shrink-0 mt-0.5"
							aria-hidden="true"
						/>
						<div className="space-y-0.5 min-w-0">
							<p className="font-semibold break-words">
								{inlineError.code ? `[${inlineError.code}] ` : ""}
								{inlineError.message}
							</p>
							{inlineError.hint && (
								<p className="text-foreground/85 break-words">
									{inlineError.hint}
								</p>
							)}
						</div>
					</div>
					<div className="flex items-center gap-1.5 shrink-0">
						{inlineError.hasRetry && onRetry && (
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => void onRetry()}
							>
								<RefreshCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
								Thử lại
							</Button>
						)}
						<Button
							type="button"
							size="sm"
							variant="ghost"
							aria-label="Đóng thông báo lỗi"
							onClick={onDismissError}
						>
							<X className="h-3.5 w-3.5" aria-hidden="true" />
						</Button>
					</div>
				</div>
			)}

			{undoState && (
				<div
					role="status"
					aria-live="polite"
					className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-info-border bg-info-subtle p-3 text-xs text-info-foreground"
				>
					<span className="font-medium">{undoState.message}</span>
					<div className="flex items-center gap-1.5">
						{onTriggerUndo && (
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => void onTriggerUndo()}
							>
								<RotateCcw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
								Hoàn tác
							</Button>
						)}
						{onDismissUndo && (
							<Button
								type="button"
								size="sm"
								variant="ghost"
								aria-label="Đóng thông báo hoàn tác"
								onClick={onDismissUndo}
							>
								<X className="h-3.5 w-3.5" aria-hidden="true" />
							</Button>
						)}
					</div>
				</div>
			)}
		</div>
	);
};
