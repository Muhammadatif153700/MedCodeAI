CREATE TABLE "medical_record_blobs" (
    "record_id" INTEGER NOT NULL,
    "content" BYTEA NOT NULL,
    CONSTRAINT "medical_record_blobs_pkey" PRIMARY KEY ("record_id")
);

ALTER TABLE "medical_record_blobs" ADD CONSTRAINT "medical_record_blobs_record_id_fkey"
    FOREIGN KEY ("record_id") REFERENCES "medical_records"("id") ON DELETE CASCADE ON UPDATE CASCADE;
