BEGIN;

-- Additive Phase 3 migration: durable validation run identity + snapshot
-- freshness, scoped validation/denial rows, and claim-edit date/modifier
-- semantics. Historical rows keep NULL run_id / snapshot hash and are treated
-- as requiring revalidation rather than being deleted or rewritten.

ALTER TABLE "claim_edit_rules"
ADD COLUMN "effective_date" DATE,
ADD COLUMN "end_date" DATE,
ADD COLUMN "modifier_code" TEXT;

CREATE TABLE "validation_runs" (
    "id" SERIAL NOT NULL,
    "encounter_id" INTEGER NOT NULL,
    "snapshot_hash" TEXT NOT NULL,
    "snapshot_json" JSONB NOT NULL,
    "overall_status" "ValidationStatus" NOT NULL,
    "model_version" TEXT NOT NULL DEFAULT 'deterministic-v2.0',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "validation_runs_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "validation_results"
ADD COLUMN "run_id" INTEGER,
ADD COLUMN "coding_snapshot_hash" TEXT,
ADD COLUMN "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "denial_risks"
ADD COLUMN "run_id" INTEGER,
ADD COLUMN "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "validation_runs_encounter_id_idx" ON "validation_runs"("encounter_id");
CREATE INDEX "validation_runs_encounter_id_snapshot_hash_idx" ON "validation_runs"("encounter_id", "snapshot_hash");
CREATE INDEX "validation_runs_created_at_idx" ON "validation_runs"("created_at");
CREATE INDEX "validation_results_run_id_idx" ON "validation_results"("run_id");
CREATE INDEX "denial_risks_run_id_idx" ON "denial_risks"("run_id");

ALTER TABLE "validation_runs"
ADD CONSTRAINT "validation_runs_encounter_id_fkey"
FOREIGN KEY ("encounter_id") REFERENCES "encounters"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "validation_results"
ADD CONSTRAINT "validation_results_run_id_fkey"
FOREIGN KEY ("run_id") REFERENCES "validation_runs"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "denial_risks"
ADD CONSTRAINT "denial_risks_run_id_fkey"
FOREIGN KEY ("run_id") REFERENCES "validation_runs"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
