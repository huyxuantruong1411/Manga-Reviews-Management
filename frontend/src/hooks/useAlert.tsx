import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type React from "react";
import type { ReactNode } from "react";
import {
	createContext,
	useCallback,
	useContext,
	useRef,
	useState,
} from "react";
import { MOTION_SPRING } from "@/components/motion/MotionPrimitives";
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

interface ToastItem {
	id: string;
	message: string;
	type: AlertType;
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
	const [toasts, setToasts] = useState<ToastItem[]>([]);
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

	const showToast = useCallback(
		(nextMessage: string, nextType: AlertType = "info") => {
			const id = Math.random().toString(36).substring(2, 9);
			setToasts((prev) => [
				...prev,
				{ id, message: nextMessage, type: nextType },
			]);
			setTimeout(() => {
				setToasts((prev) => prev.filter((t) => t.id !== id));
			}, 4000);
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
			case "info":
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
							Okay
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>

			{/* Floating Toast Notification Container */}
			<div
				aria-live="polite"
				className="fixed top-6 right-6 z-toast flex flex-col gap-2 pointer-events-none"
			>
				<AnimatePresence initial={false}>
					{toasts.map((toast) => (
						<motion.div
							layout
							key={toast.id}
							initial={{ opacity: 0, x: 28, scale: 0.96 }}
							animate={{ opacity: 1, x: 0, scale: 1 }}
							exit={{ opacity: 0, x: 24, scale: 0.95 }}
							transition={MOTION_SPRING}
							className={`pointer-events-auto flex items-center space-x-2.5 px-4 py-3 rounded-2xl shadow-xl border text-xs font-bold max-w-md ${
								toast.type === "success"
									? "bg-success-subtle text-success-foreground border-success-border"
									: toast.type === "error"
										? "bg-destructive-subtle text-destructive-foreground border-destructive-border"
										: toast.type === "warning"
											? "bg-warning-subtle text-warning-foreground border-warning-border"
											: "bg-card text-foreground border-border"
							}`}
						>
							{toast.type === "success" && (
								<CheckCircle2 className="size-4 text-success shrink-0" />
							)}
							{toast.type === "error" && (
								<XCircle className="size-4 text-destructive shrink-0" />
							)}
							{toast.type === "warning" && (
								<AlertTriangle className="size-4 text-warning shrink-0" />
							)}
							{toast.type === "info" && (
								<Info className="size-4 text-info shrink-0" />
							)}
							<span className="flex-1 leading-normal pr-1 break-words select-text">
								{toast.message}
							</span>
							<Button
								type="button"
								variant="ghost"
								size="icon-xs"
								aria-label="Đóng thông báo nhanh"
								onClick={() =>
									setToasts((prev) => prev.filter((t) => t.id !== toast.id))
								}
								className="text-muted-foreground hover:text-foreground shrink-0"
							>
								<X className="size-3.5" />
							</Button>
						</motion.div>
					))}
				</AnimatePresence>
			</div>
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
