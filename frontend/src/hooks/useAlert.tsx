import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import type React from "react";
import type { ReactNode } from "react";
import {
	createContext,
	useCallback,
	useContext,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

export type AlertType = "success" | "error" | "warning" | "info";

interface AlertOptions {
	title: string;
	message: string;
	type?: AlertType;
}

interface AlertContextType {
	showAlert: (options: AlertOptions) => void;
	hideAlert: () => void;
	showToast: (message: string, type?: AlertType) => void;
}

const AlertContext = createContext<AlertContextType | undefined>(undefined);

export const AlertProvider: React.FC<{ children: ReactNode }> = ({
	children,
}) => {
	const [isOpen, setIsOpen] = useState(false);
	const [title, setTitle] = useState("");
	const [message, setMessage] = useState("");
	const [type, setType] = useState<AlertType>("info");
	const previousFocusRef = useRef<HTMLElement | null>(null);
	const okBtnRef = useRef<HTMLButtonElement | null>(null);

	const showAlert = useCallback(
		({
			title: nextTitle,
			message: nextMessage,
			type: nextType = "info",
		}: AlertOptions) => {
			if (!isOpen) {
				previousFocusRef.current =
					document.activeElement instanceof HTMLElement
						? document.activeElement
						: null;
			}
			setTitle(nextTitle);
			setMessage(nextMessage);
			setType(nextType);
			setIsOpen(true);
		},
		[isOpen],
	);

	const hideAlert = useCallback(() => {
		setIsOpen(false);
	}, []);

	// Unified toast system routed directly through Sonner (03-ui-ux.md F-12 / F-19)
	const showToast = useCallback(
		(nextMessage: string, nextType: AlertType = "info") => {
			switch (nextType) {
				case "success":
					toast.success(nextMessage, { duration: 3000 });
					break;
				case "error":
					toast.error(nextMessage, { duration: Number.POSITIVE_INFINITY });
					break;
				case "warning":
					toast.warning(nextMessage, { duration: 5000 });
					break;
				default:
					toast.info(nextMessage, { duration: 3500 });
					break;
			}
		},
		[],
	);

	const renderIcon = () => {
		switch (type) {
			case "success":
				return (
					<CheckCircle2 className="size-10 text-success" aria-hidden="true" />
				);
			case "error":
				return (
					<XCircle className="size-10 text-destructive" aria-hidden="true" />
				);
			case "warning":
				return (
					<AlertTriangle className="size-10 text-warning" aria-hidden="true" />
				);
			default:
				return <Info className="size-10 text-info" aria-hidden="true" />;
		}
	};

	return (
		<AlertContext.Provider value={{ showAlert, hideAlert, showToast }}>
			{children}
			<AlertDialog
				open={isOpen}
				onOpenChange={(open) => {
					if (!open) hideAlert();
				}}
			>
				<AlertDialogContent
					className="sm:max-w-md"
					onOpenAutoFocus={(e) => {
						e.preventDefault();
						okBtnRef.current?.focus();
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
					<Button
						type="button"
						variant="ghost"
						size="icon-sm"
						aria-label="Đóng thông báo"
						onClick={hideAlert}
						className="absolute top-3 right-3 text-muted-foreground hover:text-foreground"
					>
						<X className="size-4" aria-hidden="true" />
					</Button>

					<AlertDialogHeader className="flex flex-col items-center text-center sm:place-items-center sm:text-center pt-2">
						<div className="mb-2 flex size-14 items-center justify-center rounded-full bg-muted">
							{renderIcon()}
						</div>
						<AlertDialogTitle className="text-lg font-bold tracking-tight">
							{title}
						</AlertDialogTitle>
						<AlertDialogDescription className="whitespace-pre-wrap leading-relaxed">
							{message}
						</AlertDialogDescription>
					</AlertDialogHeader>

					<AlertDialogFooter className="sm:justify-center">
						<AlertDialogAction ref={okBtnRef} onClick={hideAlert}>
							Đóng
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</AlertContext.Provider>
	);
};

export const useAlert = (): AlertContextType => {
	const context = useContext(AlertContext);
	if (context === undefined) {
		throw new Error("useAlert must be used within an AlertProvider");
	}
	return context;
};
