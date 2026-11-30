import { cn } from "cn";
import type * as React from "react";
import { useLayoutEffect, useRef } from "react";

interface ProgressProps extends React.HTMLAttributes<HTMLDivElement> {
	value?: number;
}

export function Progress({ value = 0, className, ...props }: ProgressProps) {
	const clamped = Math.max(0, Math.min(100, Math.round(value)));
	const barRef = useRef<HTMLDivElement>(null);

	useLayoutEffect(() => {
		if (barRef.current) {
			barRef.current.style.transform = `translateX(-${100 - clamped}%)`;
		}
	}, [clamped]);

	return (
		<div
			role="progressbar"
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={clamped}
			className={cn(
				"relative h-2 w-full overflow-hidden rounded-full bg-muted",
				className,
			)}
			{...props}
		>
			<div
				ref={barRef}
				className="h-full w-full flex-1 bg-brand-orange transition-transform duration-200 motion-reduce:transition-none"
			/>
		</div>
	);
}
