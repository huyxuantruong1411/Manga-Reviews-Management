import { Cpu, ShieldCheck, Sliders, Wrench } from "lucide-react";
import type React from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { GeneralSettingsPanel } from "./GeneralSettingsPanel";
import { MaintenanceOpsPanel } from "./MaintenanceOpsPanel";
import { QaPolicyPanel } from "./QaPolicyPanel";
import { WorkerModelsPanel } from "./WorkerModelsPanel";

export type SettingsSubTabKey = "config" | "runtime" | "qa" | "ops";

interface SettingsTabProps {
	subTab?: string | null;
	onSubTabChange?: (next: SettingsSubTabKey) => void;
	onGoExtract?: (missingPageUids?: string[]) => void;
}

const VALID_SUBS = new Set<SettingsSubTabKey>([
	"config",
	"runtime",
	"qa",
	"ops",
]);

export const SettingsTab: React.FC<SettingsTabProps> = ({
	subTab,
	onSubTabChange,
	onGoExtract,
}) => {
	const activeSub: SettingsSubTabKey =
		subTab && VALID_SUBS.has(subTab as SettingsSubTabKey)
			? (subTab as SettingsSubTabKey)
			: "config";

	return (
		<Tabs
			value={activeSub}
			onValueChange={(v) => onSubTabChange?.(v as SettingsSubTabKey)}
			className="flex-col gap-4"
		>
			<TabsList
				data-guide-id="semantic-settings-subtabs"
				className="flex h-auto min-h-10 w-full flex-wrap items-center justify-start gap-1.5 p-1"
			>
				<TabsTrigger
					value="config"
					data-guide-id="semantic-settings-config"
					className="min-h-8 gap-1.5 px-3 py-1"
				>
					<Sliders className="h-3.5 w-3.5" aria-hidden="true" />
					<span>Cài đặt hệ thống</span>
				</TabsTrigger>
				<TabsTrigger
					value="runtime"
					data-guide-id="semantic-settings-runtime"
					className="min-h-8 gap-1.5 px-3 py-1"
				>
					<Cpu className="h-3.5 w-3.5" aria-hidden="true" />
					<span>Worker &amp; Model AI</span>
				</TabsTrigger>
				<TabsTrigger
					value="qa"
					data-guide-id="semantic-settings-qa"
					className="min-h-8 gap-1.5 px-3 py-1"
				>
					<ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
					<span>Chính sách QA</span>
				</TabsTrigger>
				<TabsTrigger
					value="ops"
					data-guide-id="semantic-settings-ops"
					className="min-h-8 gap-1.5 px-3 py-1"
				>
					<Wrench className="h-3.5 w-3.5" aria-hidden="true" />
					<span>Bảo trì &amp; Chẩn đoán</span>
				</TabsTrigger>
			</TabsList>

			<TabsContent value="config">
				<GeneralSettingsPanel />
			</TabsContent>
			<TabsContent value="runtime">
				<WorkerModelsPanel />
			</TabsContent>
			<TabsContent value="qa">
				<QaPolicyPanel />
			</TabsContent>
			<TabsContent value="ops">
				<MaintenanceOpsPanel onGoExtract={onGoExtract} />
			</TabsContent>
		</Tabs>
	);
};
