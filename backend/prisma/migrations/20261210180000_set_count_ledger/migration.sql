CREATE TABLE "set_count_balances" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "set_definition_id" UUID NOT NULL,
    "intact_sets" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "set_count_balances_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "set_count_balances_intact_sets_nonnegative_check"
        CHECK ("intact_sets" >= 0),
    CONSTRAINT "set_count_balances_set_definition_id_fkey"
        FOREIGN KEY ("set_definition_id") REFERENCES "set_definitions"("id")
        ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "set_count_balances_company_site_definition_key"
ON "set_count_balances"("company_id", "site_id", "set_definition_id");

CREATE INDEX "set_count_balances_company_site_idx"
ON "set_count_balances"("company_id", "site_id");

CREATE TABLE "set_events" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "set_definition_id" UUID NOT NULL,
    "event_type" VARCHAR(32) NOT NULL,
    "sets_delta" INTEGER NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" VARCHAR(500),

    CONSTRAINT "set_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "set_events_type_and_delta_check"
        CHECK (
            ("event_type" = 'RECEIVED_AS_SET' AND "sets_delta" > 0)
            OR ("event_type" IN ('DISPATCHED_AS_SET', 'BROKEN') AND "sets_delta" < 0)
        ),
    CONSTRAINT "set_events_set_definition_id_fkey"
        FOREIGN KEY ("set_definition_id") REFERENCES "set_definitions"("id")
        ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "set_events_company_site_definition_time_idx"
ON "set_events"("company_id", "site_id", "set_definition_id", "created_at");

CREATE FUNCTION prevent_set_event_mutation() RETURNS trigger
    LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'set_events are append-only; corrections must use a compensating event'
        USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER set_events_immutable
    BEFORE UPDATE OR DELETE ON "set_events"
    FOR EACH ROW
    EXECUTE FUNCTION prevent_set_event_mutation();
