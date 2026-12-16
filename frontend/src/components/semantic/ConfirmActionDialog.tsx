import { AlertTriangle, Loader2 } from "lucide-react";
import type React from "react";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogMedia,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface ConfirmActionDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	title: string;
	description: string;
	consequence?: string;
	confirmLabel: string;
	cancelLabel?: string;
	destructive?: boolean;
	isPending?: boolean;
	onConfirm: () => unknown;
}

export const ConfirmActionDialog: React.FC<ConfirmActionDialogProps> = ({
	open,
	onOpenChange,
	title,
	description,
	consequence,
	confirmLabel,
	cancelLabel = "Hủy",
	destructive = true,
	isPending = false,
	onConfirm,
}) => {
	return (
		<AlertDialog open={open} onOpenChange={onOpenChange}>
			<AlertDialogContent>
				<AlertDialogHeader>
					{destructive && (
						<AlertDialogMedia className="bg-destructive-subtle text-destructive-foreground">
							<AlertTriangle className="h-5 w-5" aria-hidden="true" />
						</AlertDialogMedia>
					)}
					<AlertDialogTitle>{title}</AlertDialogTitle>
					<AlertDialogDescription>{description}</AlertDialogDescription>
				</AlertDialogHeader>

				{consequence && (
					<div className="rounded-lg border border-destructive-border bg-destructive-subtle p-3 text-xs text-destructive-foreground">
						{consequence}
					</div>
				)}

				<AlertDialogFooter>
					<AlertDialogCancel autoFocus disabled={isPending}>
						{cancelLabel}
					</AlertDialogCancel>
					<AlertDialogAction
						variant={destructive ? "destructive" : "default"}
						disabled={isPending}
						onClick={(e) => {
							e.preventDefault();
							void onConfirm();
						}}
					>
						{isPending && (
							<Loader2
								className="mr-1.5 h-3.5 w-3.5 animate-spin"
								aria-hidden="true"
							/>
						)}
						{confirmLabel}
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
};
