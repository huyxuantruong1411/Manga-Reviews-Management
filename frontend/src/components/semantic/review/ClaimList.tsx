import { memo } from "react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import type { HitlClaimItem } from "@/types/semantic";

interface ClaimRowProps {
	claim: HitlClaimItem;
	index: number;
	readOnly: boolean;
	onUpdate: (index: number, patch: Partial<HitlClaimItem>) => void;
}

const ClaimRow = memo(function ClaimRow({
	claim,
	index,
	readOnly,
	onUpdate,
}: ClaimRowProps) {
	const isContradicted = claim.status === "contradicted";
	return (
		<div
			className={`rounded-md border p-3 space-y-2 ${
				isContradicted
					? "border-destructive/50 bg-destructive/5"
					: "border-border bg-card"
			}`}
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="text-xs font-mono font-medium">
					{claim.claim_id} ({claim.subject_mark || "PAGE"})
				</span>
				<div className="flex flex-wrap items-center gap-1.5">
					{claim.raw_conf != null && (
						<Badge variant="outline" className="font-mono text-[10px]">
							conf {(claim.calibrated_conf ?? claim.raw_conf).toFixed(2)}
						</Badge>
					)}
					{claim.u_aleatoric != null && (
						<Badge variant="outline" className="font-mono text-[10px]">
							u_a {claim.u_aleatoric.toFixed(2)}
						</Badge>
					)}
					{claim.u_epistemic != null && (
						<Badge variant="outline" className="font-mono text-[10px]">
							u_e {claim.u_epistemic.toFixed(2)}
						</Badge>
					)}
					{claim.contradiction_code && (
						<Badge
							variant="outline"
							className="text-[10px] border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300"
						>
							{claim.contradiction_code}
						</Badge>
					)}
					<Badge
						variant={isContradicted ? "outline" : "secondary"}
						className={`text-[10px] ${
							isContradicted
								? "border-destructive/40 bg-destructive/10 text-red-700 dark:text-red-300"
								: ""
						}`}
					>
						{claim.status ?? "pending"}
					</Badge>
				</div>
			</div>

			<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
				<div>
					<label
						htmlFor={`claim-pred-${claim.claim_id}`}
						className="text-[11px] text-foreground/80"
					>
						Quan hệ (predicate)
					</label>
					<Input
						id={`claim-pred-${claim.claim_id}`}
						value={claim.predicate}
						disabled={readOnly}
						onChange={(e) => onUpdate(index, { predicate: e.target.value })}
					/>
				</div>
				<div>
					<label
						htmlFor={`claim-obj-${claim.claim_id}`}
						className="text-[11px] text-foreground/80"
					>
						Đối tượng (object)
					</label>
					<Input
						id={`claim-obj-${claim.claim_id}`}
						value={claim.object}
						disabled={readOnly}
						onChange={(e) => onUpdate(index, { object: e.target.value })}
					/>
				</div>
			</div>
		</div>
	);
});

interface ClaimListProps {
	claims: HitlClaimItem[];
	readOnly: boolean;
	onChange: (nextClaims: HitlClaimItem[]) => void;
}

export function ClaimList({ claims, readOnly, onChange }: ClaimListProps) {
	const handleUpdate = (idx: number, patch: Partial<HitlClaimItem>) => {
		const next = claims.map((c, i) =>
			i === idx ? { ...c, ...patch, status: "verified" } : c,
		);
		onChange(next);
	};

	if (claims.length === 0) {
		return (
			<p className="text-xs text-muted-foreground">
				Không có mệnh đề nguyên tử nào.
			</p>
		);
	}

	return (
		<div className="space-y-2">
			{claims.map((c, idx) => (
				<ClaimRow
					key={c.claim_id || idx}
					claim={c}
					index={idx}
					readOnly={readOnly}
					onUpdate={handleUpdate}
				/>
			))}
		</div>
	);
}
