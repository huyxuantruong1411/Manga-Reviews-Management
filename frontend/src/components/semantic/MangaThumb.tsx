import { cn } from "cn";
import { ImageOff } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";

interface MangaThumbProps {
	src: string | null | undefined;
	alt: string;
	className?: string;
	priority?: "high" | "auto";
}

export const MangaThumb: React.FC<MangaThumbProps> = ({
	src,
	alt,
	className,
	priority = "auto",
}) => {
	const [status, setStatus] = useState<{
		src: string | null | undefined;
		loaded: boolean;
		errored: boolean;
	}>({ src, loaded: false, errored: false });

	const loaded = status.src === src ? status.loaded : false;
	const errored = status.src === src ? status.errored : false;

	if (!src || errored) {
		return (
			<div
				className={cn(
					"flex aspect-[7/10] w-full flex-col items-center justify-center gap-1 rounded-md border border-dashed border-border bg-muted/50 text-xs text-muted-foreground",
					className,
				)}
				role="img"
				aria-label={alt}
			>
				<ImageOff className="h-5 w-5" aria-hidden="true" />
				<span className="px-1 text-center text-[10px]">Không có ảnh</span>
			</div>
		);
	}

	return (
		<div
			className={cn(
				"relative aspect-[7/10] w-full overflow-hidden rounded-md bg-muted",
				className,
			)}
		>
			{!loaded && (
				<Skeleton
					className="absolute inset-0 h-full w-full rounded-none"
					aria-hidden="true"
				/>
			)}
			<img
				src={src}
				alt={alt}
				loading={priority === "high" ? "eager" : "lazy"}
				decoding="async"
				fetchPriority={priority === "high" ? "high" : "auto"}
				onLoad={() => setStatus({ src, loaded: true, errored: false })}
				onError={() => setStatus({ src, loaded: false, errored: true })}
				className={cn(
					"h-full w-full object-cover transition-opacity duration-200",
					loaded ? "opacity-100" : "opacity-0",
				)}
			/>
		</div>
	);
};
