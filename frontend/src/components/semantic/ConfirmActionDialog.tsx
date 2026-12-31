import { AlertTriangle, HelpCircle, Loader2 } from "lucide-react";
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
				<AlertDialogHeader className="pt-1">
					<AlertDialogMedia
						className={
							destructive
								? "border-destructive-border/70 bg-destructive-subtle text-destructive ring-4 ring-destructive/10"
								: "border-info-border/70 bg-info-subtle text-info ring-4 ring-info/10"
						}
					>
						{destructive ? (
							<AlertTriangle className="size-6" aria-hidden="true" />
						) : (
							<HelpCircle className="size-6" aria-hidden="true" />
						)}
					</AlertDialogMedia>
					<AlertDialogTitle>{title}</AlertDialogTitle>
					<AlertDialogDescription>{description}</AlertDialogDescription>
				</AlertDialogHeader>

				{consequence && (
					<div className="rounded-xl border border-destructive-border/80 bg-destructive-subtle px-4 py-3 text-center text-xs leading-relaxed text-destructive-foreground">
						{consequence}
					</div>
				)}

				<AlertDialogFooter>
					<AlertDialogCancel
						autoFocus
						disabled={isPending}
						className="sm:min-w-28"
					>
						{cancelLabel}
					</AlertDialogCancel>
					<AlertDialogAction
						variant={destructive ? "destructive" : "default"}
						disabled={isPending}
						className="sm:min-w-28"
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
