import {
	CircleCheckIcon,
	InfoIcon,
	Loader2Icon,
	OctagonXIcon,
	TriangleAlertIcon,
} from "lucide-react";
import { Toaster as Sonner, type ToasterProps } from "sonner";
import { useTheme } from "@/hooks/useTheme";

const Toaster = ({ ...props }: ToasterProps) => {
	const { theme } = useTheme();

	return (
		<Sonner
			theme={theme}
			className="toaster group"
			icons={{
				success: <CircleCheckIcon className="size-4 text-success" />,
				info: <InfoIcon className="size-4 text-info" />,
				warning: <TriangleAlertIcon className="size-4 text-warning" />,
				error: <OctagonXIcon className="size-4 text-destructive" />,
				loading: <Loader2Icon className="size-4 toaster-spin" />,
			}}
			toastOptions={{
				classNames: {
					toast:
						"cn-toast rounded-xl border border-border/80 bg-popover/95 text-popover-foreground shadow-xl backdrop-blur-md",
					title: "font-medium leading-snug",
					description: "text-xs leading-relaxed text-muted-foreground",
					closeButton:
						"border-border bg-popover text-muted-foreground hover:bg-muted hover:text-foreground",
				},
			}}
			{...props}
		/>
	);
};

export { Toaster };
