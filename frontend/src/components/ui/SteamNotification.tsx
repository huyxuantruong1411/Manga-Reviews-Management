import { CheckCircle2, Sparkles, X, Zap } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type React from "react";
import { useEffect, useState } from "react";
import { MOTION_SPRING } from "@/components/motion/MotionPrimitives";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
	subscribeTaskNotification,
	type TaskNotificationPayload,
} from "../../services/notificationService";

export const SteamNotification: React.FC = () => {
	const [activeNotification, setActiveNotification] =
		useState<TaskNotificationPayload | null>(null);
	const [progress, setProgress] = useState(100);

	useEffect(() => {
		const unsubscribe = subscribeTaskNotification((payload) => {
			setActiveNotification(payload);
			setProgress(100);
		});
		return unsubscribe;
	}, []);

	useEffect(() => {
		if (!activeNotification) return;

		const startTime = Date.now();
		const duration = 6500;

		const interval = setInterval(() => {
			const elapsed = Date.now() - startTime;
			const remaining = Math.max(0, 100 - (elapsed / duration) * 100);
			setProgress(remaining);
			if (remaining <= 0) {
				clearInterval(interval);
				setActiveNotification(null);
			}
		}, 50);

		return () => clearInterval(interval);
	}, [activeNotification]);

	return (
		<AnimatePresence>
			{activeNotification && (
				<motion.div
					key={activeNotification.title}
					data-testid="steam-notification"
					initial={{ opacity: 0, y: -16, scale: 0.96 }}
					animate={{ opacity: 1, y: 0, scale: 1 }}
					exit={{ opacity: 0, y: -12, scale: 0.96 }}
					transition={MOTION_SPRING}
					className="pointer-events-auto fixed top-[4.5rem] right-4 sm:right-6 z-toast w-[calc(100%-2rem)] max-w-sm sm:w-full"
				>
					<div className="group relative flex items-start gap-3.5 overflow-hidden rounded-2xl border border-border bg-popover/95 p-4 text-popover-foreground shadow-2xl backdrop-blur-md">
						{/* Left Accent Bar */}
						<div className="absolute inset-y-0 left-0 w-1 bg-primary" />

						{/* Icon */}
						<div className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl border border-primary/30 bg-primary/15 text-primary">
							{activeNotification.type === "success" ? (
								<CheckCircle2 className="size-5" />
							) : (
								<Sparkles className="size-5 animate-pulse" />
							)}
						</div>

						{/* Body */}
						<div className="min-w-0 flex-1 pr-2">
							<div className="flex items-center gap-1.5 font-mono text-2xs font-bold tracking-wider text-primary uppercase">
								<Zap className="size-3" />
								<span>{activeNotification.badge || "HỆ THỐNG HOÀN TẤT"}</span>
							</div>
							<h4 className="mt-0.5 truncate font-heading text-sm font-bold text-foreground">
								{activeNotification.title}
							</h4>
							<p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
								{activeNotification.message}
							</p>
						</div>

						{/* Close */}
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							aria-label="Đóng thông báo"
							onClick={() => setActiveNotification(null)}
							title="Đóng thông báo"
							className="text-muted-foreground hover:text-foreground"
						>
							<X className="size-3.5" />
						</Button>

						{/* Auto Dismiss Progress */}
						<Progress
							value={progress}
							className="absolute inset-x-0 bottom-0 h-1 rounded-none bg-muted"
						/>
					</div>
				</motion.div>
			)}
		</AnimatePresence>
	);
};
