import { AlertTriangle, HelpCircle, Trash2 } from "lucide-react";
import type React from "react";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useRef,
	useState,
} from "react";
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

export type ConfirmVariant = "danger" | "warning" | "default";

export interface ConfirmOptions {
	title?: string;
	message: string;
	confirmLabel?: string;
	cancelLabel?: string;
	variant?: ConfirmVariant;
}

interface ConfirmContextType {
	confirm: (options: ConfirmOptions | string) => Promise<boolean>;
}

const ConfirmContext = createContext<ConfirmContextType | undefined>(undefined);

export const ConfirmProvider: React.FC<{ children: ReactNode }> = ({
	children,
}) => {
	const [active, setActive] = useState<ConfirmOptions | null>(null);
	const activeResolveRef = useRef<((accepted: boolean) => void) | null>(null);
	const previousFocusRef = useRef<HTMLElement | null>(null);
	const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

	const confirm = useCallback(
		(options: ConfirmOptions | string): Promise<boolean> => {
			const normalized: ConfirmOptions =
				typeof options === "string" ? { message: options } : options;
			return new Promise((resolve) => {
				if (!activeResolveRef.current) {
					previousFocusRef.current =
						document.activeElement instanceof HTMLElement
							? document.activeElement
							: null;
				} else {
					activeResolveRef.current(false);
				}
				activeResolveRef.current = resolve;
				setActive(normalized);
			});
		},
		[],
	);

	const handleDecision = useCallback((accepted: boolean) => {
		const resolver = activeResolveRef.current;
		activeResolveRef.current = null;
		setActive(null);
		resolver?.(accepted);
	}, []);

	const variant = active?.variant ?? "warning";

	return (
		<ConfirmContext.Provider value={{ confirm }}>
			{children}
			<AlertDialog
				open={Boolean(active)}
				onOpenChange={(open) => {
					if (!open) handleDecision(false);
				}}
			>
				<AlertDialogContent
					className="sm:max-w-md"
					onOpenAutoFocus={(e) => {
						e.preventDefault();
						cancelBtnRef.current?.focus();
					}}
					onCloseAutoFocus={(e) => {
						e.preventDefault();
						const el = previousFocusRef.current;
						previousFocusRef.current = null;
						if (el && document.contains(el)) {
							el.focus();
						}
					}}
				>
					<AlertDialogHeader>
						<AlertDialogMedia
							className={
								variant === "danger"
									? "border border-destructive/25 bg-destructive/10 text-destructive"
									: variant === "warning"
										? "border border-warning-border bg-warning-subtle text-warning"
										: "border border-primary/25 bg-primary/10 text-primary"
							}
						>
							{variant === "danger" ? (
								<Trash2 className="size-5" aria-hidden="true" />
							) : variant === "warning" ? (
								<AlertTriangle className="size-5" aria-hidden="true" />
							) : (
								<HelpCircle className="size-5" aria-hidden="true" />
							)}
						</AlertDialogMedia>
						<AlertDialogTitle id="confirm-dialog-title">
							{active?.title || "Xác nhận thao tác"}
						</AlertDialogTitle>
						<AlertDialogDescription
							id="confirm-dialog-desc"
							className="whitespace-pre-wrap break-words leading-relaxed"
						>
							{active?.message}
						</AlertDialogDescription>
					</AlertDialogHeader>

					<AlertDialogFooter>
						<AlertDialogCancel
							ref={cancelBtnRef}
							onClick={() => handleDecision(false)}
						>
							{active?.cancelLabel || "Hủy"}
						</AlertDialogCancel>
						<AlertDialogAction
							variant={variant === "danger" ? "destructive" : "default"}
							onClick={() => handleDecision(true)}
						>
							{active?.confirmLabel || "Xác nhận"}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</ConfirmContext.Provider>
	);
};

export const useConfirm = (): ConfirmContextType => {
	const ctx = useContext(ConfirmContext);
	if (!ctx) {
		throw new Error("useConfirm must be used within a ConfirmProvider");
	}
	return ctx;
};
