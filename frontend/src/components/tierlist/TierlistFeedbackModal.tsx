import {
	AlertCircle,
	AlertTriangle,
	CheckCircle2,
	Info,
	Sparkles,
	Trash2,
} from "lucide-react";
import type React from "react";
import { Button } from "../ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "../ui/dialog";

export type ConfirmVariant = "destructive" | "warning" | "primary" | "info";

export interface ConfirmModalProps {
	isOpen: boolean;
	onClose: () => void;
	onConfirm: () => void;
	title: string;
	description: React.ReactNode;
	confirmText?: string;
	cancelText?: string;
	variant?: ConfirmVariant;
	iconType?: "trash" | "warning" | "sparkles" | "info";
	loading?: boolean;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
	isOpen,
	onClose,
	onConfirm,
	title,
	description,
	confirmText = "Xác nhận",
	cancelText = "Hủy bỏ",
	variant = "primary",
	iconType,
	loading = false,
}) => {
	// Auto choose icon if not provided
	const effectiveIcon =
		iconType ||
		(variant === "destructive"
			? "trash"
			: variant === "warning"
				? "warning"
				: variant === "primary"
					? "sparkles"
					: "info");

	const renderIcon = () => {
		switch (effectiveIcon) {
			case "trash":
				return (
					<div className="mb-1 inline-flex size-14 shrink-0 items-center justify-center rounded-full border border-destructive-border/70 bg-destructive-subtle text-destructive shadow-xs ring-4 ring-destructive/10">
						<Trash2 className="size-6" aria-hidden="true" />
					</div>
				);
			case "warning":
				return (
					<div className="mb-1 inline-flex size-14 shrink-0 items-center justify-center rounded-full border border-warning-border/70 bg-warning-subtle text-warning shadow-xs ring-4 ring-warning/10">
						<AlertTriangle className="size-6" aria-hidden="true" />
					</div>
				);
			case "sparkles":
				return (
					<div className="mb-1 inline-flex size-14 shrink-0 items-center justify-center rounded-full border border-primary/30 bg-primary/10 text-primary shadow-xs ring-4 ring-primary/10">
						<Sparkles className="size-6" aria-hidden="true" />
					</div>
				);
			case "info":
			default:
				return (
					<div className="mb-1 inline-flex size-14 shrink-0 items-center justify-center rounded-full border border-info-border/70 bg-info-subtle text-info shadow-xs ring-4 ring-info/10">
						<Info className="size-6" aria-hidden="true" />
					</div>
				);
		}
	};

	const renderConfirmButton = () => {
		if (variant === "destructive") {
			return (
				<Button
					type="button"
					variant="destructive"
					disabled={loading}
					onClick={() => {
						onConfirm();
					}}
					className="font-semibold shadow-xs sm:min-w-28"
				>
					{loading ? "Đang xử lý..." : confirmText}
				</Button>
			);
		}

		if (variant === "warning") {
			return (
				<Button
					type="button"
					disabled={loading}
					onClick={() => {
						onConfirm();
					}}
					className="bg-warning font-semibold text-primary-foreground shadow-xs hover:bg-warning/90 sm:min-w-28"
				>
					{loading ? "Đang xử lý..." : confirmText}
				</Button>
			);
		}

		return (
			<Button
				type="button"
				variant="default"
				disabled={loading}
				onClick={() => {
					onConfirm();
				}}
				className="font-semibold shadow-xs sm:min-w-28"
			>
				{loading ? "Đang xử lý..." : confirmText}
			</Button>
		);
	};

	return (
		<Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
			<DialogContent className="w-[calc(100%-2rem)] max-w-md gap-5 rounded-2xl border border-border/80 p-6 shadow-2xl">
				<DialogHeader className="flex flex-col items-center gap-2.5 pt-1 text-center">
					{renderIcon()}
					<DialogTitle className="w-full text-center font-heading text-lg leading-snug font-bold tracking-tight text-balance text-foreground">
						{title}
					</DialogTitle>
					<DialogDescription className="w-full text-center text-sm leading-relaxed text-pretty text-muted-foreground">
						{description}
					</DialogDescription>
				</DialogHeader>

				<DialogFooter className="-mx-6 -mb-6 mt-1 flex flex-col-reverse items-stretch justify-center gap-2.5 rounded-b-2xl border-t border-border/70 bg-muted/40 px-6 py-4 sm:flex-row sm:items-center sm:justify-center">
					<Button
						type="button"
						variant="outline"
						disabled={loading}
						onClick={onClose}
						className="font-semibold sm:min-w-28"
					>
						{cancelText}
					</Button>
					{renderConfirmButton()}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};

export interface NoticeModalProps {
	isOpen: boolean;
	onClose: () => void;
	title: string;
	description: React.ReactNode;
	type?: "error" | "warning" | "info" | "success";
	actionText?: string;
}

export const NoticeModal: React.FC<NoticeModalProps> = ({
	isOpen,
	onClose,
	title,
	description,
	type = "info",
	actionText = "Đã hiểu",
}) => {
	const renderIcon = () => {
		switch (type) {
			case "error":
				return (
					<div className="mb-1 inline-flex size-14 shrink-0 items-center justify-center rounded-full border border-destructive-border/70 bg-destructive-subtle text-destructive shadow-xs ring-4 ring-destructive/10">
						<AlertCircle className="size-7" aria-hidden="true" />
					</div>
				);
			case "warning":
				return (
					<div className="mb-1 inline-flex size-14 shrink-0 items-center justify-center rounded-full border border-warning-border/70 bg-warning-subtle text-warning shadow-xs ring-4 ring-warning/10">
						<AlertTriangle className="size-7" aria-hidden="true" />
					</div>
				);
			case "success":
				return (
					<div className="mb-1 inline-flex size-14 shrink-0 items-center justify-center rounded-full border border-success-border/70 bg-success-subtle text-success shadow-xs ring-4 ring-success/10">
						<CheckCircle2 className="size-7" aria-hidden="true" />
					</div>
				);
			case "info":
			default:
				return (
					<div className="mb-1 inline-flex size-14 shrink-0 items-center justify-center rounded-full border border-info-border/70 bg-info-subtle text-info shadow-xs ring-4 ring-info/10">
						<Info className="size-7" aria-hidden="true" />
					</div>
				);
		}
	};

	return (
		<Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
			<DialogContent className="w-[calc(100%-2rem)] max-w-md gap-5 rounded-2xl border border-border/80 p-6 shadow-2xl">
				<DialogHeader className="flex flex-col items-center gap-2.5 pt-1 text-center">
					{renderIcon()}
					<DialogTitle className="w-full text-center font-heading text-lg leading-snug font-bold tracking-tight text-balance text-foreground">
						{title}
					</DialogTitle>
					<DialogDescription className="w-full text-center text-sm leading-relaxed text-pretty text-muted-foreground">
						{description}
					</DialogDescription>
				</DialogHeader>

				<DialogFooter className="-mx-6 -mb-6 mt-1 flex flex-col-reverse items-stretch justify-center gap-2.5 rounded-b-2xl border-t border-border/70 bg-muted/40 px-6 py-4 sm:flex-row sm:items-center sm:justify-center">
					<Button
						type="button"
						onClick={onClose}
						className="w-full font-semibold sm:w-auto sm:min-w-32"
					>
						{actionText}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
