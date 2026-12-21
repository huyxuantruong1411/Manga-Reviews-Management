import { Moon, Sun } from "lucide-react";
import type React from "react";
import { useTheme } from "../../hooks/useTheme";
import { Button } from "./button";

export const ThemeToggle: React.FC = () => {
	const { theme, toggleTheme } = useTheme();

	return (
		<Button
			type="button"
			variant="ghost"
			size="icon"
			onClick={toggleTheme}
			aria-label="Toggle Theme"
			title={
				theme === "light"
					? "Chuyển sang giao diện tối"
					: "Chuyển sang giao diện sáng"
			}
			className="size-9 rounded-xl text-muted-foreground hover:text-foreground"
		>
			{theme === "light" ? (
				<Moon className="size-5" />
			) : (
				<Sun className="size-5" />
			)}
		</Button>
	);
};

export default ThemeToggle;
