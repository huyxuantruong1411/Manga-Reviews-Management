import type React from "react";
import { useState } from "react";
import { useMangaBlur } from "@/hooks/useMangaBlur";
import { coverDisplayMode, resolveSafeCoverUrl } from "@/lib/coverSafety";
import { cn } from "@/lib/utils";

export interface HeroBackdropProps {
	src?: string | null;
	contentRating?: string | null;
	shouldBlur: boolean;
	censored?: boolean;
	variant: "mangadex" | "cinematic";
	className?: string;
}

/**
 * Decorative blurred cover backdrop for MangaDex Banner and Cinematic hero layouts.
 * Strictly honors Stream-Safe Covers and local NSFW blur rules: when a cover is
 * blurred/placeholder-gated or fails to load, falls back to a safe semantic gradient
 * without mounting an <img> element.
 */
export const HeroBackdrop: React.FC<HeroBackdropProps> = ({
	src,
	contentRating,
	shouldBlur,
	censored = false,
	variant,
	className,
}) => {
	const { rules } = useMangaBlur();
	const streaming = rules.enabled;
	const [loadFailed, setLoadFailed] = useState(false);

	const resolvedSrc = src ? resolveSafeCoverUrl(src) : null;
	const displayMode = coverDisplayMode(resolvedSrc, contentRating, streaming);

	const isBlockedBySafety =
		!resolvedSrc ||
		loadFailed ||
		(streaming && displayMode === "placeholder") ||
		(!streaming && (shouldBlur || censored));

	const isMangadex = variant === "mangadex";

	return (
		<div
			data-hero-backdrop="true"
			data-hero-backdrop-variant={variant}
			aria-hidden="true"
			className={cn(
				"pointer-events-none absolute inset-0 overflow-hidden select-none",
				className,
			)}
		>
			{isBlockedBySafety ? (
				<div
					className={cn(
						"h-full w-full",
						isMangadex
							? "bg-gradient-to-br from-primary/35 via-card to-muted"
							: "bg-gradient-to-br from-primary/15 via-card to-muted/60",
					)}
				/>
			) : (
				<img
					data-hero-backdrop-img="true"
					src={resolvedSrc}
					alt=""
					aria-hidden="true"
					referrerPolicy="no-referrer"
					loading="eager"
					decoding="async"
					draggable={false}
					onError={() => setLoadFailed(true)}
					className={cn(
						"h-full w-full object-cover object-center",
						isMangadex
							? "scale-110 blur-md brightness-50"
							: "scale-125 opacity-30 blur-3xl dark:opacity-35",
					)}
				/>
			)}
			<div
				className={cn(
					"absolute inset-0",
					isMangadex
						? "bg-gradient-to-t from-black/90 via-black/60 to-black/45"
						: "bg-gradient-to-br from-card/80 via-card/70 to-card/90 backdrop-blur-md",
				)}
			/>
		</div>
	);
};

export default HeroBackdrop;
