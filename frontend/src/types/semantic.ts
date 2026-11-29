export type HardwareProfile =
	| "cpu"
	| "gpu6"
	| "gpu12"
	| "gpu24"
	| "external_or_gpu24";

export type ReadinessStatus =
	| "ready"
	| "degraded"
	| "unavailable"
	| "disabled_by_policy"
	| "not_implemented";

export interface ModelStatus {
	model_key: string;
	hf_id: string | null;
	license: string;
	license_class: string;
	status: "not_installed" | "installed" | "verified" | "failed" | "builtin";
	vram_mb_fp16: number;
}

export interface CapabilityStage {
	key: string;
	title: string;
	phase: number;
	scope: string;
	runtime: string;
	status: ReadinessStatus;
	mode: string | null;
	reasons: string[];
	license_class: string;
	min_profile: HardwareProfile;
	requires: string[];
	uses: string[];
	requires_ok: boolean;
	models: ModelStatus[];
}

export interface CapabilitiesResponse {
	profile: HardwareProfile;
	probe: Record<string, unknown>;
	stages: CapabilityStage[];
	policy: {
		noncommercial_allowed: boolean;
		external_vlm_allowed: boolean;
		vlm_backend: string;
		qa_enabled: boolean;
		psi_lock_enabled: boolean;
	};
	warnings: string[];
}
