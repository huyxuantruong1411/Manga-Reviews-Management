import { cn } from "cn";
import type React from "react";
import { COUNTRY_FLAG_SPECS, FALLBACK_FLAG_SPEC } from "@/lib/countryFlagData";

export interface CountryFlagProps {
	code: string;
	className?: string;
	title?: string;
}

/**
 * Offline inline SVG country flag icon (zero external flagcdn.com network calls).
 */
export const CountryFlag: React.FC<CountryFlagProps> = ({
	code,
	className,
	title,
}) => {
	const normalized = (code || "").toLowerCase();
	const spec = COUNTRY_FLAG_SPECS[normalized] ?? FALLBACK_FLAG_SPEC;

	return (
		<svg
			viewBox="0 0 20 14"
			width="20"
			height="14"
			role={title ? "img" : undefined}
			aria-hidden={title ? undefined : true}
			aria-label={title}
			className={cn(
				"inline-block h-3.5 w-5 shrink-0 rounded-[2px] border border-border/40",
				className,
			)}
		>
			<rect x="0" y="0" width="20" height="14" fill={spec.bg} />
			{spec.bands?.map((band) => (
				<rect
					key={`${band.x}-${band.y}-${band.fill}`}
					x={band.x}
					y={band.y}
					width={band.w}
					height={band.h}
					fill={band.fill}
				/>
			))}
			{spec.circle && (
				<circle
					cx={spec.circle.cx}
					cy={spec.circle.cy}
					r={spec.circle.r}
					fill={spec.circle.fill}
				/>
			)}
		</svg>
	);
};
