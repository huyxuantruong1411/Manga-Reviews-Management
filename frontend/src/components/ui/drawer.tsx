"use client";

import { cn } from "cn";
import { XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import type * as React from "react";
import { Button } from "@/components/ui/button";

function Drawer({
	...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
	return <DialogPrimitive.Root data-slot="drawer" {...props} />;
}

function DrawerTrigger({
	...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
	return <DialogPrimitive.Trigger data-slot="drawer-trigger" {...props} />;
}

function DrawerClose({
	...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
	return <DialogPrimitive.Close data-slot="drawer-close" {...props} />;
}

function DrawerOverlay({
	className,
	...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
	return (
		<DialogPrimitive.Overlay
			data-slot="drawer-overlay"
			className={cn(
				"fixed inset-0 z-50 bg-black/50 backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
				className,
			)}
			{...props}
		/>
	);
}

type DrawerSide = "bottom" | "right";

function DrawerContent({
	className,
	children,
	side = "right",
	...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
	side?: DrawerSide;
}) {
	return (
		<DialogPrimitive.Portal>
			<DrawerOverlay />
			<DialogPrimitive.Content
				data-slot="drawer-content"
				className={cn(
					"fixed z-50 flex flex-col gap-3 bg-background text-foreground shadow-lg ring-1 ring-foreground/10 outline-none data-open:animate-in data-closed:animate-out",
					side === "bottom"
						? "inset-x-0 bottom-0 max-h-[85vh] rounded-t-2xl border-t p-4 data-open:slide-in-from-bottom data-closed:slide-out-to-bottom"
						: "inset-y-0 right-0 h-full w-full max-w-lg border-l p-5 data-open:slide-in-from-right data-closed:slide-out-to-right",
					className,
				)}
				{...props}
			>
				{children}
				<DialogPrimitive.Close asChild>
					<Button
						type="button"
						variant="ghost"
						size="icon"
						aria-label="Đóng ngăn kéo"
						className="absolute top-3 right-3 h-11 w-11"
					>
						<XIcon className="h-4 w-4" />
					</Button>
				</DialogPrimitive.Close>
			</DialogPrimitive.Content>
		</DialogPrimitive.Portal>
	);
}

function DrawerHeader({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="drawer-header"
			className={cn("flex flex-col gap-1 pr-11", className)}
			{...props}
		/>
	);
}

function DrawerTitle({
	className,
	...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
	return (
		<DialogPrimitive.Title
			data-slot="drawer-title"
			className={cn("text-base font-semibold leading-none", className)}
			{...props}
		/>
	);
}

function DrawerDescription({
	className,
	...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
	return (
		<DialogPrimitive.Description
			data-slot="drawer-description"
			className={cn("text-sm text-muted-foreground", className)}
			{...props}
		/>
	);
}

export {
	Drawer,
	DrawerClose,
	DrawerContent,
	DrawerDescription,
	DrawerHeader,
	DrawerTitle,
	DrawerTrigger,
};
