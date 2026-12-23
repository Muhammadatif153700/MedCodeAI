-- Keep the canonical reviewed snapshot and earlier deterministic runs intact.
ALTER TABLE "validation_runs" ADD COLUMN "ml_evidence" JSONB;
