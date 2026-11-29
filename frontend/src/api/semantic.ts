import type { CapabilitiesResponse } from "../types/semantic";
import client from "./client";

let cachedCapabilities: {
	at: number;
	enabled: boolean;
	data: CapabilitiesResponse | null;
} | null = null;

const CACHE_TTL_MS = 30_000;

export async function checkSemanticEnabled(): Promise<boolean> {
	const now = Date.now();
	if (cachedCapabilities && now - cachedCapabilities.at < CACHE_TTL_MS) {
		return cachedCapabilities.enabled;
	}
	try {
		const res = await client.get<CapabilitiesResponse>(
			"/api/semantic/capabilities",
		);
		cachedCapabilities = { at: now, enabled: true, data: res.data };
		return true;
	} catch {
		cachedCapabilities = { at: now, enabled: false, data: null };
		return false;
	}
}

export const semanticApi = {
	getCapabilities: async (): Promise<CapabilitiesResponse> => {
		const res = await client.get<CapabilitiesResponse>(
			"/api/semantic/capabilities",
		);
		cachedCapabilities = {
			at: Date.now(),
			enabled: true,
			data: res.data,
		};
		return res.data;
	},
};
