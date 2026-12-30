import type { AppearancePalette } from "@/hooks/useAppearance";

export const THEME_COLOR_MAP: Record<
	AppearancePalette,
	{ light: string; dark: string }
> = {
	editorial: { light: "#f5f8fc", dark: "#090b10" },
	paper: { light: "#faf9f5", dark: "#262624" },
	sakura: { light: "#fff7f9", dark: "#18111a" },
	screentone: { light: "#f6f6f3", dark: "#101010" },
	contrast: { light: "#ffffff", dark: "#000000" },
};
