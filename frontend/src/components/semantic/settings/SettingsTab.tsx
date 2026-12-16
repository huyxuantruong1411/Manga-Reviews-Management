import { Cpu, ShieldCheck, Sliders, Wrench } from "lucide-react";
import type React from "react";
import { lazy, Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const GeneralSettingsPanel = lazy(() =>
	import("./GeneralSettingsPanel").then((m) => ({
		default: m.GeneralSettingsPanel,
	})),
);
const WorkerModelsPanel = lazy(() =>
	import("./WorkerModelsPanel").then((m) => ({
		default: m.WorkerModelsPanel,
	})),
);
const QaPolicyPanel = lazy(() =>
	import("./QaPolicyPanel").then((m) => ({
		default: m.QaPolicyPanel,
	})),
);
const MaintenanceOpsPanel = lazy(() =>
	import("./MaintenanceOpsPanel").then((m) => ({
		default: m.MaintenanceOpsPanel,
	})),
);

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
				className="flex h-auto min-h-10 w-full flex-nowrap items-center justify-start gap-1 overflow-x-auto p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
			>
				<TabsTrigger
					value="config"
					data-guide-id="semantic-settings-config"
					className="min-h-10 sm:min-h-8 shrink-0 whitespace-nowrap gap-1.5 px-3 py-1"
				>
					<Sliders className="h-3.5 w-3.5" aria-hidden="true" />
					<span>Cài đặt hệ thống</span>
				</TabsTrigger>
				<TabsTrigger
					value="runtime"
					data-guide-id="semantic-settings-runtime"
					className="min-h-10 sm:min-h-8 shrink-0 whitespace-nowrap gap-1.5 px-3 py-1"
				>
					<Cpu className="h-3.5 w-3.5" aria-hidden="true" />
					<span>Worker &amp; Model AI</span>
				</TabsTrigger>
				<TabsTrigger
					value="qa"
					data-guide-id="semantic-settings-qa"
					className="min-h-10 sm:min-h-8 shrink-0 whitespace-nowrap gap-1.5 px-3 py-1"
				>
					<ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
					<span>Chính sách QA</span>
				</TabsTrigger>
				<TabsTrigger
					value="ops"
					data-guide-id="semantic-settings-ops"
					className="min-h-10 sm:min-h-8 shrink-0 whitespace-nowrap gap-1.5 px-3 py-1"
				>
					<Wrench className="h-3.5 w-3.5" aria-hidden="true" />
					<span>Bảo trì &amp; Chẩn đoán</span>
				</TabsTrigger>
			</TabsList>

			<TabsContent value="config">
				{activeSub === "config" && (
					<Suspense fallback={<Skeleton className="h-64 w-full" />}>
						<GeneralSettingsPanel />
					</Suspense>
				)}
			</TabsContent>
			<TabsContent value="runtime">
				{activeSub === "runtime" && (
					<Suspense fallback={<Skeleton className="h-64 w-full" />}>
						<WorkerModelsPanel />
					</Suspense>
				)}
			</TabsContent>
			<TabsContent value="qa">
				{activeSub === "qa" && (
					<Suspense fallback={<Skeleton className="h-64 w-full" />}>
						<QaPolicyPanel />
					</Suspense>
				)}
			</TabsContent>
			<TabsContent value="ops">
				{activeSub === "ops" && (
					<Suspense fallback={<Skeleton className="h-64 w-full" />}>
						<MaintenanceOpsPanel onGoExtract={onGoExtract} />
					</Suspense>
				)}
			</TabsContent>
		</Tabs>
	);
};
