/**
 * notificationService.ts
 * Manages Desktop Web Notifications and Steam-Style in-app notifications
 * for background processes (downloads, scans, OCR jobs).
 */

export const DESKTOP_NOTIFICATIONS_KEY = "manga_desktop_notifications_enabled";

export interface TaskNotificationPayload {
	title: string;
	message: string;
	type?: "success" | "info" | "warning" | "error";
	badge?: string;
	timestamp?: number;
}

type NotificationListener = (payload: TaskNotificationPayload) => void;
const listeners: Set<NotificationListener> = new Set();

export const subscribeTaskNotification = (
	listener: NotificationListener,
): (() => void) => {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
};

export const getDesktopNotificationPermission = ():
	| NotificationPermission
	| "unsupported" => {
	if (typeof window === "undefined" || !("Notification" in window)) {
		return "unsupported";
	}
	return Notification.permission;
};

export const isDesktopNotificationEnabled = (): boolean => {
	if (getDesktopNotificationPermission() !== "granted") {
		return false;
	}
	try {
		return localStorage.getItem(DESKTOP_NOTIFICATIONS_KEY) === "true";
	} catch {
		return false;
	}
};

export const requestDesktopNotificationPermission =
	async (): Promise<boolean> => {
		if (typeof window === "undefined" || !("Notification" in window)) {
			return false;
		}
		if (Notification.permission === "granted") {
			return true;
		}
		if (Notification.permission !== "denied") {
			const res = await Notification.requestPermission();
			return res === "granted";
		}
		return false;
	};

export const setDesktopNotificationEnabled = async (
	enabled: boolean,
): Promise<{
	enabled: boolean;
	permission: NotificationPermission | "unsupported";
}> => {
	if (!enabled) {
		try {
			localStorage.setItem(DESKTOP_NOTIFICATIONS_KEY, "false");
		} catch {
			// ignore storage errors
		}
		return {
			enabled: false,
			permission: getDesktopNotificationPermission(),
		};
	}

	if (typeof window === "undefined" || !("Notification" in window)) {
		return { enabled: false, permission: "unsupported" };
	}

	const granted = await requestDesktopNotificationPermission();
	try {
		localStorage.setItem(DESKTOP_NOTIFICATIONS_KEY, granted ? "true" : "false");
	} catch {
		// ignore storage errors
	}
	return {
		enabled: granted,
		permission: Notification.permission,
	};
};

export const notifyTaskCompleted = (payload: TaskNotificationPayload) => {
	// 1. Broadcast to in-app Steam-style toast listeners
	for (const listener of listeners) {
		try {
			listener(payload);
		} catch (e) {
			console.error("Error in task notification listener", e);
		}
	}

	// 2. If opted-in and tab is blurred/hidden, trigger System Desktop Notification
	if (isDesktopNotificationEnabled()) {
		if (document.hidden || !document.hasFocus()) {
			try {
				const n = new Notification(payload.title, {
					body: payload.message,
					icon: "/favicon.ico",
					silent: false,
				});
				n.onclick = () => {
					window.focus();
					n.close();
				};
			} catch (e) {
				console.error("Failed to display desktop notification", e);
			}
		}
	}
};
